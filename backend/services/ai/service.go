package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	aimodel "openresearch-backend/models/ai"
	projectmodel "openresearch-backend/models/project"
	rsd "openresearch-backend/models/rsdocument"
	airepo "openresearch-backend/repo/ai"
	projectrepo "openresearch-backend/repo/project"
	"sort"
	"strings"
	"sync"
	"time"
)

// ServiceError biểu diễn lỗi nghiệp vụ có kèm HTTP status code phù hợp cho Controller
type ServiceError struct {
	StatusCode int
	Message    string
	Err        error
}

func (e *ServiceError) Error() string {
	return e.Message
}

type Service interface {
	GetStatus(ctx context.Context) (*aimodel.AIStatusResponse, *ServiceError)
	EnsureQdrantReady(ctx context.Context) error
	EnqueueDocumentIndex(docID uint)
	SyncProjectReferences(ctx context.Context, userID uint, projectID uint, targetDocID uint) (*aimodel.SyncRAGResponse, *ServiceError)

	ListSessions(ctx context.Context, userID uint, projectID *uint, globalOnly bool) ([]aimodel.ChatSessionResponse, *ServiceError)
	CreateSession(ctx context.Context, userID uint, req aimodel.CreateSessionRequest) (*aimodel.ChatSessionResponse, *ServiceError)
	GetSessionMessages(ctx context.Context, userID uint, sessionID uint) ([]aimodel.ChatMessageResponse, *ServiceError)
	DeleteSession(ctx context.Context, userID uint, sessionID uint) *ServiceError
	SendChat(ctx context.Context, userID uint, req aimodel.SendChatRequest) (*aimodel.ChatTurnResponse, *ServiceError)
}

type service struct {
	repo        airepo.Repository
	projectRepo projectrepo.Repository
	qdrant      *airepo.QdrantClient
	gemini      *airepo.GeminiClient

	workerSem    chan struct{}
	inFlightMu   sync.Mutex
	inFlightDocs map[uint]bool
}

func NewService(
	repo airepo.Repository,
	projectRepo projectrepo.Repository,
	qdrant *airepo.QdrantClient,
	gemini *airepo.GeminiClient,
) Service {
	return &service{
		repo:         repo,
		projectRepo:  projectRepo,
		qdrant:       qdrant,
		gemini:       gemini,
		workerSem:    make(chan struct{}, 2), // Tối đa 2 tiến trình bóc PDF + Embed chạy song song
		inFlightDocs: make(map[uint]bool),
	}
}

func (s *service) EnsureQdrantReady(ctx context.Context) error {
	return s.qdrant.EnsureCollection(ctx)
}

