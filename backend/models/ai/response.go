package ai

// AIStatusResponse báo cáo tình trạng sẵn sàng của Qdrant Vector DB và Gemini API
type AIStatusResponse struct {
	QdrantReady      bool   `json:"qdrant_ready"`
	QdrantCollection string `json:"qdrant_collection"`
	QdrantPoints     int64  `json:"qdrant_points"`
	GeminiConfigured bool   `json:"gemini_configured"`
	ChatModel        string `json:"chat_model"`
	EmbedModel       string `json:"embed_model"`
	Message          string `json:"message"`
}

// ChatSessionResponse thông tin hiển thị một phiên trò chuyện trong lịch sử
type ChatSessionResponse struct {
	ID           uint   `json:"id"`
	ProjectID    *uint  `json:"project_id"`
	ProjectCode  string `json:"project_code,omitempty"`
	ProjectName  string `json:"project_name,omitempty"`
	Title        string `json:"title"`
	MessageCount int64  `json:"message_count"`
	CreatedAt    string `json:"created_at"`
	UpdatedAt    string `json:"updated_at"`
}

// ChatMessageResponse thông tin từng tin nhắn kèm metadata trích nguồn RAG
type ChatMessageResponse struct {
	ID         uint                 `json:"id"`
	SessionID  uint                 `json:"session_id"`
	SenderType string               `json:"sender_type"`
	Content    string               `json:"content"`
	Metadata   *ChatMessageMetadata `json:"metadata,omitempty"`
	CreatedAt  string               `json:"created_at"`
}

// ChatTurnResponse phản hồi trọn vẹn một lượt hỏi-đáp để UI đồng bộ ngay session và 2 tin nhắn
type ChatTurnResponse struct {
	Session          ChatSessionResponse `json:"session"`
	UserMessage      ChatMessageResponse `json:"user_message"`
	AssistantMessage ChatMessageResponse `json:"assistant_message"`
}

// SyncRAGResponse báo cáo kết quả đồng bộ hàng loạt tài liệu dự án lên Qdrant Vector DB
type SyncRAGResponse struct {
	ProjectID        uint   `json:"project_id"`
	Processed        int    `json:"processed"`
	FullTextIndexed  int    `json:"full_text_indexed"`
	AbstractFallback int    `json:"abstract_fallback"`
	Skipped          int    `json:"skipped"`
	CachedFullText   int    `json:"cached_full_text"`
	CachedAbstract   int    `json:"cached_abstract"`
	Failed           int    `json:"failed"`
	Message          string `json:"message"`
}
