package paper

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	papermodel "openresearch-backend/models/paper"

	"gorm.io/gorm"
)

var (
	ErrPaperNotFound           = errors.New("không tìm thấy bản thảo trong dự án")
	ErrVersionNotFound         = errors.New("không tìm thấy phiên bản bản thảo")
	ErrTemplateNotFound        = errors.New("không tìm thấy mẫu cấu trúc bài báo")
	ErrHistoricalVersionLocked = errors.New("phiên bản lịch sử chỉ cho phép xem để bảo toàn snapshot; vui lòng khôi phục thành phiên bản mới để tiếp tục chỉnh sửa")
	ErrInvalidCitationRef      = errors.New("phát hiện trích dẫn tham chiếu tài liệu không thuộc danh mục tham khảo của dự án")
)

type Repository interface {
	ListIntegrityCandidates(ctx context.Context, projectID, paperID, viewerUserID uint, scope string) ([]IntegrityCandidate, error)
	GetIntegrityCorpusFingerprint(ctx context.Context, projectID, paperID, viewerUserID uint, scope string) (string, error)
	ListIntegrityChecks(ctx context.Context, paperID, versionID uint) ([]papermodel.IntegrityCheck, error)
	MarkStaleProcessingFailed(ctx context.Context, paperID, versionID uint, staleAfter time.Duration) error
	FindLatestReusableIntegrityCheck(ctx context.Context, versionID uint, provider, scope, contentHash, corpusHash string) (*papermodel.IntegrityCheck, error)
	CreateIntegrityCheck(ctx context.Context, row *papermodel.IntegrityCheck) error
	MarkIntegrityProcessing(ctx context.Context, id uint) (bool, error)
	FinishIntegrityCheck(ctx context.Context, id uint, status string, score float64, wordCount, candidatesCount uint, resultJSON, errorText string) error
	GetIntegrityCheck(ctx context.Context, id, paperID uint) (*papermodel.IntegrityCheck, error)
	SeedDefaultsIfEmpty(ctx context.Context) error
	FindAllTemplates(ctx context.Context) ([]papermodel.TemplateResponse, error)
	FindTemplateByID(ctx context.Context, id uint) (*papermodel.Template, error)
	ListByProject(ctx context.Context, projectID uint, includeArchived bool) ([]papermodel.PaperSummaryResponse, error)
	FindPaperRowByID(ctx context.Context, projectID uint, paperID uint) (*PaperMetaRow, error)
	CreatePaperWithInitialVersion(ctx context.Context, p *papermodel.Paper, v *papermodel.Version, h *papermodel.VersionEditHistory) error
	UpdatePaper(ctx context.Context, paperID uint, updates map[string]interface{}) error
	ListVersionsByPaper(ctx context.Context, paperID uint) ([]papermodel.VersionSummaryResponse, error)
	FindVersionByID(ctx context.Context, paperID uint, versionID uint) (*VersionMetaRow, error)
	FindLatestVersionByPaper(ctx context.Context, paperID uint) (*VersionMetaRow, error)
	CreateInitialVersionIfMissing(ctx context.Context, paperID uint, userID uint, contentJSON string, summary string) (*VersionMetaRow, error)
	SaveVersionAndSyncCitations(ctx context.Context, projectID uint, paperID uint, versionID uint, userID uint, contentJSON string, citations []papermodel.VersionCitation, changeSummary string, isAutoSave bool) error
	CreateNewVersionSnapshot(ctx context.Context, projectID uint, paperID uint, userID uint, contentJSON string, citations []papermodel.VersionCitation, changeSummary string, strictCitations bool) (*papermodel.Version, error)
	ListCitationsByVersion(ctx context.Context, versionID uint) ([]papermodel.VersionCitationResponse, error)
	ListHistoryByPaper(ctx context.Context, paperID uint) ([]papermodel.VersionEditHistoryResponse, error)
}