// GetStatus báo cáo trạng thái Qdrant Vector DB và khóa API Gemini cho người dùng
func (s *service) GetStatus(ctx context.Context) (*aimodel.AIStatusResponse, *ServiceError) {
	qReady, points, qErr := s.qdrant.Status(ctx)
	gConfigured := s.gemini.IsConfigured()

	msg := "Trợ lý AI & RAG đã sẵn sàng hoạt động."
	if !gConfigured && !qReady {
		msg = "Chưa cấu hình GEMINI_API_KEY trong backend/.env và chưa kết nối được Qdrant (docker compose up -d qdrant)."
	} else if !gConfigured {
		msg = "Qdrant đã sẵn sàng, nhưng chưa cấu hình GEMINI_API_KEY trong backend/.env."
	} else if !qReady {
		msg = fmt.Sprintf("Gemini API đã cấu hình, nhưng chưa kết nối được Qdrant (%v). Hãy chạy 'docker compose up -d qdrant'.", qErr)
	}

	return &aimodel.AIStatusResponse{
		QdrantReady:      qReady,
		QdrantCollection: s.qdrant.CollectionName(),
		QdrantPoints:     points,
		GeminiConfigured: gConfigured,
		ChatModel:        s.gemini.ChatModel(),
		EmbedModel:       s.gemini.EmbedModel(),
		Message:          msg,
	}, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đưa tài liệu mới vào hàng đợi bất đồng bộ để bóc PDF & nhúng Qdrant
// - Cách hoạt động : Kiểm tra chống trùng theo docID (inFlightDocs), dùng workerSem
//                    giới hạn tối đa 2 luồng chạy song song tránh quá tải CPU/Rate Limit
// - Lưu ý          : Lỗi kết nối ngoại vi được ghi lại an toàn, không làm hỏng thao tác Lưu
// --------------------------------------------------------------------------
func (s *service) EnqueueDocumentIndex(docID uint) {
	if docID == 0 {
		return
	}
	s.inFlightMu.Lock()
	if s.inFlightDocs[docID] {
		s.inFlightMu.Unlock()
		return
	}
	s.inFlightDocs[docID] = true
	s.inFlightMu.Unlock()

	go func() {
		defer func() {
			s.inFlightMu.Lock()
			delete(s.inFlightDocs, docID)
			s.inFlightMu.Unlock()
		}()

		s.workerSem <- struct{}{}
		defer func() { <-s.workerSem }()

		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()

		if _, err := s.indexDocumentInternal(ctx, docID); err != nil {
			log.Printf("[RAG Indexer] Không thể nhúng vector cho docID=%d: %v", docID, err)
		}
	}()
}

// indexDocumentInternal bóc PDF Open Access (nếu có) -> fallback Abstract -> Embedding -> Qdrant
func (s *service) indexDocumentInternal(ctx context.Context, docID uint) (sourceLevel string, err error) {
	if !s.gemini.IsConfigured() {
		return "", airepo.ErrGeminiNotConfigured
	}
	doc, err := s.repo.GetDocumentByID(ctx, docID)
	if err != nil {
		return "", err
	}

	_ = s.repo.UpdateDocumentRAGState(ctx, doc.ID, map[string]interface{}{
		"processing_status": string(rsd.ProcessingStatusProcessing),
		"processing_error":  "",
	})

	// 1. Bóc tách PDF Open Access nếu chưa có full_text trong MySQL
	pdfFailNote := ""
	if strings.TrimSpace(doc.FullText) == "" {
		candidateURL := rsd.SanitizePDFURL(doc.FileURL)
		if candidateURL == "" && doc.IsOpenAccess {
			candidateURL = rsd.SanitizePDFURL(doc.OpenAccessURL)
		}
		if candidateURL != "" {
			if extracted, pdfErr := airepo.ExtractPDFText(ctx, candidateURL); pdfErr == nil && strings.TrimSpace(extracted) != "" {
				doc.FullText = extracted
				_ = s.repo.UpdateDocumentRAGState(ctx, doc.ID, map[string]interface{}{
					"full_text": extracted,
				})
			} else if pdfErr != nil {
				pdfFailNote = pdfErr.Error()
			}
		}
	}

	// 2. Cắt đoạn và tạo embedding vector hàng loạt từ Gemini
	chunks, level, authorsLabel := airepo.BuildDocumentChunks(*doc)
	texts := make([]string, len(chunks))
	for i, c := range chunks {
		texts[i] = c.Text
	}

	vectors, embErr := s.gemini.BatchEmbedTexts(ctx, texts, "RETRIEVAL_DOCUMENT")
	if embErr != nil {
		_ = s.repo.UpdateDocumentRAGState(ctx, doc.ID, map[string]interface{}{
			"processing_status": string(rsd.ProcessingStatusFailed),
			"processing_error":  embErr.Error(),
		})
		return "", embErr
	}

	// 3. Xóa sạch point cũ của bài báo rồi upsert toàn bộ point mới lên Qdrant
	if delErr := s.qdrant.DeleteByDocumentID(ctx, doc.ID); delErr != nil {
		_ = s.repo.UpdateDocumentRAGState(ctx, doc.ID, map[string]interface{}{
			"processing_status": string(rsd.ProcessingStatusFailed),
			"processing_error":  delErr.Error(),
		})
		return "", delErr
	}

	points := make([]airepo.QdrantPoint, 0, len(chunks))
	totalChunks := len(chunks)
	for i, c := range chunks {
		points = append(points, airepo.QdrantPoint{
			ID:     airepo.BuildChunkPointID(doc.ID, c.Index),
			Vector: vectors[i],
			Payload: map[string]interface{}{
				"research_document_id": doc.ID,
				"chunk_index":          c.Index,
				"total_chunks":         totalChunks,
				"source_level":         c.SourceLevel,
				"title":                strings.TrimSpace(doc.Title),
				"authors_label":        authorsLabel,
				"publication_year":     doc.PublicationYear,
				"venue":                strings.TrimSpace(doc.Venue),
				"doi":                  strings.TrimSpace(doc.DOI),
				"text":                 c.Text,
			},
		})
	}

	if upErr := s.qdrant.UpsertPoints(ctx, points); upErr != nil {
		_ = s.repo.UpdateDocumentRAGState(ctx, doc.ID, map[string]interface{}{
			"processing_status": string(rsd.ProcessingStatusFailed),
			"processing_error":  upErr.Error(),
		})
		return "", upErr
	}

	// Khi đã fallback Abstract + nhúng Qdrant thành công vẫn đánh dấu COMPLETED (lưu nhẹ note nếu PDF lỗi)
	stateUpdate := map[string]interface{}{
		"processing_status": string(rsd.ProcessingStatusCompleted),
		"processing_error":  "",
	}
	if level == "ABSTRACT_ONLY" && pdfFailNote != "" {
		stateUpdate["processing_error"] = "Đã dùng Abstract cho RAG (PDF gốc không tải được: " + pdfFailNote + ")"
	}
	_ = s.repo.UpdateDocumentRAGState(ctx, doc.ID, stateUpdate)
	return level, nil
}

// SyncProjectReferences đồng bộ vector Qdrant cho 1 hoặc toàn bộ tài liệu trong dự án
func (s *service) SyncProjectReferences(ctx context.Context, userID uint, projectID uint, targetDocID uint) (*aimodel.SyncRAGResponse, *ServiceError) {
	if _, svcErr := s.requireProjectMember(ctx, projectID, userID); svcErr != nil {
		return nil, svcErr
	}
	if !s.gemini.IsConfigured() {
		return nil, &ServiceError{
			StatusCode: 503,
			Message:    "Chưa cấu hình GEMINI_API_KEY trong backend/.env nên chưa thể tạo vector RAG.",
		}
	}
	if err := s.qdrant.EnsureCollection(ctx); err != nil {
		return nil, &ServiceError{
			StatusCode: 503,
			Message:    fmt.Sprintf("Chưa kết nối được Qdrant Vector DB (%v). Hãy chạy 'docker compose up -d qdrant'.", err),
		}
	}

	docs, err := s.repo.GetProjectReferenceDocs(ctx, projectID)
	if err != nil {
		return nil, &ServiceError{StatusCode: 500, Message: "Không thể tải tài liệu của dự án", Err: err}
	}

	res := &aimodel.SyncRAGResponse{ProjectID: projectID}
	for _, doc := range docs {
		if targetDocID > 0 && doc.ID != targetDocID {
			continue
		}

		hasFullText := strings.TrimSpace(doc.FullText) != ""
		candidateURL := rsd.SanitizePDFURL(doc.FileURL)
		if candidateURL == "" && doc.IsOpenAccess {
			candidateURL = rsd.SanitizePDFURL(doc.OpenAccessURL)
		}

		if targetDocID == 0 {
			cnt, cntErr := s.qdrant.CountByDocumentID(ctx, doc.ID)
			if cntErr == nil && cnt > 0 && doc.ProcessingStatus == rsd.ProcessingStatusCompleted {
				// Nếu bài báo đã có toàn văn hoặc không có URL PDF khả thi -> giữ nguyên cache để tiết kiệm quota
				if hasFullText || candidateURL == "" {
					res.Skipped++
					if hasFullText {
						res.CachedFullText++
					} else {
						res.CachedAbstract++
					}
					continue
				}

				// Có URL PDF nhưng trước đó chỉ fallback Abstract (vd: timeout / HTTP 403 tạm thời) -> thử bóc PDF lại
				extracted, pdfErr := airepo.ExtractPDFText(ctx, candidateURL)
				if pdfErr != nil || strings.TrimSpace(extracted) == "" {
					if pdfErr != nil {
						_ = s.repo.UpdateDocumentRAGState(ctx, doc.ID, map[string]interface{}{
							"processing_error": "Đã dùng Abstract cho RAG (PDF gốc không tải được: " + pdfErr.Error() + ")",
						})
					}
					res.Skipped++
					res.CachedAbstract++
					continue
				}
				// Tải PDF lần 2 thành công: lưu full_text rồi nhúng lại Qdrant ở bước dưới
				_ = s.repo.UpdateDocumentRAGState(ctx, doc.ID, map[string]interface{}{
					"full_text": extracted,
				})
			}
		}

		res.Processed++
		level, idxErr := s.indexDocumentInternal(ctx, doc.ID)
		if idxErr != nil {
			res.Failed++
			continue
		}
		if level == "FULL_TEXT" {
			res.FullTextIndexed++
		} else {
			res.AbstractFallback++
		}
	}

	if targetDocID > 0 && res.Processed == 0 {
		return nil, &ServiceError{StatusCode: 404, Message: "Tài liệu không nằm trong danh sách tham khảo của dự án này"}
	}

	res.Message = fmt.Sprintf(
		"Đã đồng bộ kho tri thức AI: +%d toàn văn PDF, +%d từ Abstract, %d giữ bộ nhớ đệm (%d toàn văn PDF, %d chỉ Abstract), %d lỗi.",
		res.FullTextIndexed, res.AbstractFallback, res.Skipped, res.CachedFullText, res.CachedAbstract, res.Failed,
	)
	return res, nil
}

// requireProjectMember xác thực user là thành viên ACTIVE (chặn INVITED, LEFT, người ngoài)
func (s *service) requireProjectMember(ctx context.Context, projectID uint, userID uint) (*projectmodel.ProjectResponse, *ServiceError) {
	isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, userID)
	if err != nil {
		return nil, &ServiceError{StatusCode: 500, Message: "Lỗi kiểm tra quyền truy cập dự án", Err: err}
	}
	if !isMember {
		return nil, &ServiceError{StatusCode: 403, Message: "Bạn không phải thành viên đang hoạt động của dự án này"}
	}
	proj, err := s.projectRepo.FindByIDForUser(ctx, projectID, userID)
	if err != nil {
		return nil, &ServiceError{StatusCode: 404, Message: "Không tìm thấy dự án nghiên cứu", Err: err}
	}
	return proj, nil
}

