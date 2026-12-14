package paper

import (
	"encoding/json"
	"strings"
	"time"
)

const (
	IntegrityProviderLocalV2 = "LOCAL_HYBRID_V2"

	IntegrityScopeProject          = "PROJECT"
	IntegrityScopeProjectAndSystem = "PROJECT_AND_SYSTEM"

	IntegrityStatusPending    = "PENDING"
	IntegrityStatusProcessing = "PROCESSING"
	IntegrityStatusCompleted  = "COMPLETED"
	IntegrityStatusFailed     = "FAILED"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Báo cáo kiểm tra tương đồng nội bộ gắn phiên bản, phạm vi và kho đối chiếu
//   - Cách hoạt động : Lưu content_hash của bản thảo + corpus_hash của nguồn đối chiếu
//     cùng trạng thái xử lý bất đồng bộ (PENDING -> PROCESSING -> COMPLETED/FAILED)
//   - Lưu ý          : Không đọc bản thảo dự án khác; score là tỷ lệ tham khảo,
//     không tự kết luận đạo văn
//
// --------------------------------------------------------------------------
type IntegrityCheck struct {
	ID              uint       `gorm:"column:id;primaryKey;autoIncrement"`
	PaperID         uint       `gorm:"column:paper_id"`
	VersionID       uint       `gorm:"column:version_id"`
	RequestedBy     uint       `gorm:"column:requested_by"`
	Provider        string     `gorm:"column:provider"`
	Scope           string     `gorm:"column:scope"`
	ContentHash     string     `gorm:"column:content_hash"`
	CorpusHash      string     `gorm:"column:corpus_hash"`
	Status          string     `gorm:"column:status"`
	Score           float64    `gorm:"column:score"`
	WordCount       uint       `gorm:"column:word_count"`
	CandidatesCount uint       `gorm:"column:candidates_count"`
	ResultJSON      string     `gorm:"column:result_json"`
	ErrorText       string     `gorm:"column:error_text"`
	CreatedAt       time.Time  `gorm:"column:created_at"`
	StartedAt       *time.Time `gorm:"column:started_at"`
	CompletedAt     *time.Time `gorm:"column:completed_at"`
	UpdatedAt       time.Time  `gorm:"column:updated_at"`
}

func (IntegrityCheck) TableName() string { return "paper_integrity_check" }

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đoạn trích tương đồng nguyên văn trong bản thảo và nguồn đối chiếu
// - Cách hoạt động : Lưu đoạn nguyên văn giữ hoa/dấu câu của bản thảo để tô sáng
//                    bằng ProseMirror Decoration, kèm đoạn văn bản nguồn tương ứng
// - Lưu ý          : Không làm biến đổi AST JSON khi lưu bản thảo
// --------------------------------------------------------------------------
type IntegrityExcerptMatch struct {
	DraftExcerpt  string `json:"draft_excerpt"`
	SourceExcerpt string `json:"source_excerpt"`
	MatchedWords  int    `json:"matched_words"`
}

type IntegritySource struct {
	Type            string                  `json:"type"` // "PAPER" | "REFERENCE" | "SYSTEM_DOC"
	ID              uint                    `json:"id"`
	Title           string                  `json:"title"`
	Score           float64                 `json:"score"`         // % Containment trên bản thảo hiện tại
	JaccardScore    float64                 `json:"jaccard_score"` // % Jaccard bổ sung
	MatchedWords    int                     `json:"matched_words"`
	IsCited         bool                    `json:"is_cited"`
	DOI             string                  `json:"doi,omitempty"`
	PublicationYear uint16                  `json:"publication_year,omitempty"`
	Excerpts        []string                `json:"excerpts"`
	Matches         []IntegrityExcerptMatch `json:"matches,omitempty"`
}

type IntegrityResult struct {
	OverallScore        float64           `json:"overall_score"`
	MaxSourceScore      float64           `json:"max_source_score"`
	DraftWordsCount     int               `json:"draft_words_count"`
	MatchedWordsCount   int               `json:"matched_words_count"`
	SourcesCount        int               `json:"sources_count"`
	CitedSourcesCount   int               `json:"cited_sources_count"`
	UncitedSourcesCount int               `json:"uncited_sources_count"`
	PapersScanned       int               `json:"papers_scanned"`
	RefsScanned         int               `json:"refs_scanned"`
	SystemDocsScanned   int               `json:"system_docs_scanned"`
	Warning             string            `json:"warning,omitempty"`
	Note                string            `json:"note"`
	Sources             []IntegritySource `json:"sources"`
}

type IntegrityCheckResponse struct {
	ID              uint            `json:"id"`
	PaperID         uint            `json:"paper_id"`
	VersionID       uint            `json:"version_id"`
	Provider        string          `json:"provider"`
	Scope           string          `json:"scope"`
	ContentHash     string          `json:"content_hash"`
	CorpusHash      string          `json:"corpus_hash"`
	Status          string          `json:"status"`
	Score           float64         `json:"score"`
	WordCount       uint            `json:"word_count"`
	CandidatesCount uint            `json:"candidates_count"`
	Result          IntegrityResult `json:"result"`
	ErrorText       string          `json:"error_text,omitempty"`
	CreatedAt       string          `json:"created_at"`
	StartedAt       string          `json:"started_at,omitempty"`
	CompletedAt     string          `json:"completed_at,omitempty"`
	IsCurrent       bool            `json:"is_current"`
	IsCorpusCurrent bool            `json:"is_corpus_current"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Yêu cầu khởi chạy kiểm tra tương đồng một phiên bản cụ thể
// - Cách hoạt động : Frontend gửi version_id đang mở (0 = bản mới nhất),
//                    scope ("PROJECT" | "PROJECT_AND_SYSTEM") và force (bỏ qua cache)
// - Lưu ý          : Backend luôn kiểm tra version thuộc đúng paper/project
// --------------------------------------------------------------------------
type StartIntegrityCheckRequest struct {
	VersionID uint   `json:"version_id"`
	Scope     string `json:"scope"`
	Force     bool   `json:"force"`
}

// NormalizeIntegrityScope chuẩn hóa phạm vi quét hợp lệ (mặc định PROJECT).
func NormalizeIntegrityScope(raw string) string {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case IntegrityScopeProjectAndSystem:
		return IntegrityScopeProjectAndSystem
	default:
		return IntegrityScopeProject
	}
}

func (c IntegrityCheck) Response(currentHash, currentCorpusHash string) IntegrityCheckResponse {
	result := IntegrityResult{Sources: []IntegritySource{}}
	if json.Valid([]byte(c.ResultJSON)) {
		_ = json.Unmarshal([]byte(c.ResultJSON), &result)
	}
	if result.Sources == nil {
		result.Sources = []IntegritySource{}
	}
	// Tương thích ngược nếu bản ghi cũ chỉ lưu score tổng trên cột Score
	if result.OverallScore == 0 && c.Score > 0 && c.Status == IntegrityStatusCompleted {
		result.OverallScore = c.Score
	}
	scope := NormalizeIntegrityScope(c.Scope)
	isCorpusCurrent := currentCorpusHash == "" || c.CorpusHash == currentCorpusHash
	response := IntegrityCheckResponse{
		ID:              c.ID,
		PaperID:         c.PaperID,
		VersionID:       c.VersionID,
		Provider:        c.Provider,
		Scope:           scope,
		ContentHash:     c.ContentHash,
		CorpusHash:      c.CorpusHash,
		Status:          c.Status,
		Score:           c.Score,
		WordCount:       c.WordCount,
		CandidatesCount: c.CandidatesCount,
		Result:          result,
		ErrorText:       c.ErrorText,
		CreatedAt:       c.CreatedAt.Format("2006-01-02 15:04"),
		IsCurrent:       c.ContentHash == currentHash,
		IsCorpusCurrent: isCorpusCurrent,
	}
	if c.StartedAt != nil {
		response.StartedAt = c.StartedAt.Format("2006-01-02 15:04:05")
	}
	if c.CompletedAt != nil {
		response.CompletedAt = c.CompletedAt.Format("2006-01-02 15:04")
	}
	return response
}
