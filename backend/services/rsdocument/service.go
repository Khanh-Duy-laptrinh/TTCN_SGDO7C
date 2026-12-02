package rsdocument

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	projectmodel "openresearch-backend/models/project"
	rsd "openresearch-backend/models/rsdocument"
	projectrepo "openresearch-backend/repo/project"
	repo "openresearch-backend/repo/rsdocument"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
)

var (
	ErrUnauthorizedProject = errors.New("bạn không có quyền truy cập hoặc chỉnh sửa tài liệu tham khảo của dự án này")
	ErrProjectNotFound     = errors.New("không tìm thấy dự án nghiên cứu")
	ErrProjectNotActive    = errors.New("chỉ có thể thêm hoặc gỡ tài liệu tham khảo khi dự án đang ở trạng thái Đang tiến hành (ACTIVE)")
	ErrDocumentNotFound    = errors.New("không tìm thấy tài liệu khoa học trong hệ thống")
)

type DocumentIndexer interface {
	EnqueueDocumentIndex(docID uint)
}

type Service interface {
	SearchDocuments(ctx context.Context, userID uint, filter rsd.DocumentFilter) (*rsd.SearchDocumentsResponse, error)
	GetDocumentDetail(ctx context.Context, userID uint, docID uint) (*rsd.EntitySearchResult, error)
	SaveReferenceToProject(ctx context.Context, userID uint, req rsd.SaveReferenceRequest) (*rsd.ReferenceDocumentResponse, bool, error)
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

		docURL := strings.TrimSpace(work.PrimaryLocation.LandingPageURL)
		if docURL == "" && cleanDOI != "" {
			docURL = "https://doi.org/" + cleanDOI
		}
		if docURL == "" {
			docURL = strings.TrimSpace(work.ID)
		}

		oaURL := strings.TrimSpace(work.OpenAccess.OaURL)
		if oaURL == "" && work.BestOALocation != nil {
			oaURL = strings.TrimSpace(work.BestOALocation.LandingPageURL)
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

	externalWarning := ""
	externalDocuments := []rsd.EntitySearchResult{}
	if scope == "all" {
		if externalResult.err != nil {
			log.Printf("[SearchDocuments] Lỗi truy vấn OpenAlex: %v", externalResult.err)
			externalWarning = "Không thể truy vấn đầy đủ nguồn OpenAlex tại thời điểm này; đang hiển thị kết quả trong hệ thống."
		} else if externalResult.response != nil {
			rawExternal := convertOpenAlexResults(externalResult.response.Results)
			for _, doc := range rawExternal {
				if matchesBooleanRules(doc, filter.Rules) && matchesRefineFilters(doc, filter) {
					externalDocuments = append(externalDocuments, doc)
				}
			}
		}
	}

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

	cleanFileURL := rsd.SanitizePDFURL(doc.FileURL)
	docURL := strings.TrimSpace(doc.DocumentURL)
	if cleanFileURL != "" && !doc.IsOpenAccess && docURL != "" && strings.EqualFold(cleanFileURL, docURL) {
		cleanFileURL = ""
	}
	if docURL == "" && doc.DOI != "" {
		docURL = "https://doi.org/" + rsd.NormalizeDOI(doc.DOI)
	}

	res := &rsd.EntitySearchResult{
		ID:              doc.ID,
		Source:          strings.TrimSpace(doc.Source),
		InSystem:        true,
		OpenAlexID:      strings.TrimSpace(doc.OpenAlexID),
		ArxivID:         strings.TrimSpace(doc.ArxivID),
		Title:           strings.TrimSpace(doc.Title),
		Authors:         doc.Authors,
		Abstract:        strings.TrimSpace(doc.Abstract),
		PublicationYear: doc.PublicationYear,
		Venue:           strings.TrimSpace(doc.Venue),
		Volume:          strings.TrimSpace(doc.Volume),
		Issue:           strings.TrimSpace(doc.Issue),
		FirstPage:       strings.TrimSpace(doc.FirstPage),
		LastPage:        strings.TrimSpace(doc.LastPage),
		Publisher:       strings.TrimSpace(doc.Publisher),
		ISSN:            strings.TrimSpace(doc.ISSN),
		Language:        strings.TrimSpace(doc.Language),
		DOI:             rsd.NormalizeDOI(doc.DOI),
		CitationCount:   doc.CitationCount,
		IsOpenAccess:    doc.IsOpenAccess,
		OAStatus:        strings.TrimSpace(doc.OAStatus),
		DocumentType:    strings.TrimSpace(doc.DocumentType),
		OpenAccessURL:   strings.TrimSpace(doc.OpenAccessURL),
		DocumentURL:     docURL,
		FileURL:         cleanFileURL,
		HasPDF:          cleanFileURL != "",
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

	docURL := strings.TrimSpace(req.DocumentURL)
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
	refs, err := s.repo.GetProjectReferences(ctx, projectID)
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

