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
	DocID         *uint               `json:"doc_id"`
	Mode          string              `json:"mode"`
	Message       string              `json:"message" binding:"required,min=1,max=12000"`
	PaperSnapshot *PaperSnapshotInput `json:"paper_snapshot,omitempty"`
}