func (s *service) ListSessions(ctx context.Context, userID uint, projectID *uint, globalOnly bool) ([]aimodel.ChatSessionResponse, *ServiceError) {
	if projectID != nil && *projectID > 0 {
		if _, svcErr := s.requireProjectMember(ctx, *projectID, userID); svcErr != nil {
			return nil, svcErr
		}
	}
	sessions, err := s.repo.ListSessionsByUser(ctx, userID, projectID, globalOnly)
	if err != nil {
		return nil, &ServiceError{StatusCode: 500, Message: "Không thể tải danh sách phiên trò chuyện AI", Err: err}
	}
	return sessions, nil
}

func (s *service) CreateSession(ctx context.Context, userID uint, req aimodel.CreateSessionRequest) (*aimodel.ChatSessionResponse, *ServiceError) {
	var proj *projectmodel.ProjectResponse
	if req.ProjectID != nil && *req.ProjectID > 0 {
		var svcErr *ServiceError
		proj, svcErr = s.requireProjectMember(ctx, *req.ProjectID, userID)
		if svcErr != nil {
			return nil, svcErr
		}
	}

	title := strings.TrimSpace(req.Title)
	if title == "" {
		if proj != nil {
			title = fmt.Sprintf("Hỏi đáp %s", proj.Code)
		} else {
			title = "Trò chuyện nghiên cứu mới"
		}
	}
	if len([]rune(title)) > 120 {
		title = string([]rune(title)[:120]) + "..."
	}

	session := aimodel.ChatSession{
		UserID:    userID,
		ProjectID: req.ProjectID,
		Title:     title,
	}
	if err := s.repo.CreateSession(ctx, &session); err != nil {
		return nil, &ServiceError{StatusCode: 500, Message: "Không thể tạo phiên trò chuyện AI", Err: err}
	}

	resp := aimodel.ChatSessionResponse{
		ID:        session.ID,
		ProjectID: session.ProjectID,
		Title:     session.Title,
		CreatedAt: session.CreatedAt.Format("2006-01-02 15:04"),
		UpdatedAt: session.UpdatedAt.Format("2006-01-02 15:04"),
	}
	if proj != nil {
		resp.ProjectCode = proj.Code
		resp.ProjectName = proj.Name
	}
	return &resp, nil
}

func (s *service) GetSessionMessages(ctx context.Context, userID uint, sessionID uint) ([]aimodel.ChatMessageResponse, *ServiceError) {
	session, err := s.repo.GetSessionByID(ctx, sessionID)
	if err != nil {
		return nil, &ServiceError{StatusCode: 404, Message: "Không tìm thấy phiên trò chuyện", Err: err}
	}
	if session.UserID != userID {
		return nil, &ServiceError{StatusCode: 403, Message: "Bạn không có quyền xem lịch sử trò chuyện của người dùng khác"}
	}
	if session.ProjectID != nil && *session.ProjectID > 0 {
		if _, svcErr := s.requireProjectMember(ctx, *session.ProjectID, userID); svcErr != nil {
			return nil, svcErr
		}
	}

	msgs, err := s.repo.ListMessagesBySession(ctx, sessionID, 120)
	if err != nil {
		return nil, &ServiceError{StatusCode: 500, Message: "Không thể tải lịch sử tin nhắn", Err: err}
	}

	out := make([]aimodel.ChatMessageResponse, 0, len(msgs))
	for _, m := range msgs {
		out = append(out, toChatMessageResponse(m))
	}
	return out, nil
}

func (s *service) DeleteSession(ctx context.Context, userID uint, sessionID uint) *ServiceError {
	session, err := s.repo.GetSessionByID(ctx, sessionID)
	if err != nil {
		return &ServiceError{StatusCode: 404, Message: "Không tìm thấy phiên trò chuyện", Err: err}
	}
	if session.UserID != userID {
		return &ServiceError{StatusCode: 403, Message: "Bạn không có quyền xóa lịch sử trò chuyện của người dùng khác"}
	}

	affected, err := s.repo.DeleteSessionByUser(ctx, sessionID, userID)
	if err != nil {
		return &ServiceError{StatusCode: 500, Message: "Không thể xóa phiên trò chuyện", Err: err}
	}
	if affected == 0 {
		return &ServiceError{StatusCode: 404, Message: "Không tìm thấy phiên trò chuyện thuộc quyền của bạn"}
	}
	return nil
}

