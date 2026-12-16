package paper

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	papermodel "openresearch-backend/models/paper"
	projectmodel "openresearch-backend/models/project"
	rsd "openresearch-backend/models/rsdocument"
	paperrepo "openresearch-backend/repo/paper"
	projectrepo "openresearch-backend/repo/project"
	rsdrepo "openresearch-backend/repo/rsdocument"

	"gorm.io/gorm"
)

type ServiceError struct {
	StatusCode int
	Message    string
	Err        error
}

func (e *ServiceError) Error() string {
	if e.Err != nil {
		return e.Message + ": " + e.Err.Error()
	}
	return e.Message
}

type Service interface {
	StartIntegrityCheck(ctx context.Context, userID, projectID, paperID uint, req papermodel.StartIntegrityCheckRequest) (*papermodel.IntegrityCheckResponse, bool, *ServiceError)
	ListIntegrityChecks(ctx context.Context, userID, projectID, paperID, versionID uint) ([]papermodel.IntegrityCheckResponse, *ServiceError)
	GetIntegrityCheck(ctx context.Context, userID, projectID, paperID, checkID uint) (*papermodel.IntegrityCheckResponse, *ServiceError)
	ListTemplates(ctx context.Context) ([]papermodel.TemplateResponse, *ServiceError)
	ListPapers(ctx context.Context, userID uint, projectID uint, includeArchived bool) ([]papermodel.PaperSummaryResponse, *ServiceError)
	CreatePaper(ctx context.Context, userID uint, projectID uint, req papermodel.CreatePaperRequest) (*papermodel.PaperDetailResponse, *ServiceError)
	GetPaperDetail(ctx context.Context, userID uint, projectID uint, paperID uint, versionID uint) (*papermodel.PaperDetailResponse, *ServiceError)
	UpdatePaper(ctx context.Context, userID uint, projectID uint, paperID uint, req papermodel.UpdatePaperRequest) (*papermodel.PaperSummaryResponse, *ServiceError)
	DeletePaper(ctx context.Context, userID uint, projectID uint, paperID uint) *ServiceError
	SaveVersionContent(ctx context.Context, userID uint, projectID uint, paperID uint, versionID uint, req papermodel.SaveVersionContentRequest) (*papermodel.VersionDetailResponse, *ServiceError)
	CreateVersionSnapshot(ctx context.Context, userID uint, projectID uint, paperID uint, req papermodel.CreateVersionSnapshotRequest) (*papermodel.PaperDetailResponse, *ServiceError)
	GetVersionDetail(ctx context.Context, userID uint, projectID uint, paperID uint, versionID uint) (*papermodel.VersionDetailResponse, *ServiceError)
	GetPaperHistory(ctx context.Context, userID uint, projectID uint, paperID uint) ([]papermodel.VersionEditHistoryResponse, *ServiceError)
	ExportPaperLaTeX(ctx context.Context, userID uint, projectID uint, paperID uint, versionID uint, layoutOverride string, citationStyleOverride string) (*papermodel.LaTeXExportResult, *ServiceError)
	TouchPaperPresence(ctx context.Context, userID uint, projectID uint, paperID uint, versionID uint, action string) ([]papermodel.PaperPresencePeer, *ServiceError)
}

type service struct {
	paperRepo   paperrepo.Repository
	projectRepo projectrepo.Repository
	rsdRepo     rsdrepo.Repository
}

func NewService(paperRepo paperrepo.Repository, projectRepo projectrepo.Repository, rsdRepo rsdrepo.Repository) Service {
	return &service{
		paperRepo:   paperRepo,
		projectRepo: projectRepo,
		rsdRepo:     rsdRepo,
	}
}

func (s *service) requireProjectMembership(ctx context.Context, projectID uint, userID uint) (*projectmodel.ProjectResponse, *ServiceError) {
	proj, err := s.projectRepo.FindByIDForUser(ctx, projectID, userID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy dự án nghiên cứu"}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể kiểm tra thông tin dự án", Err: err}
	}

	isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, userID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể xác minh quyền thành viên dự án", Err: err}
	}
	if !isMember {
		return nil, &ServiceError{StatusCode: http.StatusForbidden, Message: "Bạn không có quyền truy cập bản thảo của dự án này"}
	}

	return proj, nil
}

