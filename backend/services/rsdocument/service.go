package rsdocument

import (
	"context"
	"encoding/json"
	"errors"
	rsd "openresearch-backend/models/rsdocument"
	projectrepo "openresearch-backend/repo/project"
	repo "openresearch-backend/repo/rsdocument"
	"sort"
	"strings"
	"time"
)

var (
	ErrUnauthorizedProject = errors.New("bạn không có quyền truy cập hoặc chỉnh sửa tài liệu tham khảo của dự án này")
	ErrProjectNotFound     = errors.New("không tìm thấy dự án nghiên cứu")
)

type Service interface {
	SearchDocuments(ctx context.Context, filter rsd.DocumentFilter) ([]rsd.EntitySearchResult, int64, error)
	SaveReferenceToProject(ctx context.Context, userID uint, req rsd.SaveReferenceRequest) (*rsd.ReferenceDocumentResponse, bool, error)
	GetProjectReferences(ctx context.Context, userID uint, projectID uint) ([]rsd.ReferenceDocumentResponse, error)
	RemoveReferenceFromProject(ctx context.Context, userID uint, projectID uint, docID uint) error
}

type service struct {
	repo        repo.Repository
	external    repo.ExternalAPIRepository
	projectRepo projectrepo.Repository
}

func NewService(repo repo.Repository, external repo.ExternalAPIRepository, projectRepo projectrepo.Repository) Service {
	return &service{repo: repo, external: external, projectRepo: projectRepo}
}

func (s *service) FetchFromOpenAlex(ctx context.Context, filter rsd.DocumentFilter) (*rsd.OpenAlexResponse, error) {
	return s.external.FetchFromOpenAlex(ctx, filter)
}

func convertOpenAlexResults(works []rsd.WorkItem) []rsd.EntitySearchResult {
	results := make([]rsd.EntitySearchResult, 0, len(works))
	for _, work := range works {
		authorNames := make([]string, 0, len(work.Authorships))
		for _, authorship := range work.Authorships {
			name := strings.TrimSpace(authorship.Author.DisplayName)
			if name != "" {
				authorNames = append(authorNames, name)
			}
		}
		results = append(results, rsd.EntitySearchResult{
			Title:           strings.TrimSpace(work.Title),
			Authors:         strings.Join(authorNames, ","),
			PublicationYear: uint16(work.PublicationYear),
			Venue:           strings.TrimSpace(work.PrimaryLocation.Source.DisplayName),
			DOI:             normalizeKey(work.DOI),
			CitationCount:   uint64(work.CitedByCount),
			IsOpenAccess:    work.OpenAccess.IsOA,
			OAStatus:        strings.TrimSpace(work.OpenAccess.OAStatus),
			OpenAccessURL:   strings.TrimSpace(work.OpenAccess.OaURL),
			DocumentURL:     work.DOI,
			FileURL:         work.OpenAccess.OaURL,
		})
	}
	return results

}

/*
	chuẩn hóa chuỗi DOI bằng cách loại bỏ khoảng trắng thừa, chuyển nó thành chữ thường và loại bỏ tiền tố
	"https://doi.org/" hoặc "http://doi.org/" nếu có.
	ví dụ: "  https://doi.org/10.1234/abcd  " -> "10.1234/abcd"
*/

func normalizeKey(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	value = strings.TrimPrefix(
		value,
		"https://doi.org/",
	)
	value = strings.TrimPrefix(
		value,
		"http://doi.org/",
	)
	return strings.TrimSpace(value)
}

/*
	chuẩn hóa title chuyển đổi nó thành chữ thường, loại bỏ khoảng trắng thừa và nối các từ lại với nhau bằng khoảng trắng duy nhất.
	Ví dụ : "  The   Impact of   Climate Change  " -> "the impact of climate change"
*/

func normalizeTitle(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	value = strings.Join(strings.Fields(value), " ")
	return value
}

