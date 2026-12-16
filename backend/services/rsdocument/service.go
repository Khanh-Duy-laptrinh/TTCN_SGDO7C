package rsdocument

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log"
	"openresearch-backend/configs"
	projectmodel "openresearch-backend/models/project"
	rsd "openresearch-backend/models/rsdocument"
	airepo "openresearch-backend/repo/ai"
	projectrepo "openresearch-backend/repo/project"
	repo "openresearch-backend/repo/rsdocument"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"gorm.io/gorm"
)

var (
	ErrUnauthorizedProject     = errors.New("bạn không có quyền truy cập hoặc chỉnh sửa tài liệu tham khảo của dự án này")
	ErrProjectNotFound         = errors.New("không tìm thấy dự án nghiên cứu")
	ErrProjectNotActive        = errors.New("chỉ có thể thêm, gỡ hoặc phân quyền tài liệu tham khảo khi dự án đang ở trạng thái Đang tiến hành (ACTIVE)")
	ErrDocumentNotFound        = errors.New("không tìm thấy tài liệu khoa học trong hệ thống")
	ErrUnauthorizedPDFFile     = errors.New("bạn không có quyền truy cập tệp PDF nội bộ này")
	ErrUnauthorizedDocument    = errors.New("Bạn không có quyền xem tài liệu riêng tư này")
	ErrInvalidVisibilityScope  = errors.New("phạm vi phân quyền hiển thị không hợp lệ (chỉ chấp nhận PUBLIC, PROJECT hoặc RESTRICTED)")
	ErrVisibilityOnlyForUpload = errors.New("chỉ tài liệu PDF tải lên từ máy mới hỗ trợ tùy chỉnh phân quyền hiển thị")
	ErrCannotManageVisibility  = errors.New("chỉ người tải tài liệu lên hoặc Chủ nhiệm chính dự án mới được đổi phân quyền xem")
	ErrSharedPublicDocLocked   = errors.New("tài liệu công khai này đang được dự án khác sử dụng làm tham khảo nên không thể thu hẹp quyền xem")
)

type DocumentIndexer interface {
	EnqueueDocumentIndex(docID uint)
}

type Service interface {
	SearchDocuments(ctx context.Context, userID uint, filter rsd.DocumentFilter) (*rsd.SearchDocumentsResponse, error)
	GetDocumentDetail(ctx context.Context, userID uint, docID uint) (*rsd.EntitySearchResult, error)
	SaveReferenceToProject(ctx context.Context, userID uint, req rsd.SaveReferenceRequest) (*rsd.ReferenceDocumentResponse, bool, error)
	UploadPDFReference(ctx context.Context, userID uint, meta rsd.UploadPDFMetadataInput, pdfBytes []byte) (*rsd.ReferenceDocumentResponse, bool, error)
	UpdateDocumentVisibility(ctx context.Context, userID uint, projectID uint, docID uint, req rsd.UpdateDocumentVisibilityRequest) (*rsd.ReferenceDocumentResponse, error)
	ResolveAuthorizedLocalPDF(ctx context.Context, userID uint, filename string) (string, error)
	GetProjectReferences(ctx context.Context, userID uint, projectID uint) ([]rsd.ReferenceDocumentResponse, error)
	RemoveReferenceFromProject(ctx context.Context, userID uint, projectID uint, docID uint) error
	SetDocumentIndexer(indexer DocumentIndexer)
}

type service struct {
	repo        repo.Repository
	external    repo.ExternalAPIRepository
	projectRepo projectrepo.Repository
	docIndexer  DocumentIndexer
}

func NewService(repo repo.Repository, external repo.ExternalAPIRepository, projectRepo projectrepo.Repository) Service {
	return &service{repo: repo, external: external, projectRepo: projectRepo}
}

func (s *service) SetDocumentIndexer(indexer DocumentIndexer) {
	s.docIndexer = indexer
}

func (s *service) FetchFromOpenAlex(ctx context.Context, filter rsd.DocumentFilter) (*rsd.OpenAlexResponse, error) {
	return s.external.FetchFromOpenAlex(ctx, filter)
}

