package paper

import (
	"encoding/json"
	"strings"
	"time"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hằng số trạng thái bản thảo khớp tuyệt đối CHECK constraint chk_paper_status
// - Cách hoạt động : Chuẩn hóa trạng thái chữ hoa xuyên suốt Model, Service và Frontend
// - Lưu ý          : DRAFT là Bản nháp khởi đầu (không phải xóa)
// --------------------------------------------------------------------------
const (
	StatusDraft      = "DRAFT"
	StatusInProgress = "IN_PROGRESS"
	StatusReview     = "REVIEW"
	StatusCompleted  = "COMPLETED"
	StatusArchived   = "ARCHIVED"
)

// StatusVietnamese ánh xạ mã trạng thái sang nhãn hiển thị Tiếng Việt cho giao diện
func StatusVietnamese(status string) string {
	switch status {
	case StatusInProgress:
		return "Đang viết"
	case StatusReview:
		return "Chờ duyệt"
	case StatusCompleted:
		return "Hoàn thành"
	case StatusArchived:
		return "Đã lưu trữ"
	default:
		return "Bản nháp"
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng templates (Kho mẫu bố cục bài báo khoa học)
// - Cách hoạt động : Lưu tên mẫu, mô tả và cấu trúc JSON (layout, citation_style, sections)
// - Lưu ý          : CreatedBy cho phép NULL đối với các mẫu chuẩn mặc định của hệ thống
// --------------------------------------------------------------------------
type Template struct {
	ID             uint   `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	CreatedBy      *uint  `json:"created_by" gorm:"column:created_by;index"`
	TemplateName   string `json:"template_name" gorm:"column:template_name;size:150;not null"`
	Description    string `json:"description" gorm:"column:description;type:text"`
	TemplateConfig string `json:"template_config" gorm:"column:template_config;type:json"`
}

func (Template) TableName() string {
	return "templates"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng paper (Bản thảo khoa học thuộc một dự án)
// - Cách hoạt động : Mỗi bản thảo bắt buộc thuộc một project_id và lưu người khởi tạo
// - Lưu ý          : Khai báo đủ gorm:"column:..." tránh GORM đổi sai tên cột có từ viết tắt ID
// --------------------------------------------------------------------------
type Paper struct {
	ID         uint      `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	ProjectID  uint      `json:"project_id" gorm:"column:project_id;not null;index"`
	CreatedBy  uint      `json:"created_by" gorm:"column:created_by;not null;index"`
	Title      string    `json:"title" gorm:"column:title;size:500;not null"`
	Status     string    `json:"status" gorm:"column:status;size:30;not null;default:DRAFT"`
	TemplateID *uint     `json:"template_id" gorm:"column:template_id;index"`
	CreatedAt  time.Time `json:"created_at" gorm:"column:created_at;autoCreateTime"`
	UpdatedAt  time.Time `json:"updated_at" gorm:"column:updated_at;autoUpdateTime"`
}

func (Paper) TableName() string {
	return "paper"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng version (Mốc phiên bản của bản thảo)
// - Cách hoạt động : Lưu snapshot nội dung TipTap JSON tại thời điểm tạo/chỉnh sửa phiên bản
// - Lưu ý          : Cặp (paper_id, version_number) có ràng buộc UNIQUE và version_number > 0
// --------------------------------------------------------------------------
type Version struct {
	ID            uint      `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	PaperID       uint      `json:"paper_id" gorm:"column:paper_id;not null;index"`
	CreatedBy     uint      `json:"created_by" gorm:"column:created_by;not null;index"`
	VersionNumber uint      `json:"version_number" gorm:"column:version_number;not null"`
	Content       string    `json:"content" gorm:"column:content;type:json;not null"`
	CreatedAt     time.Time `json:"created_at" gorm:"column:created_at;autoCreateTime"`
}

func (Version) TableName() string {
	return "version"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng version_citation (Liên kết trích dẫn tài liệu theo phiên bản)
// - Cách hoạt động : Ghi nhận bài báo nào trong reference_document được trích dẫn ở mục nào
// - Lưu ý          : Không đặt UNIQUE (version_id, research_document_id) vì 1 bài có thể
//                    được trích dẫn ở nhiều chương/vị trí khác nhau trong cùng một phiên bản
// --------------------------------------------------------------------------
type VersionCitation struct {
	ID                 uint   `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	VersionID          uint   `json:"version_id" gorm:"column:version_id;not null;index"`
	ResearchDocumentID uint   `json:"research_document_id" gorm:"column:research_document_id;not null;index"`
	CitationKey        string `json:"citation_key" gorm:"column:citation_key;size:100"`
	Location           string `json:"location" gorm:"column:location;size:255"`
}

func (VersionCitation) TableName() string {
	return "version_citation"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng version_edit_history (Nhật ký chỉnh sửa theo phiên bản)
// - Cách hoạt động : Lưu ai đã sửa phiên bản nào, tóm tắt thay đổi và thời gian thực hiện
// - Lưu ý          : Xóa version sẽ CASCADE xóa history tương ứng
// --------------------------------------------------------------------------
type VersionEditHistory struct {
	ID            uint      `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	VersionID     uint      `json:"version_id" gorm:"column:version_id;not null;index"`
	EditedBy      uint      `json:"edited_by" gorm:"column:edited_by;not null;index"`
	ChangeSummary string    `json:"change_summary" gorm:"column:change_summary;type:text"`
	EditedAt      time.Time `json:"edited_at" gorm:"column:edited_at;autoCreateTime"`
}

func (VersionEditHistory) TableName() string {
	return "version_edit_history"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Trích xuất layout, kiểu trích dẫn và word_count dùng chung cho Repo & Service
// - Cách hoạt động : Đọc trước template_config để lấy mặc định của mẫu, sau đó
//                    ưu tiên ghi đè theo thuộc tính đã lưu trong version.content
// - Lưu ý          : Đặt tại tầng models để cả repo và service dùng lại, tránh lặp logic
// --------------------------------------------------------------------------
func ExtractLayoutMeta(rawContent string, fallbackConfig string) (layout string, style string, wordCount int) {
	layout = "single-column"
	style = "IEEE"
	type partialMeta struct {
		Layout        string `json:"layout"`
		CitationStyle string `json:"citation_style"`
		WordCount     int    `json:"word_count"`
	}
	if strings.TrimSpace(fallbackConfig) != "" {
		var cfg partialMeta
		if err := json.Unmarshal([]byte(fallbackConfig), &cfg); err == nil {
			if cfg.Layout == "two-column" || cfg.Layout == "single-column" {
				layout = cfg.Layout
			}
			if strings.EqualFold(cfg.CitationStyle, "APA") {
				style = "APA"
			}
		}
	}
	if strings.TrimSpace(rawContent) != "" {
		var meta partialMeta
		if err := json.Unmarshal([]byte(rawContent), &meta); err == nil {
			if meta.Layout == "two-column" || meta.Layout == "single-column" {
				layout = meta.Layout
			}
			if strings.EqualFold(meta.CitationStyle, "APA") {
				style = "APA"
			} else if strings.EqualFold(meta.CitationStyle, "IEEE") {
				style = "IEEE"
			}
			wordCount = meta.WordCount
		}
	}
	return layout, style, wordCount
}