/*
	hàm merge 2 luồng data từ cơ sở dữ liệu và từ openalex, loại bỏ các bản ghi trùng lặp dựa trên DOI và title.
*/

func mergeDocuments(
	dbDocuments []rsd.EntitySearchResult,
	externalDocuments []rsd.EntitySearchResult,
) []rsd.EntitySearchResult {
	seen := make(map[string]struct{})

	results := make([]rsd.EntitySearchResult, 0, len(dbDocuments)+len(externalDocuments))

	allDocuments := make([]rsd.EntitySearchResult, 0, len(dbDocuments)+len(externalDocuments))

	allDocuments = append(allDocuments, dbDocuments...)
	allDocuments = append(allDocuments, externalDocuments...)

	for _, doc := range allDocuments {
		key := normalizeKey(doc.DOI)
		if key == "" {
			key = "title:" + normalizeTitle(doc.Title)
		}
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		results = append(results, doc)
	}

	return results
}

func paginate(
	documents []rsd.EntitySearchResult,
	page int,
	pageSize int,
) ([]rsd.EntitySearchResult, int64) {
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 10
	}
	if pageSize > 100 {
		pageSize = 100
	}

	total := int64(len(documents))

	start := (page - 1) * pageSize
	if start >= len(documents) {
		return []rsd.EntitySearchResult{}, total
	}

	end := start + pageSize
	if end > len(documents) {
		end = len(documents)
	}

	return documents[start:end], total
}

func (s *service) SearchDocuments(ctx context.Context, filter rsd.DocumentFilter) ([]rsd.EntitySearchResult, int64, error) {
	type dbSearchResult struct {
		documents []rsd.EntitySearchResult
		err       error
	}
	type externalSearchResult struct {
		response *rsd.OpenAlexResponse
		err      error
	}

	dbResultCh := make(chan dbSearchResult, 1)
	externalResultCh := make(chan externalSearchResult, 1)

	go func() {
		documents, err := s.repo.FindByKey(ctx, filter)
		dbResultCh <- dbSearchResult{
			documents: documents,
			err:       err,
		}
	}()

	go func() {
		response, err := s.external.FetchFromOpenAlex(ctx, filter)
		externalResultCh <- externalSearchResult{
			response: response,
			err:      err,
		}
	}()

	dbResult := <-dbResultCh
	externalResult := <-externalResultCh

	if dbResult.err != nil {
		return nil, 0, dbResult.err
	}

	externalDocuments := []rsd.EntitySearchResult{}
	if externalResult.err == nil && externalResult.response != nil {
		externalDocuments = convertOpenAlexResults(externalResult.response.Results)
	}
	mergedDocuments := mergeDocuments(
		dbResult.documents,
		externalDocuments,
	)
	sortDocuments(mergedDocuments, filter)

	results, count := paginate(
		mergedDocuments,
		filter.Page,
		filter.PageSize,
	)
	return results, count, nil
}