func toChatMessageResponse(m aimodel.ChatMessage) aimodel.ChatMessageResponse {
	var parsedMeta *aimodel.ChatMessageMetadata
	if m.Metadata != nil && strings.TrimSpace(*m.Metadata) != "" {
		var meta aimodel.ChatMessageMetadata
		if err := json.Unmarshal([]byte(*m.Metadata), &meta); err == nil {
			parsedMeta = &meta
		}
	}
	return aimodel.ChatMessageResponse{
		ID:         m.ID,
		SessionID:  m.SessionID,
		SenderType: m.SenderType,
		Content:    m.Content,
		Metadata:   parsedMeta,
		CreatedAt:  m.CreatedAt.Format("2006-01-02 15:04"),
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xử lý 1 lượt hỏi-đáp hợp nhất với RAG Qdrant, RBAC Task/Project và Gemini
// - Cách hoạt động :
//   1. Xác thực phiên chat (chính chủ) và quyền dự án (nếu gắn project_id).
//   2. Kiểm tra chế độ nghiệp vụ: PAPER_SUMMARY, MANUSCRIPT_REVIEW, TASK_ADVISOR,
//      CLAIM_CRITIQUE, PROJECT_RAG hoặc AUTO.
//   3. Nạp ngữ cảnh hợp pháp:
//      - Vector RAG chỉ tìm trong allowedDocIDs của đúng dự án đó (nếu rỗng thì KHÔNG query Qdrant).
//      - Task chỉ lấy từ GetAuthorizedProjectTasks (Owner/Member) hoặc GetAuthorizedGlobalTasks.
//   4. Lưu tin nhắn USER và ASSISTANT (kèm metadata nguồn JSON) vào MySQL.
// - Lưu ý          : Chặn tuyệt đối trường hợp rò rỉ task hoặc tài liệu ngoài quyền
// --------------------------------------------------------------------------
func (s *service) SendChat(ctx context.Context, userID uint, req aimodel.SendChatRequest) (*aimodel.ChatTurnResponse, *ServiceError) {
	userMsgText := strings.TrimSpace(req.Message)
	if userMsgText == "" {
		return nil, &ServiceError{StatusCode: 400, Message: "Vui lòng nhập nội dung câu hỏi hoặc yêu cầu phân tích"}
	}

	// 1. Xác thực quyền phiên trò chuyện & quyền thành viên dự án TRƯỚC khi gọi AI
	var session *aimodel.ChatSession
	var proj *projectmodel.ProjectResponse
	if req.SessionID != nil && *req.SessionID > 0 {
		existing, err := s.repo.GetSessionByID(ctx, *req.SessionID)
		if err != nil {
			return nil, &ServiceError{StatusCode: 404, Message: "Không tìm thấy phiên trò chuyện AI", Err: err}
		}
		if existing.UserID != userID {
			return nil, &ServiceError{StatusCode: 403, Message: "Bạn không có quyền truy cập phiên trò chuyện của người khác"}
		}
		session = existing
		if existing.ProjectID != nil && *existing.ProjectID > 0 {
			var svcErr *ServiceError
			proj, svcErr = s.requireProjectMember(ctx, *existing.ProjectID, userID)
			if svcErr != nil {
				return nil, svcErr
			}
		}
	} else if req.ProjectID != nil && *req.ProjectID > 0 {
		var svcErr *ServiceError
		proj, svcErr = s.requireProjectMember(ctx, *req.ProjectID, userID)
		if svcErr != nil {
			return nil, svcErr
		}
	}

	// Xác định projectID hiệu lực trước khi kiểm tra trạng thái cấu hình Gemini
	var effectiveProjectID *uint
	if session != nil && session.ProjectID != nil && *session.ProjectID > 0 {
		effectiveProjectID = session.ProjectID
	} else if req.ProjectID != nil && *req.ProjectID > 0 {
		effectiveProjectID = req.ProjectID
		if proj == nil {
			var svcErr *ServiceError
			proj, svcErr = s.requireProjectMember(ctx, *effectiveProjectID, userID)
			if svcErr != nil {
				return nil, svcErr
			}
		}
	}

	if !s.gemini.IsConfigured() {
		return nil, &ServiceError{
			StatusCode: 503,
			Message:    "Trợ lý AI chưa được kích hoạt: vui lòng điền GEMINI_API_KEY vào file backend/.env và khởi động lại backend.",
		}
	}

	if session == nil {
		autoTitle := deriveSessionTitle(userMsgText, proj)
		newSession := aimodel.ChatSession{
			UserID:    userID,
			ProjectID: req.ProjectID,
			Title:     autoTitle,
		}
		if err := s.repo.CreateSession(ctx, &newSession); err != nil {
			return nil, &ServiceError{StatusCode: 500, Message: "Không thể khởi tạo phiên trò chuyện", Err: err}
		}
		session = &newSession
	}

	mode := resolveMode(req.Mode, req.PaperID, req.DocID, req.PaperSnapshot != nil, effectiveProjectID != nil, userMsgText)

	// 2. Nạp 10 tin nhắn gần nhất làm bộ nhớ hội thoại
	recentMsgs, _ := s.repo.ListRecentMessagesForContext(ctx, session.ID, 10)
	history := make([]airepo.GeminiTurn, 0, len(recentMsgs))
	for _, item := range recentMsgs {
		role := "user"
		if item.SenderType == aimodel.SenderTypeAssistant {
			role = "model"
		}
		history = append(history, airepo.GeminiTurn{Role: role, Text: item.Content})
	}

	// 3. Thu thập ngữ cảnh hợp lệ (RAG + MySQL RBAC) theo chế độ
	var contextBlocks []string
	var sourceRefs []aimodel.ChatSourceRef
	usedRAG := false

	// 3A. Tóm tắt một bài báo cụ thể (từ DB hoặc từ PaperSnapshot trang Tìm kiếm)
	if mode == aimodel.ModePaperSummary {
		sumBlock, sumSources, sumRAG, svcErr := s.buildPaperSummaryContext(ctx, effectiveProjectID, req.DocID, req.PaperSnapshot)
		if svcErr != nil {
			return nil, svcErr
		}
		if sumBlock != "" {
			contextBlocks = append(contextBlocks, sumBlock)
		}
		sourceRefs = appendSourcesUnique(sourceRefs, sumSources)
		if sumRAG {
			usedRAG = true
		}
	}

	// 3B. Đánh giá bản thảo chuẩn bài báo khoa học
	if mode == aimodel.ModeManuscriptReview && effectiveProjectID != nil && req.PaperID != nil && *req.PaperID > 0 {
		reviewBlock, reviewSources, reviewRAG, svcErr := s.buildManuscriptReviewContext(ctx, *effectiveProjectID, *req.PaperID)
		if svcErr != nil {
			return nil, svcErr
		}
		contextBlocks = append(contextBlocks, reviewBlock)
		sourceRefs = appendSourcesUnique(sourceRefs, reviewSources)
		if reviewRAG {
			usedRAG = true
		}
	}

	// 3C. Nhiệm vụ & Deadline hợp lệ (cô lập tuyệt đối Owner vs Member)
	includeTasks := mode == aimodel.ModeTaskAdvisor || looksLikeTaskQuestion(userMsgText)
	var taskQueryHints []string
	if includeTasks {
		var tasks []airepo.AuthorizedTaskItem
		var scopeLabel string
		if effectiveProjectID != nil && proj != nil {
			isOwner := proj.IsOwner
			tasks, _ = s.repo.GetAuthorizedProjectTasks(ctx, *effectiveProjectID, userID, isOwner)
			if isOwner {
				if proj.IsPrimaryOwner {
					scopeLabel = fmt.Sprintf("Dự án %s - Quyền Chủ nhiệm chính", proj.Code)
				} else {
					scopeLabel = fmt.Sprintf("Dự án %s - Quyền Đồng chủ nhiệm", proj.Code)
				}
			} else {
				scopeLabel = fmt.Sprintf("Dự án %s - Chỉ công việc được giao cho bạn", proj.Code)
			}
		} else {
			tasks, _ = s.repo.GetAuthorizedGlobalTasks(ctx, userID)
			scopeLabel = "Các công việc hợp lệ đang mở của bạn trên toàn bộ dự án"
		}
		contextBlocks = append(contextBlocks, formatTasksContext(tasks, scopeLabel))
		for _, t := range tasks {
			if t.Status != "DONE" {
				taskQueryHints = append(taskQueryHints, strings.TrimSpace(t.Title+" "+t.Description))
				if len(taskQueryHints) >= 3 {
					break
				}
			}
		}
	}

	// 3D. RAG tài liệu tham khảo thuộc dự án (cưỡng chế Pre-filter theo reference_document)
	if effectiveProjectID != nil && mode != aimodel.ModePaperSummary && mode != aimodel.ModeManuscriptReview {
		searchQuery := userMsgText
		if len(taskQueryHints) > 0 && mode == aimodel.ModeTaskAdvisor {
			searchQuery = userMsgText + "\n" + strings.Join(taskQueryHints, "\n")
		}
		ragBlock, ragSources, ragUsed := s.retrieveProjectRAGBlock(ctx, *effectiveProjectID, searchQuery, 7)
		if ragBlock != "" {
			contextBlocks = append(contextBlocks, ragBlock)
			sourceRefs = appendSourcesUnique(sourceRefs, ragSources)
			if ragUsed {
				usedRAG = true
			}
		}
	}

	// 4. Đóng gói Prompt chuyên biệt cho Gemini
	finalPrompt := buildTurnPrompt(mode, proj, userMsgText, contextBlocks)
	temperature := 0.35
	if mode == aimodel.ModeClaimCritique || mode == aimodel.ModeManuscriptReview {
		temperature = 0.25
	}

	replyText, usedModel, genErr := s.gemini.GenerateChat(ctx, buildSystemInstruction(), history, finalPrompt, temperature)
	if genErr != nil {
		return nil, &ServiceError{
			StatusCode: 502,
			Message:    genErr.Error(),
			Err:        genErr,
		}
	}

	// 5. Lưu tin nhắn USER và ASSISTANT (kèm metadata JSON nguồn trích dẫn) vào MySQL
	userMsg := aimodel.ChatMessage{
		SessionID:  session.ID,
		SenderType: aimodel.SenderTypeUser,
		Content:    userMsgText,
	}
	if err := s.repo.CreateMessage(ctx, &userMsg); err != nil {
		return nil, &ServiceError{StatusCode: 500, Message: "Không thể lưu tin nhắn người dùng", Err: err}
	}

	if strings.TrimSpace(usedModel) == "" {
		usedModel = s.gemini.ChatModel()
	}
	metaObj := aimodel.ChatMessageMetadata{
		Mode:      mode,
		Model:     usedModel,
		ProjectID: effectiveProjectID,
		PaperID:   req.PaperID,
		UsedRAG:   usedRAG,
		Sources:   sourceRefs,
	}
	metaBytes, _ := json.Marshal(metaObj)
	metaJSON := string(metaBytes)

	assistantMsg := aimodel.ChatMessage{
		SessionID:  session.ID,
		SenderType: aimodel.SenderTypeAssistant,
		Content:    replyText,
		Metadata:   &metaJSON,
	}
	if err := s.repo.CreateMessage(ctx, &assistantMsg); err != nil {
		return nil, &ServiceError{StatusCode: 500, Message: "Không thể lưu phản hồi của AI", Err: err}
	}
	_ = s.repo.TouchSession(ctx, session.ID)

	sessionResp := aimodel.ChatSessionResponse{
		ID:        session.ID,
		ProjectID: session.ProjectID,
		Title:     session.Title,
		CreatedAt: session.CreatedAt.Format("2006-01-02 15:04"),
		UpdatedAt: time.Now().Format("2006-01-02 15:04"),
	}
	if proj != nil {
		sessionResp.ProjectCode = proj.Code
		sessionResp.ProjectName = proj.Name
	}

	return &aimodel.ChatTurnResponse{
		Session:          sessionResp,
		UserMessage:      toChatMessageResponse(userMsg),
		AssistantMessage: toChatMessageResponse(assistantMsg),
	}, nil
}

// buildPaperSummaryContext thu thập ngữ cảnh cho tác vụ Tóm tắt 1 bài báo khoa học
func (s *service) buildPaperSummaryContext(
	ctx context.Context,
	projectID *uint,
	docID *uint,
	snapshot *aimodel.PaperSnapshotInput,
) (string, []aimodel.ChatSourceRef, bool, *ServiceError) {
	if docID != nil && *docID > 0 {
		// Nếu nằm trong dự án, kiểm tra tài liệu có thuộc reference_document dự án đó không
		if projectID != nil && *projectID > 0 {
			allowedIDs, err := s.repo.GetProjectReferenceDocIDs(ctx, *projectID)
			if err == nil && !containsUint(allowedIDs, *docID) {
				return "", nil, false, &ServiceError{StatusCode: 403, Message: "Tài liệu yêu cầu không thuộc danh sách tham khảo của dự án này"}
			}
		}

		doc, err := s.repo.GetDocumentByID(ctx, *docID)
		if err == nil && doc != nil {
			authorsLabel := rsd.FormatAuthorsSummary(doc.Authors, 6)
			sourceLevel := "ABSTRACT_ONLY"
			var chunksText strings.Builder
			usedRAG := false

			// Đảm bảo bài báo được index Qdrant nếu chưa có điểm vector
			cnt, cntErr := s.qdrant.CountByDocumentID(ctx, doc.ID)
			if cntErr == nil && cnt == 0 {
				_, _ = s.indexDocumentInternal(ctx, doc.ID)
				doc, _ = s.repo.GetDocumentByID(ctx, *docID)
			}

			if vec, embErr := s.gemini.EmbedText(ctx, "Tóm tắt mục tiêu, phương pháp, thực nghiệm, kết quả chính và hạn chế của bài báo", "RETRIEVAL_QUERY"); embErr == nil {
				if hits, qErr := s.qdrant.SearchByDocumentIDs(ctx, vec, []uint{doc.ID}, 8, 0); qErr == nil && len(hits) > 0 {
					usedRAG = true
					for idx, h := range hits {
						if h.SourceLevel == "FULL_TEXT" {
							sourceLevel = "FULL_TEXT"
						}
						chunksText.WriteString(fmt.Sprintf("\n[Đoạn %d]\n%s\n", idx+1, h.Text))
					}
				}
			}

			// Fallback trực tiếp đọc MySQL nếu Qdrant tạm chưa kết nối được
			if chunksText.Len() == 0 {
				chunksText.WriteString(formatPaperForPrompt(*doc))
				if ft := strings.TrimSpace(doc.FullText); ft != "" {
					sourceLevel = "FULL_TEXT"
					runes := []rune(ft)
					if len(runes) > 10000 {
						ft = string(runes[:10000])
					}
					chunksText.WriteString("\n\nTrích đoạn toàn văn PDF:\n" + ft)
				}
			} else {
				chunksText.WriteString("\n\nMetadata bổ sung:\n" + formatPaperForPrompt(*doc))
			}

			src := aimodel.ChatSourceRef{
				ResearchDocumentID: doc.ID,
				Title:              strings.TrimSpace(doc.Title),
				Authors:            authorsLabel,
				PublicationYear:    doc.PublicationYear,
				Venue:              strings.TrimSpace(doc.Venue),
				SourceLevel:        sourceLevel,
				Score:              1.0,
			}
			return "DỮ LIỆU BÀI BÁO CẦN TÓM TẮT:\n" + chunksText.String(), []aimodel.ChatSourceRef{src}, usedRAG, nil
		}
	}

	if snapshot != nil && strings.TrimSpace(snapshot.Title) != "" {
		yearStr := "Chưa rõ năm"
		if snapshot.PublicationYear > 0 {
			yearStr = fmt.Sprintf("%d", snapshot.PublicationYear)
		}
		abs := strings.TrimSpace(snapshot.Abstract)
		if abs == "" {
			abs = "(Bài báo này chưa công bố Abstract công khai từ OpenAlex)"
		}
		block := fmt.Sprintf(
			"DỮ LIỆU BÀI BÁO CẦN TÓM TẮT (NGUỒN TÌM KIẾM BÊN NGOÀI):\n- Tiêu đề: %s\n- Tác giả: %s\n- Năm: %s\n- Nơi công bố: %s\n- DOI: %s\n- Abstract: %s",
			strings.TrimSpace(snapshot.Title),
			strings.TrimSpace(snapshot.AuthorsText),
			yearStr,
			strings.TrimSpace(snapshot.Venue),
			strings.TrimSpace(snapshot.DOI),
			abs,
		)
		src := aimodel.ChatSourceRef{
			ResearchDocumentID: snapshot.ID,
			Title:              strings.TrimSpace(snapshot.Title),
			Authors:            strings.TrimSpace(snapshot.AuthorsText),
			PublicationYear:    snapshot.PublicationYear,
			Venue:              strings.TrimSpace(snapshot.Venue),
			SourceLevel:        "EXTERNAL_METADATA",
		}
		return block, []aimodel.ChatSourceRef{src}, false, nil
	}

	return "", nil, false, nil
}

// retrieveProjectRAGBlock truy vấn Qdrant có khóa cứng theo danh sách reference_document của projectID
func (s *service) retrieveProjectRAGBlock(ctx context.Context, projectID uint, query string, topK int) (string, []aimodel.ChatSourceRef, bool) {
	docs, err := s.repo.GetProjectReferenceDocs(ctx, projectID)
	if err != nil || len(docs) == 0 {
		return "KHO TÀI LIỆU DỰ ÁN: Hiện dự án này chưa lưu tài liệu tham khảo nào.", nil, false
	}

	docIDs := make([]uint, 0, len(docs))
	docMap := make(map[uint]rsd.Entity, len(docs))
	pendingCount := 0
	for _, d := range docs {
		docIDs = append(docIDs, d.ID)
		docMap[d.ID] = d
		// Tự động đồng bộ nhanh tối đa 3 bài PENDING đầu tiên khi Qdrant sẵn sàng
		if d.ProcessingStatus == rsd.ProcessingStatusPending && pendingCount < 3 {
			pendingCount++
			_, _ = s.indexDocumentInternal(ctx, d.ID)
		}
	}

	// Thực hiện truy vấn Vector RAG trên Qdrant (chỉ trong allowedDocIDs)
	var hits []airepo.QdrantSearchHit
	usedRAG := false
	isMaterialQuery := looksLikeProjectMaterialQuestion(query)
	if vec, embErr := s.gemini.EmbedText(ctx, query, "RETRIEVAL_QUERY"); embErr == nil {
		var qErr error
		// Bước 1: Chỉ giữ các đoạn có độ tương đồng ngữ nghĩa thực sự liên quan (>= 0.34)
		hits, qErr = s.qdrant.SearchByDocumentIDs(ctx, vec, docIDs, topK, 0.34)
		// Bước 2: Nếu người dùng hỏi tổng hợp tài liệu dự án mà chưa chạm ngưỡng -> hạ nhẹ xuống 0.20
		if qErr == nil && len(hits) == 0 && isMaterialQuery {
			hits, qErr = s.qdrant.SearchByDocumentIDs(ctx, vec, docIDs, 5, 0.20)
		}
		if qErr == nil && len(hits) > 0 {
			usedRAG = true
		}
	}

	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("DANH MỤC TÀI LIỆU THAM KHẢO THUỘC DỰ ÁN (%d bài):\n", len(docs)))
	limitCatalog := len(docs)
	if limitCatalog > 20 {
		limitCatalog = 20
	}
	for i := 0; i < limitCatalog; i++ {
		d := docs[i]
		sb.WriteString(fmt.Sprintf("- [TL#%d] %s (%d) — %s\n", d.ID, strings.TrimSpace(d.Title), d.PublicationYear, rsd.FormatAuthorsSummary(d.Authors, 3)))
	}

	sources := make([]aimodel.ChatSourceRef, 0, len(hits))
	if len(hits) > 0 {
		sb.WriteString("\n")
		sb.WriteString(formatRAGHitsBlock(hits))
		seen := make(map[uint]bool)
		for _, h := range hits {
			if seen[h.ResearchDocumentID] {
				continue
			}
			seen[h.ResearchDocumentID] = true
			sources = append(sources, aimodel.ChatSourceRef{
				ResearchDocumentID: h.ResearchDocumentID,
				Title:              h.Title,
				Authors:            h.AuthorsLabel,
				PublicationYear:    h.PublicationYear,
				Venue:              h.Venue,
				SourceLevel:        h.SourceLevel,
				Score:              h.Score,
			})
		}
	} else if !s.qdrantReadySafe(ctx) || isMaterialQuery {
		// Dự phòng khi Qdrant chưa bật hoặc người dùng đang hỏi tổng hợp về tài liệu của dự án:
		// chỉ đính kèm nguồn dự án nếu câu hỏi thực sự hướng vào kho tài liệu dự án (hoặc kiểm khớp từ khóa)
		relevantDocs := filterKeywordMatchingDocs(docs, query, isMaterialQuery)
		if len(relevantDocs) > 0 {
			sb.WriteString("\nCHI TIẾT TÓM TẮT CÁC BÀI BÁO LIÊN QUAN TRONG DỰ ÁN (dự phòng từ MySQL):\n")
			for _, d := range relevantDocs {
				sb.WriteString(formatPaperForPrompt(d) + "\n\n")
				sources = append(sources, aimodel.ChatSourceRef{
					ResearchDocumentID: d.ID,
					Title:              strings.TrimSpace(d.Title),
					Authors:            rsd.FormatAuthorsSummary(d.Authors, 5),
					PublicationYear:    d.PublicationYear,
					Venue:              strings.TrimSpace(d.Venue),
					SourceLevel:        "ABSTRACT_ONLY",
				})
			}
		} else {
			sb.WriteString("\nGHI CHÚ RAG: Không tìm thấy đoạn nội dung liên quan trực tiếp đến câu hỏi này trong kho tài liệu dự án (nếu là câu hỏi phổ thông/kiến thức nền, hãy trả lời theo kiến thức tổng quát và dán nhãn nguồn).\n")
		}
	} else {
		sb.WriteString("\nGHI CHÚ RAG: Kho tài liệu dự án không có đoạn nào đạt độ tương đồng ngữ nghĩa cho câu hỏi này; nếu đây là câu hỏi kiến thức nền/phổ thông, hãy trả lời theo kiến thức tổng quát và dán nhãn nguồn.\n")
	}

	return sb.String(), sources, usedRAG
}

func (s *service) qdrantReadySafe(ctx context.Context) bool {
	ready, _, _ := s.qdrant.Status(ctx)
	return ready
}

func looksLikeProjectMaterialQuestion(msg string) bool {
	lower := strings.ToLower(msg)
	keywords := []string{
		"tài liệu", "bài báo", "dự án", "trích dẫn", "tham khảo",
		"tl#", "tổng quan", "tổng hợp", "kho ", "tóm tắt",
		"bản thảo", "công trình liên quan",
	}
	for _, kw := range keywords {
		if strings.Contains(lower, kw) {
			return true
		}
	}
	return false
}

// filterKeywordMatchingDocs giúp tránh gắn nhầm thẻ nguồn dự án cho các câu hỏi đời thường khi Qdrant chưa chạy
func filterKeywordMatchingDocs(docs []rsd.Entity, query string, forceIncludeAll bool) []rsd.Entity {
	const capFallback = 8
	if forceIncludeAll {
		if len(docs) > capFallback {
			return docs[:capFallback]
		}
		return docs
	}

	words := strings.Fields(strings.ToLower(query))
	meaningful := make([]string, 0, len(words))
	for _, w := range words {
		clean := strings.Trim(w, ",.?!:;\"'()[]{}")
		if len([]rune(clean)) >= 3 {
			meaningful = append(meaningful, clean)
		}
	}
	if len(meaningful) == 0 {
		return nil
	}

	matched := make([]rsd.Entity, 0, capFallback)
	for _, d := range docs {
		haystack := strings.ToLower(d.Title + " " + d.Abstract + " " + d.Venue)
		hits := 0
		for _, token := range meaningful {
			if strings.Contains(haystack, token) {
				hits++
			}
		}
		// Yêu cầu khớp ít nhất 2 từ khóa (hoặc 1 từ dài >= 5 ký tự) để tránh khớp ngẫu nhiên từ nối ngắn
		if hits >= 2 || (hits == 1 && len(meaningful) <= 3 && len([]rune(meaningful[0])) >= 5) {
			matched = append(matched, d)
			if len(matched) >= capFallback {
				break
			}
		}
	}
	return matched
}

// buildManuscriptReviewContext tổng hợp bản thảo TipTap, Template, Trích dẫn & RAG để AI đánh giá chuẩn khoa học
func (s *service) buildManuscriptReviewContext(ctx context.Context, projectID uint, paperID uint) (string, []aimodel.ChatSourceRef, bool, *ServiceError) {
	mCtx, err := s.repo.GetAuthorizedManuscriptContext(ctx, projectID, paperID)
	if err != nil {
		return "", nil, false, &ServiceError{StatusCode: 404, Message: "Không tìm thấy bản thảo trong dự án này", Err: err}
	}

	verContent := "{}"
	var verNumber uint = 1
	if mCtx.Version != nil {
		verContent = mCtx.Version.Content
		verNumber = mCtx.Version.VersionNumber
	}

	layout, style, abstract, keywords, wordCount, headings, bodyText := extractTipTapPlainForReview(verContent)
	expectedTpl := buildExpectedTemplateSections(mCtx.Template)

	citedDocSet := make(map[uint]bool)
	for _, c := range mCtx.Citations {
		citedDocSet[c.ResearchDocumentID] = true
	}

	var citedSummary strings.Builder
	var uncitedSummary strings.Builder
	for _, ref := range mCtx.ProjectRefs {
		line := fmt.Sprintf("- [TL#%d] %s (%d, %s)\n", ref.ID, strings.TrimSpace(ref.Title), ref.PublicationYear, rsd.FormatAuthorsSummary(ref.Authors, 3))
		if citedDocSet[ref.ID] {
			citedSummary.WriteString(line)
		} else {
			uncitedSummary.WriteString(line)
		}
	}

	ragQuery := fmt.Sprintf("%s\n%s\n%s", mCtx.Paper.Title, abstract, strings.Join(headings, " "))
	ragBlock, ragSources, usedRAG := s.retrieveProjectRAGBlock(ctx, projectID, ragQuery, 6)

	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("HỒ SƠ BẢN THẢO CẦN ĐÁNH GIÁ CHUẨN BÀI BÁO KHOA HỌC:\n"))
	sb.WriteString(fmt.Sprintf("- Tên bản thảo: %s (Phiên bản hiện tại: v%d | Trạng thái: %s)\n", mCtx.Paper.Title, verNumber, mCtx.Paper.Status))
	sb.WriteString(fmt.Sprintf("- Cấu trúc mong đợi: %s\n", expectedTpl))
	sb.WriteString(fmt.Sprintf("- Định dạng đang chọn: %s | Chuẩn trích dẫn: %s | Tổng số từ: %d\n", layout, style, wordCount))
	sb.WriteString(fmt.Sprintf("- Các đề mục hiện có trong bài: %s\n", strings.Join(headings, " -> ")))
	sb.WriteString(fmt.Sprintf("- Abstract (%d từ): %s\n", len(strings.Fields(abstract)), emptyFallback(abstract, "(Chưa viết Abstract)")))
	sb.WriteString(fmt.Sprintf("- Từ khóa (Keywords): %s\n", emptyFallback(keywords, "(Chưa nhập Keywords)")))
	sb.WriteString(fmt.Sprintf("- Tài liệu ĐÃ TRÍCH DẪN trong bản thảo (%d lượt):\n%s", len(mCtx.Citations), emptyFallback(citedSummary.String(), "(Chưa chèn trích dẫn nào)\n")))
	sb.WriteString(fmt.Sprintf("- Tài liệu trong dự án CHƯA ĐƯỢC TRÍCH DẪN:\n%s", emptyFallback(uncitedSummary.String(), "(Không còn bài chưa trích dẫn)\n")))
	sb.WriteString("\nNỘI DUNG BẢN THẢO CHI TIẾT:\n" + emptyFallback(bodyText, "(Bản thảo hiện đang trống nội dung)"))
	sb.WriteString("\n\n" + ragBlock)

	return sb.String(), ragSources, usedRAG, nil
}

