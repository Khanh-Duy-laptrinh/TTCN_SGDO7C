package paper

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	papermodel "openresearch-backend/models/paper"
	rsd "openresearch-backend/models/rsdocument"

	"gorm.io/gorm"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Nạp nguồn đối chiếu nội bộ chuẩn hóa và quản lý báo cáo tương đồng
// - Cách hoạt động :
//   1. Lấy bản thảo khác trong CÙNG dự án (tối đa 100, không đọc bản thảo dự án khác).
//   2. Lấy tài liệu tham khảo đã lưu trong dự án (tối đa 200).
//   3. Nếu scope = PROJECT_AND_SYSTEM, lấy thêm kho học liệu dùng chung research_document
//      (tối đa 300 bài không trùng với danh sách tham khảo của dự án).
//   4. Quản lý vòng đời PENDING -> PROCESSING -> COMPLETED/FAILED và dọn job treo.
// - Lưu ý          : Đảm bảo cô lập tuyệt đối bản thảo riêng tư giữa các dự án
// --------------------------------------------------------------------------
type IntegrityCandidate struct {
	SourceType      string `gorm:"column:source_type"`
	ID              uint   `gorm:"column:id"`
	Title           string `gorm:"column:title"`
	Content         string `gorm:"column:content"`
	DOI             string `gorm:"column:doi"`
	PublicationYear uint16 `gorm:"column:publication_year"`
}

func (r *repository) ListIntegrityCandidates(ctx context.Context, projectID, paperID, viewerUserID uint, scope string) ([]IntegrityCandidate, error) {
	scope = papermodel.NormalizeIntegrityScope(scope)

	var papers []IntegrityCandidate
	// Lấy phiên bản mới nhất của mỗi bản thảo khác trong CÙNG dự án; không tự so v1 với v2 cùng bài.
	err := r.db.WithContext(ctx).Raw(`
		SELECT
			'PAPER' AS source_type,
			p.id,
			p.title,
			CAST(v.content AS CHAR) AS content,
			'' AS doi,
			0 AS publication_year
		FROM paper p
		JOIN version v ON v.id = (
			SELECT v2.id
			FROM version v2
			WHERE v2.paper_id = p.id
			ORDER BY v2.version_number DESC, v2.id DESC
			LIMIT 1
		)
		WHERE p.project_id = ? AND p.id <> ? AND p.status <> 'ARCHIVED'
		ORDER BY p.id
		LIMIT 100
	`, projectID, paperID).Scan(&papers).Error
	if err != nil {
		return nil, err
	}

	var refs []IntegrityCandidate
	refSQL := `
		SELECT
			'REFERENCE' AS source_type,
			rd.id,
			rd.title,
			TRIM(CONCAT_WS('\n', NULLIF(TRIM(rd.abstract), ''), NULLIF(TRIM(rd.full_text), ''))) AS content,
			COALESCE(rd.doi, '') AS doi,
			COALESCE(rd.publication_year, 0) AS publication_year
		FROM reference_document ref
		JOIN project p ON p.id = ref.project_id
		JOIN research_document rd ON rd.id = ref.research_document_id
		WHERE ref.project_id = ?
	`
	refArgs := []interface{}{projectID}
	if viewerUserID > 0 {
		refSQL += " AND " + rsd.ProjectDocumentVisibilitySQL("rd", "p")
		refArgs = append(refArgs, rsd.ProjectDocumentVisibilityArgs(viewerUserID)...)
	}
	refSQL += " ORDER BY rd.id LIMIT 200"
	err = r.db.WithContext(ctx).Raw(refSQL, refArgs...).Scan(&refs).Error
	if err != nil {
		return nil, err
	}

	candidates := make([]IntegrityCandidate, 0, len(papers)+len(refs))
	candidates = append(candidates, papers...)
	candidates = append(candidates, refs...)

	if scope == papermodel.IntegrityScopeProjectAndSystem {
		var sysDocs []IntegrityCandidate
		err = r.db.WithContext(ctx).Raw(`
			SELECT
				'SYSTEM_DOC' AS source_type,
				rd.id,
				rd.title,
				TRIM(CONCAT_WS('\n', NULLIF(TRIM(rd.abstract), ''), NULLIF(TRIM(rd.full_text), ''))) AS content,
				COALESCE(rd.doi, '') AS doi,
				COALESCE(rd.publication_year, 0) AS publication_year
			FROM research_document rd
			WHERE UPPER(COALESCE(rd.visibility_scope, 'PUBLIC')) = 'PUBLIC'
			  AND rd.id NOT IN (
				SELECT ref2.research_document_id
				FROM reference_document ref2
				WHERE ref2.project_id = ?
			)
			  AND (COALESCE(TRIM(rd.full_text), '') <> '' OR COALESCE(TRIM(rd.abstract), '') <> '')
			ORDER BY COALESCE(rd.updated_at, rd.created_at) DESC, rd.id DESC
			LIMIT 300
		`, projectID).Scan(&sysDocs).Error
		if err != nil {
			return nil, err
		}
		candidates = append(candidates, sysDocs...)
	}

	return candidates, nil
}