type repository struct {
	db *gorm.DB
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

// PaperMetaRow ánh xạ truy vấn tổng hợp bản thảo kèm tên tác giả, tên mẫu và thống kê phiên bản mới nhất
type PaperMetaRow struct {
	ID                  uint      `gorm:"column:id"`
	ProjectID           uint      `gorm:"column:project_id"`
	CreatedBy           uint      `gorm:"column:created_by"`
	CreatedByName       string    `gorm:"column:created_by_name"`
	Title               string    `gorm:"column:title"`
	Status              string    `gorm:"column:status"`
	TemplateID          *uint     `gorm:"column:template_id"`
	TemplateName        string    `gorm:"column:template_name"`
	TemplateConfig      string    `gorm:"column:template_config"`
	LatestVersionID     uint      `gorm:"column:latest_version_id"`
	LatestVersionNumber uint      `gorm:"column:latest_version_number"`
	LatestContent       string    `gorm:"column:latest_content"`
	CitationsCount      int64     `gorm:"column:citations_count"`
	CreatedAt           time.Time `gorm:"column:created_at"`
	UpdatedAt           time.Time `gorm:"column:updated_at"`
}

// VersionMetaRow ánh xạ chi tiết 1 phiên bản kèm tên tác giả tạo phiên bản
type VersionMetaRow struct {
	ID            uint      `gorm:"column:id"`
	PaperID       uint      `gorm:"column:paper_id"`
	CreatedBy     uint      `gorm:"column:created_by"`
	CreatedByName string    `gorm:"column:created_by_name"`
	VersionNumber uint      `gorm:"column:version_number"`
	Content       string    `gorm:"column:content"`
	CreatedAt     time.Time `gorm:"column:created_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Khởi tạo 4 mẫu bài báo khoa học mặc định khi bảng templates còn trống
// - Cách hoạt động : Kiểm tra COUNT(*) trên templates; nếu = 0 thì chèn 4 cấu trúc chuẩn
//                    (IMRaD 1 cột, Hội nghị IEEE 2 cột, Tổng quan APA, Báo cáo STU)
// - Lưu ý          : Chạy idempotent, an toàn khi khởi động hoặc gọi GET /api/templates
// --------------------------------------------------------------------------
func (r *repository) SeedDefaultsIfEmpty(ctx context.Context) error {
	var count int64
	if err := r.db.WithContext(ctx).Model(&papermodel.Template{}).Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return nil
	}

	type tplSection struct {
		ID          string `json:"id"`
		Title       string `json:"title"`
		Placeholder string `json:"placeholder"`
	}
	type tplConfig struct {
		Key           string       `json:"key"`
		Layout        string       `json:"layout"`
		CitationStyle string       `json:"citation_style"`
		Tagline       string       `json:"tagline"`
		Sections      []tplSection `json:"sections"`
	}

	buildConfigJSON := func(cfg tplConfig) string {
		b, _ := json.Marshal(cfg)
		return string(b)
	}

	defaults := []papermodel.Template{
		{
			TemplateName: "Bài báo Khoa học Chuẩn IMRaD (1 cột)",
			Description:  "Cấu trúc chuẩn quốc tế IMRaD (Giới thiệu, Công trình liên quan, Phương pháp, Thực nghiệm, Thảo luận, Kết luận), trình bày 1 cột thoáng dễ đọc.",
			TemplateConfig: buildConfigJSON(tplConfig{
				Key:           "imrad-single",
				Layout:        "single-column",
				CitationStyle: "IEEE",
				Tagline:       "Bản thảo khoa học • Chuẩn IMRaD Quốc tế",
				Sections: []tplSection{
					{ID: "intro", Title: "1. Giới thiệu (Introduction)", Placeholder: "Nêu bối cảnh nghiên cứu, bài toán cần giải quyết, khoảng trống từ các nghiên cứu trước và đóng góp chính của bài báo..."},
					{ID: "related", Title: "2. Công trình liên quan (Related Work)", Placeholder: "Tổng hợp và so sánh các nghiên cứu tiêu biểu liên quan; hãy chèn trích dẫn từ kho tài liệu dự án..."},
					{ID: "method", Title: "3. Phương pháp nghiên cứu (Methodology)", Placeholder: "Mô tả mô hình đề xuất, kiến trúc hệ thống, công thức toán học và quy trình thực hiện..."},
					{ID: "results", Title: "4. Kết quả thực nghiệm (Experimental Results)", Placeholder: "Trình bày dữ liệu thử nghiệm, bảng số liệu đối sánh và phân tích chỉ số đánh giá..."},
					{ID: "discussion", Title: "5. Thảo luận (Discussion)", Placeholder: "Phân tích ý nghĩa kết quả, ưu nhược điểm và các giới hạn hiện tại của phương pháp..."},
					{ID: "conclusion", Title: "6. Kết luận (Conclusion)", Placeholder: "Tóm tắt đóng góp cốt lõi và đề xuất hướng phát triển tiếp theo..."},
				},
			}),
		},
		{
			TemplateName: "Bài báo Hội nghị Kỹ thuật IEEE (2 cột)",
			Description:  "Bố cục 2 cột chuẩn bài báo hội nghị/tạp chí IEEE ngành CNTT & Kỹ thuật, mặc định trích dẫn số [1], [2].",
			TemplateConfig: buildConfigJSON(tplConfig{
				Key:           "ieee-two-column",
				Layout:        "two-column",
				CitationStyle: "IEEE",
				Tagline:       "IEEE Conference / Journal Manuscript • Two-Column Layout",
				Sections: []tplSection{
					{ID: "intro", Title: "I. Giới thiệu (Introduction)", Placeholder: "Trình bày động lực nghiên cứu, đóng góp kỹ thuật và bố cục các phần trong bài báo IEEE..."},
					{ID: "related", Title: "II. Tổng quan nghiên cứu liên quan", Placeholder: "Phân tích các công trình nền tảng và chỉ ra hạn chế chưa được giải quyết..."},
					{ID: "system", Title: "III. Kiến trúc & Phương pháp đề xuất", Placeholder: "Trình bày sơ đồ khối, thuật toán, mô hình toán học và thông số huấn luyện..."},
					{ID: "eval", Title: "IV. Thực nghiệm & Đánh giá hiệu năng", Placeholder: "Mô tả tập dữ liệu, cấu hình môi trường thử nghiệm, bảng đối sánh kết quả..."},
					{ID: "conclusion", Title: "V. Kết luận", Placeholder: "Tổng kết kết quả đạt được và hướng nghiên cứu mở rộng..."},
				},
			}),
		},
		{
			TemplateName: "Bài Tổng quan Tài liệu (Literature Review / APA)",
			Description:  "Phù hợp bài khảo sát/tổng quan hệ thống (Systematic Review), mặc định chuẩn trích dẫn APA 7th (Tác giả, Năm).",
			TemplateConfig: buildConfigJSON(tplConfig{
				Key:           "survey-apa",
				Layout:        "single-column",
				CitationStyle: "APA",
				Tagline:       "Systematic Literature Review • APA 7th Edition",
				Sections: []tplSection{
					{ID: "overview", Title: "1. Đặt vấn đề & Câu hỏi nghiên cứu", Placeholder: "Xác định mục tiêu khảo sát và các câu hỏi nghiên cứu (Research Questions: RQ1, RQ2...)..."},
					{ID: "protocol", Title: "2. Chiến lược tìm kiếm & Sàng lọc tài liệu", Placeholder: "Mô tả nguồn dữ liệu (OpenAlex), chuỗi truy vấn Boolean (AND/OR/NOT) và tiêu chí chọn/loại bài báo..."},
					{ID: "synthesis", Title: "3. Phân loại & Tổng hợp kết quả nghiên cứu", Placeholder: "Phân nhóm các hướng tiếp cận chính, tổng hợp bảng so sánh ưu/nhược điểm giữa các bài báo..."},
					{ID: "gaps", Title: "4. Khoảng trống nghiên cứu & Thách thức mở", Placeholder: "Chỉ ra các vấn đề còn bỏ ngỏ và xu hướng phát triển trong lĩnh vực..."},
					{ID: "conclusion", Title: "5. Kết luận", Placeholder: "Đúc kết bức tranh toàn cảnh từ các tài liệu đã tổng hợp..."},
				},
			}),
		},
		{
			TemplateName: "Báo cáo Luận văn / NCKH Sinh viên STU",
			Description:  "Khung báo cáo nghiên cứu khoa học cấp Trường Đại học Công nghệ Sài Gòn (STU) gồm 5 chương chuẩn mực.",
			TemplateConfig: buildConfigJSON(tplConfig{
				Key:           "stu-thesis",
				Layout:        "single-column",
				CitationStyle: "IEEE",
				Tagline:       "Báo cáo Nghiên cứu Khoa học • Trường Đại học Công nghệ Sài Gòn (STU)",
				Sections: []tplSection{
					{ID: "ch1", Title: "Chương 1. Tổng quan đề tài & Bài toán nghiên cứu", Placeholder: "Trình bày lý do chọn đề tài, mục tiêu, đối tượng, phạm vi nghiên cứu và phương pháp thực hiện..."},
					{ID: "ch2", Title: "Chương 2. Cơ sở lý thuyết & Công trình liên quan", Placeholder: "Trình bày các khái niệm nền tảng, công nghệ áp dụng và khảo sát các hệ thống/nghiên cứu tương đồng..."},
					{ID: "ch3", Title: "Chương 3. Phân tích, Thiết kế & Kiến trúc hệ thống", Placeholder: "Mô tả mô hình dữ liệu, phân rã chức năng, luồng xử lý và giải pháp kỹ thuật đề xuất..."},
					{ID: "ch4", Title: "Chương 4. Cài đặt thực nghiệm & Đánh giá kết quả", Placeholder: "Trình bày kết quả kiểm thử, kịch bản thực nghiệm và đánh giá độ chính xác/hiệu năng..."},
					{ID: "ch5", Title: "Chương 5. Kết luận & Hướng phát triển", Placeholder: "Đánh giá mức độ hoàn thành mục tiêu, hạn chế tồn tại và kế hoạch mở rộng..."},
				},
			}),
		},
	}

	return r.db.WithContext(ctx).Create(&defaults).Error
}

func (r *repository) FindAllTemplates(ctx context.Context) ([]papermodel.TemplateResponse, error) {
	var rows []papermodel.Template
	if err := r.db.WithContext(ctx).Order("id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	res := make([]papermodel.TemplateResponse, 0, len(rows))
	for _, item := range rows {
		rawCfg := json.RawMessage(`{}`)
		if json.Valid([]byte(item.TemplateConfig)) && strings.TrimSpace(item.TemplateConfig) != "" {
			rawCfg = json.RawMessage(item.TemplateConfig)
		}
		res = append(res, papermodel.TemplateResponse{
			ID:             item.ID,
			TemplateName:   item.TemplateName,
			Description:    item.Description,
			TemplateConfig: rawCfg,
		})
	}
	return res, nil
}

func (r *repository) FindTemplateByID(ctx context.Context, id uint) (*papermodel.Template, error) {
	var tpl papermodel.Template
	if err := r.db.WithContext(ctx).Where("id = ?", id).First(&tpl).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrTemplateNotFound
		}
		return nil, err
	}
	return &tpl, nil
}

func (r *repository) ListByProject(ctx context.Context, projectID uint, includeArchived bool) ([]papermodel.PaperSummaryResponse, error) {
	statusFilter := " AND UPPER(p.status) <> 'ARCHIVED'"
	if includeArchived {
		statusFilter = ""
	}

	query := `
		SELECT
			p.id,
			p.project_id,
			p.created_by,
			COALESCE(u.user_name, 'Thành viên') AS created_by_name,
			p.title,
			UPPER(COALESCE(p.status, 'DRAFT')) AS status,
			p.template_id,
			COALESCE(t.template_name, 'Soạn thảo tự do') AS template_name,
			COALESCE(CAST(t.template_config AS CHAR), '') AS template_config,
			COALESCE((SELECT v1.id FROM version v1 WHERE v1.paper_id = p.id ORDER BY v1.version_number DESC, v1.id DESC LIMIT 1), 0) AS latest_version_id,
			COALESCE((SELECT v2.version_number FROM version v2 WHERE v2.paper_id = p.id ORDER BY v2.version_number DESC, v2.id DESC LIMIT 1), 0) AS latest_version_number,
			COALESCE((SELECT CAST(v3.content AS CHAR) FROM version v3 WHERE v3.paper_id = p.id ORDER BY v3.version_number DESC, v3.id DESC LIMIT 1), '') AS latest_content,
			COALESCE((SELECT COUNT(DISTINCT vc.research_document_id) FROM version_citation vc WHERE vc.version_id = (SELECT v4.id FROM version v4 WHERE v4.paper_id = p.id ORDER BY v4.version_number DESC, v4.id DESC LIMIT 1)), 0) AS citations_count,
			p.created_at,
			p.updated_at
		FROM paper p
		LEFT JOIN user_account u ON u.id = p.created_by
		LEFT JOIN templates t ON t.id = p.template_id
		WHERE p.project_id = ? ` + statusFilter + `
		ORDER BY p.updated_at DESC, p.id DESC
	`

	var rows []PaperMetaRow
	if err := r.db.WithContext(ctx).Raw(query, projectID).Scan(&rows).Error; err != nil {
		return nil, err
	}

	res := make([]papermodel.PaperSummaryResponse, 0, len(rows))
	for _, row := range rows {
		layout, style, wordCount := papermodel.ExtractLayoutMeta(row.LatestContent, row.TemplateConfig)
		verNum := row.LatestVersionNumber
		if verNum == 0 {
			verNum = 1
		}
		res = append(res, papermodel.PaperSummaryResponse{
			ID:                  row.ID,
			ProjectID:           row.ProjectID,
			CreatedBy:           row.CreatedBy,
			CreatedByName:       row.CreatedByName,
			Title:               strings.TrimSpace(row.Title),
			Status:              row.Status,
			StatusLabel:         papermodel.StatusVietnamese(row.Status),
			TemplateID:          row.TemplateID,
			TemplateName:        row.TemplateName,
			Layout:              layout,
			CitationStyle:       style,
			LatestVersionID:     row.LatestVersionID,
			LatestVersionNumber: verNum,
			WordCount:           wordCount,
			CitationsCount:      row.CitationsCount,
			CreatedAt:           row.CreatedAt.Format("2006-01-02 15:04"),
			UpdatedAt:           row.UpdatedAt.Format("2006-01-02 15:04"),
		})
	}
	return res, nil
}

func (r *repository) FindPaperRowByID(ctx context.Context, projectID uint, paperID uint) (*PaperMetaRow, error) {
	query := `
		SELECT
			p.id,
			p.project_id,
			p.created_by,
			COALESCE(u.user_name, 'Thành viên') AS created_by_name,
			p.title,
			UPPER(COALESCE(p.status, 'DRAFT')) AS status,
			p.template_id,
			COALESCE(t.template_name, 'Soạn thảo tự do') AS template_name,
			COALESCE(CAST(t.template_config AS CHAR), '') AS template_config,
			p.created_at,
			p.updated_at
		FROM paper p
		LEFT JOIN user_account u ON u.id = p.created_by
		LEFT JOIN templates t ON t.id = p.template_id
		WHERE p.id = ? AND p.project_id = ?
		LIMIT 1
	`
	var row PaperMetaRow
	if err := r.db.WithContext(ctx).Raw(query, paperID, projectID).Scan(&row).Error; err != nil {
		return nil, err
	}
	if row.ID == 0 {
		return nil, ErrPaperNotFound
	}
	return &row, nil
}

func (r *repository) CreatePaperWithInitialVersion(ctx context.Context, p *papermodel.Paper, v *papermodel.Version, h *papermodel.VersionEditHistory) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(p).Error; err != nil {
			return err
		}
		v.PaperID = p.ID
		if err := tx.Create(v).Error; err != nil {
			return err
		}
		if h != nil {
			h.VersionID = v.ID
			if err := tx.Create(h).Error; err != nil {
				return err
			}
		}
		return tx.Table("project").Where("id = ?", p.ProjectID).Update("updated_at", time.Now()).Error
	})
}

func (r *repository) UpdatePaper(ctx context.Context, paperID uint, updates map[string]interface{}) error {
	if len(updates) == 0 {
		return nil
	}
	updates["updated_at"] = time.Now()
	return r.db.WithContext(ctx).Model(&papermodel.Paper{}).Where("id = ?", paperID).Updates(updates).Error
}

func (r *repository) ListVersionsByPaper(ctx context.Context, paperID uint) ([]papermodel.VersionSummaryResponse, error) {
	type vRow struct {
		ID             uint      `gorm:"column:id"`
		PaperID        uint      `gorm:"column:paper_id"`
		VersionNumber  uint      `gorm:"column:version_number"`
		CreatedBy      uint      `gorm:"column:created_by"`
		CreatedByName  string    `gorm:"column:created_by_name"`
		Content        string    `gorm:"column:content"`
		CitationsCount int64     `gorm:"column:citations_count"`
		CreatedAt      time.Time `gorm:"column:created_at"`
	}
	query := `
		SELECT
			v.id,
			v.paper_id,
			v.version_number,
			v.created_by,
			COALESCE(u.user_name, 'Thành viên') AS created_by_name,
			CAST(v.content AS CHAR) AS content,
			COALESCE((SELECT COUNT(DISTINCT vc.research_document_id) FROM version_citation vc WHERE vc.version_id = v.id), 0) AS citations_count,
			v.created_at
		FROM version v
		LEFT JOIN user_account u ON u.id = v.created_by
		WHERE v.paper_id = ?
		ORDER BY v.version_number DESC, v.id DESC
	`
	var rows []vRow
	if err := r.db.WithContext(ctx).Raw(query, paperID).Scan(&rows).Error; err != nil {
		return nil, err
	}
	res := make([]papermodel.VersionSummaryResponse, 0, len(rows))
	for _, row := range rows {
		_, _, wc := papermodel.ExtractLayoutMeta(row.Content, "")
		res = append(res, papermodel.VersionSummaryResponse{
			ID:             row.ID,
			PaperID:        row.PaperID,
			VersionNumber:  row.VersionNumber,
			CreatedBy:      row.CreatedBy,
			CreatedByName:  row.CreatedByName,
			WordCount:      wc,
			CitationsCount: row.CitationsCount,
			CreatedAt:      row.CreatedAt.Format("2006-01-02 15:04"),
		})
	}
	return res, nil
}

func (r *repository) FindVersionByID(ctx context.Context, paperID uint, versionID uint) (*VersionMetaRow, error) {
	query := `
		SELECT
			v.id,
			v.paper_id,
			v.created_by,
			COALESCE(u.user_name, 'Thành viên') AS created_by_name,
			v.version_number,
			CAST(v.content AS CHAR) AS content,
			v.created_at
		FROM version v
		LEFT JOIN user_account u ON u.id = v.created_by
		WHERE v.id = ? AND v.paper_id = ?
		LIMIT 1
	`
	var row VersionMetaRow
	if err := r.db.WithContext(ctx).Raw(query, versionID, paperID).Scan(&row).Error; err != nil {
		return nil, err
	}
	if row.ID == 0 {
		return nil, ErrVersionNotFound
	}
	return &row, nil
}

func (r *repository) FindLatestVersionByPaper(ctx context.Context, paperID uint) (*VersionMetaRow, error) {
	query := `
		SELECT
			v.id,
			v.paper_id,
			v.created_by,
			COALESCE(u.user_name, 'Thành viên') AS created_by_name,
			v.version_number,
			CAST(v.content AS CHAR) AS content,
			v.created_at
		FROM version v
		LEFT JOIN user_account u ON u.id = v.created_by
		WHERE v.paper_id = ?
		ORDER BY v.version_number DESC, v.id DESC
		LIMIT 1
	`
	var row VersionMetaRow
	if err := r.db.WithContext(ctx).Raw(query, paperID).Scan(&row).Error; err != nil {
		return nil, err
	}
	if row.ID == 0 {
		return nil, ErrVersionNotFound
	}
	return &row, nil
}

func (r *repository) CreateInitialVersionIfMissing(ctx context.Context, paperID uint, userID uint, contentJSON string, summary string) (*VersionMetaRow, error) {
	var createdVersionID uint
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var existingCount int64
		if err := tx.Model(&papermodel.Version{}).Where("paper_id = ?", paperID).Count(&existingCount).Error; err != nil {
			return err
		}
		if existingCount > 0 {
			return nil
		}
		now := time.Now()
		v := papermodel.Version{
			PaperID:       paperID,
			CreatedBy:     userID,
			VersionNumber: 1,
			Content:       contentJSON,
			CreatedAt:     now,
		}
		if err := tx.Create(&v).Error; err != nil {
			return err
		}
		createdVersionID = v.ID
		hist := papermodel.VersionEditHistory{
			VersionID:     v.ID,
			EditedBy:      userID,
			ChangeSummary: summary,
			EditedAt:      now,
		}
		return tx.Create(&hist).Error
	})
	if err != nil {
		return nil, err
	}
	if createdVersionID > 0 {
		return r.FindVersionByID(ctx, paperID, createdVersionID)
	}
	return r.FindLatestVersionByPaper(ctx, paperID)
}

// syncCitationsTx đồng bộ toàn bộ version_citation của phiên bản, chỉ chấp nhận tài liệu đang thuộc reference_document của dự án
func syncCitationsTx(tx *gorm.DB, projectID uint, versionID uint, citations []papermodel.VersionCitation, strict bool) error {
	if err := tx.Where("version_id = ?", versionID).Delete(&papermodel.VersionCitation{}).Error; err != nil {
		return err
	}
	if len(citations) == 0 {
		return nil
	}

	var allowedDocIDs []uint
	if err := tx.Table("reference_document").
		Where("project_id = ?", projectID).
		Pluck("research_document_id", &allowedDocIDs).Error; err != nil {
		return err
	}
	allowedSet := make(map[uint]bool, len(allowedDocIDs))
	for _, docID := range allowedDocIDs {
		allowedSet[docID] = true
	}

	validRows := make([]papermodel.VersionCitation, 0, len(citations))
	for _, item := range citations {
		if !allowedSet[item.ResearchDocumentID] {
			if strict {
				return fmt.Errorf("%w (TL#%d)", ErrInvalidCitationRef, item.ResearchDocumentID)
			}
			continue
		}
		validRows = append(validRows, papermodel.VersionCitation{
			VersionID:          versionID,
			ResearchDocumentID: item.ResearchDocumentID,
			CitationKey:        item.CitationKey,
			Location:           item.Location,
		})
	}
	if len(validRows) == 0 {
		return nil
	}
	return tx.Create(&validRows).Error
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lưu cập nhật nội dung phiên bản mới nhất kèm bảo toàn snapshot cũ & đồng bộ trích dẫn
// - Cách hoạt động :
//   1. Xác minh versionID thuộc paperID và bắt buộc phải là phiên bản mới nhất (chặn sửa v1 khi đã có v2).
//   2. Kiểm tra whitelist reference_document và ghi đồng thời version.content + version_citation + history.
//   3. Nếu là auto-save liên tiếp cùng user trong 15 phút thì gộp timestamp tránh rác lịch sử.
// - Lưu ý          : Bọc trọn trong 1 MySQL Transaction để đảm bảo dữ liệu nhất quán
// --------------------------------------------------------------------------
func (r *repository) SaveVersionAndSyncCitations(
	ctx context.Context,
	projectID uint,
	paperID uint,
	versionID uint,
	userID uint,
	contentJSON string,
	citations []papermodel.VersionCitation,
	changeSummary string,
	isAutoSave bool,
) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		now := time.Now()
		var targetVer papermodel.Version
		if err := tx.Select("id, version_number").
			Where("id = ? AND paper_id = ?", versionID, paperID).
			First(&targetVer).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrVersionNotFound
			}
			return err
		}

		// Bảo toàn tính bất biến của các phiên bản lịch sử trước đó
		var maxVer uint
		if err := tx.Model(&papermodel.Version{}).
			Where("paper_id = ?", paperID).
			Select("COALESCE(MAX(version_number), 0)").
			Scan(&maxVer).Error; err != nil {
			return err
		}
		if targetVer.VersionNumber < maxVer {
			return ErrHistoricalVersionLocked
		}

		if err := tx.Model(&papermodel.Version{}).
			Where("id = ? AND paper_id = ?", versionID, paperID).
			Update("content", contentJSON).Error; err != nil {
			return err
		}

		if err := tx.Model(&papermodel.Paper{}).Where("id = ?", paperID).Update("updated_at", now).Error; err != nil {
			return err
		}
		if err := tx.Table("project").Where("id = ?", projectID).Update("updated_at", now).Error; err != nil {
			return err
		}

		if err := syncCitationsTx(tx, projectID, versionID, citations, true); err != nil {
			return err
		}

		summary := strings.TrimSpace(changeSummary)
		if summary == "" {
			if isAutoSave {
				summary = "Lưu tự động nội dung bản thảo"
			} else {
				summary = "Cập nhật nội dung bản thảo"
			}
		}

		if isAutoSave {
			var latestHist papermodel.VersionEditHistory
			err := tx.Where("version_id = ?", versionID).Order("edited_at DESC, id DESC").First(&latestHist).Error
			if err == nil && latestHist.EditedBy == userID && latestHist.ChangeSummary == summary && now.Sub(latestHist.EditedAt) <= 15*time.Minute {
				return tx.Model(&papermodel.VersionEditHistory{}).
					Where("id = ?", latestHist.ID).
					Update("edited_at", now).Error
			}
		}

		hist := papermodel.VersionEditHistory{
			VersionID:     versionID,
			EditedBy:      userID,
			ChangeSummary: summary,
			EditedAt:      now,
		}
		return tx.Create(&hist).Error
	})
}

func (r *repository) CreateNewVersionSnapshot(
	ctx context.Context,
	projectID uint,
	paperID uint,
	userID uint,
	contentJSON string,
	citations []papermodel.VersionCitation,
	changeSummary string,
	strictCitations bool,
) (*papermodel.Version, error) {
	var created papermodel.Version
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var maxVer uint
		if err := tx.Model(&papermodel.Version{}).
			Where("paper_id = ?", paperID).
			Select("COALESCE(MAX(version_number), 0)").
			Scan(&maxVer).Error; err != nil {
			return err
		}

		now := time.Now()
		created = papermodel.Version{
			PaperID:       paperID,
			CreatedBy:     userID,
			VersionNumber: maxVer + 1,
			Content:       contentJSON,
			CreatedAt:     now,
		}
		if err := tx.Create(&created).Error; err != nil {
			return err
		}

		if err := tx.Model(&papermodel.Paper{}).Where("id = ?", paperID).Update("updated_at", now).Error; err != nil {
			return err
		}
		if err := tx.Table("project").Where("id = ?", projectID).Update("updated_at", now).Error; err != nil {
			return err
		}

		if err := syncCitationsTx(tx, projectID, created.ID, citations, strictCitations); err != nil {
			return err
		}

		hist := papermodel.VersionEditHistory{
			VersionID:     created.ID,
			EditedBy:      userID,
			ChangeSummary: fmt.Sprintf("Tạo phiên bản v%d: %s", created.VersionNumber, strings.TrimSpace(changeSummary)),
			EditedAt:      now,
		}
		return tx.Create(&hist).Error
	})
	if err != nil {
		return nil, err
	}
	return &created, nil
}

func (r *repository) ListCitationsByVersion(ctx context.Context, versionID uint) ([]papermodel.VersionCitationResponse, error) {
	query := `
		SELECT
			vc.id,
			vc.version_id,
			vc.research_document_id,
			COALESCE(rd.title, '') AS title,
			COALESCE(vc.citation_key, '') AS citation_key,
			COALESCE(vc.location, '') AS location
		FROM version_citation vc
		LEFT JOIN research_document rd ON rd.id = vc.research_document_id
		WHERE vc.version_id = ?
		ORDER BY vc.id ASC
	`
	var rows []papermodel.VersionCitationResponse
	if err := r.db.WithContext(ctx).Raw(query, versionID).Scan(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

func (r *repository) ListHistoryByPaper(ctx context.Context, paperID uint) ([]papermodel.VersionEditHistoryResponse, error) {
	type hRow struct {
		ID            uint      `gorm:"column:id"`
		VersionID     uint      `gorm:"column:version_id"`
		VersionNumber uint      `gorm:"column:version_number"`
		EditedBy      uint      `gorm:"column:edited_by"`
		EditedByName  string    `gorm:"column:edited_by_name"`
		ChangeSummary string    `gorm:"column:change_summary"`
		EditedAt      time.Time `gorm:"column:edited_at"`
	}
	query := `
		SELECT
			h.id,
			h.version_id,
			v.version_number,
			h.edited_by,
			COALESCE(u.user_name, 'Thành viên') AS edited_by_name,
			COALESCE(h.change_summary, '') AS change_summary,
			h.edited_at
		FROM version_edit_history h
		JOIN version v ON v.id = h.version_id
		LEFT JOIN user_account u ON u.id = h.edited_by
		WHERE v.paper_id = ?
		ORDER BY h.edited_at DESC, h.id DESC
		LIMIT 100
	`
	var rows []hRow
	if err := r.db.WithContext(ctx).Raw(query, paperID).Scan(&rows).Error; err != nil {
		return nil, err
	}
	res := make([]papermodel.VersionEditHistoryResponse, 0, len(rows))
	for _, r := range rows {
		res = append(res, papermodel.VersionEditHistoryResponse{
			ID:            r.ID,
			VersionID:     r.VersionID,
			VersionNumber: r.VersionNumber,
			EditedBy:      r.EditedBy,
			EditedByName:  r.EditedByName,
			ChangeSummary: r.ChangeSummary,
			EditedAt:      r.EditedAt.Format("2006-01-02 15:04"),
		})
	}
	return res, nil
}