func emptyFallback(val string, fallback string) string {
	if strings.TrimSpace(val) == "" {
		return fallback
	}
	return val
}

func resolveMode(rawMode string, paperID *uint, docID *uint, hasSnapshot bool, hasProject bool, msg string) string {
	upper := strings.ToUpper(strings.TrimSpace(rawMode))
	switch upper {
	case aimodel.ModePaperSummary, aimodel.ModeClaimCritique, aimodel.ModeProjectRAG, aimodel.ModeManuscriptReview, aimodel.ModeTaskAdvisor:
		return upper
	}
	if docID != nil && *docID > 0 || hasSnapshot {
		return aimodel.ModePaperSummary
	}
	if paperID != nil && *paperID > 0 && hasProject {
		lower := strings.ToLower(msg)
		if strings.Contains(lower, "đạt chuẩn") || strings.Contains(lower, "đánh giá bản thảo") || strings.Contains(lower, "chấm bài") {
			return aimodel.ModeManuscriptReview
		}
	}
	if looksLikeTaskQuestion(msg) {
		return aimodel.ModeTaskAdvisor
	}
	if hasProject {
		return aimodel.ModeProjectRAG
	}
	return aimodel.ModeAuto
}

func looksLikeTaskQuestion(msg string) bool {
	lower := strings.ToLower(msg)
	keywords := []string{"nhiệm vụ", "công việc", "deadline", "hạn chót", "trễ hạn", "quá hạn", "kanban", "việc gấp", "subtask", "task"}
	for _, kw := range keywords {
		if strings.Contains(lower, kw) {
			return true
		}
	}
	return false
}