// GetIntegrityCorpusFingerprint tạo chữ ký SHA-256 nhẹ từ metadata ứng viên đối chiếu
// để phát hiện khi dự án thêm/gỡ tài liệu tham khảo hoặc đồng đội sửa bản thảo khác.
func (r *repository) GetIntegrityCorpusFingerprint(ctx context.Context, projectID, paperID, viewerUserID uint, scope string) (string, error) {
	scope = papermodel.NormalizeIntegrityScope(scope)

	type fpRow struct {
		ID      uint   `gorm:"column:id"`
		VerID   uint   `gorm:"column:ver_id"`
		Updated int64  `gorm:"column:updated"`
		Size    int64  `gorm:"column:size_len"`
		Status  string `gorm:"column:status"`
	}

	var paperRows []fpRow
	if err := r.db.WithContext(ctx).Raw(`
		SELECT
			p.id,
			v.id AS ver_id,
			COALESCE(UNIX_TIMESTAMP(p.updated_at), 0) AS updated,
			COALESCE(CHAR_LENGTH(CAST(v.content AS CHAR)), 0) AS size_len,
			p.status AS status
		FROM paper p
		JOIN version v ON v.id = (
			SELECT v2.id
			FROM version v2
			WHERE v2.paper_id = p.id
			ORDER BY v2.version_number DESC, v2.id DESC
			LIMIT 1
		)
		WHERE p.project_id = ? AND p.id <> ? AND p.status <> 'ARCHIVED'
		ORDER BY p.id
		LIMIT 100
	`, projectID, paperID).Scan(&paperRows).Error; err != nil {
		return "", err
	}

	var refRows []fpRow
	refSQL := `
		SELECT
			rd.id,
			0 AS ver_id,
			COALESCE(UNIX_TIMESTAMP(rd.updated_at), 0) AS updated,
			COALESCE(CHAR_LENGTH(TRIM(CONCAT_WS('\n', NULLIF(TRIM(rd.abstract), ''), NULLIF(TRIM(rd.full_text), '')))), 0) AS size_len,
			COALESCE(rd.processing_status, '') AS status
		FROM reference_document ref
		JOIN project p ON p.id = ref.project_id
		JOIN research_document rd ON rd.id = ref.research_document_id
		WHERE ref.project_id = ?
	`
	refArgs := []interface{}{projectID}
	if viewerUserID > 0 {
		refSQL += " AND " + rsd.ProjectDocumentVisibilitySQL("rd", "p")
		refArgs = append(refArgs, rsd.ProjectDocumentVisibilityArgs(viewerUserID)...)
	}
	refSQL += " ORDER BY rd.id LIMIT 200"
	if err := r.db.WithContext(ctx).Raw(refSQL, refArgs...).Scan(&refRows).Error; err != nil {
		return "", err
	}

	var sb strings.Builder
	sb.WriteString("scope=")
	sb.WriteString(scope)
	for _, row := range paperRows {
		sb.WriteString(fmt.Sprintf("|P:%d:%d:%d:%d:%s", row.ID, row.VerID, row.Updated, row.Size, row.Status))
	}
	for _, row := range refRows {
		sb.WriteString(fmt.Sprintf("|R:%d:%d:%d:%s", row.ID, row.Updated, row.Size, row.Status))
	}

	if scope == papermodel.IntegrityScopeProjectAndSystem {
		var sysSummary struct {
			TotalCount int64 `gorm:"column:total_count"`
			MaxID      uint  `gorm:"column:max_id"`
			MaxUpdated int64 `gorm:"column:max_updated"`
		}
		if err := r.db.WithContext(ctx).Raw(`
			SELECT
				COUNT(*) AS total_count,
				COALESCE(MAX(id), 0) AS max_id,
				COALESCE(MAX(COALESCE(UNIX_TIMESTAMP(updated_at), UNIX_TIMESTAMP(created_at), 0)), 0) AS max_updated
			FROM research_document
			WHERE UPPER(COALESCE(visibility_scope, 'PUBLIC')) = 'PUBLIC'
			  AND (COALESCE(TRIM(full_text), '') <> '' OR COALESCE(TRIM(abstract), '') <> '')
		`).Scan(&sysSummary).Error; err != nil {
			return "", err
		}
		sb.WriteString(fmt.Sprintf("|SYS:%d:%d:%d", sysSummary.TotalCount, sysSummary.MaxID, sysSummary.MaxUpdated))
	}

	sum := sha256.Sum256([]byte(sb.String()))
	return hex.EncodeToString(sum[:]), nil
}

