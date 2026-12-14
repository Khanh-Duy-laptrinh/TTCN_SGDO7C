package rsdocument

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	rsdocumentmodel "openresearch-backend/models/rsdocument"

	"gorm.io/gorm"
)

type repository struct {
	db *gorm.DB
}

type Repository interface {
	EnsureVisibilitySchema(ctx context.Context) error
	FindByKey(ctx context.Context, userID uint, filter rsdocumentmodel.DocumentFilter) ([]rsdocumentmodel.EntitySearchResult, error)
	FindDocumentByID(ctx context.Context, id uint) (*rsdocumentmodel.Entity, error)
	CanUserViewDocument(ctx context.Context, docID uint, userID uint) (bool, error)
	CountOtherProjectReferences(ctx context.Context, docID uint, excludeProjectID uint) (int64, error)
	FindExistingDocument(ctx context.Context, openalexID, doi, arxivID, title string) (*rsdocumentmodel.Entity, error)
	FindExistingProjectReferenceDocument(ctx context.Context, projectID uint, openalexID, doi, fileURL, title string) (*rsdocumentmodel.Entity, error)
	CreateDocument(ctx context.Context, doc *rsdocumentmodel.Entity) error
	UpdateDocumentMetadata(ctx context.Context, id uint, updates map[string]interface{}) error
	CheckReferenceExists(ctx context.Context, projectID uint, docID uint) (*rsdocumentmodel.ReferenceDocument, bool, error)
	AddReference(ctx context.Context, projectID uint, docID uint) (*rsdocumentmodel.ReferenceDocument, error)
	GetProjectReferences(ctx context.Context, projectID uint) ([]rsdocumentmodel.ReferenceDocumentResponse, error)
	GetProjectReferencesForUser(ctx context.Context, projectID uint, viewerUserID uint, projectOwnerID uint) ([]rsdocumentmodel.ReferenceDocumentResponse, error)
	GetUserProjectTagsForDocuments(ctx context.Context, userID uint, docIDs []uint) (map[uint][]rsdocumentmodel.ProjectTag, error)
	RemoveReference(ctx context.Context, projectID uint, docID uint) error
	NormalizeLegacyAuthors(ctx context.Context) error
	CanUserAccessLocalPDF(ctx context.Context, userID uint, fileURL string) (bool, error)
}

type ExternalAPIRepository interface {
	FetchFromOpenAlex(ctx context.Context,
		filter rsdocumentmodel.DocumentFilter,
	) (*rsdocumentmodel.OpenAlexResponse, error)
	FetchWorkByDOI(ctx context.Context, doi string) (*rsdocumentmodel.WorkItem, error)
}

type externalRepository struct {
	client *http.Client
	mailto string
}

func NewExternalRepository(client *http.Client, mailto string) ExternalAPIRepository {
	return &externalRepository{
		client: client,
		mailto: mailto,
	}
}

// formatOpenAlexTerm chuẩn hóa từ khóa trước khi ghép vào tham số search= của OpenAlex
func formatOpenAlexTerm(raw string) string {
	phrases, words := rsdocumentmodel.ExtractSearchTokens(raw)
	parts := make([]string, 0, len(phrases)+len(words))
	for _, p := range phrases {
		parts = append(parts, fmt.Sprintf(`"%s"`, p))
	}
	replacer := strings.NewReplacer(":", " ", "(", " ", ")", " ", "[", " ", "]", " ", "{", " ", "}", " ", "|", " ", ",", " ")
	for _, w := range words {
		clean := strings.TrimSpace(replacer.Replace(w))
		if clean != "" {
			parts = append(parts, clean)
		}
	}
	return strings.Join(parts, " AND ")
}