func buildTurnPrompt(mode string, proj *projectmodel.ProjectResponse, userQuestion string, contextBlocks []string) string {
	var sb strings.Builder
	if proj != nil {
		sb.WriteString(fmt.Sprintf("NGỮ CẢNH HIỆN TẠI: Dự án [%s] %s (Lĩnh vực: %s)\n\n", proj.Code, proj.Name, proj.Category))
	} else {
		sb.WriteString("NGỮ CẢNH HIỆN TẠI: Không gian tổng quan OpenResearch (Chatbot Trang chính)\n\n")
	}

	switch mode {
	case aimodel.ModePaperSummary:
		sb.WriteString("NHIỆM VỤ: Tóm tắt sâu sắc bài báo khoa học dưới đây theo 4 phần rõ ràng: (1) Vấn đề & Mục tiêu, (2) Phương pháp tiếp cận, (3) Kết quả & Đóng góp cốt lõi, (4) Hạn chế & Gợi ý khai thác. Cuối bài ghi rõ nguồn dựa trên Toàn văn PDF hay Abstract.\n\n")
	case aimodel.ModeClaimCritique:
		sb.WriteString("NHIỆM VỤ: Đánh giá và phản biện nhận định của người dùng. Trước hết đối chiếu với các tài liệu RAG trong dự án (nếu có bài ủng hộ/trái chiều hãy ghi rõ [TL#id]); nếu kho tài liệu dự án chưa có bằng chứng trực tiếp, hãy nêu rõ giới hạn đó rồi tiếp tục phản biện dựa trên kiến thức khoa học nền tảng (có dán nhãn nguồn).\n\n")
	case aimodel.ModeManuscriptReview:
		sb.WriteString("NHIỆM VỤ: Đánh giá bản thảo hiện tại theo tiêu chuẩn bài báo khoa học. Hãy nhận xét đủ 4 tiêu chí: (1) Mức độ đạt chuẩn bố cục & đề mục so với mẫu/chuẩn khoa học, (2) Chất lượng Abstract (chuẩn 150-250 từ) & Keywords, (3) Độ phủ trích dẫn & gợi ý cụ thể bài báo [TL#id] trong dự án nên bổ sung vào mục nào, (4) Điểm cần cải thiện chi tiết về lập luận và văn phong khoa học.\n\n")
	case aimodel.ModeTaskAdvisor:
		sb.WriteString("NHIỆM VỤ: Dựa CHÍNH XÁC trên danh sách công việc hợp lệ của người dùng (không tự bịa thêm việc hoặc vượt quyền) và tài liệu RAG dự án nếu có, hãy phân tích công việc nào ĐANG GẤP / QUÁ HẠN / SẮP ĐẾN HẠN cần ưu tiên, tiến độ việc nhỏ và gợi ý tài liệu [TL#id] hoặc từ khóa tìm kiếm phù hợp.\n\n")
	case aimodel.ModeProjectRAG:
		sb.WriteString("NHIỆM VỤ: Ưu tiên trả lời dựa trên kho tài liệu tham khảo của dự án hiện tại (luôn ghi nguồn [TL#id] nếu lấy từ tài liệu). Nếu câu hỏi thuộc kiến thức khoa học nền hoặc câu hỏi phổ thông nằm ngoài kho tài liệu dự án (không phải hỏi dò dữ liệu riêng/công việc/thành viên), hãy trả lời đầy đủ bằng kiến thức tổng quát và BẮT BUỘC mở đầu bằng nhãn phân tách nguồn.\n\n")
	default:
		sb.WriteString("NHIỆM VỤ: Nếu người dùng hỏi về công việc hoặc tài liệu của họ, hãy bám sát dữ liệu hợp lệ được cung cấp. Nếu người dùng hỏi kiến thức học thuật tổng quát hoặc câu hỏi phổ thông bên ngoài, hãy trả lời tự nhiên, chính xác theo kiến thức nền có dán nhãn nguồn minh bạch.\n\n")
	}

	for _, blk := range contextBlocks {
		if strings.TrimSpace(blk) != "" {
			sb.WriteString(blk)
			sb.WriteString("\n\n")
		}
	}

	sb.WriteString("CÂU HỎI / YÊU CẦU CỦA NGƯỜI DÙNG:\n" + userQuestion)
	return sb.String()
}