// resolveAccessiblePDFUrl trích xuất duy nhất đường dẫn file PDF hợp lệ từ bản ghi OpenAlex,
// tuyệt đối không lấy trang landing page hay link DOI trần làm nút PDF.
func resolveAccessiblePDFUrl(work rsd.WorkItem) string {
	if work.BestOALocation != nil {
		if pdf := rsd.SanitizePDFURL(work.BestOALocation.PdfURL); pdf != "" {
			return pdf
		}
	}
	if pdf := rsd.SanitizePDFURL(work.PrimaryLocation.PdfURL); pdf != "" {
		return pdf
	}
	if work.OpenAccess.IsOA && rsd.IsDirectPDFHint(work.OpenAccess.OaURL) {
		return rsd.SanitizePDFURL(work.OpenAccess.OaURL)
	}
	return ""
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuyển đổi kết quả OpenAlex sang cấu trúc EntitySearchResult thống nhất
// - Cách hoạt động :
//   1. Trích xuất tác giả kèm đơn vị công tác (institutions) & ORCID thành mảng JSON.
//   2. Phục hồi toàn văn tóm tắt qua RebuildAbstract(work.AbstractIndex).
//   3. Tách bạch FileURL (chỉ PDF thực sự) và DocumentURL (landing_page / DOI / OpenAlex).
// - Lưu ý          : Đặt InSystem = false để phân biệt với bản ghi đã lưu trong MySQL
// --------------------------------------------------------------------------
func convertOpenAlexResults(works []rsd.WorkItem) []rsd.EntitySearchResult {
	results := make([]rsd.EntitySearchResult, 0, len(works))
	for _, work := range works {
		authorsList := make([]rsd.WorkAuthorInfo, 0, len(work.Authorships))
		for _, authorship := range work.Authorships {
			name := strings.TrimSpace(authorship.Author.DisplayName)
			if name == "" {
				continue
			}
			affil := ""
			if len(authorship.Institutions) > 0 {
				affil = strings.TrimSpace(authorship.Institutions[0].DisplayName)
			} else if len(authorship.RawAffiliationStrings) > 0 {
				affil = strings.TrimSpace(authorship.RawAffiliationStrings[0])
			}
			given, family := rsd.SplitAuthorNameParts(name)
			authorsList = append(authorsList, rsd.WorkAuthorInfo{
				Name:        name,
				GivenName:   given,
				FamilyName:  family,
				Affiliation: affil,
				ORCID:       strings.TrimSpace(authorship.Author.ORCID),
			})
		}

		authorsBytes, err := json.Marshal(authorsList)
		authorsJSON := "[]"
		if err == nil {
			authorsJSON = string(authorsBytes)
		}

		cleanDOI := normalizeKey(work.DOI)
		fileURL := resolveAccessiblePDFUrl(work)

		docURL := rsd.SanitizeWebURL(work.PrimaryLocation.LandingPageURL)
		if docURL == "" && cleanDOI != "" {
			docURL = "https://doi.org/" + cleanDOI
		}
		if docURL == "" {
			docURL = rsd.SanitizeWebURL(work.ID)
		}

		oaURL := rsd.SanitizeWebURL(work.OpenAccess.OaURL)
		if oaURL == "" && work.BestOALocation != nil {
			oaURL = rsd.SanitizeWebURL(work.BestOALocation.LandingPageURL)
		}

		pubYear := uint16(0)
		if work.PublicationYear > 0 {
			pubYear = uint16(work.PublicationYear)
		}
		citeCount := uint64(0)
		if work.CitedByCount > 0 {
			citeCount = uint64(work.CitedByCount)
		}

		issn := strings.TrimSpace(work.PrimaryLocation.Source.IssnL)
		if issn == "" && len(work.PrimaryLocation.Source.Issn) > 0 {
			issn = strings.TrimSpace(work.PrimaryLocation.Source.Issn[0])
		}

		results = append(results, rsd.EntitySearchResult{
			ID:              0,
			Source:          "openalex",
			InSystem:        false,
			OpenAlexID:      strings.TrimSpace(work.ID),
			Title:           strings.TrimSpace(work.Title),
			Authors:         authorsJSON,
			Abstract:        strings.TrimSpace(rsd.RebuildAbstract(work.AbstractIndex)),
			PublicationYear: pubYear,
			Venue:           strings.TrimSpace(work.PrimaryLocation.Source.DisplayName),
			Volume:          strings.TrimSpace(work.Biblio.Volume),
			Issue:           strings.TrimSpace(work.Biblio.Issue),
			FirstPage:       strings.TrimSpace(work.Biblio.FirstPage),
			LastPage:        strings.TrimSpace(work.Biblio.LastPage),
			Publisher:       strings.TrimSpace(work.PrimaryLocation.Source.HostOrganizationName),
			ISSN:            issn,
			Language:        strings.TrimSpace(work.Language),
			DOI:             cleanDOI,
			CitationCount:   citeCount,
			IsOpenAccess:    work.OpenAccess.IsOA,
			OAStatus:        strings.ToLower(strings.TrimSpace(work.OpenAccess.OAStatus)),
			DocumentType:    strings.TrimSpace(work.Type),
			OpenAccessURL:   oaURL,
			DocumentURL:     docURL,
			FileURL:         fileURL,
			HasPDF:          fileURL != "",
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
	return rsd.NormalizeDOI(value)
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

// extractAuthorNamesOnly chỉ trích xuất danh sách tên tác giả (không gồm affiliation)
// nhằm tránh lọc nhầm tên tác giả vào tên phòng thí nghiệm/trường đại học
func extractAuthorNamesOnly(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, "[") {
		var listObj []rsd.WorkAuthorInfo
		if err := json.Unmarshal([]byte(trimmed), &listObj); err == nil && len(listObj) > 0 {
			names := make([]string, 0, len(listObj))
			for _, a := range listObj {
				if clean := strings.Join(strings.Fields(a.Name), " "); clean != "" {
					names = append(names, clean)
				}
			}
			if len(names) > 0 {
				return strings.Join(names, " | ")
			}
		}
		var listStr []string
		if err := json.Unmarshal([]byte(trimmed), &listStr); err == nil && len(listStr) > 0 {
			return strings.Join(listStr, " | ")
		}
	}
	return trimmed
}

// extractSearchableAuthors chuyển JSON hoặc chuỗi tác giả thành văn bản phẳng để đối chiếu tìm kiếm "all"
func extractSearchableAuthors(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, "[") {
		var listObj []rsd.WorkAuthorInfo
		if err := json.Unmarshal([]byte(trimmed), &listObj); err == nil && len(listObj) > 0 {
			parts := make([]string, 0, len(listObj)*2)
			for _, a := range listObj {
				if a.Name != "" {
					parts = append(parts, a.Name)
				}
				if a.Affiliation != "" {
					parts = append(parts, a.Affiliation)
				}
			}
			if len(parts) > 0 {
				return strings.Join(parts, " ")
			}
		}
		var listStr []string
		if err := json.Unmarshal([]byte(trimmed), &listStr); err == nil && len(listStr) > 0 {
			return strings.Join(listStr, " ")
		}
	}
	return trimmed
}

func containsAllTokens(haystackLower string, phrases []string, words []string) bool {
	for _, p := range phrases {
		if !strings.Contains(haystackLower, p) {
			return false
		}
	}
	for _, w := range words {
		if !strings.Contains(haystackLower, w) {
			return false
		}
	}
	return true
}

func matchRule(doc rsd.EntitySearchResult, rule rsd.QueryRule) bool {
	phrases, words := rsd.ExtractSearchTokens(rule.Value)
	if len(phrases) == 0 && len(words) == 0 {
		return true
	}

	field := strings.ToLower(strings.TrimSpace(rule.Field))
	titleLower := strings.ToLower(doc.Title)
	authorNamesLower := strings.ToLower(extractAuthorNamesOnly(doc.Authors))
	authorsLower := strings.ToLower(extractSearchableAuthors(doc.Authors))
	abstractLower := strings.ToLower(doc.Abstract)
	venueLower := strings.ToLower(doc.Venue)
	doiLower := strings.ToLower(doc.DOI)

	switch field {
	case "title":
		return containsAllTokens(titleLower, phrases, words)
	case "author":
		return containsAllTokens(authorNamesLower, phrases, words)
	case "abstract":
		return containsAllTokens(abstractLower, phrases, words)
	case "venue":
		return containsAllTokens(venueLower, phrases, words)
	case "doi":
		if cleanDOI := normalizeKey(rule.Value); cleanDOI != "" {
			return strings.Contains(doiLower, cleanDOI)
		}
		return containsAllTokens(doiLower, phrases, words)
	default: // "all"
		combined := strings.Join([]string{titleLower, authorsLower, abstractLower, venueLower, doiLower}, " ")
		return containsAllTokens(combined, phrases, words)
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hậu kiểm tổ hợp toán tử logic AND / OR / NOT trên tập kết quả
// - Cách hoạt động : Duyệt tuần tự mảng QueryRule theo thứ tự từ trái sang phải,
//                    đối chiếu chuẩn xác từng trường nhằm bù đắp giới hạn của API ngoài
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
func matchesBooleanRules(doc rsd.EntitySearchResult, rules []rsd.QueryRule) bool {
	if len(rules) == 0 {
		return true
	}
	matched := true
	hasInitialized := false
	for _, rule := range rules {
		if strings.TrimSpace(rule.Value) == "" {
			continue
		}
		res := matchRule(doc, rule)
		op := strings.ToUpper(strings.TrimSpace(rule.Operator))
		if !hasInitialized {
			if op == "NOT" {
				matched = !res
			} else {
				matched = res
			}
			hasInitialized = true
			continue
		}
		switch op {
		case "OR":
			matched = matched || res
		case "NOT":
			matched = matched && !res
		default:
			matched = matched && res
		}
	}
	return matched
}

func matchesRefineFilters(doc rsd.EntitySearchResult, filter rsd.DocumentFilter) bool {
	if cleanDOI := normalizeKey(filter.DOI); cleanDOI != "" {
		if !strings.Contains(strings.ToLower(doc.DOI), cleanDOI) {
			return false
		}
	}
	if filter.YearFrom > 0 && (doc.PublicationYear == 0 || doc.PublicationYear < filter.YearFrom) {
		return false
	}
	if filter.YearTo > 0 && (doc.PublicationYear == 0 || doc.PublicationYear > filter.YearTo) {
		return false
	}
	if filter.MinCitations > 0 && doc.CitationCount < filter.MinCitations {
		return false
	}
	if filter.IsOpenAccess != nil && doc.IsOpenAccess != *filter.IsOpenAccess {
		return false
	}
	if cleanOA := strings.ToLower(strings.TrimSpace(filter.OAStatus)); cleanOA != "" {
		if strings.ToLower(strings.TrimSpace(doc.OAStatus)) != cleanOA {
			return false
		}
	}
	if filter.HasPDF != nil && *filter.HasPDF && !doc.HasPDF {
		return false
	}
	if strings.TrimSpace(filter.AuthorName) != "" {
		cleanAuthor := strings.ToLower(strings.Join(strings.Fields(filter.AuthorName), " "))
		if !strings.Contains(strings.ToLower(extractAuthorNamesOnly(doc.Authors)), cleanAuthor) {
			return false
		}
	}
	if strings.TrimSpace(filter.Venue) != "" {
		if !strings.Contains(strings.ToLower(doc.Venue), strings.ToLower(strings.TrimSpace(filter.Venue))) {
			return false
		}
	}
	return true
}

func parseQueryRules(rulesJSON string, fallbackKeyword string) []rsd.QueryRule {
	parsed := make([]rsd.QueryRule, 0, 6)
	raw := strings.TrimSpace(rulesJSON)
	if raw != "" {
		var incoming []rsd.QueryRule
		if err := json.Unmarshal([]byte(raw), &incoming); err == nil {
			for _, item := range incoming {
				val := strings.TrimSpace(item.Value)
				if val == "" {
					continue
				}
				op := strings.ToUpper(strings.TrimSpace(item.Operator))
				if op != "OR" && op != "NOT" {
					op = "AND"
				}
				field := strings.ToLower(strings.TrimSpace(item.Field))
				switch field {
				case "title", "author", "abstract", "venue", "doi":
				default:
					field = "all"
				}
				parsed = append(parsed, rsd.QueryRule{
					Operator: op,
					Field:    field,
					Value:    val,
				})
				if len(parsed) >= 8 {
					break
				}
			}
		}
	}
	if len(parsed) == 0 && strings.TrimSpace(fallbackKeyword) != "" {
		parsed = append(parsed, rsd.QueryRule{
			Operator: "AND",
			Field:    "all",
			Value:    strings.TrimSpace(fallbackKeyword),
		})
	}
	return parsed
}

/*
	hàm merge 2 luồng data từ cơ sở dữ liệu và từ openalex, loại bỏ các bản ghi trùng lặp dựa trên DOI và title,
	đồng thời bổ sung Abstract / CitationCount / FileURL còn khuyết ở bản DB từ dữ liệu mới nhất của OpenAlex.
*/

func buildDocDedupeKey(doc rsd.EntitySearchResult) string {
	key := normalizeKey(doc.DOI)
	if key != "" {
		return key
	}
	return "title:" + normalizeTitle(doc.Title)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hợp nhất 2 dòng dữ liệu (MySQL nội bộ + OpenAlex) và khử trùng lặp thông minh
// - Cách hoạt động :
//   1. Tạo map tra cứu nhanh các bài OpenAlex theo khóa buildDocDedupeKey (ưu tiên DOI, dự phòng tiêu đề).
//   2. Duyệt kết quả MySQL trước để GIỮ NGUYÊN bản ghi hệ thống (ID nội bộ, InSystem = true, danh sách Projects).
//   3. Nếu bài MySQL trùng khóa với một bài trên OpenAlex -> tự động "bù" các trường MySQL đang thiếu
//      (Abstract, CitationCount, OAStatus, FileURL PDF, Volume/Issue/FirstPage/LastPage/Publisher/ISSN...).
//   4. Duyệt tiếp kết quả OpenAlex, bỏ qua các bài đã xuất hiện trong seen[] và nối phần còn lại vào cuối.
// - Lưu ý          : Đảm bảo 1 bài báo không bao giờ hiện thành 2 thẻ trùng nhau trên UI /search
// --------------------------------------------------------------------------
func mergeDocuments(
	dbDocuments []rsd.EntitySearchResult,
	externalDocuments []rsd.EntitySearchResult,
) []rsd.EntitySearchResult {
	extByKey := make(map[string]rsd.EntitySearchResult, len(externalDocuments))
	for _, ext := range externalDocuments {
		k := buildDocDedupeKey(ext)
		if k != "title:" {
			extByKey[k] = ext
		}
	}

	seen := make(map[string]struct{})
	results := make([]rsd.EntitySearchResult, 0, len(dbDocuments)+len(externalDocuments))

	// Ưu tiên bản ghi đã có trong MySQL (giữ ID nội bộ, InSystem = true, Projects)
	for _, dbDoc := range dbDocuments {
		k := buildDocDedupeKey(dbDoc)
		if k != "title:" {
			if _, exists := seen[k]; exists {
				continue
			}
			seen[k] = struct{}{}
			// Nếu tìm thấy bản ghi tương ứng bên OpenAlex, lấy thông tin xuất bản/tóm tắt/PDF còn thiếu đắp sang MySQL
			if ext, ok := extByKey[k]; ok {
				if dbDoc.Abstract == "" && ext.Abstract != "" {
					dbDoc.Abstract = ext.Abstract
				}
				if dbDoc.CitationCount == 0 && ext.CitationCount > 0 {
					dbDoc.CitationCount = ext.CitationCount
				}
				if dbDoc.OAStatus == "" && ext.OAStatus != "" {
					dbDoc.OAStatus = ext.OAStatus
				}
				if dbDoc.FileURL == "" && ext.HasPDF {
					dbDoc.FileURL = ext.FileURL
					dbDoc.HasPDF = true
				}
				if dbDoc.Volume == "" && ext.Volume != "" {
					dbDoc.Volume = ext.Volume
				}
				if dbDoc.Issue == "" && ext.Issue != "" {
					dbDoc.Issue = ext.Issue
				}
				if dbDoc.FirstPage == "" && ext.FirstPage != "" {
					dbDoc.FirstPage = ext.FirstPage
				}
				if dbDoc.LastPage == "" && ext.LastPage != "" {
					dbDoc.LastPage = ext.LastPage
				}
				if dbDoc.Publisher == "" && ext.Publisher != "" {
					dbDoc.Publisher = ext.Publisher
				}
				if dbDoc.ISSN == "" && ext.ISSN != "" {
					dbDoc.ISSN = ext.ISSN
				}
				if dbDoc.DocumentType == "" && ext.DocumentType != "" {
					dbDoc.DocumentType = ext.DocumentType
				}
				if dbDoc.Language == "" && ext.Language != "" {
					dbDoc.Language = ext.Language
				}
			}
		}
		results = append(results, dbDoc)
	}

	// Đổ tiếp các bài mới chỉ có trên OpenAlex (chưa từng lưu trong MySQL) vào danh sách kết quả
	for _, extDoc := range externalDocuments {
		k := buildDocDedupeKey(extDoc)
		if k != "title:" {
			if _, exists := seen[k]; exists {
				continue
			}
			seen[k] = struct{}{}
		}
		results = append(results, extDoc)
	}

	return results
}

func buildFacets(documents []rsd.EntitySearchResult) rsd.SearchFacets {
	venueCounts := make(map[string]int)
	oaCounts := make(map[string]int)

	for _, doc := range documents {
		if v := strings.TrimSpace(doc.Venue); v != "" {
			venueCounts[v]++
		}
		if oa := strings.ToLower(strings.TrimSpace(doc.OAStatus)); oa != "" {
			oaCounts[oa]++
		}
	}

	venues := make([]rsd.FacetOption, 0, len(venueCounts))
	for v, count := range venueCounts {
		venues = append(venues, rsd.FacetOption{Value: v, Count: count})
	}
	sort.Slice(venues, func(i, j int) bool {
		if venues[i].Count != venues[j].Count {
			return venues[i].Count > venues[j].Count
		}
		return venues[i].Value < venues[j].Value
	})
	if len(venues) > 8 {
		venues = venues[:8]
	}

	oastatuses := make([]rsd.FacetOption, 0, len(oaCounts))
	for oa, count := range oaCounts {
		oastatuses = append(oastatuses, rsd.FacetOption{Value: oa, Count: count})
	}
	sort.Slice(oastatuses, func(i, j int) bool {
		if oastatuses[i].Count != oastatuses[j].Count {
			return oastatuses[i].Count > oastatuses[j].Count
		}
		return oastatuses[i].Value < oastatuses[j].Value
	})

	return rsd.SearchFacets{
		Venues:     venues,
		OAStatuses: oastatuses,
	}
}

func paginate(
	documents []rsd.EntitySearchResult,
	page int,
	pageSize int,
) ([]rsd.EntitySearchResult, int64, int, int) {
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}

	total := int64(len(documents))

	start := (page - 1) * pageSize
	if start >= len(documents) {
		return []rsd.EntitySearchResult{}, total, page, pageSize
	}

	end := start + pageSize
	if end > len(documents) {
		end = len(documents)
	}

	return documents[start:end], total, page, pageSize
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Động cơ Tìm kiếm Kép Song song (MySQL + OpenAlex) kèm Hậu kiểm Boolean & Chịu lỗi
// - Cách hoạt động :
//   1. Chuẩn hóa scope ("all" | "system" | "project"); nếu lọc riêng 1 project -> kiểm tra thành viên.
//   2. Phân tích Query Builder rules (AND/OR/NOT) rồi bắn 2 goroutine song song qua channel:
//      - Luồng 1 (dbResultCh): truy vấn bảng research_document trong MySQL theo quyền visibility_scope.
//      - Luồng 2 (externalResultCh, chỉ chạy khi scope == "all"): gọi API OpenAlex.
//   3. Gắn danh sách dự án đang lưu (tagMap) vào các bài có sẵn trong MySQL và lọc HasPDF sau khi sanitize URL.
//   4. Nếu OpenAlex lỗi mạng/quá tải -> KHÔNG làm sập API; chỉ gắn externalWarning và trả kết quả MySQL.
//   5. Nếu OpenAlex có dữ liệu -> chạy hậu kiểm Boolean + Refine filter -> đổ 2 luồng vào mergeDocuments()
//      -> sắp xếp (sortDocuments) -> gom nhóm thống kê bên phải (buildFacets) -> phân trang (paginate).
// - Lưu ý          : Tối ưu thời gian chờ vì MySQL và OpenAlex chạy song song đồng thời
// --------------------------------------------------------------------------
func (s *service) SearchDocuments(ctx context.Context, userID uint, filter rsd.DocumentFilter) (*rsd.SearchDocumentsResponse, error) {
	scope := strings.ToLower(strings.TrimSpace(filter.Scope))
	switch scope {
	case "system", "project":
	default:
		scope = "all"
	}
	filter.Scope = scope

	// Kiểm tra quyền truy cập dự án nếu lọc riêng 1 dự án cụ thể ở tab project
	if scope == "project" && filter.ProjectID > 0 {
		isMember, err := s.projectRepo.CheckUserMembership(ctx, filter.ProjectID, userID)
		if err != nil {
			return nil, err
		}
		if !isMember {
			return nil, ErrUnauthorizedProject
		}
	}

	filter.Rules = parseQueryRules(filter.RulesJSON, filter.Keyword)

	type dbSearchResult struct {
		documents []rsd.EntitySearchResult
		err       error
	}
	type externalSearchResult struct {
		response *rsd.OpenAlexResponse
		err      error
	}

	// Bắn song song Luồng 1 (truy vấn MySQL nội bộ) và Luồng 2 (gọi OpenAlex nếu scope == "all") qua buffered channel
	dbResultCh := make(chan dbSearchResult, 1)
	go func() {
		documents, err := s.repo.FindByKey(ctx, userID, filter)
		dbResultCh <- dbSearchResult{
			documents: documents,
			err:       err,
		}
	}()

	var externalResult externalSearchResult
	if scope == "all" {
		externalResultCh := make(chan externalSearchResult, 1)
		go func() {
			response, err := s.external.FetchFromOpenAlex(ctx, filter)
			externalResultCh <- externalSearchResult{
				response: response,
				err:      err,
			}
		}()
		externalResult = <-externalResultCh
	}

	dbResult := <-dbResultCh
	if dbResult.err != nil {
		return nil, dbResult.err
	}

	// Áp dụng HasPDF & Refine filter sau khi đã sanitize URL trên dữ liệu DB
	filteredDB := make([]rsd.EntitySearchResult, 0, len(dbResult.documents))
	for _, doc := range dbResult.documents {
		if filter.HasPDF != nil && *filter.HasPDF && !doc.HasPDF {
			continue
		}
		filteredDB = append(filteredDB, doc)
	}

	// Gắn thẻ các dự án của user cho các tài liệu đã có trong hệ thống
	dbDocIDs := make([]uint, 0, len(filteredDB))
	for _, doc := range filteredDB {
		if doc.ID > 0 {
			dbDocIDs = append(dbDocIDs, doc.ID)
		}
	}
	if len(dbDocIDs) > 0 {
		tagMap, err := s.repo.GetUserProjectTagsForDocuments(ctx, userID, dbDocIDs)
		if err == nil {
			for i := range filteredDB {
				if tags, ok := tagMap[filteredDB[i].ID]; ok {
					filteredDB[i].Projects = tags
				}
			}
		}
	}

	// Chịu lỗi mềm cho luồng OpenAlex: nếu API ngoài lỗi chỉ cảnh báo nhẹ, vẫn tiếp tục trả dữ liệu MySQL
	externalWarning := ""
	externalDocuments := []rsd.EntitySearchResult{}
	if scope == "all" {
		if externalResult.err != nil {
			log.Printf("[SearchDocuments] Lỗi truy vấn OpenAlex: %v", externalResult.err)
			externalWarning = "Không thể truy vấn đầy đủ nguồn OpenAlex tại thời điểm này; đang hiển thị kết quả trong hệ thống."
		} else if externalResult.response != nil {
			// Chuẩn hóa OpenAlex -> EntitySearchResult rồi hậu kiểm chặt lại Boolean AND/OR/NOT + Refine tại Go
			rawExternal := convertOpenAlexResults(externalResult.response.Results)
			for _, doc := range rawExternal {
				if matchesBooleanRules(doc, filter.Rules) && matchesRefineFilters(doc, filter) {
					externalDocuments = append(externalDocuments, doc)
				}
			}
		}
	}

	// Nút hội tụ: Trộn + khử trùng lặp 2 luồng MySQL và OpenAlex -> sắp xếp -> tạo Facets -> cắt trang
	mergedDocuments := mergeDocuments(filteredDB, externalDocuments)
	sortDocuments(mergedDocuments, filter)

	facets := buildFacets(mergedDocuments)
	results, total, page, pageSize := paginate(
		mergedDocuments,
		filter.Page,
		filter.PageSize,
	)

	return &rsd.SearchDocumentsResponse{
		Results:         results,
		Total:           total,
		Page:            page,
		PageSize:        pageSize,
		Facets:          facets,
		ExternalWarning: externalWarning,
	}, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lấy thông tin chi tiết một bài báo đã lưu trong bảng research_document
// - Cách hoạt động : Phục vụ khôi phục trang PaperDetailPage khi F5 URL /papers/:id
// - Lưu ý          : Kiểm soát trả FileURL hợp lệ và chỉ gắn Projects của chính user gọi API
// --------------------------------------------------------------------------
func (s *service) GetDocumentDetail(ctx context.Context, userID uint, docID uint) (*rsd.EntitySearchResult, error) {
	if docID == 0 {
		return nil, ErrDocumentNotFound
	}
	doc, err := s.repo.FindDocumentByID(ctx, docID)
	if err != nil {
		return nil, err
	}
	if doc == nil {
		return nil, ErrDocumentNotFound
	}

	allowed, err := s.repo.CanUserViewDocument(ctx, doc.ID, userID)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrUnauthorizedDocument
	}

	cleanFileURL := rsd.SanitizePDFURL(doc.FileURL)
	docURL := rsd.SanitizeWebURL(doc.DocumentURL)
	if cleanFileURL != "" && !doc.IsOpenAccess && docURL != "" && strings.EqualFold(cleanFileURL, docURL) {
		cleanFileURL = ""
	}
	if docURL == "" && doc.DOI != "" {
		docURL = "https://doi.org/" + rsd.NormalizeDOI(doc.DOI)
	}

	visScope, validVis := rsd.NormalizeVisibilityScope(doc.VisibilityScope, rsd.VisibilityPublic)
	if !validVis {
		visScope = rsd.VisibilityPublic
	}
	canManage := rsd.CanUserManageDocumentVisibility(*doc, userID, 0)
	var allowedIDs []uint
	if canManage {
		allowedIDs = doc.AllowedUserIDs
	}

	res := &rsd.EntitySearchResult{
		ID:                  doc.ID,
		AddedBy:             doc.AddedBy,
		Source:              strings.TrimSpace(doc.Source),
		VisibilityScope:     visScope,
		AllowedUserIDs:      allowedIDs,
		CanManageVisibility: canManage,
		InSystem:            true,
		OpenAlexID:          strings.TrimSpace(doc.OpenAlexID),
		Title:               strings.TrimSpace(doc.Title),
		Authors:             doc.Authors,
		Abstract:            strings.TrimSpace(doc.Abstract),
		PublicationYear:     doc.PublicationYear,
		Venue:               strings.TrimSpace(doc.Venue),
		Volume:              strings.TrimSpace(doc.Volume),
		Issue:               strings.TrimSpace(doc.Issue),
		FirstPage:           strings.TrimSpace(doc.FirstPage),
		LastPage:            strings.TrimSpace(doc.LastPage),
		Publisher:           strings.TrimSpace(doc.Publisher),
		ISSN:                strings.TrimSpace(doc.ISSN),
		Language:            strings.TrimSpace(doc.Language),
		DOI:                 rsd.NormalizeDOI(doc.DOI),
		CitationCount:       doc.CitationCount,
		IsOpenAccess:        doc.IsOpenAccess,
		OAStatus:            strings.TrimSpace(doc.OAStatus),
		DocumentType:        strings.TrimSpace(doc.DocumentType),
		OpenAccessURL:       rsd.SanitizeWebURL(doc.OpenAccessURL),
		DocumentURL:         docURL,
		FileURL:             cleanFileURL,
		HasPDF:              cleanFileURL != "",
	}

	if tagMap, err := s.repo.GetUserProjectTagsForDocuments(ctx, userID, []uint{doc.ID}); err == nil {
		if tags, ok := tagMap[doc.ID]; ok {
			res.Projects = tags
		}
	}
	return res, nil
}

func sortDocuments(
	documents []rsd.EntitySearchResult,
	filter rsd.DocumentFilter,
) {
	sortBy := strings.ToLower(strings.TrimSpace(filter.SortBy))
	isAscending := strings.ToLower(strings.TrimSpace(filter.Order)) == "asc"

	// Khi chọn "relevance": giữ nguyên thứ tự độ liên quan trả về từ bộ máy tìm kiếm
	if sortBy == "relevance" || (sortBy == "" && len(filter.Rules) > 0) {
		return
	}

	sort.SliceStable(documents, func(i, j int) bool {
		switch sortBy {
		case "year":
			if documents[i].PublicationYear != documents[j].PublicationYear {
				if isAscending {
					return documents[i].PublicationYear < documents[j].PublicationYear
				}
				return documents[i].PublicationYear > documents[j].PublicationYear
			}

			if documents[i].CitationCount != documents[j].CitationCount {
				return documents[i].CitationCount > documents[j].CitationCount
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
			if documents[i].PublicationYear != documents[j].PublicationYear {
				return documents[i].PublicationYear > documents[j].PublicationYear
			}
			return documents[i].CitationCount > documents[j].CitationCount
		}
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lưu bài báo vào dự án (tái sử dụng research_document global)
// 1. Kiểm tra quyền của người dùng trong dự án
// 2. Tìm kiếm xem bài báo đã tồn tại trong bảng research_document chưa
//    (ưu tiên theo id, DOI, OpenAlexID, Title)
// 3. Nếu chưa có: Tạo mới bài báo trong research_document
// 4. Kiểm tra trong reference_document xem dự án đã lưu bài này chưa
// 5. Nếu chưa có trong dự án: Lưu liên kết vào reference_document
// --------------------------------------------------------------------------
// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lưu bài báo vào Dự án qua Cửa 3 khóa & Đẩy Worker nền AI RAG
// - Cách hoạt động :
//   1. Kiểm tra 3 khóa bắt buộc: Dự án tồn tại -> User là thành viên ACTIVE -> Dự án đang ACTIVE.
//   2. Chuẩn hóa URL PDF sạch (SanitizePDFURL), tác giả JSON, DOI, OpenAlexID.
//   3. Chống sao chép chéo tài liệu nội bộ/giới hạn của dự án khác; khử trùng tìm bài đã có trong
//      research_document hoặc tạo mới (kèm bù metadata nếu tìm thấy DOI trên OpenAlex).
//   4. Kiểm tra trùng trong reference_document -> tạo liên kết mới và đẩy doc.ID vào hàng đợi
//      docIndexer.EnqueueDocumentIndex() để bóc toàn văn PDF + nhúng vector Qdrant ngầm.
// - Lưu ý          : API phản hồi ngay cho người dùng mà không bắt chờ bóc PDF hoàn tất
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

	// 1. Kiểm tra dự án tồn tại, quyền thành viên và trạng thái ACTIVE (đồng bộ khóa ghi với Task/Bản thảo)
	proj, err := s.projectRepo.FindByID(ctx, req.ProjectID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, false, ErrProjectNotFound
		}
		return nil, false, err
	}
	isMember, err := s.projectRepo.CheckUserMembership(ctx, req.ProjectID, userID)
	if err != nil {
		return nil, false, err
	}
	if !isMember {
		return nil, false, ErrUnauthorizedProject
	}
	if !strings.EqualFold(strings.TrimSpace(proj.Status), projectmodel.StatusActive) {
		return nil, false, ErrProjectNotActive
	}

	// 2. Chuẩn hóa danh sách tác giả sang mảng JSON object chuẩn của MySQL
	authorsJSON := rsd.NormalizeAuthorsToJSON(req.Authors)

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
	fileURL = rsd.SanitizePDFURL(fileURL)

	docURL := rsd.SanitizeWebURL(req.DocumentURL)
	if docURL == "" && strings.TrimSpace(req.DOI) != "" {
		if cleanDOI := normalizeKey(req.DOI); cleanDOI != "" {
			docURL = "https://doi.org/" + cleanDOI
		}
	}

	openAlexID := strings.TrimSpace(req.OpenAlexID)
	if openAlexID == "" && strings.Contains(docURL, "openalex.org") {
		openAlexID = docURL
	}

	source := strings.TrimSpace(req.Source)
	if source == "" {
		source = "openalex"
	}

	// 3. Tìm kiếm bài báo trong research_document toàn cục (chỉ tái sử dụng tài liệu hợp lệ)
	var doc *rsd.Entity
	if req.ResearchDocumentID > 0 {
		candidate, err := s.repo.FindDocumentByID(ctx, req.ResearchDocumentID)
		if err != nil {
			return nil, false, err
		}
		if candidate != nil {
			canView, viewErr := s.repo.CanUserViewDocument(ctx, candidate.ID, userID)
			if viewErr != nil {
				return nil, false, viewErr
			}
			isOwnUpload := candidate.AddedBy != nil && *candidate.AddedBy == userID
			isPublic := strings.EqualFold(candidate.VisibilityScope, rsd.VisibilityPublic)
			if !canView || (!isPublic && !isOwnUpload) {
				// Nếu đang nằm sẵn trong chính dự án này thì cho phép giữ luồng alreadyExists, ngược lại chặn sao chép chéo dự án
				_, alreadyInThisProj, _ := s.repo.CheckReferenceExists(ctx, req.ProjectID, candidate.ID)
				if !alreadyInThisProj {
					return nil, false, ErrUnauthorizedDocument
				}
			}
			doc = candidate
		}
	}
	if doc == nil {
		doc, err = s.repo.FindExistingDocument(ctx, openAlexID, req.DOI, req.Title)
		if err != nil {
			return nil, false, err
		}
	}

	// 4. Nếu chưa tồn tại trong research_document, tạo mới với phạm vi PUBLIC
	if doc == nil {
		now := time.Now()
		var addedByPtr *uint
		if userID > 0 {
			uid := userID
			addedByPtr = &uid
		}
		openAccessURL := rsd.SanitizeWebURL(req.OpenAccessURL)
		if openAccessURL == "" && isOpenAccess {
			openAccessURL = fileURL
		}

		doc = &rsd.Entity{
			AddedBy:           addedByPtr,
			Source:            source,
			VisibilityScope:   rsd.VisibilityPublic,
			AllowedUserIDsRaw: nil,
			OpenAlexID:        openAlexID,
			DOI:               normalizeKey(req.DOI),
			Title:             strings.TrimSpace(req.Title),
			Authors:           authorsJSON,
			Abstract:          strings.TrimSpace(req.Abstract),
			PublicationYear:   pubYear,
			Venue:             strings.TrimSpace(req.Venue),
			Volume:            strings.TrimSpace(req.Volume),
			Issue:             strings.TrimSpace(req.Issue),
			FirstPage:         strings.TrimSpace(req.FirstPage),
			LastPage:          strings.TrimSpace(req.LastPage),
			Publisher:         strings.TrimSpace(req.Publisher),
			ISSN:              strings.TrimSpace(req.ISSN),
			Language:          strings.TrimSpace(req.Language),
			CitationCount:     req.CitationCount,
			IsOpenAccess:      isOpenAccess,
			OAStatus:          strings.TrimSpace(req.OAStatus),
			DocumentType:      strings.TrimSpace(req.DocumentType),
			OpenAccessURL:     openAccessURL,
			DocumentURL:       docURL,
			FileURL:           fileURL,
			ProcessingStatus:  rsd.ProcessingStatusPending,
			CreatedAt:         now,
			UpdatedAt:         now,
		}
		if err := s.repo.CreateDocument(ctx, doc); err != nil {
			return nil, false, err
		}
	} else {
		// Bổ sung metadata xuất bản còn trống cho bài báo cũ đã lưu trước khi mở rộng schema
		backfill := make(map[string]interface{})
		fillStr := func(current string, incoming string, col string, assign func(string)) {
			clean := strings.TrimSpace(incoming)
			if strings.TrimSpace(current) == "" && clean != "" {
				backfill[col] = clean
				assign(clean)
			}
		}
		fillStr(doc.Volume, req.Volume, "volume", func(v string) { doc.Volume = v })
		fillStr(doc.Issue, req.Issue, "issue", func(v string) { doc.Issue = v })
		fillStr(doc.FirstPage, req.FirstPage, "first_page", func(v string) { doc.FirstPage = v })
		fillStr(doc.LastPage, req.LastPage, "last_page", func(v string) { doc.LastPage = v })
		fillStr(doc.Publisher, req.Publisher, "publisher", func(v string) { doc.Publisher = v })
		fillStr(doc.ISSN, req.ISSN, "issn", func(v string) { doc.ISSN = v })
		fillStr(doc.Language, req.Language, "language", func(v string) { doc.Language = v })
		fillStr(doc.DocumentType, req.DocumentType, "document_type", func(v string) { doc.DocumentType = v })
		if len(backfill) > 0 {
			now := time.Now()
			backfill["metadata_updated_at"] = &now
			_ = s.repo.UpdateDocumentMetadata(ctx, doc.ID, backfill)
		}
	}

	doc.FileURL = rsd.SanitizePDFURL(doc.FileURL)
	if vis, ok := rsd.NormalizeVisibilityScope(doc.VisibilityScope, rsd.VisibilityPublic); ok {
		doc.VisibilityScope = vis
	} else {
		doc.VisibilityScope = rsd.VisibilityPublic
	}
	doc.CanManageVisibility = rsd.CanUserManageDocumentVisibility(*doc, userID, proj.OwnerID)
	if !doc.CanManageVisibility {
		doc.AllowedUserIDs = nil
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

	// Tự động đẩy tài liệu vào hàng đợi bóc PDF + nhúng vector Qdrant phục vụ AI RAG
	if s.docIndexer != nil {
		s.docIndexer.EnqueueDocumentIndex(doc.ID)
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
	var projOwnerID uint
	if proj, pErr := s.projectRepo.FindByID(ctx, projectID); pErr == nil && proj != nil {
		projOwnerID = proj.OwnerID
	}
	refs, err := s.repo.GetProjectReferencesForUser(ctx, projectID, userID, projOwnerID)
	if err != nil {
		return nil, err
	}
	for i := range refs {
		cleanPDF := rsd.SanitizePDFURL(refs[i].Document.FileURL)
		if cleanPDF != "" && !refs[i].Document.IsOpenAccess &&
			strings.EqualFold(cleanPDF, strings.TrimSpace(refs[i].Document.DocumentURL)) {
			cleanPDF = ""
		}
		refs[i].Document.FileURL = cleanPDF
		refs[i].Document.DocumentURL = rsd.SanitizeWebURL(refs[i].Document.DocumentURL)
		refs[i].Document.OpenAccessURL = rsd.SanitizeWebURL(refs[i].Document.OpenAccessURL)
	}
	return refs, nil
}

func (s *service) RemoveReferenceFromProject(ctx context.Context, userID uint, projectID uint, docID uint) error {
	proj, err := s.projectRepo.FindByID(ctx, projectID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrProjectNotFound
		}
		return err
	}
	isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, userID)
	if err != nil {
		return err
	}
	if !isMember {
		return ErrUnauthorizedProject
	}
	if !strings.EqualFold(strings.TrimSpace(proj.Status), projectmodel.StatusActive) {
		return ErrProjectNotActive
	}
	return s.repo.RemoveReference(ctx, projectID, docID)
}

var (
	reUploadedPDFDOI  = regexp.MustCompile(`(?i)\b(10\.\d{4,9}/[^\s"<>\]\)\},;]+)`)
	reUploadedPDFYear = regexp.MustCompile(`\b(19[5-9]\d|20[0-3]\d)\b`)
)

// cleanUploadedFilenameTitle chuyển tên tệp PDF gốc thành tiêu đề đọc được khi tệp là PDF ảnh scan chưa có lớp chữ
func cleanUploadedFilenameTitle(filename string) string {
	base := filepath.Base(strings.TrimSpace(filename))
	ext := filepath.Ext(base)
	if ext != "" {
		base = strings.TrimSuffix(base, ext)
	}
	base = strings.TrimSpace(airepo.SanitizeExtractedPDFText(base))
	base = strings.NewReplacer("_", " ", "  ", " ").Replace(base)
	return strings.TrimSpace(strings.Join(strings.Fields(base), " "))
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Phát hiện chuỗi PDF bị dính liền chữ do thiếu khoảng trắng (PDF LaTeX)
// - Cách hoạt động : Kiểm tra các dòng >= 23 ký tự có cụm chữ cái liên tục dài bất
//                    thường (>= 24 chữ liền không ngắt) hoặc mật độ dấu cách quá thấp
// - Lưu ý          : Chặn lấy nhầm dòng dính chữ làm Tiêu đề/Abstract, lùi về tên tệp
// --------------------------------------------------------------------------
func hasBrokenPDFSpacing(text string) bool {
	trimmed := strings.TrimSpace(text)
	runes := []rune(trimmed)
	if len(runes) < 23 {
		return false
	}

	sepCount := 0
	maxLetterRun := 0
	currentLetterRun := 0
	for _, r := range runes {
		if unicode.IsLetter(r) {
			currentLetterRun++
			if currentLetterRun > maxLetterRun {
				maxLetterRun = currentLetterRun
			}
			continue
		}
		currentLetterRun = 0
		if unicode.IsSpace(r) || r == '-' || r == '/' {
			sepCount++
		}
	}

	// Một từ tiếng Anh/Tiếng Việt bình thường gần như không bao giờ vượt quá 23 chữ cái liền nhau
	if maxLetterRun >= 24 {
		return true
	}
	// Tỷ lệ khoảng tách < 1 dấu cách mỗi 16 ký tự cho thấy bộ bóc PDF đã nuốt mất dấu cách
	return sepCount*16 < len(runes)
}

// isLikelyPDFHeaderNoise lọc bỏ dòng tiêu đề tạp chí, bản quyền, URL, email, chú thích chân trang hoặc dòng dính chữ lỗi
func isLikelyPDFHeaderNoise(line string) bool {
	trimmed := strings.TrimSpace(airepo.SanitizeExtractedPDFText(line))
	if trimmed == "" {
		return true
	}
	runes := []rune(trimmed)
	if len(runes) < 10 {
		return true
	}
	if hasBrokenPDFSpacing(trimmed) {
		return true
	}
	if strings.HasPrefix(trimmed, "*") || strings.HasPrefix(trimmed, "†") ||
		strings.HasPrefix(trimmed, "‡") || strings.HasPrefix(trimmed, "§") ||
		strings.HasPrefix(trimmed, "¶") {
		return true
	}
	lower := strings.ToLower(trimmed)
	noisePrefixes := []string{
		"available online", "sciencedirect", "contents lists", "journal homepage",
		"arxiv:", "preprint", "accepted", "received", "published", "copyright",
		"©", "doi:", "https://", "http://", "vol.", "volume ", "issue ", "pp.",
		"proceedings of", "ieee ", "acm ", "springer", "elsevier", "wiley",
		"author manuscript", "open access", "creative commons", "issn", "page ",
		"work done ", "workdone", "equal contribution", "corresponding author",
	}
	for _, prefix := range noisePrefixes {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	if strings.Contains(lower, "@") || strings.Contains(lower, "http://") || strings.Contains(lower, "https://") {
		return true
	}
	letterCount := 0
	for _, r := range runes {
		if unicode.IsLetter(r) {
			letterCount++
		}
	}
	return letterCount < 6
}

// extractHeuristicPDFMetadata suy đoán nhanh tiêu đề, năm xuất bản và tóm tắt từ 1-2 trang đầu của tệp PDF văn bản
func extractHeuristicPDFMetadata(pagesText string) (title string, year uint16, abstract string) {
	if strings.TrimSpace(pagesText) == "" {
		return "", 0, ""
	}
	lines := strings.Split(pagesText, "\n")
	maxAllowedYear := uint16(time.Now().Year() + 1)

	// 1. Tìm năm xuất bản hợp lệ sớm nhất xuất hiện ở phần đầu văn bản
	headLimit := len(lines)
	if headLimit > 45 {
		headLimit = 45
	}
	for _, line := range lines[:headLimit] {
		matches := reUploadedPDFYear.FindAllString(line, -1)
		for _, m := range matches {
			if parsed, err := strconv.ParseUint(m, 10, 16); err == nil {
				y := uint16(parsed)
				if y >= 1950 && y <= maxAllowedYear {
					year = y
					break
				}
			}
		}
		if year > 0 {
			break
		}
	}

	// 2. Bóc đoạn Abstract / Tóm tắt nếu trang đầu có đánh dấu mục
	for i, line := range lines {
		lower := strings.ToLower(strings.TrimSpace(line))
		isMarker := lower == "abstract" || lower == "tóm tắt" ||
			strings.HasPrefix(lower, "abstract:") || strings.HasPrefix(lower, "abstract.") ||
			strings.HasPrefix(lower, "abstract—") || strings.HasPrefix(lower, "abstract-") ||
			strings.HasPrefix(lower, "tóm tắt:") || strings.HasPrefix(lower, "tóm tắt.")
		if !isMarker {
			continue
		}
		var absBuf []string
		if idx := strings.IndexAny(line, ":.-—"); idx >= 0 && idx < 12 {
			tail := strings.TrimSpace(line[idx+1:])
			if tail != "" {
				absBuf = append(absBuf, tail)
			}
		}
		for j := i + 1; j < len(lines) && j <= i+22; j++ {
			nextLine := strings.TrimSpace(lines[j])
			if nextLine == "" {
				continue
			}
			nextLower := strings.ToLower(nextLine)
			if strings.HasPrefix(nextLower, "keywords") || strings.HasPrefix(nextLower, "index terms") ||
				strings.HasPrefix(nextLower, "từ khóa") || strings.HasPrefix(nextLower, "1. introduction") ||
				strings.HasPrefix(nextLower, "1 introduction") || strings.HasPrefix(nextLower, "i. introduction") ||
				strings.HasPrefix(nextLower, "1. giới thiệu") {
				break
			}
			absBuf = append(absBuf, nextLine)
			if len([]rune(strings.Join(absBuf, " "))) >= 1200 {
				break
			}
		}
		joinedAbs := strings.TrimSpace(airepo.SanitizeExtractedPDFText(strings.Join(absBuf, " ")))
		absRunes := []rune(joinedAbs)
		if len(absRunes) > 1200 {
			joinedAbs = strings.TrimSpace(string(absRunes[:1200])) + "..."
		}
		if len([]rune(joinedAbs)) >= 40 && !hasBrokenPDFSpacing(joinedAbs) {
			abstract = joinedAbs
		}
		break
	}

	// 3. Lấy tiêu đề từ 28 dòng đầu sạch nhất (dừng khi chạm Abstract/Introduction)
	scanLimit := len(lines)
	if scanLimit > 28 {
		scanLimit = 28
	}
	var titleLines []string
	for _, rawLine := range lines[:scanLimit] {
		clean := strings.TrimSpace(airepo.SanitizeExtractedPDFText(rawLine))
		lower := strings.ToLower(clean)
		if lower == "abstract" || lower == "tóm tắt" ||
			strings.HasPrefix(lower, "abstract:") || strings.HasPrefix(lower, "1. introduction") ||
			strings.HasPrefix(lower, "i. introduction") {
			break
		}
		if isLikelyPDFHeaderNoise(clean) {
			if len(titleLines) > 0 {
				break
			}
			continue
		}
		if len(titleLines) == 0 {
			titleLines = append(titleLines, clean)
			continue
		}
		// Ghép dòng tiêu đề bị ngắt làm 2 dòng nếu dòng tiếp theo không phải nhóm tác giả liệt kê dấu phẩy hoặc tên khoa/viện
		cleanLower := strings.ToLower(clean)
		isAffilLine := strings.HasPrefix(cleanLower, "department of") ||
			strings.HasPrefix(cleanLower, "faculty of") ||
			strings.HasPrefix(cleanLower, "school of") ||
			strings.HasPrefix(cleanLower, "institute of")
		candidateLen := len([]rune(strings.Join(titleLines, " ") + " " + clean))
		commaCount := strings.Count(clean, ",")
		if len(titleLines) < 2 && candidateLen <= 180 && commaCount <= 1 && !isAffilLine {
			titleLines = append(titleLines, clean)
		} else {
			break
		}
	}
	if len(titleLines) > 0 {
		title = strings.TrimSpace(airepo.SanitizeExtractedPDFText(strings.Join(titleLines, " ")))
		if hasBrokenPDFSpacing(title) {
			title = ""
		} else {
			titleRunes := []rune(title)
			if len(titleRunes) > 220 {
				title = strings.TrimSpace(string(titleRunes[:220]))
			}
		}
	}
	return title, year, abstract
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tự động bóc tách metadata bài báo khi người dùng kéo-thả tệp PDF
// - Cách hoạt động :
//   1. Bóc văn bản tối đa 2 trang đầu qua ledongthuc/pdf và dò mã DOI.
//   2. Nếu có DOI (người dùng nhập hoặc bóc được), tra cứu OpenAlex /works để lấy
//      đầy đủ Title, Authors, Year, Venue, Abstract, Biblio (timeout tối đa 4s).
//   3. Nếu chưa có hoặc offline, phân tích heuristic trang đầu (Title/Year/Abstract),
//      cuối cùng lùi an toàn về tên tệp gốc nếu là PDF ảnh scan không có lớp chữ.
// - Lưu ý          : Thông tin người dùng chủ động nhập tay luôn được ưu tiên giữ nguyên
// --------------------------------------------------------------------------
func (s *service) enrichPDFUploadMetadata(
	ctx context.Context,
	meta *rsd.UploadPDFMetadataInput,
	pdfBytes []byte,
) *rsd.EntitySearchResult {
	if meta == nil {
		return nil
	}

	firstPagesText, _ := airepo.ExtractPDFPageRangeText(pdfBytes, 2)

	if strings.TrimSpace(meta.DOI) == "" && firstPagesText != "" {
		if match := reUploadedPDFDOI.FindString(firstPagesText); match != "" {
			cleaned := strings.TrimRight(match, ".,;)]}>\"'")
			meta.DOI = normalizeKey(cleaned)
		}
	} else {
		meta.DOI = normalizeKey(meta.DOI)
	}

	var resolvedOA *rsd.EntitySearchResult
	needsBiblio := strings.TrimSpace(meta.Title) == "" ||
		strings.TrimSpace(meta.Authors) == "" ||
		strings.TrimSpace(meta.Venue) == "" ||
		meta.PublicationYear == 0 ||
		strings.TrimSpace(meta.Abstract) == ""

	if meta.DOI != "" && needsBiblio && s.external != nil {
		doiCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
		work, err := s.external.FetchWorkByDOI(doiCtx, meta.DOI)
		cancel()
		if err == nil && work != nil {
			mappedList := convertOpenAlexResults([]rsd.WorkItem{*work})
			if len(mappedList) > 0 {
				mapped := mappedList[0]
				resolvedOA = &mapped
				if strings.TrimSpace(meta.Title) == "" && mapped.Title != "" {
					meta.Title = mapped.Title
				}
				if strings.TrimSpace(meta.Authors) == "" && mapped.Authors != "" && mapped.Authors != "[]" {
					meta.Authors = mapped.Authors
				}
				if meta.PublicationYear == 0 && mapped.PublicationYear > 0 {
					meta.PublicationYear = mapped.PublicationYear
				}
				if strings.TrimSpace(meta.Venue) == "" && mapped.Venue != "" {
					meta.Venue = mapped.Venue
				}
				if strings.TrimSpace(meta.Abstract) == "" && mapped.Abstract != "" {
					meta.Abstract = mapped.Abstract
				}
				if meta.DOI == "" && mapped.DOI != "" {
					meta.DOI = mapped.DOI
				}
			}
		}
	}

	if firstPagesText != "" && (strings.TrimSpace(meta.Title) == "" || meta.PublicationYear == 0 || strings.TrimSpace(meta.Abstract) == "") {
		hTitle, hYear, hAbstract := extractHeuristicPDFMetadata(firstPagesText)
		if strings.TrimSpace(meta.Title) == "" && len([]rune(hTitle)) >= 6 {
			meta.Title = hTitle
		}
		if meta.PublicationYear == 0 && hYear > 0 {
			meta.PublicationYear = hYear
		}
		if strings.TrimSpace(meta.Abstract) == "" && hAbstract != "" {
			meta.Abstract = hAbstract
		}
	}

	if len([]rune(strings.TrimSpace(meta.Title))) < 3 && strings.TrimSpace(meta.OriginalFilename) != "" {
		meta.Title = cleanUploadedFilenameTitle(meta.OriginalFilename)
	}

	return resolvedOA
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tải tệp PDF nội bộ trực tiếp từ máy người dùng và gắn vào dự án
// - Cách hoạt động :
//   1. Xác nhận dự án tồn tại, user là thành viên ACTIVE và dự án đang ACTIVE.
//   2. Xác thực kích thước <= 15MB và magic bytes %PDF-, tự động bóc DOI/Title/
//      Authors/Year/Venue/Abstract từ PDF (hoặc OpenAlex DOI), sau đó ghi tệp
//      an toàn vào storage/pdfs/<sha256>.pdf qua configs.SaveUploadedPDFBytes.
//   3. Tạo hoặc tái sử dụng research_document + gắn reference_document và đẩy
//      vào hàng đợi bóc tách văn bản/OCR Gemini + lập chỉ mục Vector Qdrant.
// - Lưu ý          : Giữ nguyên toàn bộ cấu trúc 20 bảng MySQL hiện tại
// --------------------------------------------------------------------------
func (s *service) UploadPDFReference(
	ctx context.Context,
	userID uint,
	meta rsd.UploadPDFMetadataInput,
	pdfBytes []byte,
) (*rsd.ReferenceDocumentResponse, bool, error) {
	if meta.ProjectID == 0 {
		return nil, false, errors.New("thiếu mã dự án để lưu tài liệu PDF")
	}

	proj, err := s.projectRepo.FindByID(ctx, meta.ProjectID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, false, ErrProjectNotFound
		}
		return nil, false, err
	}
	isMember, err := s.projectRepo.CheckUserMembership(ctx, meta.ProjectID, userID)
	if err != nil {
		return nil, false, err
	}
	if !isMember {
		return nil, false, ErrUnauthorizedProject
	}
	if !strings.EqualFold(strings.TrimSpace(proj.Status), projectmodel.StatusActive) {
		return nil, false, ErrProjectNotActive
	}

	if int64(len(pdfBytes)) > configs.MaxPDFUploadBytes {
		return nil, false, configs.ErrPDFTooLarge
	}
	if len(pdfBytes) < 5 || !bytes.HasPrefix(pdfBytes, []byte("%PDF-")) {
		return nil, false, configs.ErrInvalidPDFFile
	}

	visScope, validVis := rsd.NormalizeVisibilityScope(meta.VisibilityScope, rsd.VisibilityProject)
	if !validVis {
		return nil, false, ErrInvalidVisibilityScope
	}

	// Lọc danh sách allowed_user_ids chỉ giữ các thành viên ACTIVE hợp lệ của dự án khi chọn RESTRICTED
	var allowedIDs []uint
	var allowedRawPtr *string
	if visScope == rsd.VisibilityRestricted {
		members, mErr := s.projectRepo.ListMembers(ctx, meta.ProjectID)
		if mErr != nil {
			return nil, false, mErr
		}
		activeSet := make(map[uint]bool, len(members))
		for _, m := range members {
			activeSet[m.UserID] = true
		}
		for _, uid := range rsd.DeduplicatePositiveUint(meta.AllowedUserIDs) {
			if activeSet[uid] {
				allowedIDs = append(allowedIDs, uid)
			}
		}
		allowedRawPtr = rsd.EncodeAllowedUserIDs(allowedIDs)
	}

	resolvedOA := s.enrichPDFUploadMetadata(ctx, &meta, pdfBytes)

	cleanTitle := strings.TrimSpace(meta.Title)
	if len([]rune(cleanTitle)) < 3 {
		return nil, false, errors.New("tiêu đề bài báo phải có ít nhất 3 ký tự")
	}

	_, fileURL, err := configs.SaveUploadedPDFBytes(pdfBytes)
	if err != nil {
		return nil, false, err
	}

	cleanDOI := normalizeKey(meta.DOI)
	openAlexID := ""
	if resolvedOA != nil {
		openAlexID = strings.TrimSpace(resolvedOA.OpenAlexID)
	}
	authorsJSON := rsd.NormalizeAuthorsToJSON(strings.TrimSpace(meta.Authors))
	if authorsJSON == "" {
		authorsJSON = "[]"
	}

	// 1. Kiểm tra trùng lặp trong chính dự án hiện tại (theo tệp PDF / DOI / OpenAlex / tiêu đề)
	doc, err := s.repo.FindExistingProjectReferenceDocument(ctx, meta.ProjectID, openAlexID, cleanDOI, fileURL, cleanTitle)
	if err != nil {
		return nil, false, err
	}

	// 2. Nếu chưa có trong dự án này và người dùng chọn PUBLIC, có thể tái sử dụng bản ghi PUBLIC toàn cục
	if doc == nil && visScope == rsd.VisibilityPublic {
		doc, err = s.repo.FindExistingDocument(ctx, openAlexID, cleanDOI, cleanTitle)
		if err != nil {
			return nil, false, err
		}
	}

	if doc == nil {
		now := time.Now()
		var addedByPtr *uint
		if userID > 0 {
			uid := userID
			addedByPtr = &uid
		}
		docURL := ""
		docType := "article"
		volume, issue, firstPage, lastPage, publisher, issn, lang := "", "", "", "", "", "", ""
		var citeCount uint64
		if resolvedOA != nil {
			docURL = resolvedOA.DocumentURL
			if resolvedOA.DocumentType != "" {
				docType = resolvedOA.DocumentType
			}
			volume = resolvedOA.Volume
			issue = resolvedOA.Issue
			firstPage = resolvedOA.FirstPage
			lastPage = resolvedOA.LastPage
			publisher = resolvedOA.Publisher
			issn = resolvedOA.ISSN
			lang = resolvedOA.Language
			citeCount = resolvedOA.CitationCount
		}
		doc = &rsd.Entity{
			AddedBy:             addedByPtr,
			Source:              "upload",
			VisibilityScope:     visScope,
			AllowedUserIDsRaw:   allowedRawPtr,
			AllowedUserIDs:      allowedIDs,
			CanManageVisibility: true,
			OpenAlexID:          openAlexID,
			DOI:                 cleanDOI,
			Title:               cleanTitle,
			Authors:             authorsJSON,
			Abstract:            strings.TrimSpace(meta.Abstract),
			PublicationYear:     meta.PublicationYear,
			Venue:               strings.TrimSpace(meta.Venue),
			Volume:              volume,
			Issue:               issue,
			FirstPage:           firstPage,
			LastPage:            lastPage,
			Publisher:           publisher,
			ISSN:                issn,
			Language:            lang,
			CitationCount:       citeCount,
			IsOpenAccess:        true,
			OAStatus:            "local",
			DocumentType:        docType,
			OpenAccessURL:       fileURL,
			DocumentURL:         docURL,
			FileURL:             fileURL,
			ProcessingStatus:    rsd.ProcessingStatusPending,
			CreatedAt:           now,
			UpdatedAt:           now,
		}
		if err := s.repo.CreateDocument(ctx, doc); err != nil {
			return nil, false, err
		}
	} else {
		now := time.Now()
		updates := map[string]interface{}{
			"metadata_updated_at": &now,
		}
		if strings.TrimSpace(doc.FileURL) == "" {
			updates["file_url"] = fileURL
			updates["is_open_access"] = true
			if strings.TrimSpace(doc.OAStatus) == "" {
				updates["oa_status"] = "local"
			}
			doc.FileURL = fileURL
			doc.IsOpenAccess = true
		}
		if strings.TrimSpace(doc.Abstract) == "" && strings.TrimSpace(meta.Abstract) != "" {
			updates["abstract"] = strings.TrimSpace(meta.Abstract)
			doc.Abstract = strings.TrimSpace(meta.Abstract)
		}
		if (strings.TrimSpace(doc.Authors) == "" || strings.TrimSpace(doc.Authors) == "[]") && authorsJSON != "[]" {
			updates["authors"] = authorsJSON
			doc.Authors = authorsJSON
		}
		if len(updates) > 1 {
			_ = s.repo.UpdateDocumentMetadata(ctx, doc.ID, updates)
		}
		doc.CanManageVisibility = rsd.CanUserManageDocumentVisibility(*doc, userID, proj.OwnerID)
		if doc.CanManageVisibility {
			doc.AllowedUserIDs = rsd.ParseAllowedUserIDs(doc.AllowedUserIDsRaw)
		}
	}

	ref, alreadyExists, err := s.repo.CheckReferenceExists(ctx, meta.ProjectID, doc.ID)
	if err != nil {
		return nil, false, err
	}
	if alreadyExists && ref != nil {
		if s.docIndexer != nil {
			s.docIndexer.EnqueueDocumentIndex(doc.ID)
		}
		return &rsd.ReferenceDocumentResponse{
			ReferenceID:        ref.ID,
			ProjectID:          ref.ProjectID,
			ResearchDocumentID: ref.ResearchDocumentID,
			AddedAt:            ref.AddedAt,
			Document:           *doc,
		}, true, nil
	}

	newRef, err := s.repo.AddReference(ctx, meta.ProjectID, doc.ID)
	if err != nil {
		return nil, false, err
	}
	if s.docIndexer != nil {
		s.docIndexer.EnqueueDocumentIndex(doc.ID)
	}
	return &rsd.ReferenceDocumentResponse{
		ReferenceID:        newRef.ID,
		ProjectID:          newRef.ProjectID,
		ResearchDocumentID: newRef.ResearchDocumentID,
		AddedAt:            newRef.AddedAt,
		Document:           *doc,
	}, false, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cập nhật phân quyền hiển thị 3 cấp (PUBLIC / PROJECT / RESTRICTED)
// - Cách hoạt động : Xác thực dự án ACTIVE, tài liệu là file upload thuộc dự án,
//                    người gọi là Người tải lên (added_by) hoặc Chủ nhiệm chính;
//                    kiểm tra danh sách allowed_user_ids thuộc thành viên ACTIVE dự án.
// - Lưu ý          : Chặn thu hẹp từ PUBLIC nếu đã có dự án khác liên kết tài liệu
// --------------------------------------------------------------------------
func (s *service) UpdateDocumentVisibility(
	ctx context.Context,
	userID uint,
	projectID uint,
	docID uint,
	req rsd.UpdateDocumentVisibilityRequest,
) (*rsd.ReferenceDocumentResponse, error) {
	if projectID == 0 || docID == 0 {
		return nil, ErrDocumentNotFound
	}
	proj, err := s.projectRepo.FindByID(ctx, projectID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrProjectNotFound
		}
		return nil, err
	}
	isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, userID)
	if err != nil {
		return nil, err
	}
	if !isMember {
		return nil, ErrUnauthorizedProject
	}
	if !strings.EqualFold(strings.TrimSpace(proj.Status), projectmodel.StatusActive) {
		return nil, ErrProjectNotActive
	}

	ref, exists, err := s.repo.CheckReferenceExists(ctx, projectID, docID)
	if err != nil {
		return nil, err
	}
	if !exists || ref == nil {
		return nil, ErrDocumentNotFound
	}

	doc, err := s.repo.FindDocumentByID(ctx, docID)
	if err != nil {
		return nil, err
	}
	if doc == nil {
		return nil, ErrDocumentNotFound
	}
	if !strings.EqualFold(strings.TrimSpace(doc.Source), "upload") {
		return nil, ErrVisibilityOnlyForUpload
	}
	if !rsd.CanUserManageDocumentVisibility(*doc, userID, proj.OwnerID) {
		return nil, ErrCannotManageVisibility
	}

	nextScope, validVis := rsd.NormalizeVisibilityScope(req.VisibilityScope, "")
	if !validVis {
		return nil, ErrInvalidVisibilityScope
	}
	currentScope, _ := rsd.NormalizeVisibilityScope(doc.VisibilityScope, rsd.VisibilityProject)
	if currentScope == rsd.VisibilityPublic && nextScope != rsd.VisibilityPublic {
		otherCount, cErr := s.repo.CountOtherProjectReferences(ctx, doc.ID, projectID)
		if cErr != nil {
			return nil, cErr
		}
		if otherCount > 0 {
			return nil, ErrSharedPublicDocLocked
		}
	}

	var allowedIDs []uint
	var allowedRawPtr *string
	if nextScope == rsd.VisibilityRestricted {
		members, mErr := s.projectRepo.ListMembers(ctx, projectID)
		if mErr != nil {
			return nil, mErr
		}
		activeSet := make(map[uint]bool, len(members))
		for _, m := range members {
			activeSet[m.UserID] = true
		}
		for _, uid := range rsd.DeduplicatePositiveUint(req.AllowedUserIDs) {
			if activeSet[uid] {
				allowedIDs = append(allowedIDs, uid)
			}
		}
		allowedRawPtr = rsd.EncodeAllowedUserIDs(allowedIDs)
	}

	now := time.Now()
	updates := map[string]interface{}{
		"visibility_scope": nextScope,
		"allowed_user_ids": allowedRawPtr,
		"updated_at":       now,
	}
	if err := s.repo.UpdateDocumentMetadata(ctx, doc.ID, updates); err != nil {
		return nil, err
	}

	doc.VisibilityScope = nextScope
	doc.AllowedUserIDsRaw = allowedRawPtr
	doc.AllowedUserIDs = allowedIDs
	doc.CanManageVisibility = true
	doc.FileURL = rsd.SanitizePDFURL(doc.FileURL)
	if vis, ok := rsd.NormalizeVisibilityScope(doc.VisibilityScope, rsd.VisibilityPublic); ok {
		doc.VisibilityScope = vis
	} else {
		doc.VisibilityScope = rsd.VisibilityPublic
	}
	doc.CanManageVisibility = rsd.CanUserManageDocumentVisibility(*doc, userID, proj.OwnerID)
	if !doc.CanManageVisibility {
		doc.AllowedUserIDs = nil
	}

	return &rsd.ReferenceDocumentResponse{
		ReferenceID:        ref.ID,
		ProjectID:          ref.ProjectID,
		ResearchDocumentID: ref.ResearchDocumentID,
		AddedAt:            ref.AddedAt,
		Document:           *doc,
	}, nil
}

// ResolveAuthorizedLocalPDF xác thực định dạng tên tệp, kiểm tra quyền thành viên dự án và trả về đường dẫn đĩa an toàn
func (s *service) ResolveAuthorizedLocalPDF(ctx context.Context, userID uint, filename string) (string, error) {
	localPath, ok := configs.ResolveLocalPDFPath(filename)
	if !ok {
		return "", ErrDocumentNotFound
	}
	fileURL := configs.LocalPDFRoutePrefix + strings.TrimPrefix(strings.TrimSpace(filename), configs.LocalPDFRoutePrefix)
	allowed, err := s.repo.CanUserAccessLocalPDF(ctx, userID, fileURL)
	if err != nil {
		return "", err
	}
	if !allowed {
		return "", ErrUnauthorizedPDFFile
	}
	return localPath, nil
}