// buildOpenAlexFilterValue làm sạch chuỗi đưa vào filter=<field>.search:... của OpenAlex
func buildOpenAlexFilterValue(raw string) string {
	phrases, words := rsdocumentmodel.ExtractSearchTokens(raw)
	parts := make([]string, 0, len(phrases)+len(words))
	parts = append(parts, phrases...)
	parts = append(parts, words...)
	// Dấu phẩy là ký tự phân cách các filter của OpenAlex nên thay bằng khoảng trắng
	return strings.TrimSpace(strings.ReplaceAll(strings.Join(parts, " "), ",", " "))
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Phân giải tên tạp chí/hội nghị sang danh sách OpenAlex Source ID (S...)
// - Cách hoạt động : Truy vấn nhanh /sources?search=<venue> của OpenAlex để lấy
//                    tối đa 5 source ID tương ứng thay vì dùng field display_name.search
//                    (vốn không được OpenAlex hỗ trợ tại endpoint /works)
// - Lưu ý          : Trả về slice rỗng nếu không tìm thấy hoặc gặp lỗi mạng
// --------------------------------------------------------------------------
func (r *externalRepository) resolveOpenAlexSourceIDs(ctx context.Context, venueName string) []string {
	cleanVenue := buildOpenAlexFilterValue(venueName)
	if cleanVenue == "" {
		return nil
	}

	params := url.Values{}
	params.Set("search", cleanVenue)
	params.Set("per-page", "5")
	params.Set("select", "id,display_name")
	if r.mailto != "" {
		params.Set("mailto", r.mailto)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.openalex.org/sources?"+params.Encode(), nil)
	if err != nil {
		return nil
	}

	httpClient := r.client
	if httpClient == nil {
		httpClient = http.DefaultClient
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil
	}

	var payload struct {
		Results []struct {
			ID          string `json:"id"`
			DisplayName string `json:"display_name"`
		} `json:"results"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil
	}

	lowerVenue := strings.ToLower(cleanVenue)
	exactMatches := make([]string, 0, len(payload.Results))
	allMatches := make([]string, 0, len(payload.Results))
	for _, src := range payload.Results {
		shortID := strings.TrimPrefix(strings.TrimSpace(src.ID), "https://openalex.org/")
		if shortID == "" {
			continue
		}
		allMatches = append(allMatches, shortID)
		if strings.Contains(strings.ToLower(src.DisplayName), lowerVenue) ||
			strings.Contains(lowerVenue, strings.ToLower(src.DisplayName)) {
			exactMatches = append(exactMatches, shortID)
		}
	}
	if len(exactMatches) > 0 {
		return exactMatches
	}
	return allMatches
}

// resolveUniformOrField kiểm tra xem toàn bộ quy tắc không-NOT có cùng một trường chuyên biệt (author/doi)
// khi biểu thức có toán tử OR hay không để tận dụng cú pháp OR '|' của OpenAlex filter=
func resolveUniformOrField(rules []rsdocumentmodel.QueryRule) (string, []string) {
	targetField := ""
	values := make([]string, 0, len(rules))
	for _, r := range rules {
		val := strings.TrimSpace(r.Value)
		if val == "" {
			continue
		}
		op := strings.ToUpper(strings.TrimSpace(r.Operator))
		if op == "NOT" {
			return "", nil
		}
		field := strings.ToLower(strings.TrimSpace(r.Field))
		if field != "author" && field != "doi" {
			return "", nil
		}
		if targetField == "" {
			targetField = field
		} else if targetField != field {
			return "", nil
		}
		values = append(values, val)
	}
	if targetField == "" || len(values) == 0 {
		return "", nil
	}
	return targetField, values
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Biên dịch []QueryRule + DocumentFilter thành URL truy vấn OpenAlex /works
// - Cách hoạt động :
//   1. Nếu không có nhánh OR: đẩy trực tiếp bộ lọc theo từng trường (title.search,
//      abstract.search, raw_author_name.search, primary_location.source.id, doi) vào filter=
//      để đạt độ chính xác cao nhất; trường "all" đưa vào search=.
//   2. Nếu có nhánh OR cùng trường author/doi: dùng cú pháp OR '|' trên filter=;
//      trường hợp hỗn hợp thì biên dịch chuỗi logic (AND / OR / NOT) vào search=.
// - Lưu ý          : Kết quả trả về tiếp tục qua hàm hậu kiểm Boolean tại Service
// --------------------------------------------------------------------------
func (r *externalRepository) FetchFromOpenAlex(
	ctx context.Context,
	filter rsdocumentmodel.DocumentFilter,
) (*rsdocumentmodel.OpenAlexResponse, error) {
	const baseURL = "https://api.openalex.org/works"

	params := url.Values{}
	filterParts := make([]string, 0, 8)

	// Gom danh sách rule hợp lệ (ưu tiên Rules; nếu không có thì dùng Keyword đơn)
	rules := filter.Rules
	if len(rules) == 0 && strings.TrimSpace(filter.Keyword) != "" {
		rules = []rsdocumentmodel.QueryRule{
			{Operator: "AND", Field: "all", Value: strings.TrimSpace(filter.Keyword)},
		}
	}

	hasOrRule := false
	for idx, rule := range rules {
		if idx > 0 && strings.ToUpper(strings.TrimSpace(rule.Operator)) == "OR" {
			hasOrRule = true
			break
		}
	}

	var positiveSearchExpr string
	var notTerms []string

	if hasOrRule {
		if uniformField, vals := resolveUniformOrField(rules); uniformField == "author" {
			cleaned := make([]string, 0, len(vals))
			for _, v := range vals {
				if cv := buildOpenAlexFilterValue(v); cv != "" {
					cleaned = append(cleaned, cv)
				}
			}
			if len(cleaned) > 0 {
				filterParts = append(filterParts, "raw_author_name.search:"+strings.Join(cleaned, "|"))
			}
		} else if uniformField == "doi" {
			cleaned := make([]string, 0, len(vals))
			for _, v := range vals {
				if cd := rsdocumentmodel.NormalizeDOI(v); cd != "" {
					cleaned = append(cleaned, cd)
				}
			}
			if len(cleaned) > 0 {
				filterParts = append(filterParts, "doi:"+strings.Join(cleaned, "|"))
			}
		} else {
			// Biểu thức có toán tử OR hỗn hợp: dựng công thức search Boolean thống nhất
			for _, rule := range rules {
				term := formatOpenAlexTerm(rule.Value)
				if term == "" {
					continue
				}
				op := strings.ToUpper(strings.TrimSpace(rule.Operator))
				switch op {
				case "OR":
					if positiveSearchExpr == "" {
						positiveSearchExpr = "(" + term + ")"
					} else {
						positiveSearchExpr = "(" + positiveSearchExpr + " OR (" + term + "))"
					}
				case "NOT":
					notTerms = append(notTerms, "("+term+")")
				default: // AND
					if positiveSearchExpr == "" {
						positiveSearchExpr = "(" + term + ")"
					} else {
						positiveSearchExpr = "(" + positiveSearchExpr + " AND (" + term + "))"
					}
				}
			}
		}
	} else {
		// Không có OR: tận dụng bộ lọc trường chuyên sâu hợp lệ của OpenAlex
		allTerms := make([]string, 0, len(rules))
		for _, rule := range rules {
			op := strings.ToUpper(strings.TrimSpace(rule.Operator))
			field := strings.ToLower(strings.TrimSpace(rule.Field))
			if op == "NOT" {
				if term := formatOpenAlexTerm(rule.Value); term != "" {
					notTerms = append(notTerms, "("+term+")")
				}
				continue
			}

			cleanFilterVal := buildOpenAlexFilterValue(rule.Value)
			if cleanFilterVal == "" {
				continue
			}
			switch field {
			case "title":
				filterParts = append(filterParts, "title.search:"+cleanFilterVal)
			case "abstract":
				filterParts = append(filterParts, "abstract.search:"+cleanFilterVal)
			case "author":
				filterParts = append(filterParts, "raw_author_name.search:"+cleanFilterVal)
			case "venue":
				if srcIDs := r.resolveOpenAlexSourceIDs(ctx, rule.Value); len(srcIDs) > 0 {
					filterParts = append(filterParts, "primary_location.source.id:"+strings.Join(srcIDs, "|"))
				} else if term := formatOpenAlexTerm(rule.Value); term != "" {
					allTerms = append(allTerms, "("+term+")")
				}
			case "doi":
				if cleanDOI := rsdocumentmodel.NormalizeDOI(rule.Value); cleanDOI != "" {
					filterParts = append(filterParts, "doi:"+cleanDOI)
				}
			default: // "all"
				if term := formatOpenAlexTerm(rule.Value); term != "" {
					allTerms = append(allTerms, "("+term+")")
				}
			}
		}
		if len(allTerms) > 0 {
			positiveSearchExpr = strings.Join(allTerms, " AND ")
		}
	}

	// Các điều kiện tinh chỉnh (Refine panel bên phải) luôn áp dụng ở mức AND
	if cleanDOI := rsdocumentmodel.NormalizeDOI(filter.DOI); cleanDOI != "" {
		filterParts = append(filterParts, "doi:"+cleanDOI)
	}
	if filter.YearFrom > 0 {
		filterParts = append(filterParts, fmt.Sprintf("from_publication_date:%d-01-01", filter.YearFrom))
	}
	if filter.YearTo > 0 {
		filterParts = append(filterParts, fmt.Sprintf("to_publication_date:%d-12-31", filter.YearTo))
	}
	if strings.TrimSpace(filter.AuthorName) != "" {
		if cleanAuthor := buildOpenAlexFilterValue(filter.AuthorName); cleanAuthor != "" {
			filterParts = append(filterParts, "raw_author_name.search:"+cleanAuthor)
		}
	}
	if strings.TrimSpace(filter.Venue) != "" {
		if srcIDs := r.resolveOpenAlexSourceIDs(ctx, filter.Venue); len(srcIDs) > 0 {
			filterParts = append(filterParts, "primary_location.source.id:"+strings.Join(srcIDs, "|"))
		} else if term := formatOpenAlexTerm(filter.Venue); term != "" {
			if positiveSearchExpr == "" {
				positiveSearchExpr = "(" + term + ")"
			} else {
				positiveSearchExpr = "(" + positiveSearchExpr + ") AND (" + term + ")"
			}
		}
	}

	if positiveSearchExpr != "" {
		finalSearch := positiveSearchExpr
		if len(notTerms) > 0 {
			finalSearch = finalSearch + " NOT " + strings.Join(notTerms, " NOT ")
		}
		params.Set("search", finalSearch)
	}
	if filter.MinCitations > 0 {
		filterParts = append(filterParts, fmt.Sprintf("cited_by_count:>%d", filter.MinCitations-1))
	}
	if filter.IsOpenAccess != nil {
		filterParts = append(filterParts, fmt.Sprintf("is_oa:%t", *filter.IsOpenAccess))
	} else if filter.HasPDF != nil && *filter.HasPDF {
		// Bài có file PDF miễn phí trên OpenAlex phần lớn nằm trong nhóm Open Access
		filterParts = append(filterParts, "is_oa:true")
	}
	if cleanOAStatus := strings.ToLower(strings.TrimSpace(filter.OAStatus)); cleanOAStatus != "" {
		filterParts = append(filterParts, "open_access.oa_status:"+cleanOAStatus)
	}

	orderDir := "desc"
	if strings.EqualFold(strings.TrimSpace(filter.Order), "asc") {
		orderDir = "asc"
	}
	switch strings.ToLower(strings.TrimSpace(filter.SortBy)) {
	case "citations":
		params.Set("sort", "cited_by_count:"+orderDir)
	case "year":
		params.Set("sort", "publication_year:"+orderDir)
	}

	params.Set("per-page", "100")
	params.Set("page", "1")
	if len(filterParts) > 0 {
		params.Set("filter", strings.Join(filterParts, ","))
	}

	params.Set("select", "id,doi,title,type,language,authorships,abstract_inverted_index,publication_year,biblio,primary_location,best_oa_location,cited_by_count,open_access")
	if r.mailto != "" {
		params.Set("mailto", r.mailto)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"?"+params.Encode(), nil)
	if err != nil {
		return nil, fmt.Errorf("create OpenAlex request: %w", err)
	}

	httpClient := r.client
	if httpClient == nil {
		httpClient = http.DefaultClient
	}

	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("call OpenAlex: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("OpenAlex returned status %d", resp.StatusCode)
	}

	var data rsdocumentmodel.OpenAlexResponse
	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil {
		return nil, fmt.Errorf("decode OpenAlex response: %w", err)
	}

	return &data, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tra cứu chi tiết 1 bài báo trên OpenAlex theo mã DOI
// - Cách hoạt động : Chuẩn hóa DOI, gọi endpoint /works/https://doi.org/<doi>
//                    kèm tham số mailto để lấy đầy đủ Authors, Venue, Year, Abstract
// - Lưu ý          : Trả (nil, nil) khi DOI không tồn tại trên OpenAlex (404)
// --------------------------------------------------------------------------
func (r *externalRepository) FetchWorkByDOI(
	ctx context.Context,
	doi string,
) (*rsdocumentmodel.WorkItem, error) {
	cleanDOI := rsdocumentmodel.NormalizeDOI(doi)
	if cleanDOI == "" {
		return nil, nil
	}

	reqURL := "https://api.openalex.org/works/https://doi.org/" + url.PathEscape(cleanDOI)
	if r.mailto != "" {
		reqURL += "?mailto=" + url.QueryEscape(r.mailto)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, err
	}

	httpClient := r.client
	if httpClient == nil {
		httpClient = http.DefaultClient
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return nil, nil
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("OpenAlex DOI lookup returned status %d", resp.StatusCode)
	}

	var item rsdocumentmodel.WorkItem
	if err := json.NewDecoder(resp.Body).Decode(&item); err != nil {
		return nil, fmt.Errorf("decode OpenAlex DOI work: %w", err)
	}
	return &item, nil
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

// buildSQLClauseForColumn ghép điều kiện LIKE tham số hóa cho cụm từ và từ khóa rời trên 1 biểu thức cột
func buildSQLClauseForColumn(colExpr string, phrases []string, words []string) (string, []interface{}) {
	parts := make([]string, 0, len(phrases)+len(words))
	args := make([]interface{}, 0, len(phrases)+len(words))
	for _, p := range phrases {
		parts = append(parts, colExpr+" LIKE ?")
		args = append(args, "%"+p+"%")
	}
	for _, w := range words {
		parts = append(parts, colExpr+" LIKE ?")
		args = append(args, "%"+w+"%")
	}
	if len(parts) == 0 {
		return "", nil
	}
	if len(parts) == 1 {
		return parts[0], args
	}
	return "(" + strings.Join(parts, " AND ") + ")", args
}

// buildSQLClauseForRule chuyển một QueryRule sang biểu thức SQL an toàn với tham số ?
func buildSQLClauseForRule(rule rsdocumentmodel.QueryRule) (string, []interface{}) {
	phrases, words := rsdocumentmodel.ExtractSearchTokens(rule.Value)
	if len(phrases) == 0 && len(words) == 0 {
		return "", nil
	}

	field := strings.ToLower(strings.TrimSpace(rule.Field))
	switch field {
	case "title":
		return buildSQLClauseForColumn("LOWER(COALESCE(rd.title, ''))", phrases, words)
	case "author":
		return buildSQLClauseForColumn("LOWER(COALESCE(CAST(rd.authors AS CHAR), ''))", phrases, words)
	case "abstract":
		return buildSQLClauseForColumn("LOWER(COALESCE(rd.abstract, ''))", phrases, words)
	case "venue":
		return buildSQLClauseForColumn("LOWER(COALESCE(rd.venue, ''))", phrases, words)
	case "doi":
		if cleanDOI := rsdocumentmodel.NormalizeDOI(rule.Value); cleanDOI != "" {
			return "LOWER(COALESCE(rd.doi, '')) LIKE ?", []interface{}{"%" + cleanDOI + "%"}
		}
		return buildSQLClauseForColumn("LOWER(COALESCE(rd.doi, ''))", phrases, words)
	default: // "all"
		cols := []string{
			"LOWER(COALESCE(rd.title, ''))",
			"LOWER(COALESCE(CAST(rd.authors AS CHAR), ''))",
			"LOWER(COALESCE(rd.abstract, ''))",
			"LOWER(COALESCE(rd.venue, ''))",
			"LOWER(COALESCE(rd.doi, ''))",
		}
		orParts := make([]string, 0, len(cols))
		allArgs := make([]interface{}, 0, len(cols)*(len(phrases)+len(words)))
		for _, col := range cols {
			subClause, subArgs := buildSQLClauseForColumn(col, phrases, words)
			if subClause != "" {
				orParts = append(orParts, subClause)
				allArgs = append(allArgs, subArgs...)
			}
		}
		if len(orParts) == 0 {
			return "", nil
		}
		return "(" + strings.Join(orParts, " OR ") + ")", allArgs
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Truy vấn bài báo trong MySQL (Kho hệ thống hoặc Tài liệu thuộc Dự án)
// - Cách hoạt động :
//   1. Hỗ trợ scope="project" (JOIN/EXISTS qua reference_document thuộc dự án hợp lệ của user)
//      và scope="system" / "all" trên toàn bảng research_document.
//   2. Dịch mảng filter.Rules (AND / OR / NOT) thành cây điều kiện tham số hóa (?).
//   3. Áp dụng các bộ lọc tinh chỉnh (DOI, năm, tác giả, venue, trích dẫn, OA, oa_status).
// - Lưu ý          : Loại bỏ cột full_text khi liệt kê tìm kiếm để tối ưu băng thông DB
// --------------------------------------------------------------------------
func (r *repository) FindByKey(ctx context.Context, userID uint, filter rsdocumentmodel.DocumentFilter) ([]rsdocumentmodel.EntitySearchResult, error) {
	query := r.db.WithContext(ctx).
		Table("research_document AS rd").
		Select("rd.id, rd.added_by, rd.source, rd.visibility_scope, rd.allowed_user_ids, rd.openalex_id, rd.arxiv_id, rd.title, rd.authors, rd.abstract, rd.publication_year, rd.venue, rd.volume, rd.issue, rd.first_page, rd.last_page, rd.publisher, rd.issn, rd.language, rd.document_type, rd.doi, rd.citation_count, rd.is_open_access, rd.oa_status, rd.open_access_url, rd.document_url, rd.file_url")

	scope := strings.ToLower(strings.TrimSpace(filter.Scope))
	if scope == "project" {
		if userID == 0 {
			return []rsdocumentmodel.EntitySearchResult{}, nil
		}
		visSQL := rsdocumentmodel.ProjectDocumentVisibilitySQL("rd", "p")
		visArgs := rsdocumentmodel.ProjectDocumentVisibilityArgs(userID)
		if filter.ProjectID > 0 {
			args := append([]interface{}{filter.ProjectID, userID, userID}, visArgs...)
			query = query.Where(
				`EXISTS (
					SELECT 1 FROM reference_document ref
					INNER JOIN project p ON p.id = ref.project_id
					WHERE ref.research_document_id = rd.id
					  AND ref.project_id = ?
					  AND UPPER(p.status) <> 'ARCHIVED'
					  AND (p.owner_id = ? OR EXISTS (
					      SELECT 1 FROM project_member pm
					      WHERE pm.project_id = p.id AND pm.user_id = ? AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL
					  ))
					  AND `+visSQL+`
				)`,
				args...,
			)
		} else {
			args := append([]interface{}{userID, userID}, visArgs...)
			query = query.Where(
				`EXISTS (
					SELECT 1 FROM reference_document ref
					INNER JOIN project p ON p.id = ref.project_id
					WHERE ref.research_document_id = rd.id
					  AND UPPER(p.status) <> 'ARCHIVED'
					  AND (p.owner_id = ? OR EXISTS (
					      SELECT 1 FROM project_member pm
					      WHERE pm.project_id = p.id AND pm.user_id = ? AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL
					  ))
					  AND `+visSQL+`
				)`,
				args...,
			)
		}
	} else {
		query = query.Where(
			rsdocumentmodel.GlobalDocumentVisibilitySQL("rd"),
			rsdocumentmodel.GlobalDocumentVisibilityArgs(userID)...,
		)
	}

	// Xử lý tổ hợp điều kiện Boolean (AND / OR / NOT) từ Query Builder
	rules := filter.Rules
	if len(rules) == 0 && strings.TrimSpace(filter.Keyword) != "" {
		rules = []rsdocumentmodel.QueryRule{
			{Operator: "AND", Field: "all", Value: strings.TrimSpace(filter.Keyword)},
		}
	}

	var exprSQL string
	var exprArgs []interface{}
	ruleCount := 0
	for _, rule := range rules {
		clause, args := buildSQLClauseForRule(rule)
		if clause == "" {
			continue
		}
		op := strings.ToUpper(strings.TrimSpace(rule.Operator))
		if ruleCount == 0 {
			if op == "NOT" {
				exprSQL = "NOT (" + clause + ")"
			} else {
				exprSQL = "(" + clause + ")"
			}
			exprArgs = append(exprArgs, args...)
			ruleCount++
			continue
		}
		switch op {
		case "OR":
			exprSQL = "(" + exprSQL + " OR (" + clause + "))"
		case "NOT":
			exprSQL = "(" + exprSQL + " AND NOT (" + clause + "))"
		default:
			exprSQL = "(" + exprSQL + " AND (" + clause + "))"
		}
		exprArgs = append(exprArgs, args...)
		ruleCount++
	}
	if exprSQL != "" {
		query = query.Where(exprSQL, exprArgs...)
	}

	// Các bộ lọc Refine Results
	if cleanDOI := rsdocumentmodel.NormalizeDOI(filter.DOI); cleanDOI != "" {
		query = query.Where("LOWER(COALESCE(rd.doi, '')) LIKE ?", "%"+cleanDOI+"%")
	}
	if filter.YearFrom > 0 {
		query = query.Where("rd.publication_year >= ?", filter.YearFrom)
	}
	if filter.YearTo > 0 {
		query = query.Where("rd.publication_year > 0 AND rd.publication_year <= ?", filter.YearTo)
	}
	if filter.MinCitations > 0 {
		query = query.Where("rd.citation_count >= ?", filter.MinCitations)
	}
	if filter.IsOpenAccess != nil {
		query = query.Where("rd.is_open_access = ?", *filter.IsOpenAccess)
	}
	if cleanOAStatus := strings.ToLower(strings.TrimSpace(filter.OAStatus)); cleanOAStatus != "" {
		query = query.Where("LOWER(COALESCE(rd.oa_status, '')) = ?", cleanOAStatus)
	}
	if strings.TrimSpace(filter.AuthorName) != "" {
		query = query.Where("LOWER(COALESCE(CAST(rd.authors AS CHAR), '')) LIKE ?", "%"+strings.ToLower(strings.TrimSpace(filter.AuthorName))+"%")
	}
	if strings.TrimSpace(filter.Venue) != "" {
		query = query.Where("LOWER(COALESCE(rd.venue, '')) LIKE ?", "%"+strings.ToLower(strings.TrimSpace(filter.Venue))+"%")
	}

	var rows []rsdocumentmodel.Entity
	if err := query.Order("rd.updated_at DESC, rd.id DESC").Find(&rows).Error; err != nil {
		return nil, err
	}

	results := make([]rsdocumentmodel.EntitySearchResult, 0, len(rows))
	for _, row := range rows {
		cleanFileURL := rsdocumentmodel.SanitizePDFURL(row.FileURL)
		docURL := strings.TrimSpace(row.DocumentURL)
		// Chặn dữ liệu cũ từng lưu nhầm document_url không mở vào file_url
		if cleanFileURL != "" && !row.IsOpenAccess && docURL != "" && strings.EqualFold(cleanFileURL, docURL) {
			cleanFileURL = ""
		}
		if docURL == "" && row.DOI != "" {
			docURL = "https://doi.org/" + rsdocumentmodel.NormalizeDOI(row.DOI)
		}

		visScope, validVis := rsdocumentmodel.NormalizeVisibilityScope(row.VisibilityScope, rsdocumentmodel.VisibilityPublic)
		if !validVis {
			visScope = rsdocumentmodel.VisibilityPublic
		}
		canManage := rsdocumentmodel.CanUserManageDocumentVisibility(row, userID, 0)
		var allowedIDs []uint
		if canManage {
			allowedIDs = rsdocumentmodel.ParseAllowedUserIDs(row.AllowedUserIDsRaw)
		}

		results = append(results, rsdocumentmodel.EntitySearchResult{
			ID:                  row.ID,
			AddedBy:             row.AddedBy,
			Source:              strings.TrimSpace(row.Source),
			VisibilityScope:     visScope,
			AllowedUserIDs:      allowedIDs,
			CanManageVisibility: canManage,
			InSystem:            true,
			OpenAlexID:          strings.TrimSpace(row.OpenAlexID),
			ArxivID:             strings.TrimSpace(row.ArxivID),
			Title:               strings.TrimSpace(row.Title),
			Authors:             row.Authors,
			Abstract:            strings.TrimSpace(row.Abstract),
			PublicationYear:     row.PublicationYear,
			Venue:               strings.TrimSpace(row.Venue),
			Volume:              strings.TrimSpace(row.Volume),
			Issue:               strings.TrimSpace(row.Issue),
			FirstPage:           strings.TrimSpace(row.FirstPage),
			LastPage:            strings.TrimSpace(row.LastPage),
			Publisher:           strings.TrimSpace(row.Publisher),
			ISSN:                strings.TrimSpace(row.ISSN),
			Language:            strings.TrimSpace(row.Language),
			DOI:                 rsdocumentmodel.NormalizeDOI(row.DOI),
			CitationCount:       row.CitationCount,
			IsOpenAccess:        row.IsOpenAccess,
			OAStatus:            strings.TrimSpace(row.OAStatus),
			DocumentType:        strings.TrimSpace(row.DocumentType),
			OpenAccessURL:       strings.TrimSpace(row.OpenAccessURL),
			DocumentURL:         docURL,
			FileURL:             cleanFileURL,
			HasPDF:              cleanFileURL != "",
		})
	}
	return results, nil
}

type docProjectRow struct {
	DocumentID  uint   `gorm:"column:doc_id"`
	ProjectID   uint   `gorm:"column:project_id"`
	ProjectName string `gorm:"column:project_name"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lấy danh sách dự án hợp lệ mà user đang lưu từng bài báo tham khảo
// - Cách hoạt động : Lọc qua reference_document + project (khác ARCHIVED) + project_member ACTIVE
// - Lưu ý          : Bảo mật dữ liệu — tuyệt đối không trả dự án của người khác cho user gọi API
// --------------------------------------------------------------------------
func (r *repository) GetUserProjectTagsForDocuments(ctx context.Context, userID uint, docIDs []uint) (map[uint][]rsdocumentmodel.ProjectTag, error) {
	tagMap := make(map[uint][]rsdocumentmodel.ProjectTag)
	if userID == 0 || len(docIDs) == 0 {
		return tagMap, nil
	}

	var rows []docProjectRow
	queryArgs := []interface{}{docIDs, userID, userID}
	queryArgs = append(queryArgs, rsdocumentmodel.ProjectDocumentVisibilityArgs(userID)...)
	err := r.db.WithContext(ctx).Raw(`
		SELECT
			ref.research_document_id AS doc_id,
			p.id AS project_id,
			p.project_name
		FROM reference_document ref
		INNER JOIN project p ON p.id = ref.project_id
		INNER JOIN research_document rd ON rd.id = ref.research_document_id
		WHERE ref.research_document_id IN ?
		  AND UPPER(p.status) <> 'ARCHIVED'
		  AND (p.owner_id = ? OR EXISTS (
		      SELECT 1 FROM project_member pm
		      WHERE pm.project_id = p.id
		        AND pm.user_id = ?
		        AND pm.status = 'ACTIVE'
		        AND pm.leave_at IS NULL
		  ))
		  AND `+rsdocumentmodel.ProjectDocumentVisibilitySQL("rd", "p")+`
		ORDER BY ref.added_at DESC, p.id DESC
	`, queryArgs...).Scan(&rows).Error
	if err != nil {
		return nil, err
	}

	for _, row := range rows {
		tagMap[row.DocumentID] = append(tagMap[row.DocumentID], rsdocumentmodel.ProjectTag{
			ProjectID:   row.ProjectID,
			ProjectCode: fmt.Sprintf("PRJ-%03d", row.ProjectID),
			ProjectName: row.ProjectName,
		})
	}
	return tagMap, nil
}

func (r *repository) FindDocumentByID(ctx context.Context, id uint) (*rsdocumentmodel.Entity, error) {
	var doc rsdocumentmodel.Entity
	if err := r.db.WithContext(ctx).First(&doc, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	doc.HasFullText = strings.TrimSpace(doc.FullText) != ""
	vis, valid := rsdocumentmodel.NormalizeVisibilityScope(doc.VisibilityScope, rsdocumentmodel.VisibilityPublic)
	if !valid {
		vis = rsdocumentmodel.VisibilityPublic
	}
	doc.VisibilityScope = vis
	doc.AllowedUserIDs = rsdocumentmodel.ParseAllowedUserIDs(doc.AllowedUserIDsRaw)
	return &doc, nil
}

// CanUserViewDocument xác thực người dùng có quyền xem bản ghi research_document hay không
func (r *repository) CanUserViewDocument(ctx context.Context, docID uint, userID uint) (bool, error) {
	if docID == 0 || userID == 0 {
		return false, nil
	}
	var count int64
	args := append([]interface{}{docID}, rsdocumentmodel.GlobalDocumentVisibilityArgs(userID)...)
	query := "SELECT COUNT(*) FROM research_document rd WHERE rd.id = ? AND " + rsdocumentmodel.GlobalDocumentVisibilitySQL("rd")
	if err := r.db.WithContext(ctx).Raw(query, args...).Scan(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

// CountOtherProjectReferences đếm số dự án khác (chưa ẩn) cũng đang liên kết tới cùng research_document_id
func (r *repository) CountOtherProjectReferences(ctx context.Context, docID uint, excludeProjectID uint) (int64, error) {
	if docID == 0 {
		return 0, nil
	}
	var count int64
	err := r.db.WithContext(ctx).Raw(`
		SELECT COUNT(*)
		FROM reference_document ref
		INNER JOIN project p ON p.id = ref.project_id
		WHERE ref.research_document_id = ?
		  AND ref.project_id <> ?
		  AND UPPER(COALESCE(p.status, 'ACTIVE')) <> 'ARCHIVED'
	`, docID, excludeProjectID).Scan(&count).Error
	return count, err
}

func (r *repository) FindExistingDocument(ctx context.Context, openalexID, doi, arxivID, title string) (*rsdocumentmodel.Entity, error) {
	// Chỉ tái sử dụng tài liệu phạm vi PUBLIC để tránh trộn lẫn tài liệu PDF riêng tư giữa các dự án
	// 1. Kiểm tra theo DOI (chuẩn hóa loại bỏ prefix https://doi.org/)
	cleanDOI := strings.ToLower(strings.TrimSpace(doi))
	cleanDOI = strings.TrimPrefix(cleanDOI, "https://doi.org/")
	cleanDOI = strings.TrimPrefix(cleanDOI, "http://doi.org/")
	cleanDOI = strings.TrimSpace(cleanDOI)

	if cleanDOI != "" {
		var doc rsdocumentmodel.Entity
		err := r.db.WithContext(ctx).
			Where("UPPER(COALESCE(visibility_scope, 'PUBLIC')) = ? AND (LOWER(TRIM(doi)) = ? OR doi LIKE ?)", rsdocumentmodel.VisibilityPublic, cleanDOI, "%"+cleanDOI+"%").
			First(&doc).Error
		if err == nil {
			doc.AllowedUserIDs = rsdocumentmodel.ParseAllowedUserIDs(doc.AllowedUserIDsRaw)
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	// 2. Kiểm tra theo OpenAlex ID
	cleanOpenAlex := strings.TrimSpace(openalexID)
	if cleanOpenAlex != "" {
		var doc rsdocumentmodel.Entity
		err := r.db.WithContext(ctx).
			Where("UPPER(COALESCE(visibility_scope, 'PUBLIC')) = ? AND (openalex_id = ? OR openalex_id LIKE ?)", rsdocumentmodel.VisibilityPublic, cleanOpenAlex, "%"+cleanOpenAlex+"%").
			First(&doc).Error
		if err == nil {
			doc.AllowedUserIDs = rsdocumentmodel.ParseAllowedUserIDs(doc.AllowedUserIDsRaw)
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	// 3. Kiểm tra theo Arxiv ID
	cleanArxiv := strings.TrimSpace(arxivID)
	if cleanArxiv != "" {
		var doc rsdocumentmodel.Entity
		err := r.db.WithContext(ctx).
			Where("UPPER(COALESCE(visibility_scope, 'PUBLIC')) = ? AND arxiv_id = ?", rsdocumentmodel.VisibilityPublic, cleanArxiv).
			First(&doc).Error
		if err == nil {
			doc.AllowedUserIDs = rsdocumentmodel.ParseAllowedUserIDs(doc.AllowedUserIDsRaw)
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	// 4. Kiểm tra theo tiêu đề (title)
	cleanTitle := strings.ToLower(strings.TrimSpace(title))
	if cleanTitle != "" {
		var doc rsdocumentmodel.Entity
		err := r.db.WithContext(ctx).
			Where("UPPER(COALESCE(visibility_scope, 'PUBLIC')) = ? AND LOWER(TRIM(title)) = ?", rsdocumentmodel.VisibilityPublic, cleanTitle).
			First(&doc).Error
		if err == nil {
			doc.AllowedUserIDs = rsdocumentmodel.ParseAllowedUserIDs(doc.AllowedUserIDsRaw)
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	return nil, nil
}

// FindExistingProjectReferenceDocument kiểm tra ngay trong phạm vi 1 dự án xem đã lưu tệp PDF hoặc bài báo trùng hay chưa
func (r *repository) FindExistingProjectReferenceDocument(ctx context.Context, projectID uint, openalexID, doi, fileURL, title string) (*rsdocumentmodel.Entity, error) {
	if projectID == 0 {
		return nil, nil
	}
	base := r.db.WithContext(ctx).
		Table("research_document AS rd").
		Select("rd.*").
		Joins("INNER JOIN reference_document ref ON ref.research_document_id = rd.id").
		Where("ref.project_id = ?", projectID)

	if cleanFile := strings.TrimSpace(fileURL); cleanFile != "" {
		var doc rsdocumentmodel.Entity
		err := base.Session(&gorm.Session{}).Where("rd.file_url = ?", cleanFile).First(&doc).Error
		if err == nil {
			doc.AllowedUserIDs = rsdocumentmodel.ParseAllowedUserIDs(doc.AllowedUserIDsRaw)
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	if cleanDOI := rsdocumentmodel.NormalizeDOI(doi); cleanDOI != "" {
		var doc rsdocumentmodel.Entity
		err := base.Session(&gorm.Session{}).Where("LOWER(TRIM(rd.doi)) = ?", cleanDOI).First(&doc).Error
		if err == nil {
			doc.AllowedUserIDs = rsdocumentmodel.ParseAllowedUserIDs(doc.AllowedUserIDsRaw)
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	if cleanOA := strings.TrimSpace(openalexID); cleanOA != "" {
		var doc rsdocumentmodel.Entity
		err := base.Session(&gorm.Session{}).Where("rd.openalex_id = ?", cleanOA).First(&doc).Error
		if err == nil {
			doc.AllowedUserIDs = rsdocumentmodel.ParseAllowedUserIDs(doc.AllowedUserIDsRaw)
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	if cleanTitle := strings.ToLower(strings.TrimSpace(title)); cleanTitle != "" {
		var doc rsdocumentmodel.Entity
		err := base.Session(&gorm.Session{}).Where("LOWER(TRIM(rd.title)) = ?", cleanTitle).First(&doc).Error
		if err == nil {
			doc.AllowedUserIDs = rsdocumentmodel.ParseAllowedUserIDs(doc.AllowedUserIDsRaw)
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	return nil, nil
}

func (r *repository) CreateDocument(ctx context.Context, doc *rsdocumentmodel.Entity) error {
	return r.db.WithContext(ctx).Create(doc).Error
}

func (r *repository) UpdateDocumentMetadata(ctx context.Context, id uint, updates map[string]interface{}) error {
	if len(updates) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).Model(&rsdocumentmodel.Entity{}).Where("id = ?", id).Updates(updates).Error
}

func (r *repository) CheckReferenceExists(ctx context.Context, projectID uint, docID uint) (*rsdocumentmodel.ReferenceDocument, bool, error) {
	var ref rsdocumentmodel.ReferenceDocument
	err := r.db.WithContext(ctx).
		Where("project_id = ? AND research_document_id = ?", projectID, docID).
		First(&ref).Error
	if err == nil {
		return &ref, true, nil
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, false, nil
	}
	return nil, false, err
}

func (r *repository) AddReference(ctx context.Context, projectID uint, docID uint) (*rsdocumentmodel.ReferenceDocument, error) {
	ref := &rsdocumentmodel.ReferenceDocument{
		ProjectID:          projectID,
		ResearchDocumentID: docID,
		AddedAt:            time.Now(),
	}
	err := r.db.WithContext(ctx).Create(ref).Error
	return ref, err
}

func (r *repository) GetProjectReferences(ctx context.Context, projectID uint) ([]rsdocumentmodel.ReferenceDocumentResponse, error) {
	return r.GetProjectReferencesForUser(ctx, projectID, 0, 0)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lấy danh sách tài liệu tham khảo của dự án có lọc theo quyền xem 3 cấp
// - Cách hoạt động : Nếu viewerUserID > 0, lọc bỏ tài liệu RESTRICTED mà người gọi
//                    không phải Người tải, Chủ nhiệm chính hoặc danh sách cho phép
// - Lưu ý          : Chỉ trả allowed_user_ids khi người xem có quyền quản lý phân quyền
// --------------------------------------------------------------------------
func (r *repository) GetProjectReferencesForUser(ctx context.Context, projectID uint, viewerUserID uint, projectOwnerID uint) ([]rsdocumentmodel.ReferenceDocumentResponse, error) {
	var refs []rsdocumentmodel.ReferenceDocument
	err := r.db.WithContext(ctx).
		Where("project_id = ?", projectID).
		Order("added_at DESC, id DESC").
		Find(&refs).Error
	if err != nil {
		return nil, err
	}
	if len(refs) == 0 {
		return []rsdocumentmodel.ReferenceDocumentResponse{}, nil
	}

	docIDs := make([]uint, 0, len(refs))
	for _, ref := range refs {
		docIDs = append(docIDs, ref.ResearchDocumentID)
	}

	docQuery := r.db.WithContext(ctx).
		Table("research_document AS rd").
		Where("rd.id IN ?", docIDs)
	if viewerUserID > 0 {
		docQuery = docQuery.
			Joins("INNER JOIN reference_document ref_v ON ref_v.research_document_id = rd.id AND ref_v.project_id = ?", projectID).
			Joins("INNER JOIN project p ON p.id = ref_v.project_id").
			Where(
				rsdocumentmodel.ProjectDocumentVisibilitySQL("rd", "p"),
				rsdocumentmodel.ProjectDocumentVisibilityArgs(viewerUserID)...,
			)
	}

	var docs []rsdocumentmodel.Entity
	if err := docQuery.Select("rd.*").Find(&docs).Error; err != nil {
		return nil, err
	}

	docMap := make(map[uint]rsdocumentmodel.Entity, len(docs))
	for _, d := range docs {
		d.HasFullText = strings.TrimSpace(d.FullText) != ""
		vis, valid := rsdocumentmodel.NormalizeVisibilityScope(d.VisibilityScope, rsdocumentmodel.VisibilityPublic)
		if !valid {
			vis = rsdocumentmodel.VisibilityPublic
		}
		d.VisibilityScope = vis
		d.CanManageVisibility = rsdocumentmodel.CanUserManageDocumentVisibility(d, viewerUserID, projectOwnerID)
		if d.CanManageVisibility {
			d.AllowedUserIDs = rsdocumentmodel.ParseAllowedUserIDs(d.AllowedUserIDsRaw)
		} else {
			d.AllowedUserIDs = nil
		}
		docMap[d.ID] = d
	}

	res := make([]rsdocumentmodel.ReferenceDocumentResponse, 0, len(refs))
	for _, ref := range refs {
		if d, ok := docMap[ref.ResearchDocumentID]; ok {
			res = append(res, rsdocumentmodel.ReferenceDocumentResponse{
				ReferenceID:        ref.ID,
				ProjectID:          ref.ProjectID,
				ResearchDocumentID: ref.ResearchDocumentID,
				AddedAt:            ref.AddedAt,
				Document:           d,
			})
		}
	}
	return res, nil
}

func (r *repository) RemoveReference(ctx context.Context, projectID uint, docID uint) error {
	return r.db.WithContext(ctx).
		Where("project_id = ? AND research_document_id = ?", projectID, docID).
		Delete(&rsdocumentmodel.ReferenceDocument{}).Error
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa một lần các bản ghi research_document.authors dạng cũ
// - Cách hoạt động : Quét các dòng có authors khác rỗng/khác '[]' nhưng chưa có cấu
//                    trúc object đầy đủ (name, given_name, family_name), biến đổi qua
//                    NormalizeAuthorsToJSON và cập nhật lại nếu chuỗi JSON thay đổi
// - Lưu ý          : Chạy idempotent lúc khởi động router để đồng bộ dữ liệu legacy
// --------------------------------------------------------------------------
func (r *repository) NormalizeLegacyAuthors(ctx context.Context) error {
	type authorRow struct {
		ID      uint   `gorm:"column:id"`
		Authors string `gorm:"column:authors"`
	}
	var rows []authorRow
	if err := r.db.WithContext(ctx).
		Table("research_document").
		Select("id, COALESCE(CAST(authors AS CHAR), '') AS authors").
		Find(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		raw := strings.TrimSpace(row.Authors)
		if raw == "" || raw == "[]" {
			continue
		}
		if strings.Contains(raw, `"given_name"`) || strings.Contains(raw, `"family_name"`) {
			continue
		}
		normalized := rsdocumentmodel.NormalizeAuthorsToJSON(raw)
		if normalized != raw {
			_ = r.db.WithContext(ctx).
				Table("research_document").
				Where("id = ?", row.ID).
				Update("authors", normalized).Error
		}
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đảm bảo cột visibility_scope & allowed_user_ids tồn tại trên research_document
// - Cách hoạt động : Kiểm tra INFORMATION_SCHEMA trước khi ALTER TABLE (chạy 1 lần
//                    idempotent lúc khởi động server để tránh lỗi DB cũ thiếu cột)
// - Lưu ý          : Đồng bộ 100% với backend/migrations/20261214_document_visibility_acl.sql
// --------------------------------------------------------------------------
func (r *repository) EnsureVisibilitySchema(ctx context.Context) error {
	var colCount int64
	if err := r.db.WithContext(ctx).Raw(`
		SELECT COUNT(*)
		FROM INFORMATION_SCHEMA.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'research_document'
		  AND COLUMN_NAME = 'visibility_scope'
	`).Scan(&colCount).Error; err != nil {
		return err
	}
	if colCount == 0 {
		if err := r.db.WithContext(ctx).Exec(`
			ALTER TABLE research_document
			    ADD COLUMN visibility_scope VARCHAR(20) NOT NULL DEFAULT 'PUBLIC' AFTER source,
			    ADD COLUMN allowed_user_ids JSON NULL AFTER visibility_scope,
			    ADD CONSTRAINT chk_rsdoc_visibility_scope
			        CHECK (visibility_scope IN ('PUBLIC', 'PROJECT', 'RESTRICTED'))
		`).Error; err != nil {
			return err
		}
		_ = r.db.WithContext(ctx).Exec(`
			UPDATE research_document
			SET visibility_scope = 'PROJECT'
			WHERE LOWER(COALESCE(source, '')) = 'upload'
			  AND visibility_scope = 'PUBLIC'
		`).Error
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Kiểm tra quyền truy cập tệp PDF nội bộ theo phân quyền 3 cấp
// - Cách hoạt động : Hợp lệ nếu tài liệu PUBLIC, hoặc user là người tải (added_by),
//                    hoặc user là thành viên ACTIVE của dự án không ẩn thỏa điều kiện
//                    PROJECT / RESTRICTED (Chủ nhiệm chính hoặc có tên trong allowed_user_ids)
// - Lưu ý          : Ngăn người không có quyền đoán URL mở PDF qua /api/research/files/
// --------------------------------------------------------------------------
func (r *repository) CanUserAccessLocalPDF(ctx context.Context, userID uint, fileURL string) (bool, error) {
	if userID == 0 || strings.TrimSpace(fileURL) == "" {
		return false, nil
	}
	var count int64
	query := `
		SELECT COUNT(*)
		FROM research_document rd
		WHERE rd.file_url = ?
		  AND ` + rsdocumentmodel.GlobalDocumentVisibilitySQL("rd")
	args := append([]interface{}{fileURL}, rsdocumentmodel.GlobalDocumentVisibilityArgs(userID)...)
	if err := r.db.WithContext(ctx).Raw(query, args...).Scan(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

