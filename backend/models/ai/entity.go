package ai

import "time"

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hằng số loại người gửi & chế độ vận hành của Trợ lý AI
// - Cách hoạt động : Đồng bộ tuyệt đối SenderType (USER | ASSISTANT) với CHECK constraint
//                    chk_chat_message_sender_type của bảng chat_message trong MySQL
// - Lưu ý          : Các chế độ nghiệp vụ hỗ trợ định tuyến Prompt chuyên biệt
// --------------------------------------------------------------------------
const (
	SenderTypeUser      = "USER"
	SenderTypeAssistant = "ASSISTANT"

	ModeAuto             = "AUTO"
	ModePaperSummary     = "PAPER_SUMMARY"
	ModeClaimCritique    = "CLAIM_CRITIQUE"
	ModeProjectRAG        = "PROJECT_RAG"
	ModeManuscriptReview  = "MANUSCRIPT_REVIEW"
	ModeManuscriptSuggest = "MANUSCRIPT_SUGGEST"
	ModeTaskAdvisor       = "TASK_ADVISOR"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng chatsession trong MySQL
// - Cách hoạt động : Quản lý từng phiên hội thoại AI của người dùng; ProjectID = NULL
//                    cho trợ lý chung ở trang chính, hoặc gắn ProjectID cho dự án cụ thể
// - Lưu ý          : Khai báo đủ gorm:"column:..." bảo đảm đồng bộ tuyệt đối với DB
// --------------------------------------------------------------------------
type ChatSession struct {
	ID        uint      `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	UserID    uint      `json:"user_id" gorm:"column:user_id;not null;index"`
	ProjectID *uint     `json:"project_id" gorm:"column:project_id;index"`
	Title     string    `json:"title" gorm:"column:title;size:255"`
	CreatedAt time.Time `json:"created_at" gorm:"column:created_at;autoCreateTime"`
	UpdatedAt time.Time `json:"updated_at" gorm:"column:updated_at;autoUpdateTime"`
}

func (ChatSession) TableName() string {
	return "chatsession"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng chat_message trong MySQL
// - Cách hoạt động : Lưu từng tin nhắn USER / ASSISTANT kèm cột metadata JSON (nullable)
//                    chứa danh sách bài báo nguồn RAG đã tham chiếu
// - Lưu ý          : Metadata dùng con trỏ *string để lưu NULL hợp lệ trong MySQL
// --------------------------------------------------------------------------
type ChatMessage struct {
	ID         uint      `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	SessionID  uint      `json:"session_id" gorm:"column:session_id;not null;index"`
	SenderType string    `json:"sender_type" gorm:"column:sender_type;size:20;not null"`
	Content    string    `json:"content" gorm:"column:content;type:longtext;not null"`
	Metadata   *string   `json:"metadata" gorm:"column:metadata;type:json"`
	CreatedAt  time.Time `json:"created_at" gorm:"column:created_at;autoCreateTime"`
}

func (ChatMessage) TableName() string {
	return "chat_message"
}

// ChatSourceRef mô tả một nguồn tài liệu khoa học đã được RAG truy xuất để tạo câu trả lời
type ChatSourceRef struct {
	ResearchDocumentID uint    `json:"research_document_id,omitempty"`
	Title              string  `json:"title"`
	Authors            string  `json:"authors,omitempty"`
	PublicationYear    uint16  `json:"publication_year,omitempty"`
	Venue              string  `json:"venue,omitempty"`
	SourceLevel        string  `json:"source_level,omitempty"` // FULL_TEXT | ABSTRACT_ONLY | EXTERNAL_METADATA
	Score              float64 `json:"score,omitempty"`
}

// ManuscriptEditSuggestion lưu từng đề xuất sửa câu/đoạn để hiển thị bôi vàng kiểu Git Merge trên TipTap
type ManuscriptEditSuggestion struct {
	ID            string `json:"id"`
	OriginalText  string `json:"original_text"`
	SuggestedText string `json:"suggested_text"`
	Reason        string `json:"reason,omitempty"`
}

// ChatMessageMetadata lưu cấu trúc hóa vào cột chat_message.metadata
type ChatMessageMetadata struct {
	Mode        string                     `json:"mode,omitempty"`
	Model       string                     `json:"model,omitempty"`
	ProjectID   *uint                      `json:"project_id,omitempty"`
	PaperID     *uint                      `json:"paper_id,omitempty"`
	UsedRAG     bool                       `json:"used_rag"`
	Sources     []ChatSourceRef            `json:"sources,omitempty"`
	Suggestions []ManuscriptEditSuggestion `json:"suggestions,omitempty"`
}
