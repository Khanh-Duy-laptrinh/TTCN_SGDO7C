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

// MindmapPaperNode đại diện một nút bài báo thật gắn với nhánh chủ đề trên sơ đồ tư duy
type MindmapPaperNode struct {
	DocID           uint   `json:"doc_id"`
	Label           string `json:"label"`
	Title           string `json:"title"`
	Authors         string `json:"authors"`
	PublicationYear uint16 `json:"publication_year"`
	Venue           string `json:"venue"`
	DOI             string `json:"doi"`
	HasPDF          bool   `json:"has_pdf"`
	HasFullText     bool   `json:"has_full_text"`
	KeyInsight      string `json:"key_insight"`
}

// MindmapBranch biểu diễn 1 nhánh hướng tiếp cận / chủ đề trong kho tài liệu dự án
type MindmapBranch struct {
	ID          string             `json:"id"`
	Title       string             `json:"title"`
	ThemeColor  string             `json:"theme_color"`
	Description string             `json:"description"`
	Nodes       []MindmapPaperNode `json:"nodes"`
}

// ProjectMindmapResponse phản hồi cấu trúc cây 3 tầng từ Gemini đã hậu kiểm chống ảo giác doc_id
type ProjectMindmapResponse struct {
	ProjectID    uint            `json:"project_id"`
	ProjectCode  string          `json:"project_code"`
	ProjectName  string          `json:"project_name"`
	DocCount     int             `json:"doc_count"`
	CentralTopic string          `json:"central_topic"`
	Summary      string          `json:"summary"`
	Branches     []MindmapBranch `json:"branches"`
	ResearchGaps []string        `json:"research_gaps"`
	Model        string          `json:"model"`
	GeneratedAt  string          `json:"generated_at"`
}

// PaperSummaryBriefResponse phản hồi Phiếu Tóm tắt Học thuật có cấu trúc cho 1 bài báo (xuất PDF A4)
type PaperSummaryBriefResponse struct {
	ResearchDocumentID uint     `json:"research_document_id,omitempty"`
	Title              string   `json:"title"`
	AuthorsText        string   `json:"authors_text"`
	PublicationYear    uint16   `json:"publication_year"`
	Venue              string   `json:"venue"`
	DOI                string   `json:"doi"`
	CitationCount      uint64   `json:"citation_count"`
	SourceLevel        string   `json:"source_level"` // "FULL_TEXT" | "ABSTRACT_ONLY" | "EXTERNAL_METADATA"
	SourceCoverageNote string   `json:"source_coverage_note"`
	Model              string   `json:"model"`
	GeneratedAt        string   `json:"generated_at"`
	OneLineTakeaway    string   `json:"one_line_takeaway"`
	ResearchProblem    string   `json:"research_problem"`
	Methodology        string   `json:"methodology"`
	KeyFindings        []string `json:"key_findings"`
	Limitations        []string `json:"limitations"`
	PracticalRelevance string   `json:"practical_relevance"`
	Keywords           []string `json:"keywords"`
}