func (r *repository) ListIntegrityChecks(ctx context.Context, paperID, versionID uint) ([]papermodel.IntegrityCheck, error) {
	var checks []papermodel.IntegrityCheck
	err := r.db.WithContext(ctx).
		Where("paper_id = ? AND version_id = ?", paperID, versionID).
		Order("created_at DESC, id DESC").
		Limit(20).
		Find(&checks).Error
	return checks, err
}

func (r *repository) MarkStaleProcessingFailed(ctx context.Context, paperID, versionID uint, staleAfter time.Duration) error {
	cutoff := time.Now().Add(-staleAfter)
	return r.db.WithContext(ctx).
		Model(&papermodel.IntegrityCheck{}).
		Where("paper_id = ? AND version_id = ? AND status IN ('PENDING', 'PROCESSING') AND created_at < ? AND (started_at IS NULL OR started_at < ?)", paperID, versionID, cutoff, cutoff).
		Updates(map[string]interface{}{
			"status":       papermodel.IntegrityStatusFailed,
			"error_text":   "Tác vụ quá thời gian xử lý hoặc bị gián đoạn trước khi hoàn tất.",
			"completed_at": time.Now(),
		}).Error
}

func (r *repository) FindLatestReusableIntegrityCheck(ctx context.Context, versionID uint, provider, scope, contentHash, corpusHash string) (*papermodel.IntegrityCheck, error) {
	var found papermodel.IntegrityCheck
	err := r.db.WithContext(ctx).
		Where(
			"version_id = ? AND provider = ? AND scope = ? AND content_hash = ? AND corpus_hash = ? AND status IN ('PENDING', 'PROCESSING', 'COMPLETED')",
			versionID, provider, scope, contentHash, corpusHash,
		).
		Order("created_at DESC, id DESC").
		First(&found).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &found, nil
}

func (r *repository) CreateIntegrityCheck(ctx context.Context, row *papermodel.IntegrityCheck) error {
	return r.db.WithContext(ctx).Create(row).Error
}

func (r *repository) MarkIntegrityProcessing(ctx context.Context, id uint) (bool, error) {
	now := time.Now()
	res := r.db.WithContext(ctx).
		Model(&papermodel.IntegrityCheck{}).
		Where("id = ? AND status = ?", id, papermodel.IntegrityStatusPending).
		Updates(map[string]interface{}{
			"status":     papermodel.IntegrityStatusProcessing,
			"started_at": &now,
		})
	return res.RowsAffected == 1, res.Error
}

func (r *repository) FinishIntegrityCheck(ctx context.Context, id uint, status string, score float64, wordCount, candidatesCount uint, resultJSON, errorText string) error {
	now := time.Now()
	return r.db.WithContext(ctx).
		Model(&papermodel.IntegrityCheck{}).
		Where("id = ? AND status IN (?, ?)", id, papermodel.IntegrityStatusPending, papermodel.IntegrityStatusProcessing).
		Updates(map[string]interface{}{
			"status":           status,
			"score":            score,
			"word_count":       wordCount,
			"candidates_count": candidatesCount,
			"result_json":      resultJSON,
			"error_text":       errorText,
			"completed_at":     &now,
		}).Error
}

func (r *repository) GetIntegrityCheck(ctx context.Context, id, paperID uint) (*papermodel.IntegrityCheck, error) {
	var row papermodel.IntegrityCheck
	err := r.db.WithContext(ctx).Where("id = ? AND paper_id = ?", id, paperID).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrPaperNotFound
	}
	return &row, err
}
