package paper

import "encoding/json"

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload khởi tạo bản thảo khoa học mới trong dự án
// - Cách hoạt động : Nhận tiêu đề, mã mẫu cấu trúc tùy chọn (NULL nếu soạn tự do)
//                    và thông tin tác giả khởi tạo ban đầu
// - Lưu ý          : Khi tạo thành công sẽ tự sinh phiên bản v1 trong cùng transaction
// --------------------------------------------------------------------------
type CreatePaperRequest struct {
	Title         string `json:"title" binding:"required,min=3,max=500"`
	TemplateID    *uint  `json:"template_id"`
	CitationStyle string `json:"citation_style" binding:"omitempty,oneof=IEEE APA ieee apa"`
	AuthorsText   string `json:"authors_text" binding:"max=500"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload cập nhật metadata hoặc trạng thái bản thảo
// - Cách hoạt động : Chỉ cập nhật các trường được gửi lên (tiêu đề, trạng thái, template_id)
// - Lưu ý          : Status tuân thủ chk_paper_status (DRAFT | IN_PROGRESS | REVIEW | COMPLETED | ARCHIVED)
// --------------------------------------------------------------------------
type UpdatePaperRequest struct {
	Title      string `json:"title" binding:"omitempty,min=3,max=500"`
	Status     string `json:"status" binding:"omitempty,oneof=DRAFT IN_PROGRESS REVIEW COMPLETED ARCHIVED"`
	TemplateID *uint  `json:"template_id"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload lưu nội dung TipTap JSON của một phiên bản đang soạn thảo
// - Cách hoạt động : Nhận cấu trúc JSON chuẩn của trình soạn thảo kèm tóm tắt thay đổi
//                    để đồng thời cập nhật version.content, version_citation và history
// - Lưu ý          : IsAutoSave giúp gộp log chỉnh sửa liên tiếp để tránh làm nhiễu lịch sử
// --------------------------------------------------------------------------
type SaveVersionContentRequest struct {
	Content       json.RawMessage `json:"content" binding:"required"`
	ChangeSummary string          `json:"change_summary" binding:"max=1000"`
	IsAutoSave    bool            `json:"is_auto_save"`
	BaseRevision  string          `json:"base_revision"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload báo hiệu hiện diện đồng tác giả đang mở cùng bản thảo
// - Cách hoạt động : Frontend gửi heartbeat định kỳ 12 giây lên RAM server
// - Lưu ý          : Không lưu xuống MySQL, giữ nguyên đúng 20 bảng hiện có
// --------------------------------------------------------------------------
type TouchPresenceRequest struct {
	VersionID uint   `json:"version_id"`
	Action    string `json:"action"` // "" = heartbeat | "leave" = rời trang soạn thảo
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload đóng gói mốc phiên bản mới (v2, v3...) cho bản thảo
// - Cách hoạt động : Cho phép chụp snapshot từ nội dung hiện tại hoặc sao chép từ một
//                    phiên bản trước đó (phục vụ khôi phục hoặc rẽ nhánh vòng sửa)
// - Lưu ý          : Bắt buộc nhập tóm tắt thay đổi để Giảng viên/nhóm theo dõi tiến trình
// --------------------------------------------------------------------------
type CreateVersionSnapshotRequest struct {
	SourceVersionID *uint           `json:"source_version_id"`
	Content         json.RawMessage `json:"content"`
	ChangeSummary   string          `json:"change_summary" binding:"required,min=2,max=1000"`
}
