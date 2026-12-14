package rsdocument

import "time"

type ProcessingStatus string

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hằng số trạng thái xử lý tài liệu khoa học (processing_status)
// - Cách hoạt động : Chuẩn hóa 100% chữ hoa đồng bộ giữa DB và Go backend
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
const (
	ProcessingStatusPending    ProcessingStatus = "PENDING"
	ProcessingStatusProcessing ProcessingStatus = "PROCESSING"
	ProcessingStatusCompleted  ProcessingStatus = "COMPLETED"
	ProcessingStatusFailed     ProcessingStatus = "FAILED"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hằng số 3 cấp phân quyền hiển thị tài liệu tải lên (visibility_scope)
// - Cách hoạt động :
//   - PUBLIC     : Công khai trong Kho Học liệu Hệ thống cho toàn trường
//   - PROJECT    : Mọi thành viên ACTIVE trong dự án liên kết (mặc định khi tải PDF)
//   - RESTRICTED : Chỉ Người tải lên, Chủ nhiệm chính và danh sách được chỉ định
// - Lưu ý          : Khớp CHECK constraint chk_rsdoc_visibility_scope trong MySQL
// --------------------------------------------------------------------------
const (
	VisibilityPublic     = "PUBLIC"
	VisibilityProject    = "PROJECT"
	VisibilityRestricted = "RESTRICTED"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng research_document trong MySQL
// - Cách hoạt động : Lưu metadata, liên kết template và trạng thái Open Access
// - Lưu ý          : TemplateID và AddedBy dùng *uint vì DB cho phép NULL
// --------------------------------------------------------------------------
type Entity struct {
	ID                uint   `json:"id" gorm:"column:id;primaryKey"`
	TemplateID        *uint  `json:"template_id" gorm:"column:template_id;index"`
	AddedBy           *uint  `json:"added_by" gorm:"column:added_by;index"`
	Source            string `json:"source" gorm:"column:source;size:100;index"` // Provider chính ví dụ : openalex, semantic_scholar, upload
	OpenAlexID        string `json:"openalex_id" gorm:"column:openalex_id;size:255;index"`
	SemanticScholarID string `json:"semantic_scholar_id" gorm:"column:semantic_scholar_id;size:255;index"`
	ArxivID           string `json:"arxiv_id" gorm:"column:arxiv_id;size:255;index"`
	DOI               string `json:"doi" gorm:"column:doi;size:255;index"` // mã định danh vĩnh viễn

	Title           string `json:"title" gorm:"column:title;size:500;not null"`
	Authors         string `json:"authors" gorm:"column:authors;type:json"`
	Abstract        string `json:"abstract" gorm:"column:abstract;type:text"`
	PublicationYear uint16 `json:"publication_year" gorm:"column:publication_year"`
	Venue           string `json:"venue" gorm:"column:venue;size:500"` // Tạp chí/hội nghị
	Volume          string `json:"volume" gorm:"column:volume;size:50"`
	Issue           string `json:"issue" gorm:"column:issue;size:50"`
	FirstPage       string `json:"first_page" gorm:"column:first_page;size:50"`
	LastPage        string `json:"last_page" gorm:"column:last_page;size:50"`
	Publisher       string `json:"publisher" gorm:"column:publisher;size:255"`
	ISSN            string `json:"issn" gorm:"column:issn;size:50"`
	Language        string `json:"language" gorm:"column:language;size:20"`
	CitationCount   uint64 `json:"citation_count" gorm:"column:citation_count"` // Số lần trích dẫn

	IsOpenAccess  bool   `json:"is_open_access" gorm:"column:is_open_access"` //Bài có toàn văn mở hay không
	OAStatus      string `json:"oa_status" gorm:"column:oa_status;size:30"`      // Trạng thái OA (gold, green, hybrid, bronze, diamond, closed)
	DocumentType  string `json:"document_type" gorm:"column:document_type;size:50"`
	OpenAccessURL string `json:"open_access_url" gorm:"column:open_access_url;size:2048"`
	DocumentURL   string `json:"document_url" gorm:"column:document_url;size:2048"` //Trang gốc
	FileURL       string `json:"file_url" gorm:"column:file_url;size:2048"`         // Đường dẫn file pdf
	FullText      string `json:"-" gorm:"column:full_text;type:longtext"`
	HasFullText   bool   `json:"has_full_text" gorm:"-"`

	ProcessingStatus  ProcessingStatus `json:"processing_status" gorm:"column:processing_status;size:30;default:PENDING"` // trạng thái xử lý: PENDING, PROCESSING, COMPLETED, FAILED
	ProcessingError   string           `json:"processing_error" gorm:"column:processing_error;type:text"`                // Lỗi khi xử lý
	VisibilityScope   string           `json:"visibility_scope" gorm:"column:visibility_scope;size:20;default:PUBLIC"`   // PUBLIC | PROJECT | RESTRICTED
	AllowedUserIDsRaw *string          `json:"-" gorm:"column:allowed_user_ids;type:json"`                               // Danh sách user_id được phép xem khi RESTRICTED
	AllowedUserIDs    []uint           `json:"allowed_user_ids,omitempty" gorm:"-"`
	CanManageVisibility bool           `json:"can_manage_visibility" gorm:"-"`
	RestrictedMask    bool             `json:"restricted_mask,omitempty" gorm:"-"`
	CreatedAt         time.Time        `json:"created_at" gorm:"column:created_at"`
	UpdatedAt         time.Time        `json:"updated_at" gorm:"column:updated_at"`
	MetadataUpdatedAt *time.Time       `json:"metadata_updated_at" gorm:"column:metadata_updated_at"`
}

func (Entity) TableName() string {
	return "research_document"
}

type ReferenceDocument struct {
	ID                 uint      `json:"id" gorm:"primaryKey;autoIncrement"`
	ProjectID          uint      `json:"project_id" gorm:"column:project_id;not null;index"`
	ResearchDocumentID uint      `json:"research_document_id" gorm:"column:research_document_id;not null;index"`
	AddedAt            time.Time `json:"added_at" gorm:"column:added_at;autoCreateTime"`
}

func (ReferenceDocument) TableName() string {
	return "reference_document"
}

type ReferenceDocumentResponse struct {
	ReferenceID        uint      `json:"reference_id"`
	ProjectID          uint      `json:"project_id"`
	ResearchDocumentID uint      `json:"research_document_id"`
	AddedAt            time.Time `json:"added_at"`
	Document           Entity    `json:"document"`
}


