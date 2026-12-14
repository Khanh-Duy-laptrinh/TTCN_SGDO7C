package rsdocument

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Một điều kiện trong Bộ dựng Truy vấn Logic (Query Builder)
// - Cách hoạt động : Kết hợp toán tử (AND | OR | NOT), trường dữ liệu mục tiêu
//                    (all | title | author | abstract | venue | doi) và chuỗi từ khóa
// - Lưu ý          : Hỗ trợ cụm từ chính xác đặt trong dấu ngoặc kép "..."
// --------------------------------------------------------------------------
type QueryRule struct {
	Operator string `json:"operator"` // "AND", "OR", "NOT"
	Field    string `json:"field"`    // "all", "title", "author", "abstract", "venue", "doi"
	Value    string `json:"value"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đối tượng chứa các tham số tìm kiếm, phạm vi nguồn và bộ lọc nâng cao
// - Cách hoạt động : Binding từ Query String tại GET /api/research và truyền xuống Repo/Service
// - Lưu ý          : Scope hỗ trợ "all" (OpenAlex + DB) | "system" (research_document) |
//                    "project" (reference_document thuộc dự án của người dùng)
// --------------------------------------------------------------------------
type DocumentFilter struct {
	// 0. Source Scope
	Scope     string `json:"scope" form:"scope"`           // "all", "system", "project"
	ProjectID uint   `json:"project_id" form:"project_id"` // Lọc theo 1 dự án khi scope == "project"

	// 1. Text Search & Boolean Query Rules
	Keyword   string      `json:"keyword" form:"keyword"`
	RulesJSON string      `json:"rules" form:"rules"` // Chuỗi JSON mảng []QueryRule từ UI
	Rules     []QueryRule `json:"-"`                  // Đã parse nội bộ trong Service

	// 2. Identifiers
	DOI string `json:"doi" form:"doi"`

	// 3. Academic & Refine Filters
	AuthorName   string `json:"author_name" form:"author_name"`
	Venue        string `json:"venue" form:"venue"`
	YearFrom     uint16 `json:"year_from" form:"year_from"`
	YearTo       uint16 `json:"year_to" form:"year_to"`
	MinCitations uint64 `json:"min_citations" form:"min_citations"`
	IsOpenAccess *bool  `json:"is_open_access" form:"is_open_access"`
	OAStatus     string `json:"oa_status" form:"oa_status"` // gold, green, hybrid, bronze, closed
	HasPDF       *bool  `json:"has_pdf" form:"has_pdf"`     // Chỉ lọc bài báo có URL PDF hợp lệ

	// 4. Pagination
	Page     int `json:"page" form:"page"`           // default: 1
	PageSize int `json:"page_size" form:"page_size"` // default: 20

	// 5. Sorting
	SortBy string `json:"sort_by" form:"sort_by"` // "relevance", "year", "citations", "title"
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
	Volume             string      `json:"volume"`
	Issue              string      `json:"issue"`
	FirstPage          string      `json:"first_page"`
	LastPage           string      `json:"last_page"`
	Publisher          string      `json:"publisher"`
	ISSN               string      `json:"issn"`
	Language           string      `json:"language"`
	CitationCount      uint64      `json:"citation_count"`
	IsOpenAccess       *bool       `json:"is_open_access"`
	OpenAccess         *bool       `json:"openAccess"`
	OAStatus           string      `json:"oa_status"`
	DocumentType       string      `json:"document_type"`
	OpenAccessURL      string      `json:"open_access_url"`
	DocumentURL        string      `json:"document_url"`
	FileURL            string      `json:"file_url"`
	PdfURL             string      `json:"pdfUrl"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Metadata kèm theo khi nhà nghiên cứu tải tệp PDF trực tiếp từ máy
// - Cách hoạt động : Đọc từ Multipart FormData cùng tệp nhị phân PDF <= 15MB
// - Lưu ý          : Tái sử dụng bảng research_document & reference_document (20 bảng)
// --------------------------------------------------------------------------
type UploadPDFMetadataInput struct {
	ProjectID        uint
	OriginalFilename string
	Title            string
	Authors          string
	PublicationYear  uint16
	Venue            string
	DOI              string
	Abstract         string
	VisibilityScope  string
	AllowedUserIDs   []uint
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload cập nhật phân quyền hiển thị cho tài liệu PDF đã tải lên
// - Cách hoạt động : Cho phép chọn 1 trong 3 mức (PUBLIC | PROJECT | RESTRICTED)
//                    kèm mảng allowed_user_ids khi giới hạn thành viên cụ thể
// - Lưu ý          : Chỉ Người tải lên hoặc Chủ nhiệm chính mới có quyền gọi API này
// --------------------------------------------------------------------------
type UpdateDocumentVisibilityRequest struct {
	VisibilityScope string `json:"visibility_scope" binding:"required"`
	AllowedUserIDs  []uint `json:"allowed_user_ids"`
}