func deriveSessionTitle(msg string, proj *projectmodel.ProjectResponse) string {
	clean := strings.Join(strings.Fields(strings.TrimSpace(msg)), " ")
	runes := []rune(clean)
	if len(runes) > 65 {
		clean = string(runes[:65]) + "..."
	}
	if clean == "" && proj != nil {
		return "Thảo luận " + proj.Code
	}
	return clean
}

func containsUint(slice []uint, target uint) bool {
	for _, v := range slice {
		if v == target {
			return true
		}
	}
	return false
}

func appendSourcesUnique(existing []aimodel.ChatSourceRef, incoming []aimodel.ChatSourceRef) []aimodel.ChatSourceRef {
	seen := make(map[uint]bool, len(existing))
	for _, s := range existing {
		if s.ResearchDocumentID > 0 {
			seen[s.ResearchDocumentID] = true
		}
	}
	for _, s := range incoming {
		if s.ResearchDocumentID > 0 && seen[s.ResearchDocumentID] {
			continue
		}
		if s.ResearchDocumentID > 0 {
			seen[s.ResearchDocumentID] = true
		}
		existing = append(existing, s)
	}
	sort.SliceStable(existing, func(i, j int) bool {
		return existing[i].Score > existing[j].Score
	})
	if len(existing) > 8 {
		existing = existing[:8]
	}
	return existing
}