func sortDocuments(
	documents []rsd.EntitySearchResult,
	filter rsd.DocumentFilter,
) {
	sortBy := strings.ToLower(strings.TrimSpace(filter.SortBy))
	isAscending := strings.ToLower(strings.TrimSpace(filter.Order)) == "asc"

	sort.SliceStable(documents, func(i, j int) bool {
		switch sortBy {
		case "year":
			if documents[i].PublicationYear != documents[j].PublicationYear {
				if isAscending {
					return documents[i].PublicationYear < documents[j].PublicationYear
				}
				return documents[i].PublicationYear > documents[j].PublicationYear
			}

			// Tie-break theo title, cùng chiều isAscending
			leftTitle := strings.ToLower(strings.TrimSpace(documents[i].Title))
			rightTitle := strings.ToLower(strings.TrimSpace(documents[j].Title))

			if isAscending {
				return leftTitle < rightTitle
			}
			return leftTitle > rightTitle

		case "citations":
			if documents[i].CitationCount != documents[j].CitationCount {
				if isAscending {
					return documents[i].CitationCount < documents[j].CitationCount
				}
				return documents[i].CitationCount > documents[j].CitationCount
			}

			// Tie-break theo năm, cùng chiều isAscending
			if isAscending {
				return documents[i].PublicationYear < documents[j].PublicationYear
			}
			return documents[i].PublicationYear > documents[j].PublicationYear

		case "title":
			left := strings.ToLower(strings.TrimSpace(documents[i].Title))
			right := strings.ToLower(strings.TrimSpace(documents[j].Title))

			if isAscending {
				return left < right
			}
			return left > right

		default:
			return documents[i].PublicationYear > documents[j].PublicationYear
		}
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lưu bài báo vào dự án (tái sử dụng research_document global)
// 1. Kiểm tra quyền của người dùng trong dự án
// 2. Tìm kiếm xem bài báo đã tồn tại trong bảng research_document chưa
//    (ưu tiên theo id, DOI, OpenAlexID, ArxivID, Title)
// 3. Nếu chưa có: Tạo mới bài báo trong research_document
// 4. Kiểm tra trong reference_document xem dự án đã lưu bài này chưa
// 5. Nếu chưa có trong dự án: Lưu liên kết vào reference_document
// --------------------------------------------------------------------------
func (s *service) SaveReferenceToProject(
	ctx context.Context,
	userID uint,
	req rsd.SaveReferenceRequest,
) (*rsd.ReferenceDocumentResponse, bool, error) {
	if req.ProjectID == 0 {
		return nil, false, errors.New("mã dự án (project_id) không được để trống")
	}
	if strings.TrimSpace(req.Title) == "" {
		return nil, false, errors.New("tiêu đề bài báo (title) không được để trống")
	}

	// 1. Kiểm tra quyền thành viên trong dự án
	isMember, err := s.projectRepo.CheckUserMembership(ctx, req.ProjectID, userID)
	if err != nil {
		return nil, false, err
	}
	if !isMember {
		return nil, false, ErrUnauthorizedProject
	}

	// 2. Chuẩn hóa danh sách tác giả sang chuỗi JSON hợp lệ của MySQL
	authorsJSON := "[]"
	if req.Authors != nil {
		switch a := req.Authors.(type) {
		case string:
			trimmed := strings.TrimSpace(a)
			if (strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]")) ||
				(strings.HasPrefix(trimmed, "{") && strings.HasSuffix(trimmed, "}")) {
				if json.Valid([]byte(trimmed)) {
					authorsJSON = trimmed
				} else {
					b, _ := json.Marshal([]string{trimmed})
					authorsJSON = string(b)
				}
			} else if trimmed != "" {
				parts := strings.Split(trimmed, ",")
				names := make([]string, 0, len(parts))
				for _, p := range parts {
					clean := strings.TrimSpace(p)
					if clean != "" {
						names = append(names, clean)
					}
				}
				b, _ := json.Marshal(names)
				authorsJSON = string(b)
			}
		default:
			b, err := json.Marshal(req.Authors)
			if err == nil {
				authorsJSON = string(b)
			}
		}
	}

	// Chuẩn hóa các trường alias
	pubYear := req.PublicationYear
	if pubYear == 0 && req.Year > 0 {
		pubYear = req.Year
	}

	isOpenAccess := false
	if req.IsOpenAccess != nil {
		isOpenAccess = *req.IsOpenAccess
	} else if req.OpenAccess != nil {
		isOpenAccess = *req.OpenAccess
	}

	fileURL := strings.TrimSpace(req.FileURL)
	if fileURL == "" && req.PdfURL != "" {
		fileURL = strings.TrimSpace(req.PdfURL)
	}

	docURL := strings.TrimSpace(req.DocumentURL)
	if docURL == "" && req.DOI != "" {
		docURL = req.DOI
	}

	openAlexID := strings.TrimSpace(req.OpenAlexID)
	if openAlexID == "" && strings.Contains(docURL, "openalex.org") {
		openAlexID = docURL
	}

	source := strings.TrimSpace(req.Source)
	if source == "" {
		source = "openalex"
	}

	// 3. Tìm kiếm bài báo trong research_document toàn cục
	var doc *rsd.Entity
	if req.ResearchDocumentID > 0 {
		doc, err = s.repo.FindDocumentByID(ctx, req.ResearchDocumentID)
		if err != nil {
			return nil, false, err
		}
	}
	if doc == nil {
		doc, err = s.repo.FindExistingDocument(ctx, openAlexID, req.DOI, req.ArxivID, req.Title)
		if err != nil {
			return nil, false, err
		}
	}

	// 4. Nếu chưa tồn tại trong research_document, tạo mới
	if doc == nil {
		now := time.Now()
		var addedByPtr *uint
		if userID > 0 {
			uid := userID
			addedByPtr = &uid
		}
		openAccessURL := strings.TrimSpace(req.OpenAccessURL)
		if openAccessURL == "" && isOpenAccess {
			openAccessURL = fileURL
		}

		doc = &rsd.Entity{
			AddedBy:           addedByPtr,
			Source:            source,
			OpenAlexID:        openAlexID,
			SemanticScholarID: strings.TrimSpace(req.SemanticScholarID),
			ArxivID:           strings.TrimSpace(req.ArxivID),
			DOI:               normalizeKey(req.DOI),
			Title:             strings.TrimSpace(req.Title),
			Authors:           authorsJSON,
			Abstract:          strings.TrimSpace(req.Abstract),
			PublicationYear:   pubYear,
			Venue:             strings.TrimSpace(req.Venue),
			CitationCount:     req.CitationCount,
			IsOpenAccess:      isOpenAccess,
			OAStatus:          strings.TrimSpace(req.OAStatus),
			OpenAccessURL:     openAccessURL,
			DocumentURL:       docURL,
			FileURL:           fileURL,
			ProcessingStatus:  rsd.ProcessingStatusCompleted,
			CreatedAt:         now,
			UpdatedAt:         now,
		}
		if err := s.repo.CreateDocument(ctx, doc); err != nil {
			return nil, false, err
		}
	}

	// 5. Kiểm tra bài báo đã được liên kết với dự án trong reference_document chưa
	ref, alreadyExists, err := s.repo.CheckReferenceExists(ctx, req.ProjectID, doc.ID)
	if err != nil {
		return nil, false, err
	}
	if alreadyExists && ref != nil {
		return &rsd.ReferenceDocumentResponse{
			ReferenceID:        ref.ID,
			ProjectID:          ref.ProjectID,
			ResearchDocumentID: ref.ResearchDocumentID,
			AddedAt:            ref.AddedAt,
			Document:           *doc,
		}, true, nil
	}

	// 6. Tạo mới bản ghi tham khảo trong reference_document
	newRef, err := s.repo.AddReference(ctx, req.ProjectID, doc.ID)
	if err != nil {
		return nil, false, err
	}

	return &rsd.ReferenceDocumentResponse{
		ReferenceID:        newRef.ID,
		ProjectID:          newRef.ProjectID,
		ResearchDocumentID: newRef.ResearchDocumentID,
		AddedAt:            newRef.AddedAt,
		Document:           *doc,
	}, false, nil
}

func (s *service) GetProjectReferences(ctx context.Context, userID uint, projectID uint) ([]rsd.ReferenceDocumentResponse, error) {
	isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, userID)
	if err != nil {
		return nil, err
	}
	if !isMember {
		return nil, ErrUnauthorizedProject
	}
	return s.repo.GetProjectReferences(ctx, projectID)
}

func (s *service) RemoveReferenceFromProject(ctx context.Context, userID uint, projectID uint, docID uint) error {
	isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, userID)
	if err != nil {
		return err
	}
	if !isMember {
		return ErrUnauthorizedProject
	}
	return s.repo.RemoveReference(ctx, projectID, docID)
}