func requireProjectActive(proj *projectmodel.ProjectResponse) *ServiceError {
	if !strings.EqualFold(strings.TrimSpace(proj.Status), projectmodel.StatusActive) {
		return &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Dự án không ở trạng thái Đang tiến hành (ACTIVE), bản thảo đang ở chế độ Chỉ xem",
		}
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cấu trúc ánh xạ node & mark của cây TipTap ProseMirror JSON
// - Cách hoạt động : Lưu giữ nguyên vẹn type, text, attrs, danh sách marks
//                    (bold, italic, underline, highlight, subscript, superscript, link)
//                    và các node con khi chuẩn hóa JSON trước lúc ghi MySQL
// - Lưu ý          : Thiếu trường Marks sẽ làm mất toàn bộ định dạng chữ sau khi tải lại trang
// --------------------------------------------------------------------------
type tipTapMark struct {
	Type  string                 `json:"type"`
	Attrs map[string]interface{} `json:"attrs,omitempty"`
}

type tipTapDocNode struct {
	Type    string                 `json:"type"`
	Text    string                 `json:"text,omitempty"`
	Attrs   map[string]interface{} `json:"attrs,omitempty"`
	Marks   []tipTapMark           `json:"marks,omitempty"`
	Content []tipTapDocNode        `json:"content,omitempty"`
}

type paperContentPayload struct {
	SchemaVersion int                    `json:"schema_version"`
	Layout        string                 `json:"layout"`
	CitationStyle string                 `json:"citation_style"`
	Metadata      map[string]interface{} `json:"metadata"`
	Doc           tipTapDocNode          `json:"doc"`
	WordCount     int                    `json:"word_count"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Khởi tạo JSON TipTap chuẩn cho bản thảo mới từ template_config (hoặc tự do)
//   - Cách hoạt động : Đọc mảng sections từ template_config để dựng sẵn các thẻ heading H2
//     kèm đoạn văn hướng dẫn ban đầu cho nghiên cứu sinh
//   - Lưu ý          : Nếu template == nil (Soạn thảo tự do), tạo khung 1 mục khởi đầu gọn nhẹ
//
// --------------------------------------------------------------------------
func buildInitialContentJSON(title string, authorsText string, citationStyleOverride string, tpl *papermodel.Template) string {
	type tplSection struct {
		Title       string `json:"title"`
		Placeholder string `json:"placeholder"`
	}
	type tplCfg struct {
		Layout        string       `json:"layout"`
		CitationStyle string       `json:"citation_style"`
		Tagline       string       `json:"tagline"`
		Sections      []tplSection `json:"sections"`
	}

	layout := "single-column"
	citationStyle := "IEEE"
	tagline := "Bản thảo khoa học • OpenResearch"
	sections := []tplSection{
		{Title: "1. Giới thiệu", Placeholder: "Bắt đầu nhập nội dung nghiên cứu của bạn tại đây..."},
	}

	if tpl != nil && strings.TrimSpace(tpl.TemplateConfig) != "" {
		var parsed tplCfg
		if err := json.Unmarshal([]byte(tpl.TemplateConfig), &parsed); err == nil {
			if parsed.Layout == "two-column" || parsed.Layout == "single-column" {
				layout = parsed.Layout
			}
			if strings.EqualFold(parsed.CitationStyle, "APA") {
				citationStyle = "APA"
			}
			if strings.TrimSpace(parsed.Tagline) != "" {
				tagline = parsed.Tagline
			}
			if len(parsed.Sections) > 0 {
				sections = parsed.Sections
			}
		}
	}

	if strings.EqualFold(strings.TrimSpace(citationStyleOverride), "APA") {
		citationStyle = "APA"
	} else if strings.EqualFold(strings.TrimSpace(citationStyleOverride), "IEEE") {
		citationStyle = "IEEE"
	}

	docNodes := make([]tipTapDocNode, 0, len(sections)*2)
	for _, sec := range sections {
		docNodes = append(docNodes, tipTapDocNode{
			Type:  "heading",
			Attrs: map[string]interface{}{"level": 2},
			Content: []tipTapDocNode{
				{Type: "text", Text: sec.Title},
			},
		})
		hint := strings.TrimSpace(sec.Placeholder)
		if hint == "" {
			hint = "Nhập nội dung phần này..."
		}
		docNodes = append(docNodes, tipTapDocNode{
			Type: "paragraph",
			Content: []tipTapDocNode{
				{Type: "text", Text: hint},
			},
		})
	}

	cleanAuthors := strings.TrimSpace(authorsText)
	if cleanAuthors == "" {
		cleanAuthors = "Nhóm nghiên cứu OpenResearch"
	}

	initialWords := 0
	for _, node := range docNodes {
		initialWords += len(strings.Fields(collectPlainText(node)))
	}

	payload := paperContentPayload{
		SchemaVersion: 2,
		Layout:        layout,
		CitationStyle: citationStyle,
		Metadata: map[string]interface{}{
			"tagline":           tagline,
			"authors_text":      cleanAuthors,
			"affiliations_text": "Trường Đại học Công nghệ Sài Gòn (STU)",
			"abstract":          "",
			"keywords":          "",
		},
		Doc: tipTapDocNode{
			Type:    "doc",
			Content: docNodes,
		},
		WordCount: initialWords,
	}
	b, _ := json.Marshal(payload)
	return string(b)
}

func collectPlainText(node tipTapDocNode) string {
	if node.Type == "text" {
		return node.Text
	}
	var sb strings.Builder
	for _, child := range node.Content {
		part := collectPlainText(child)
		if part != "" {
			if sb.Len() > 0 {
				sb.WriteString(" ")
			}
			sb.WriteString(part)
		}
	}
	return strings.TrimSpace(sb.String())
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Phân tích cây TipTap ProseMirror JSON để trích xuất version_citation & đếm từ
//   - Cách hoạt động : Duyệt theo thứ tự xuất hiện từ đầu đến cuối tài liệu; ghi nhớ heading
//     gần nhất làm Location (VD: "1. Giới thiệu"); mỗi node type="citation"
//     lấy attrs.docId để tạo bản ghi version_citation gắn đúng vị trí
//   - Lưu ý          : Tính chính xác word_count (gộp abstract + nội dung văn bản)
//
// --------------------------------------------------------------------------
func parseAndNormalizeContentJSON(raw json.RawMessage) (string, []papermodel.VersionCitation, int, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || !json.Valid([]byte(trimmed)) {
		return "", nil, 0, errors.New("nội dung bản thảo JSON không hợp lệ")
	}

	var parsed paperContentPayload
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return "", nil, 0, errors.New("không thể phân tích cấu trúc nội dung TipTap")
	}

	if parsed.SchemaVersion == 0 {
		parsed.SchemaVersion = 2
	}
	if parsed.Layout != "two-column" {
		parsed.Layout = "single-column"
	}
	if strings.EqualFold(parsed.CitationStyle, "APA") {
		parsed.CitationStyle = "APA"
	} else {
		parsed.CitationStyle = "IEEE"
	}
	if parsed.Metadata == nil {
		parsed.Metadata = map[string]interface{}{}
	}
	if parsed.Doc.Type == "" {
		parsed.Doc.Type = "doc"
	}
	// Bảo vệ tuyệt đối: tháo bỏ node đề xuất AI tạm thời nếu vô tình còn sót trong JSON gửi lên server
	parsed.Doc = unwrapTemporarySuggestionNodes(parsed.Doc)
	// Bảo vệ XSS: chỉ giữ lại các URL link/image dùng http:// hoặc https:// hợp lệ
	parsed.Doc = sanitizeDocNodeLinks(parsed.Doc)

	currentLocation := "Đầu bản thảo"
	wordCount := 0
	if abs, ok := parsed.Metadata["abstract"].(string); ok {
		wordCount += len(strings.Fields(abs))
	}

	var citations []papermodel.VersionCitation
	citationOrderMap := make(map[uint]int)
	nextOrder := 1

	var walk func(node tipTapDocNode)
	walk = func(node tipTapDocNode) {
		switch node.Type {
		case "heading":
			if headingText := collectPlainText(node); headingText != "" {
				if len([]rune(headingText)) > 240 {
					headingText = string([]rune(headingText)[:240])
				}
				currentLocation = headingText
			}
			// Tiếp tục duyệt node.Content để không bỏ sót trích dẫn đặt trong tiêu đề (H1/H2/H3) và tự đếm từ ở node con
		case "text":
			wordCount += len(strings.Fields(node.Text))
			return
		case "citation":
			if node.Attrs != nil {
				var docID uint
				switch v := node.Attrs["docId"].(type) {
				case float64:
					if v > 0 {
						docID = uint(v)
					}
				case string:
					var tmp uint
					_, _ = fmt.Sscanf(strings.TrimSpace(v), "%d", &tmp)
					docID = tmp
				}
				if docID > 0 {
					if _, exists := citationOrderMap[docID]; !exists {
						citationOrderMap[docID] = nextOrder
						nextOrder++
					}
					orderNum := citationOrderMap[docID]
					citations = append(citations, papermodel.VersionCitation{
						ResearchDocumentID: docID,
						CitationKey:        fmt.Sprintf("ref-%d-#%d", docID, orderNum),
						Location:           currentLocation,
					})
				}
			}
			return
		}
		for _, child := range node.Content {
			walk(child)
		}
	}
	walk(parsed.Doc)

	parsed.WordCount = wordCount
	outBytes, err := json.Marshal(parsed)
	if err != nil {
		return "", nil, 0, err
	}
	return string(outBytes), citations, wordCount, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tẩy sạch node aiSuggestion tạm thời (chưa bấm ✓/✕) trước khi ghi MySQL
// - Cách hoạt động : Giải mã attrs.originalNodesJSON để khôi phục nguyên văn đoạn gốc
//                    (hoặc rơi về text gốc) nhằm bảo đảm version.content luôn sạch chuẩn
// - Lưu ý          : Chống rò rỉ khung bôi vàng sang AI Review, xuất PDF và xuất LaTeX
// --------------------------------------------------------------------------
func unwrapTemporarySuggestionNodes(root tipTapDocNode) tipTapDocNode {
	var clean func(n tipTapDocNode) tipTapDocNode
	clean = func(n tipTapDocNode) tipTapDocNode {
		if len(n.Content) == 0 {
			return n
		}
		out := make([]tipTapDocNode, 0, len(n.Content))
		for _, child := range n.Content {
			if child.Type == "aiSuggestion" {
				out = append(out, restoreOriginalNodesFromSuggestionAttr(child)...)
				continue
			}
			// Nếu paragraph chỉ bọc 1 aiSuggestion cấp block -> khôi phục toàn bộ block gốc
			if child.Type == "paragraph" && len(child.Content) == 1 && child.Content[0].Type == "aiSuggestion" {
				sug := child.Content[0]
				if fullBlocks, ok := sug.Attrs["replacedFullBlocks"].(bool); ok && fullBlocks {
					restored := restoreOriginalNodesFromSuggestionAttr(sug)
					if len(restored) > 0 && restored[0].Type == "paragraph" {
						out = append(out, restored...)
						continue
					}
				}
			}
			out = append(out, clean(child))
		}
		n.Content = out
		return n
	}
	return clean(root)
}

func restoreOriginalNodesFromSuggestionAttr(sug tipTapDocNode) []tipTapDocNode {
	if sug.Attrs != nil {
		if rawOrig, ok := sug.Attrs["originalNodesJSON"].(string); ok && strings.TrimSpace(rawOrig) != "" {
			var restored []tipTapDocNode
			if err := json.Unmarshal([]byte(rawOrig), &restored); err == nil && len(restored) > 0 {
				return restored
			}
		}
		if origText, ok := sug.Attrs["originalText"].(string); ok && strings.TrimSpace(origText) != "" {
			return []tipTapDocNode{{Type: "text", Text: origText}}
		}
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Làm sạch liên kết & nguồn ảnh trong cây TipTap JSON (chống XSS)
// - Cách hoạt động : Duyệt toàn bộ node; gỡ bỏ mark "link" có href không phải
//                    http(s) và xóa image src nguy hiểm (javascript:, data:, vbscript:).
// - Lưu ý          : Giữ nguyên toàn bộ marks/attrs định dạng khác (Rule 10).
// --------------------------------------------------------------------------
func sanitizeDocNodeLinks(root tipTapDocNode) tipTapDocNode {
	var cleanNode func(n tipTapDocNode) tipTapDocNode
	cleanNode = func(n tipTapDocNode) tipTapDocNode {
		if len(n.Marks) > 0 {
			safeMarks := make([]tipTapMark, 0, len(n.Marks))
			for _, m := range n.Marks {
				if m.Type == "link" {
					href := ""
					if m.Attrs != nil {
						if rawHref, ok := m.Attrs["href"].(string); ok {
							href = rsd.SanitizeWebURL(rawHref)
						}
					}
					if href == "" {
						continue
					}
					m.Attrs["href"] = href
				}
				safeMarks = append(safeMarks, m)
			}
			n.Marks = safeMarks
		}

		if n.Type == "image" && n.Attrs != nil {
			if rawSrc, ok := n.Attrs["src"].(string); ok {
				if safeSrc := rsd.SanitizeWebURL(rawSrc); safeSrc != "" {
					n.Attrs["src"] = safeSrc
				} else {
					delete(n.Attrs, "src")
				}
			}
		}

		if len(n.Content) > 0 {
			nextContent := make([]tipTapDocNode, 0, len(n.Content))
			for _, child := range n.Content {
				nextContent = append(nextContent, cleanNode(child))
			}
			n.Content = nextContent
		}
		return n
	}
	return cleanNode(root)
}

func (s *service) ListTemplates(ctx context.Context) ([]papermodel.TemplateResponse, *ServiceError) {
	_ = s.paperRepo.SeedDefaultsIfEmpty(ctx)
	templates, err := s.paperRepo.FindAllTemplates(ctx)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải kho mẫu bài báo khoa học", Err: err}
	}
	return templates, nil
}

func (s *service) ListPapers(ctx context.Context, userID uint, projectID uint, includeArchived bool) ([]papermodel.PaperSummaryResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}

	papers, err := s.paperRepo.ListByProject(ctx, projectID, includeArchived)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải danh sách bản thảo của dự án", Err: err}
	}
	for i := range papers {
		papers[i].CanDelete = proj.IsOwner || papers[i].CreatedBy == userID
	}
	return papers, nil
}

func (s *service) CreatePaper(ctx context.Context, userID uint, projectID uint, req papermodel.CreatePaperRequest) (*papermodel.PaperDetailResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	title := strings.TrimSpace(req.Title)
	if len([]rune(title)) < 3 || len([]rune(title)) > 500 {
		return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Tiêu đề bản thảo phải từ 3 đến 500 ký tự"}
	}

	var tpl *papermodel.Template
	var templateIDPtr *uint
	if req.TemplateID != nil && *req.TemplateID > 0 {
		foundTpl, err := s.paperRepo.FindTemplateByID(ctx, *req.TemplateID)
		if err != nil {
			if errors.Is(err, paperrepo.ErrTemplateNotFound) {
				return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: err.Error()}
			}
			return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể kiểm tra mẫu bố cục đã chọn", Err: err}
		}
		tpl = foundTpl
		tid := foundTpl.ID
		templateIDPtr = &tid
	}

	authorsText := strings.TrimSpace(req.AuthorsText)
	if authorsText == "" {
		if members, err := s.projectRepo.ListMembers(ctx, projectID); err == nil && len(members) > 0 {
			names := make([]string, 0, len(members))
			for _, m := range members {
				if m.UserName != "" {
					names = append(names, m.UserName)
				}
			}
			if len(names) > 0 {
				authorsText = strings.Join(names, ", ")
			}
		}
	}

	initialContent := buildInitialContentJSON(title, authorsText, req.CitationStyle, tpl)
	newPaper := &papermodel.Paper{
		ProjectID:  projectID,
		CreatedBy:  userID,
		Title:      title,
		Status:     papermodel.StatusDraft,
		TemplateID: templateIDPtr,
	}
	initialVer := &papermodel.Version{
		CreatedBy:     userID,
		VersionNumber: 1,
		Content:       initialContent,
	}
	tplLabel := "Soạn thảo tự do"
	if tpl != nil {
		tplLabel = tpl.TemplateName
	}
	initialHist := &papermodel.VersionEditHistory{
		EditedBy:      userID,
		ChangeSummary: fmt.Sprintf("Khởi tạo bản thảo v1 (%s)", tplLabel),
	}

	if err := s.paperRepo.CreatePaperWithInitialVersion(ctx, newPaper, initialVer, initialHist); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể khởi tạo bản thảo mới", Err: err}
	}

	return s.GetPaperDetail(ctx, userID, projectID, newPaper.ID, initialVer.ID)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tải không gian soạn thảo bản thảo kèm Mặt nạ Bảo mật Tài liệu RESTRICTED
// - Cách hoạt động :
//   1. Xác thực thành viên ACTIVE -> nạp phiên bản đang xem (tự tạo v1 nếu chưa có).
//   2. Tải danh mục tài liệu dự án ĐƯỢC PHÉP XEM (GetProjectReferencesForUser) và lọc PDF hợp lệ.
//   3. Nếu trong bản thảo có CitationNode trỏ tới tài liệu RESTRICTED của đồng tác giả:
//      vẫn giữ metadata tối thiểu kèm RestrictedMask = true (xóa trắng Abstract/FullText/FileURL)
//      để giữ nguyên thứ tự đánh số trích dẫn [1], [2] của cả nhóm mà không lộ nội dung mật.
// --------------------------------------------------------------------------
func (s *service) GetPaperDetail(ctx context.Context, userID uint, projectID uint, paperID uint, versionID uint) (*papermodel.PaperDetailResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}

	paperRow, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID)
	if err != nil {
		if errors.Is(err, paperrepo.ErrPaperNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải thông tin bản thảo", Err: err}
	}

	var activeVer *paperrepo.VersionMetaRow
	if versionID > 0 {
		activeVer, err = s.paperRepo.FindVersionByID(ctx, paperID, versionID)
	} else {
		activeVer, err = s.paperRepo.FindLatestVersionByPaper(ctx, paperID)
		if errors.Is(err, paperrepo.ErrVersionNotFound) {
			// Tương thích dữ liệu mẫu cũ có sẵn trong bảng paper nhưng chưa có bản ghi version
			var tpl *papermodel.Template
			if paperRow.TemplateID != nil && *paperRow.TemplateID > 0 {
				tpl, _ = s.paperRepo.FindTemplateByID(ctx, *paperRow.TemplateID)
			}
			fallbackContent := buildInitialContentJSON(paperRow.Title, paperRow.CreatedByName, "", tpl)
			activeVer, err = s.paperRepo.CreateInitialVersionIfMissing(ctx, paperID, paperRow.CreatedBy, fallbackContent, "Khởi tạo phiên bản v1 tự động")
		}
	}
	if err != nil {
		if errors.Is(err, paperrepo.ErrVersionNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải phiên bản bản thảo", Err: err}
	}

	versions, err := s.paperRepo.ListVersionsByPaper(ctx, paperID)
	if err != nil {
		versions = []papermodel.VersionSummaryResponse{}
	}
	citations, err := s.paperRepo.ListCitationsByVersion(ctx, activeVer.ID)
	if err != nil {
		citations = []papermodel.VersionCitationResponse{}
	}
	history, err := s.paperRepo.ListHistoryByPaper(ctx, paperID)
	if err != nil {
		history = []papermodel.VersionEditHistoryResponse{}
	}
	refs, err := s.rsdRepo.GetProjectReferencesForUser(ctx, projectID, userID, proj.OwnerID)
	if err != nil {
		refs = []rsd.ReferenceDocumentResponse{}
	} else {
		for i := range refs {
			cleanPDF := rsd.SanitizePDFURL(refs[i].Document.FileURL)
			if cleanPDF != "" && !refs[i].Document.IsOpenAccess &&
				strings.EqualFold(cleanPDF, strings.TrimSpace(refs[i].Document.DocumentURL)) {
				cleanPDF = ""
			}
			refs[i].Document.FileURL = cleanPDF
		}
	}

	// Bảo toàn chuỗi trích dẫn tối thiểu cho các CitationNode đã chèn từ trước trong bản thảo chung
	// dù tài liệu gốc đang ở trạng thái RESTRICTED đối với người xem hiện tại
	if len(citations) > 0 {
		visibleMap := make(map[uint]bool, len(refs))
		for _, r := range refs {
			visibleMap[r.ResearchDocumentID] = true
		}
		needMask := false
		citedSet := make(map[uint]bool, len(citations))
		for _, c := range citations {
			citedSet[c.ResearchDocumentID] = true
			if !visibleMap[c.ResearchDocumentID] {
				needMask = true
			}
		}
		if needMask {
			if allRefs, allErr := s.rsdRepo.GetProjectReferences(ctx, projectID); allErr == nil {
				for _, r := range allRefs {
					if citedSet[r.ResearchDocumentID] && !visibleMap[r.ResearchDocumentID] {
						masked := r
						masked.Document.Abstract = ""
						masked.Document.FullText = ""
						masked.Document.FileURL = ""
						masked.Document.OpenAccessURL = ""
						masked.Document.ProcessingError = ""
						masked.Document.AllowedUserIDs = nil
						masked.Document.CanManageVisibility = false
						masked.Document.RestrictedMask = true
						refs = append(refs, masked)
						visibleMap[r.ResearchDocumentID] = true
					}
				}
			}
		}
	}
	members, err := s.projectRepo.ListMembers(ctx, projectID)
	if err != nil {
		members = []projectmodel.ProjectMemberResponse{}
	}

	// Xác định metadata hiển thị tổng quan của bản thảo
	layout, style, wordCount := papermodel.ExtractLayoutMeta(activeVer.Content, paperRow.TemplateConfig)

	canEdit := strings.EqualFold(proj.Status, projectmodel.StatusActive) &&
		!strings.EqualFold(paperRow.Status, papermodel.StatusArchived)

	rawContent := json.RawMessage(`{}`)
	if json.Valid([]byte(activeVer.Content)) {
		rawContent = json.RawMessage(activeVer.Content)
	}

	latestVerID := activeVer.ID
	latestVerNum := activeVer.VersionNumber
	if len(versions) > 0 {
		latestVerID = versions[0].ID
		latestVerNum = versions[0].VersionNumber
	}

	return &papermodel.PaperDetailResponse{
		Paper: papermodel.PaperSummaryResponse{
			ID:                  paperRow.ID,
			ProjectID:           paperRow.ProjectID,
			CreatedBy:           paperRow.CreatedBy,
			CreatedByName:       paperRow.CreatedByName,
			Title:               strings.TrimSpace(paperRow.Title),
			Status:              paperRow.Status,
			StatusLabel:         papermodel.StatusVietnamese(paperRow.Status),
			TemplateID:          paperRow.TemplateID,
			TemplateName:        paperRow.TemplateName,
			Layout:              layout,
			CitationStyle:       style,
			LatestVersionID:     latestVerID,
			LatestVersionNumber: latestVerNum,
			WordCount:           wordCount,
			CitationsCount:      int64(len(citations)),
			CanDelete:           proj.IsOwner || paperRow.CreatedBy == userID,
			CreatedAt:           paperRow.CreatedAt.Format("2006-01-02 15:04"),
			UpdatedAt:           paperRow.UpdatedAt.Format("2006-01-02 15:04"),
		},
		ProjectCode:   proj.Code,
		ProjectName:   proj.Name,
		ProjectStatus: proj.Status,
		IsOwner:       proj.IsOwner,
		CanEdit:       canEdit,
		ActiveVersion: papermodel.VersionDetailResponse{
			ID:            activeVer.ID,
			PaperID:       activeVer.PaperID,
			VersionNumber: activeVer.VersionNumber,
			CreatedBy:     activeVer.CreatedBy,
			CreatedByName: activeVer.CreatedByName,
			Content:       rawContent,
			RevisionToken: computeVersionRevisionToken(activeVer.ID, activeVer.Content),
			CreatedAt:     activeVer.CreatedAt.Format("2006-01-02 15:04"),
		},
		Versions:          versions,
		Citations:         citations,
		History:           history,
		ProjectReferences: refs,
		ProjectMembers:    members,
	}, nil
}

func (s *service) UpdatePaper(ctx context.Context, userID uint, projectID uint, paperID uint, req papermodel.UpdatePaperRequest) (*papermodel.PaperSummaryResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	paperRow, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID)
	if err != nil {
		if errors.Is(err, paperrepo.ErrPaperNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể kiểm tra bản thảo", Err: err}
	}

	updates := make(map[string]interface{})
	if strings.TrimSpace(req.Title) != "" {
		cleanTitle := strings.TrimSpace(req.Title)
		if len([]rune(cleanTitle)) < 3 || len([]rune(cleanTitle)) > 500 {
			return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Tiêu đề bản thảo phải từ 3 đến 500 ký tự"}
		}
		updates["title"] = cleanTitle
	}
	if strings.TrimSpace(req.Status) != "" {
		nextStatus := strings.ToUpper(strings.TrimSpace(req.Status))
		if (nextStatus == papermodel.StatusArchived || strings.EqualFold(paperRow.Status, papermodel.StatusArchived)) &&
			!proj.IsOwner && paperRow.CreatedBy != userID {
			return nil, &ServiceError{StatusCode: http.StatusForbidden, Message: "Chỉ Chủ nhiệm đề tài hoặc người tạo bản thảo mới được phép đóng & ẩn / khôi phục bản thảo"}
		}
		updates["status"] = nextStatus
	}
	if req.TemplateID != nil && *req.TemplateID > 0 {
		if _, err := s.paperRepo.FindTemplateByID(ctx, *req.TemplateID); err != nil {
			return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Mẫu bố cục không hợp lệ"}
		}
		updates["template_id"] = *req.TemplateID
	}

	if len(updates) > 0 {
		if err := s.paperRepo.UpdatePaper(ctx, paperID, updates); err != nil {
			return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể cập nhật thông tin bản thảo", Err: err}
		}
	}

	papers, svcErr := s.ListPapers(ctx, userID, projectID, true)
	if svcErr != nil {
		return nil, svcErr
	}
	for _, p := range papers {
		if p.ID == paperID {
			return &p, nil
		}
	}
	return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy bản thảo sau khi cập nhật"}
}

func (s *service) DeletePaper(ctx context.Context, userID uint, projectID uint, paperID uint) *ServiceError {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return svcErr
	}

	paperRow, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID)
	if err != nil {
		if errors.Is(err, paperrepo.ErrPaperNotFound) {
			return &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tìm bản thảo", Err: err}
	}

	if !proj.IsOwner && paperRow.CreatedBy != userID {
		return &ServiceError{StatusCode: http.StatusForbidden, Message: "Chỉ Chủ nhiệm đề tài hoặc người tạo bản thảo mới có quyền đóng & ẩn bản thảo này"}
	}

	if err := s.paperRepo.UpdatePaper(ctx, paperID, map[string]interface{}{"status": papermodel.StatusArchived}); err != nil {
		return &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể đóng & ẩn bản thảo", Err: err}
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lưu nội dung bản nháp kèm Khóa Lạc quan (Optimistic Locking) chống ghi đè
// - Cách hoạt động :
//   1. Yêu cầu dự án đang ACTIVE và bản thảo chưa bị ARCHIVED.
//   2. So khớp req.BaseRevision với dấu vân tay phiên bản hiện tại trong DB: nếu có người khác
//      vừa lưu đè trước đó -> trả HTTP 409 Conflict để tác giả chọn Tách mốc mới hoặc Tải lại.
//   3. Chạy parseAndNormalizeContentJSON() để tẩy aiSuggestion tạm chưa duyệt, làm sạch URL
//      chống XSS và trích xuất lại danh sách CitationNode đồng bộ xuống bảng version_citation.
//   4. Cập nhật nội dung + lịch sử sửa (tự gộp log auto-save cùng tác giả trong 15 phút).
// --------------------------------------------------------------------------
func (s *service) SaveVersionContent(ctx context.Context, userID uint, projectID uint, paperID uint, versionID uint, req papermodel.SaveVersionContentRequest) (*papermodel.VersionDetailResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	paperRow, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID)
	if err != nil {
		if errors.Is(err, paperrepo.ErrPaperNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể kiểm tra bản thảo", Err: err}
	}
	if strings.EqualFold(paperRow.Status, papermodel.StatusArchived) {
		return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Bản thảo hiện đang ở trạng thái Đã ẩn, vui lòng khôi phục trước khi chỉnh sửa"}
	}

	// Bảo vệ đồng thời (Optimistic Locking): từ chối ghi đè âm thầm nếu phiên bản vừa được người khác cập nhật
	if baseRev := strings.TrimSpace(req.BaseRevision); baseRev != "" {
		existingVer, findErr := s.paperRepo.FindVersionByID(ctx, paperID, versionID)
		if findErr != nil {
			if errors.Is(findErr, paperrepo.ErrVersionNotFound) {
				return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: findErr.Error()}
			}
			return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể kiểm tra trạng thái phiên bản hiện tại", Err: findErr}
		}
		if existingVer != nil && baseRev != computeVersionRevisionToken(existingVer.ID, existingVer.Content) {
			return nil, &ServiceError{
				StatusCode: http.StatusConflict,
				Message:    "Phiên bản này vừa được thành viên khác cập nhật. Vui lòng chọn Lưu tách thành mốc phiên bản mới hoặc Tải lại nội dung mới nhất.",
			}
		}
	}

	normalizedJSON, citations, _, err := parseAndNormalizeContentJSON(req.Content)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: err.Error()}
	}

	if err := s.paperRepo.SaveVersionAndSyncCitations(
		ctx,
		projectID,
		paperID,
		versionID,
		userID,
		normalizedJSON,
		citations,
		req.ChangeSummary,
		req.IsAutoSave,
	); err != nil {
		if errors.Is(err, paperrepo.ErrVersionNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		if errors.Is(err, paperrepo.ErrHistoricalVersionLocked) || errors.Is(err, paperrepo.ErrInvalidCitationRef) {
			return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể lưu nội dung phiên bản bản thảo", Err: err}
	}

	return s.GetVersionDetail(ctx, userID, projectID, paperID, versionID)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đóng gói mốc phiên bản bất biến (v2, v3...) hoặc Khôi phục mốc cũ
// - Cách hoạt động :
//   1. Các phiên bản cũ (không phải mới nhất) luôn bị đóng băng chỉ-xem giống mô hình Git.
//   2. Nếu client gửi Content mới -> kiểm tra chặt trích dẫn (strictCitations = true) và tạo mốc mới;
//      nếu khôi phục từ mốc cũ (SourceVersionID) -> nhân bản nội dung mốc đó thành mốc mới nhất
//      và tự bỏ qua các tài liệu tham khảo đã bị gỡ khỏi dự án.
// --------------------------------------------------------------------------
func (s *service) CreateVersionSnapshot(ctx context.Context, userID uint, projectID uint, paperID uint, req papermodel.CreateVersionSnapshotRequest) (*papermodel.PaperDetailResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	paperRow, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID)
	if err != nil {
		if errors.Is(err, paperrepo.ErrPaperNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tìm bản thảo", Err: err}
	}
	if strings.EqualFold(paperRow.Status, papermodel.StatusArchived) {
		return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Không thể tạo phiên bản mới cho bản thảo đang ở trạng thái Đã ẩn"}
	}

	rawToSave := req.Content
	// Chỉ bật kiểm tra chặt trích dẫn nếu nội dung được gửi trực tiếp từ client (khôi phục bản cũ sẽ tự bỏ qua ref đã gỡ)
	strictCitations := len(strings.TrimSpace(string(rawToSave))) > 0
	if !strictCitations {
		var srcVer *paperrepo.VersionMetaRow
		if req.SourceVersionID != nil && *req.SourceVersionID > 0 {
			srcVer, err = s.paperRepo.FindVersionByID(ctx, paperID, *req.SourceVersionID)
		} else {
			srcVer, err = s.paperRepo.FindLatestVersionByPaper(ctx, paperID)
		}
		if err != nil {
			return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Không tìm thấy phiên bản nguồn để nhân bản"}
		}
		rawToSave = json.RawMessage(srcVer.Content)
	}

	normalizedJSON, citations, _, err := parseAndNormalizeContentJSON(rawToSave)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: err.Error()}
	}

	created, err := s.paperRepo.CreateNewVersionSnapshot(ctx, projectID, paperID, userID, normalizedJSON, citations, req.ChangeSummary, strictCitations)
	if err != nil {
		if errors.Is(err, paperrepo.ErrInvalidCitationRef) {
			return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tạo mốc phiên bản mới", Err: err}
	}

	return s.GetPaperDetail(ctx, userID, projectID, paperID, created.ID)
}

func (s *service) GetVersionDetail(ctx context.Context, userID uint, projectID uint, paperID uint, versionID uint) (*papermodel.VersionDetailResponse, *ServiceError) {
	if _, svcErr := s.requireProjectMembership(ctx, projectID, userID); svcErr != nil {
		return nil, svcErr
	}
	if _, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID); err != nil {
		if errors.Is(err, paperrepo.ErrPaperNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể kiểm tra bản thảo", Err: err}
	}

	v, err := s.paperRepo.FindVersionByID(ctx, paperID, versionID)
	if err != nil {
		if errors.Is(err, paperrepo.ErrVersionNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải phiên bản", Err: err}
	}

	raw := json.RawMessage(`{}`)
	if json.Valid([]byte(v.Content)) {
		raw = json.RawMessage(v.Content)
	}
	return &papermodel.VersionDetailResponse{
		ID:            v.ID,
		PaperID:       v.PaperID,
		VersionNumber: v.VersionNumber,
		CreatedBy:     v.CreatedBy,
		CreatedByName: v.CreatedByName,
		Content:       raw,
		RevisionToken: computeVersionRevisionToken(v.ID, v.Content),
		CreatedAt:     v.CreatedAt.Format("2006-01-02 15:04"),
	}, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tính dấu vân tay phiên bản (Revision Token) chống ghi đè đồng thời
// - Cách hoạt động : Băm SHA-256 chuỗi "<versionID>:<content>" lấy 16 ký tự hex đầu
// - Lưu ý          : Khớp hoàn toàn mà không cần thêm cột mới trong MySQL
// --------------------------------------------------------------------------
func computeVersionRevisionToken(versionID uint, content string) string {
	sum := sha256.Sum256([]byte(fmt.Sprintf("%d:%s", versionID, strings.TrimSpace(content))))
	return hex.EncodeToString(sum[:8])
}

func (s *service) GetPaperHistory(ctx context.Context, userID uint, projectID uint, paperID uint) ([]papermodel.VersionEditHistoryResponse, *ServiceError) {
	if _, svcErr := s.requireProjectMembership(ctx, projectID, userID); svcErr != nil {
		return nil, svcErr
	}
	if _, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID); err != nil {
		if errors.Is(err, paperrepo.ErrPaperNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể kiểm tra bản thảo", Err: err}
	}
	history, err := s.paperRepo.ListHistoryByPaper(ctx, paperID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải lịch sử chỉnh sửa", Err: err}
	}
	return history, nil
}
