package ai

// CreateSessionRequest dùng để khởi tạo thủ công một phiên trò chuyện AI mới
type CreateSessionRequest struct {
	ProjectID *uint  `json:"project_id"`
	Title     string `json:"title"`
}

// PaperSnapshotInput cho phép tóm tắt nhanh một bài báo từ kết quả tìm kiếm OpenAlex
// kể cả khi bài báo đó chưa được lưu vào kho MySQL hoặc dự án nào
type PaperSnapshotInput struct {
	ID              uint   `json:"id"`
	Title           string `json:"title"`
	AuthorsText     string `json:"authors_text"`
	PublicationYear uint16 `json:"publication_year"`
	Venue           string `json:"venue"`
	DOI             string `json:"doi"`
	Abstract        string `json:"abstract"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload gửi câu hỏi / yêu cầu phân tích tới Trợ lý AI hợp nhất
// - Cách hoạt động : Nếu SessionID nil, hệ thống tự tạo chatsession mới gắn với
//                    UserID & ProjectID; tự động định tuyến theo Mode và ngữ cảnh
// - Lưu ý          : Giới hạn Message tối đa 12.000 ký tự tránh quá tải bộ nhớ
// --------------------------------------------------------------------------
type SendChatRequest struct {
	SessionID     *uint               `json:"session_id"`
	ProjectID     *uint               `json:"project_id"`
	PaperID       *uint               `json:"paper_id"`
	VersionID     *uint               `json:"version_id"`
	DocID         *uint               `json:"doc_id"`
	Mode          string              `json:"mode"`
	Message       string              `json:"message" binding:"required,min=1,max=12000"`
	SelectedText  string              `json:"selected_text" binding:"max=6000"`
	DraftBody     string              `json:"draft_body" binding:"max=20000"`
	PaperSnapshot *PaperSnapshotInput `json:"paper_snapshot,omitempty"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload yêu cầu tạo Phiếu Tóm tắt Học thuật có cấu trúc cho 1 bài báo
// - Cách hoạt động : Nhận doc_id trong DB (kèm project_id tùy chọn) hoặc snapshot từ OpenAlex
// - Lưu ý          : Kết quả dùng để xem trước A4 và lưu thành tệp PDF Tiếng Việt đọc offline
// --------------------------------------------------------------------------
type PaperSummaryBriefRequest struct {
	ProjectID     *uint               `json:"project_id"`
	DocID         *uint               `json:"doc_id"`
	PaperSnapshot *PaperSnapshotInput `json:"paper_snapshot,omitempty"`
}
