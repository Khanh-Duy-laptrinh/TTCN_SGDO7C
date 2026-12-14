package paper

import (
	"encoding/json"

	projectmodel "openresearch-backend/models/project"
	rsd "openresearch-backend/models/rsdocument"
)

// TemplateResponse trả về thông tin mẫu bố cục kèm template_config dạng JSON object thuần
type TemplateResponse struct {
	ID             uint            `json:"id"`
	TemplateName   string          `json:"template_name"`
	Description    string          `json:"description"`
	TemplateConfig json.RawMessage `json:"template_config"`
}

// PaperSummaryResponse mô tả tóm tắt 1 bản thảo hiển thị trong Tab "Bản thảo & Bài viết" của Dự án
type PaperSummaryResponse struct {
	ID                  uint   `json:"id"`
	ProjectID           uint   `json:"project_id"`
	CreatedBy           uint   `json:"created_by"`
	CreatedByName       string `json:"created_by_name"`
	Title               string `json:"title"`
	Status              string `json:"status"`
	StatusLabel         string `json:"status_label"`
	TemplateID          *uint  `json:"template_id"`
	TemplateName        string `json:"template_name"`
	Layout              string `json:"layout"`
	CitationStyle       string `json:"citation_style"`
	LatestVersionID     uint   `json:"latest_version_id"`
	LatestVersionNumber uint   `json:"latest_version_number"`
	WordCount           int    `json:"word_count"`
	CitationsCount      int64  `json:"citations_count"`
	CanDelete           bool   `json:"can_delete"`
	CreatedAt           string `json:"created_at"`
	UpdatedAt           string `json:"updated_at"`
}

// VersionSummaryResponse mô tả 1 mốc phiên bản trong danh sách lịch sử phiên bản
type VersionSummaryResponse struct {
	ID             uint   `json:"id"`
	PaperID        uint   `json:"paper_id"`
	VersionNumber  uint   `json:"version_number"`
	CreatedBy      uint   `json:"created_by"`
	CreatedByName  string `json:"created_by_name"`
	WordCount      int    `json:"word_count"`
	CitationsCount int64  `json:"citations_count"`
	CreatedAt      string `json:"created_at"`
}

// VersionDetailResponse trả đầy đủ JSON TipTap content của một phiên bản cụ thể
type VersionDetailResponse struct {
	ID            uint            `json:"id"`
	PaperID       uint            `json:"paper_id"`
	VersionNumber uint            `json:"version_number"`
	CreatedBy     uint            `json:"created_by"`
	CreatedByName string          `json:"created_by_name"`
	Content       json.RawMessage `json:"content"`
	RevisionToken string          `json:"revision_token"`
	CreatedAt     string          `json:"created_at"`
}

// PaperPresencePeer mô tả một đồng tác giả khác đang mở cùng bản thảo trong thời gian thực
type PaperPresencePeer struct {
	UserID        uint   `json:"user_id"`
	UserName      string `json:"user_name"`
	Email         string `json:"email"`
	MemberRole    string `json:"member_role"` // "PRIMARY_OWNER" | "OWNER" | "MEMBER"
	VersionID     uint   `json:"version_id"`
	VersionNumber uint   `json:"version_number"`
	LastSeen      string `json:"last_seen"`
}

// VersionCitationResponse mô tả 1 trích dẫn đã được ghi nhận trong bảng version_citation
type VersionCitationResponse struct {
	ID                 uint   `json:"id"`
	VersionID          uint   `json:"version_id"`
	ResearchDocumentID uint   `json:"research_document_id"`
	Title              string `json:"title"`
	CitationKey        string `json:"citation_key"`
	Location           string `json:"location"`
}

// VersionEditHistoryResponse mô tả một dòng nhật ký chỉnh sửa của phiên bản
type VersionEditHistoryResponse struct {
	ID            uint   `json:"id"`
	VersionID     uint   `json:"version_id"`
	VersionNumber uint   `json:"version_number"`
	EditedBy      uint   `json:"edited_by"`
	EditedByName  string `json:"edited_by_name"`
	ChangeSummary string `json:"change_summary"`
	EditedAt      string `json:"edited_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload tổng hợp toàn bộ không gian làm việc cho Trình soạn thảo TipTap
// - Cách hoạt động : Trả cùng lúc thông tin bản thảo, phiên bản đang mở, danh sách
//                    phiên bản, lịch sử chỉnh sửa, danh mục tài liệu tham khảo dự án
//                    và danh sách thành viên để 1 request dựng trọn trang soạn thảo
// - Lưu ý          : CanEdit = true chỉ khi project.status == ACTIVE và paper.status != ARCHIVED
// --------------------------------------------------------------------------
type PaperDetailResponse struct {
	Paper             PaperSummaryResponse                 `json:"paper"`
	ProjectCode       string                               `json:"project_code"`
	ProjectName       string                               `json:"project_name"`
	ProjectStatus     string                               `json:"project_status"`
	IsOwner           bool                                 `json:"is_owner"`
	CanEdit           bool                                 `json:"can_edit"`
	ActiveVersion     VersionDetailResponse                `json:"active_version"`
	Versions          []VersionSummaryResponse             `json:"versions"`
	Citations         []VersionCitationResponse            `json:"citations"`
	History           []VersionEditHistoryResponse         `json:"history"`
	ProjectReferences []rsd.ReferenceDocumentResponse      `json:"project_references"`
	ProjectMembers    []projectmodel.ProjectMemberResponse `json:"project_members"`
}
