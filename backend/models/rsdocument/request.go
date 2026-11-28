package rsdocument

// --------------------------------------------------------------------------
// [CƠ CHẾ]: tạo đối tượng bao gồm các thuộc tính có thể filter
// - Cách hoạt động : dùng để khai báo thuận tiện cho việc viết hàm tìm kiếm
// - Lưu ý          : có 1 vài thuộc tính còn thiếu hoặc thừa
// --------------------------------------------------------------------------

type DocumentFilter struct {
	// 1. Text Search
	Keyword string `json:"keyword" form:"keyword"`
	// 2. Identifiers
	DOI string `json:"doi" form:"doi"`
	// 3. Academic Filters
	AuthorName   string `json:"author_name" form:"author_name"`
	Venue        string `json:"venue" form:"venue"`
	YearFrom     uint16 `json:"year_from" form:"year_from"`
	YearTo       uint16 `json:"year_to" form:"year_to"`
	MinCitations uint64 `json:"min_citations" form:"min_citations"`
	IsOpenAccess *bool  `json:"is_open_access" form:"is_open_access"`
	// 4. Pagination
	Page     int `json:"page" form:"page"`           // default: 1
	PageSize int `json:"page_size" form:"page_size"` // default: 20
	// 5. Sorting
	SortBy string `json:"sort_by" form:"sort_by"` // "year", "citations", "created_at"
	Order  string `json:"order" form:"order"`     // "asc", "desc"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Dữ liệu gửi lên khi lưu bài báo vào dự án
// Hỗ trợ cả tên trường theo database và camelCase từ frontend
// --------------------------------------------------------------------------
type SaveReferenceRequest struct {
	ProjectID          uint        `json:"project_id"`
	ResearchDocumentID uint        `json:"research_document_id"`
	Source             string      `json:"source"`
	OpenAlexID         string      `json:"openalex_id"`
	SemanticScholarID  string      `json:"semantic_scholar_id"`
	ArxivID            string      `json:"arxiv_id"`
	DOI                string      `json:"doi"`
	Title              string      `json:"title" binding:"required"`
	Authors            interface{} `json:"authors"`
	Abstract           string      `json:"abstract"`
	PublicationYear    uint16      `json:"publication_year"`
	Year               uint16      `json:"year"`
	Venue              string      `json:"venue"`
	CitationCount      uint64      `json:"citation_count"`
	IsOpenAccess       *bool       `json:"is_open_access"`
	OpenAccess         *bool       `json:"openAccess"`
	OAStatus           string      `json:"oa_status"`
	OpenAccessURL      string      `json:"open_access_url"`
	DocumentURL        string      `json:"document_url"`
	FileURL            string      `json:"file_url"`
	PdfURL             string      `json:"pdfUrl"`
}

