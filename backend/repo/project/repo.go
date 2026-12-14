package project

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	projectmodel "openresearch-backend/models/project"
	rsd "openresearch-backend/models/rsdocument"

	"gorm.io/gorm"
)

var (
	ErrMemberExists             = errors.New("người dùng này đã là thành viên chính thức của dự án")
	ErrInvitationPending        = errors.New("đã gửi lời mời cho người dùng này, đang chờ phản hồi")
	ErrInvitationNotFound       = errors.New("không tìm thấy lời mời tham gia dự án hoặc lời mời đã được xử lý")
	ErrCannotRemoveOwner        = errors.New("không thể xóa chủ nhiệm chính của đề tài khỏi dự án")
	ErrCannotDemotePrimaryOwner = errors.New("không thể hạ quyền chủ nhiệm chính; vui lòng chuyển quyền chủ nhiệm chính trước")
	ErrMemberNotFound           = errors.New("thành viên không thuộc dự án hoặc đã rời dự án")
	ErrProjectNotFound          = errors.New("không tìm thấy dự án nghiên cứu")
)

type Repository interface {
	Create(ctx context.Context, p *projectmodel.Project) error
	ListByUserID(ctx context.Context, userID uint, status string, category string, search string, page int, limit int) ([]projectmodel.ProjectResponse, int64, error)
	FindByID(ctx context.Context, projectID uint) (*projectmodel.ProjectResponse, error)
	FindByIDForUser(ctx context.Context, projectID uint, viewerID uint) (*projectmodel.ProjectResponse, error)
	CheckUserMembership(ctx context.Context, projectID uint, userID uint) (bool, error)
	IsUserProjectOwner(ctx context.Context, projectID uint, userID uint) (bool, error)
	Update(ctx context.Context, projectID uint, updates map[string]interface{}) error
	CountStatsByUserID(ctx context.Context, userID uint) (total int64, active int64, completed int64, err error)
	CountStatusBreakdownByUserID(ctx context.Context, userID uint) (total int64, active int64, onHold int64, completed int64, archived int64, err error)
	ListMembers(ctx context.Context, projectID uint) ([]projectmodel.ProjectMemberResponse, error)
	ListMembersWithInvited(ctx context.Context, projectID uint) ([]projectmodel.ProjectMemberResponse, error)
	InviteMember(ctx context.Context, projectID uint, userID uint) error
	RemoveMember(ctx context.Context, projectID uint, targetUserID uint) error
	UpdateMemberRole(ctx context.Context, projectID uint, targetUserID uint, role string) error
	GetMemberDetail(ctx context.Context, projectID uint, userID uint) (*projectmodel.ProjectMemberResponse, error)
	ListUserInvitations(ctx context.Context, userID uint) ([]projectmodel.ProjectInvitationResponse, error)
	AcceptInvitation(ctx context.Context, projectID uint, userID uint) error
	DeclineInvitation(ctx context.Context, projectID uint, userID uint) error
}

type repository struct {
	db *gorm.DB
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

func (r *repository) Create(ctx context.Context, p *projectmodel.Project) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(p).Error; err != nil {
			return err
		}

		// Tự động thêm chủ nhiệm chính của đề tài vào bảng project_member với trạng thái ACTIVE và vai trò OWNER
		member := projectmodel.ProjectMember{
			ProjectID:  p.ID,
			UserID:     p.OwnerID,
			JoinedAt:   time.Now(),
			Status:     projectmodel.MemberStatusActive,
			MemberRole: projectmodel.MemberRoleOwner,
		}

		return tx.Create(&member).Error
	})
}

type projectRow struct {
	ID                   uint      `gorm:"column:id"`
	OwnerID              uint      `gorm:"column:owner_id"`
	ViewerIsPrimaryOwner bool      `gorm:"column:viewer_is_primary_owner"`
	ViewerIsOwner        bool      `gorm:"column:viewer_is_owner"`
	ViewerMemberRole     string    `gorm:"column:viewer_member_role"`
	Name                 string    `gorm:"column:name"`
	Description          string    `gorm:"column:description"`
	CategoryName         string    `gorm:"column:category_name"`
	CategoryID           *uint     `gorm:"column:category_id"`
	Status               string    `gorm:"column:status"`
	CreatedAt            time.Time `gorm:"column:created_at"`
	UpdatedAt            time.Time `gorm:"column:updated_at"`
	MembersCount         int64     `gorm:"column:members_count"`
	ReferencesCount      int64     `gorm:"column:references_count"`
	ManuscriptsCount     int64     `gorm:"column:manuscripts_count"`
	TotalTasks           int64     `gorm:"column:total_tasks"`
	CompletedTasks       int64     `gorm:"column:completed_tasks"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa trạng thái dự án sang chữ hoa và ánh xạ nhãn tiếng Việt
// - Cách hoạt động : Chuyển mọi giá trị status (kể cả dữ liệu cũ) về chuẩn ACTIVE/COMPLETED/ARCHIVED/ON_HOLD
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
func normalizeProjectStatus(rawStatus string) (string, string) {
	upper := strings.ToUpper(strings.TrimSpace(rawStatus))
	switch upper {
	case projectmodel.StatusCompleted, "DONE":
		return projectmodel.StatusCompleted, "Hoàn thành"
	case projectmodel.StatusArchived:
		return projectmodel.StatusArchived, "Đã ẩn"
	case projectmodel.StatusOnHold:
		return projectmodel.StatusOnHold, "Tạm dừng"
	case projectmodel.StatusActive, "IN_PROGRESS", "PROCESSING", "":
		return projectmodel.StatusActive, "Đang tiến hành"
	default:
		return upper, upper
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuyển đổi dữ liệu truy vấn SQL sang ProjectResponse chuẩn hóa
// - Cách hoạt động : Tính % tiến độ từ task DONE, gán quyền IsPrimaryOwner, IsOwner
//                    (bao gồm cả Đồng chủ nhiệm) và MemberRole theo viewerID
// - Lưu ý          : Dùng chung cho ListByUserID và FindByID/FindByIDForUser
// --------------------------------------------------------------------------
func toProjectResponse(row projectRow, viewerID uint) projectmodel.ProjectResponse {
	status, statusLabel := normalizeProjectStatus(row.Status)

	progress := 0
	if row.TotalTasks > 0 {
		progress = int(row.CompletedTasks * 100 / row.TotalTasks)
	}

	isPrimaryOwner := viewerID > 0 && (row.ViewerIsPrimaryOwner || row.OwnerID == viewerID)
	isOwner := viewerID > 0 && (isPrimaryOwner || row.ViewerIsOwner || strings.EqualFold(strings.TrimSpace(row.ViewerMemberRole), projectmodel.MemberRoleOwner))
	memberRole := ""
	if viewerID > 0 {
		if isOwner {
			memberRole = projectmodel.MemberRoleOwner
		} else {
			memberRole = projectmodel.MemberRoleMember
		}
	}

	return projectmodel.ProjectResponse{
		ID:               row.ID,
		Code:             fmt.Sprintf("PRJ-%03d", row.ID),
		OwnerID:          row.OwnerID,
		IsOwner:          isOwner,
		IsPrimaryOwner:   isPrimaryOwner,
		MemberRole:       memberRole,
		Name:             row.Name,
		Description:      row.Description,
		Category:         row.CategoryName,
		CategoryID:       row.CategoryID,
		Status:           status,
		StatusLabel:      statusLabel,
		Progress:         progress,
		TotalTasks:       row.TotalTasks,
		CompletedTasks:   row.CompletedTasks,
		MembersCount:     row.MembersCount,
		ReferencesCount:  row.ReferencesCount,
		ManuscriptsCount: row.ManuscriptsCount,
		CreatedAt:        row.CreatedAt.Format("2006-01-02"),
		UpdatedAt:        row.UpdatedAt.Format("2006-01-02"),
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tạo mệnh đề FROM/JOIN/WHERE dùng chung cho đếm và truy vấn danh sách dự án
// - Cách hoạt động : Lọc theo quyền thành viên ACTIVE, trạng thái, lĩnh vực và từ khóa
// - Lưu ý          : Tránh lặp logic lọc giữa truy vấn COUNT(*) và truy vấn LIMIT/OFFSET
// --------------------------------------------------------------------------
func buildProjectFilterClause(userID uint, status string, category string, search string) (string, []interface{}) {
	where := `
		FROM project p
		LEFT JOIN category c ON p.category_id = c.id
		WHERE (p.owner_id = ? OR p.id IN (SELECT pm.project_id FROM project_member pm WHERE pm.user_id = ? AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL))
	`
	args := []interface{}{userID, userID}

	if status != "" && !strings.EqualFold(status, "ALL") {
		where += " AND UPPER(p.status) = ?"
		args = append(args, strings.ToUpper(strings.TrimSpace(status)))
	} else {
		// Tab "Tất cả" mặc định ẩn các dự án đã chuyển vào Kho lưu trữ (xóa mềm)
		where += " AND UPPER(p.status) <> 'ARCHIVED'"
	}

	if category != "" {
		where += " AND (c.category_name = ? OR p.category_id = ?)"
		args = append(args, category, category)
	}

	if search != "" {
		term := "%" + search + "%"
		where += " AND (p.project_name LIKE ? OR p.description LIKE ?)"
		args = append(args, term, term)
	}

	return where, args
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Truy vấn danh sách dự án theo phân trang LIMIT/OFFSET và đếm kết quả lọc
//   - Cách hoạt động : Đếm tổng bản ghi khớp bộ lọc trước, sau đó chỉ SELECT đúng
//     `limit` dòng (kèm 5 subquery đếm) tại trang `page`
//   - Lưu ý          : Giới hạn tối đa 50 phần tử mỗi trang để bảo vệ hiệu năng MySQL
//
// --------------------------------------------------------------------------
func (r *repository) ListByUserID(ctx context.Context, userID uint, status string, category string, search string, page int, limit int) ([]projectmodel.ProjectResponse, int64, error) {
	if page < 1 {
		page = 1
	}
	if limit <= 0 {
		limit = 10
	}
	if limit > 50 {
		limit = 50
	}
	offset := (page - 1) * limit

	whereClause, filterArgs := buildProjectFilterClause(userID, status, category, search)

	var filteredCount int64
	countQuery := "SELECT COUNT(*) " + whereClause
	if err := r.db.WithContext(ctx).Raw(countQuery, filterArgs...).Scan(&filteredCount).Error; err != nil {
		return nil, 0, err
	}

	var rows []projectRow
	// Chỉ đếm và kiểm tra quyền đối với thành viên đang ACTIVE và chưa rời dự án (leave_at IS NULL)
	query := `
		SELECT 
			p.id,
			p.owner_id,
			(p.owner_id = ?) AS viewer_is_primary_owner,
			(p.owner_id = ? OR EXISTS (
				SELECT 1 FROM project_member pm_own
				WHERE pm_own.project_id = p.id
				  AND pm_own.user_id = ?
				  AND pm_own.status = 'ACTIVE'
				  AND pm_own.leave_at IS NULL
				  AND UPPER(pm_own.member_role) = 'OWNER'
			)) AS viewer_is_owner,
			COALESCE((
				SELECT UPPER(pm_role.member_role)
				FROM project_member pm_role
				WHERE pm_role.project_id = p.id
				  AND pm_role.user_id = ?
				  AND pm_role.status = 'ACTIVE'
				  AND pm_role.leave_at IS NULL
				LIMIT 1
			), CASE WHEN p.owner_id = ? THEN 'OWNER' ELSE 'MEMBER' END) AS viewer_member_role,
			p.project_name AS name,
			COALESCE(p.description, '') AS description,
			COALESCE(c.category_name, 'Trí tuệ nhân tạo (AI)') AS category_name,
			p.category_id,
			p.status,
			p.created_at,
			p.updated_at,
			COALESCE((SELECT COUNT(*) FROM project_member pm WHERE pm.project_id = p.id AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL), 1) AS members_count,
			COALESCE((SELECT COUNT(*) FROM reference_document ref INNER JOIN research_document rd ON rd.id = ref.research_document_id WHERE ref.project_id = p.id AND ` + rsd.ProjectDocumentVisibilitySQL("rd", "p") + `), 0) AS references_count,
			COALESCE((SELECT COUNT(*) FROM paper pap WHERE pap.project_id = p.id AND UPPER(pap.status) <> 'ARCHIVED'), 0) AS manuscripts_count,
			COALESCE((SELECT COUNT(*) FROM task t WHERE t.project_id = p.id AND UPPER(t.status) <> 'CANCELLED'), 0) AS total_tasks,
			COALESCE((SELECT COUNT(*) FROM task t WHERE t.project_id = p.id AND UPPER(t.status) = 'DONE'), 0) AS completed_tasks
	` + whereClause + " ORDER BY p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?"

	// Tạo slice tham số mới để tránh ghi đè lên filterArgs (5 tham số viewer ở SELECT -> 3 tham số visibility -> filterArgs -> limit/offset)
	queryArgs := []interface{}{userID, userID, userID, userID, userID}
	queryArgs = append(queryArgs, rsd.ProjectDocumentVisibilityArgs(userID)...)
	queryArgs = append(queryArgs, filterArgs...)
	queryArgs = append(queryArgs, limit, offset)
	if err := r.db.WithContext(ctx).Raw(query, queryArgs...).Scan(&rows).Error; err != nil {
		return nil, 0, err
	}

	result := make([]projectmodel.ProjectResponse, 0, len(rows))
	for _, row := range rows {
		result = append(result, toProjectResponse(row, userID))
	}

	return result, filteredCount, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Truy vấn chi tiết một dự án kèm quyền vai trò của người xem (nếu viewerID > 0)
// - Cách hoạt động : Dùng chung cho FindByID (viewerID = 0) và FindByIDForUser (viewerID > 0)
// - Lưu ý          : Trả về gorm.ErrRecordNotFound nếu dự án không tồn tại
// --------------------------------------------------------------------------
func (r *repository) findByIDWithViewer(ctx context.Context, projectID uint, viewerID uint) (*projectmodel.ProjectResponse, error) {
	var row projectRow
	refCountExpr := `COALESCE((SELECT COUNT(*) FROM reference_document ref WHERE ref.project_id = p.id), 0)`
	if viewerID > 0 {
		refCountExpr = `COALESCE((SELECT COUNT(*) FROM reference_document ref INNER JOIN research_document rd ON rd.id = ref.research_document_id WHERE ref.project_id = p.id AND ` + rsd.ProjectDocumentVisibilitySQL("rd", "p") + `), 0)`
	}
	query := `
		SELECT 
			p.id,
			p.owner_id,
			(p.owner_id = ?) AS viewer_is_primary_owner,
			(p.owner_id = ? OR EXISTS (
				SELECT 1 FROM project_member pm_own
				WHERE pm_own.project_id = p.id
				  AND pm_own.user_id = ?
				  AND pm_own.status = 'ACTIVE'
				  AND pm_own.leave_at IS NULL
				  AND UPPER(pm_own.member_role) = 'OWNER'
			)) AS viewer_is_owner,
			COALESCE((
				SELECT UPPER(pm_role.member_role)
				FROM project_member pm_role
				WHERE pm_role.project_id = p.id
				  AND pm_role.user_id = ?
				  AND pm_role.status = 'ACTIVE'
				  AND pm_role.leave_at IS NULL
				LIMIT 1
			), CASE WHEN p.owner_id = ? THEN 'OWNER' ELSE 'MEMBER' END) AS viewer_member_role,
			p.project_name AS name,
			COALESCE(p.description, '') AS description,
			COALESCE(c.category_name, 'Trí tuệ nhân tạo (AI)') AS category_name,
			p.category_id,
			p.status,
			p.created_at,
			p.updated_at,
			COALESCE((SELECT COUNT(*) FROM project_member pm WHERE pm.project_id = p.id AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL), 1) AS members_count,
			` + refCountExpr + ` AS references_count,
			COALESCE((SELECT COUNT(*) FROM paper pap WHERE pap.project_id = p.id AND UPPER(pap.status) <> 'ARCHIVED'), 0) AS manuscripts_count,
			COALESCE((SELECT COUNT(*) FROM task t WHERE t.project_id = p.id AND UPPER(t.status) <> 'CANCELLED'), 0) AS total_tasks,
			COALESCE((SELECT COUNT(*) FROM task t WHERE t.project_id = p.id AND UPPER(t.status) = 'DONE'), 0) AS completed_tasks
		FROM project p
		LEFT JOIN category c ON p.category_id = c.id
		WHERE p.id = ?
		LIMIT 1
	`
	args := []interface{}{viewerID, viewerID, viewerID, viewerID, viewerID}
	if viewerID > 0 {
		args = append(args, rsd.ProjectDocumentVisibilityArgs(viewerID)...)
	}
	args = append(args, projectID)
	if err := r.db.WithContext(ctx).Raw(query, args...).Scan(&row).Error; err != nil {
		return nil, err
	}
	if row.ID == 0 {
		return nil, gorm.ErrRecordNotFound
	}

	res := toProjectResponse(row, viewerID)
	return &res, nil
}

func (r *repository) FindByID(ctx context.Context, projectID uint) (*projectmodel.ProjectResponse, error) {
	return r.findByIDWithViewer(ctx, projectID, 0)
}

func (r *repository) FindByIDForUser(ctx context.Context, projectID uint, viewerID uint) (*projectmodel.ProjectResponse, error) {
	return r.findByIDWithViewer(ctx, projectID, viewerID)
}

func (r *repository) IsUserProjectOwner(ctx context.Context, projectID uint, userID uint) (bool, error) {
	var count int64
	query := `
		SELECT COUNT(*)
		FROM project p
		WHERE p.id = ?
		  AND (p.owner_id = ? OR EXISTS (
			  SELECT 1 FROM project_member pm
			  WHERE pm.project_id = p.id
			    AND pm.user_id = ?
			    AND pm.status = 'ACTIVE'
			    AND pm.leave_at IS NULL
			    AND UPPER(pm.member_role) = 'OWNER'
		  ))
	`
	if err := r.db.WithContext(ctx).Raw(query, projectID, userID, userID).Scan(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

func (r *repository) CheckUserMembership(ctx context.Context, projectID uint, userID uint) (bool, error) {
	var count int64
	// Thành viên hợp lệ phải là Owner hoặc có bản ghi project_member ACTIVE và leave_at IS NULL
	query := `
		SELECT COUNT(*) 
		FROM project p
		WHERE p.id = ? AND (p.owner_id = ? OR p.id IN (SELECT pm.project_id FROM project_member pm WHERE pm.user_id = ? AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL))
	`
	err := r.db.WithContext(ctx).Raw(query, projectID, userID, userID).Scan(&count).Error
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đảm bảo người dùng luôn có bản ghi ACTIVE trong project_member với đúng vai trò trong Transaction
//   - Cách hoạt động : Nếu đã có bản ghi thì cập nhật status = ACTIVE, leave_at = NULL, member_role;
//     nếu chưa có bản ghi thì chèn mới với trạng thái ACTIVE và vai trò chỉ định
//   - Lưu ý          : Giữ nguyên joined_at cũ nếu bản ghi đã tồn tại
//
// --------------------------------------------------------------------------
func ensureActiveMemberTx(tx *gorm.DB, projectID uint, userID uint, memberRole string) error {
	cleanRole := strings.ToUpper(strings.TrimSpace(memberRole))
	if cleanRole != projectmodel.MemberRoleOwner {
		cleanRole = projectmodel.MemberRoleMember
	}

	var existing projectmodel.ProjectMember
	err := tx.Where("project_id = ? AND user_id = ?", projectID, userID).First(&existing).Error
	if err == nil {
		if strings.EqualFold(existing.Status, projectmodel.MemberStatusActive) &&
			existing.LeaveAt == nil &&
			strings.EqualFold(existing.MemberRole, cleanRole) {
			return nil
		}
		memberUpdates := map[string]interface{}{
			"status":      projectmodel.MemberStatusActive,
			"member_role": cleanRole,
			"leave_at":    nil,
		}
		if existing.JoinedAt.IsZero() {
			memberUpdates["joined_at"] = time.Now()
		}
		return tx.Model(&projectmodel.ProjectMember{}).Where("id = ?", existing.ID).Updates(memberUpdates).Error
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		newMember := projectmodel.ProjectMember{
			ProjectID:  projectID,
			UserID:     userID,
			JoinedAt:   time.Now(),
			Status:     projectmodel.MemberStatusActive,
			MemberRole: cleanRole,
		}
		return tx.Create(&newMember).Error
	}
	return err
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cập nhật thông tin dự án và chuyển quyền Chủ nhiệm đề tài nguyên tử
//   - Cách hoạt động : Cập nhật thường chạy trực tiếp trên bảng project; nếu có owner_id
//     thì bọc Transaction để kiểm tra thành viên ACTIVE, đổi owner_id
//     và đảm bảo chủ cũ giữ bản ghi ACTIVE trong project_member
//   - Lưu ý          : Rollback toàn bộ nếu bất kỳ bước đồng bộ nào thất bại
//
// --------------------------------------------------------------------------
func (r *repository) Update(ctx context.Context, projectID uint, updates map[string]interface{}) error {
	updates["updated_at"] = time.Now()

	newOwnerVal, hasOwnerChange := updates["owner_id"]
	if !hasOwnerChange {
		return r.db.WithContext(ctx).Table("project").Where("id = ?", projectID).Updates(updates).Error
	}

	newOwnerID, ok := newOwnerVal.(uint)
	if !ok || newOwnerID == 0 {
		return errors.New("mã chủ nhiệm mới không hợp lệ")
	}

	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Đọc owner_id hiện tại trước khi cập nhật để còn đảm bảo quyền thành viên cho chủ cũ
		var oldOwnerID uint
		if err := tx.Table("project").Select("owner_id").Where("id = ?", projectID).Take(&oldOwnerID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrProjectNotFound
			}
			return err
		}

		if oldOwnerID != newOwnerID {
			// Xác nhận lại ngay trong Transaction rằng chủ mới vẫn đang là thành viên ACTIVE
			var activeCount int64
			if err := tx.Model(&projectmodel.ProjectMember{}).
				Where("project_id = ? AND user_id = ? AND status = ? AND leave_at IS NULL", projectID, newOwnerID, projectmodel.MemberStatusActive).
				Count(&activeCount).Error; err != nil {
				return err
			}
			if activeCount == 0 {
				return ErrMemberNotFound
			}
		}

		// Cập nhật đồng thời các thông tin dự án và owner_id mới
		if err := tx.Table("project").Where("id = ?", projectID).Updates(updates).Error; err != nil {
			return err
		}

		// Đồng bộ member_role = OWNER cho chủ nhiệm chính mới và chuyển chủ nhiệm chính cũ về MEMBER
		if oldOwnerID != newOwnerID {
			if err := ensureActiveMemberTx(tx, projectID, newOwnerID, projectmodel.MemberRoleOwner); err != nil {
				return err
			}
			return ensureActiveMemberTx(tx, projectID, oldOwnerID, projectmodel.MemberRoleMember)
		}
		return nil
	})
}

func (r *repository) CountStatsByUserID(ctx context.Context, userID uint) (total int64, active int64, completed int64, err error) {
	t, a, _, c, _, e := r.CountStatusBreakdownByUserID(ctx, userID)
	return t, a, c, e
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thống kê đầy đủ số lượng dự án theo từng trạng thái cho các tab lọc
// - Cách hoạt động : Total chỉ đếm các dự án đang vận hành (khác ARCHIVED);
//                    đếm tách riêng ON_HOLD và ARCHIVED để phục vụ tab Lưu trữ
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
func (r *repository) CountStatusBreakdownByUserID(ctx context.Context, userID uint) (total int64, active int64, onHold int64, completed int64, archived int64, err error) {
	baseQuery := `
		SELECT 
			SUM(CASE WHEN UPPER(p.status) <> 'ARCHIVED' THEN 1 ELSE 0 END) as total,
			SUM(CASE WHEN UPPER(p.status) = 'ACTIVE' THEN 1 ELSE 0 END) as active,
			SUM(CASE WHEN UPPER(p.status) = 'ON_HOLD' THEN 1 ELSE 0 END) as on_hold,
			SUM(CASE WHEN UPPER(p.status) = 'COMPLETED' THEN 1 ELSE 0 END) as completed,
			SUM(CASE WHEN UPPER(p.status) = 'ARCHIVED' THEN 1 ELSE 0 END) as archived
		FROM project p
		WHERE (p.owner_id = ? OR p.id IN (SELECT pm.project_id FROM project_member pm WHERE pm.user_id = ? AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL))
	`
	type counts struct {
		Total     int64 `gorm:"column:total"`
		Active    int64 `gorm:"column:active"`
		OnHold    int64 `gorm:"column:on_hold"`
		Completed int64 `gorm:"column:completed"`
		Archived  int64 `gorm:"column:archived"`
	}
	var res counts
	if err := r.db.WithContext(ctx).Raw(baseQuery, userID, userID).Scan(&res).Error; err != nil {
		return 0, 0, 0, 0, 0, err
	}
	return res.Total, res.Active, res.OnHold, res.Completed, res.Archived, nil
}

type memberRow struct {
	ID             uint      `gorm:"column:id"`
	ProjectID      uint      `gorm:"column:project_id"`
	UserID         uint      `gorm:"column:user_id"`
	UserName       string    `gorm:"column:user_name"`
	Email          string    `gorm:"column:email"`
	AvatarURL      string    `gorm:"column:avatar_url"`
	RoleName       string    `gorm:"column:role_name"`
	MemberRole     string    `gorm:"column:member_role"`
	IsOwner        bool      `gorm:"column:is_owner"`
	IsPrimaryOwner bool      `gorm:"column:is_primary_owner"`
	Status         string    `gorm:"column:status"`
	JoinedAt       time.Time `gorm:"column:joined_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuyển đổi bản ghi SQL thành viên dự án sang ProjectMemberResponse
// - Cách hoạt động : Chuẩn hóa status/member_role chữ hoa và định dạng ngày tham gia
// - Lưu ý          : Dùng chung cho ListMembers và GetMemberDetail
// --------------------------------------------------------------------------
func toMemberResponse(row memberRow) projectmodel.ProjectMemberResponse {
	joinedStr := ""
	if !row.JoinedAt.IsZero() {
		joinedStr = row.JoinedAt.Format("2006-01-02")
	}

	status := strings.ToUpper(strings.TrimSpace(row.Status))
	if status == "" {
		status = projectmodel.MemberStatusActive
	}

	memberRole := strings.ToUpper(strings.TrimSpace(row.MemberRole))
	if row.IsPrimaryOwner || (status == projectmodel.MemberStatusActive && memberRole == projectmodel.MemberRoleOwner) {
		memberRole = projectmodel.MemberRoleOwner
	} else {
		memberRole = projectmodel.MemberRoleMember
	}

	return projectmodel.ProjectMemberResponse{
		ID:             row.ID,
		ProjectID:      row.ProjectID,
		UserID:         row.UserID,
		UserName:       row.UserName,
		Email:          row.Email,
		AvatarURL:      row.AvatarURL,
		RoleName:       row.RoleName,
		MemberRole:     memberRole,
		IsOwner:        row.IsOwner || memberRole == projectmodel.MemberRoleOwner,
		IsPrimaryOwner: row.IsPrimaryOwner,
		Status:         status,
		JoinedAt:       joinedStr,
	}
}

func (r *repository) listMembersByStatuses(ctx context.Context, projectID uint, statuses []string) ([]projectmodel.ProjectMemberResponse, error) {
	var rows []memberRow
	query := `
		SELECT 
			pm.id,
			pm.project_id,
			pm.user_id,
			COALESCE(u.user_name, 'Thành viên') AS user_name,
			COALESCE(u.email, '') AS email,
			COALESCE(u.avatar_url, '') AS avatar_url,
			COALESCE(r.role_name, 'Thành viên') AS role_name,
			CASE
				WHEN p.owner_id = pm.user_id THEN 'OWNER'
				WHEN UPPER(COALESCE(pm.status, '')) = 'ACTIVE' AND pm.leave_at IS NULL AND UPPER(COALESCE(pm.member_role, 'MEMBER')) = 'OWNER' THEN 'OWNER'
				ELSE 'MEMBER'
			END AS member_role,
			(p.owner_id = pm.user_id OR (UPPER(COALESCE(pm.status, '')) = 'ACTIVE' AND pm.leave_at IS NULL AND UPPER(COALESCE(pm.member_role, 'MEMBER')) = 'OWNER')) AS is_owner,
			(p.owner_id = pm.user_id) AS is_primary_owner,
			COALESCE(UPPER(pm.status), 'ACTIVE') AS status,
			pm.joined_at
		FROM project_member pm
		JOIN user_account u ON pm.user_id = u.id
		JOIN project p ON pm.project_id = p.id
		LEFT JOIN role r ON u.role_id = r.id
		WHERE pm.project_id = ? AND UPPER(pm.status) IN ? AND pm.leave_at IS NULL
		ORDER BY is_primary_owner DESC, is_owner DESC, FIELD(UPPER(pm.status), 'ACTIVE', 'INVITED') ASC, pm.joined_at ASC
	`
	if err := r.db.WithContext(ctx).Raw(query, projectID, statuses).Scan(&rows).Error; err != nil {
		return nil, err
	}

	res := make([]projectmodel.ProjectMemberResponse, 0, len(rows))
	for _, row := range rows {
		res = append(res, toMemberResponse(row))
	}
	return res, nil
}

func (r *repository) ListMembers(ctx context.Context, projectID uint) ([]projectmodel.ProjectMemberResponse, error) {
	return r.listMembersByStatuses(ctx, projectID, []string{projectmodel.MemberStatusActive})
}

func (r *repository) ListMembersWithInvited(ctx context.Context, projectID uint) ([]projectmodel.ProjectMemberResponse, error) {
	return r.listMembersByStatuses(ctx, projectID, []string{projectmodel.MemberStatusActive, projectmodel.MemberStatusInvited})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Gửi lời mời tham gia dự án ở trạng thái INVITED thay vì thêm thẳng ACTIVE
// - Cách hoạt động :
//   1. Nếu đang ACTIVE -> báo đã là thành viên chính thức (ErrMemberExists).
//   2. Nếu đang INVITED -> báo đang chờ phản hồi (ErrInvitationPending).
//   3. Nếu chưa có hoặc từng LEFT -> tạo/khôi phục sang INVITED để người nhận xác nhận.
// - Lưu ý          : Người đang INVITED chưa có quyền xem chi tiết dự án hoặc nhận Task
// --------------------------------------------------------------------------
func (r *repository) InviteMember(ctx context.Context, projectID uint, userID uint) error {
	var existing projectmodel.ProjectMember
	err := r.db.WithContext(ctx).
		Where("project_id = ? AND user_id = ?", projectID, userID).
		First(&existing).Error

	if err == nil {
		upperStatus := strings.ToUpper(strings.TrimSpace(existing.Status))
		if upperStatus == projectmodel.MemberStatusActive && existing.LeaveAt == nil {
			return ErrMemberExists
		}
		if upperStatus == projectmodel.MemberStatusInvited && existing.LeaveAt == nil {
			return ErrInvitationPending
		}
		return r.db.WithContext(ctx).Model(&projectmodel.ProjectMember{}).
			Where("id = ?", existing.ID).
			Updates(map[string]interface{}{
				"status":      projectmodel.MemberStatusInvited,
				"member_role": projectmodel.MemberRoleMember,
				"joined_at":   time.Now(),
				"leave_at":    nil,
			}).Error
	} else if errors.Is(err, gorm.ErrRecordNotFound) {
		newMember := projectmodel.ProjectMember{
			ProjectID:  projectID,
			UserID:     userID,
			JoinedAt:   time.Now(),
			Status:     projectmodel.MemberStatusInvited,
			MemberRole: projectmodel.MemberRoleMember,
		}
		return r.db.WithContext(ctx).Create(&newMember).Error
	}
	return err
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thu hồi lời mời hoặc xóa mềm thành viên khỏi dự án
// - Cách hoạt động : Với lời mời INVITED thì chỉ chuyển sang LEFT; với thành viên ACTIVE
//                    còn gỡ thêm khỏi task_member các công việc chưa kết toán TODO/IN_PROGRESS/REVIEW
// - Lưu ý          : Giữ nguyên lịch sử ở các công việc đã DONE hoặc CANCELLED
// --------------------------------------------------------------------------
func (r *repository) RemoveMember(ctx context.Context, projectID uint, targetUserID uint) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var ownerID uint
		if err := tx.Table("project").
			Select("owner_id").Where("id = ?", projectID).
			Take(&ownerID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrProjectNotFound
			}
			return err
		}
		if ownerID == targetUserID {
			return ErrCannotRemoveOwner
		}

		var existing projectmodel.ProjectMember
		if err := tx.Where("project_id = ? AND user_id = ? AND leave_at IS NULL AND UPPER(status) IN ?", projectID, targetUserID, []string{projectmodel.MemberStatusActive, projectmodel.MemberStatusInvited}).
			First(&existing).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrMemberNotFound
			}
			return err
		}

		// Xóa mềm hoặc thu hồi lời mời về LEFT đồng thời reset member_role về MEMBER
		now := time.Now()
		if err := tx.Model(&projectmodel.ProjectMember{}).
			Where("id = ?", existing.ID).
			Updates(map[string]interface{}{
				"status":      projectmodel.MemberStatusLeft,
				"member_role": projectmodel.MemberRoleMember,
				"leave_at":    &now,
			}).Error; err != nil {
			return err
		}

		// Nếu là lời mời đang chờ thì không có task để gỡ
		if strings.EqualFold(existing.Status, projectmodel.MemberStatusInvited) {
			return nil
		}

		// Tìm tất cả công việc chưa kết toán/chưa hủy mà thành viên này đang phụ trách
		var affectedTaskIDs []uint
		if err := tx.Table("task_member tm").
			Select("tm.task_id").
			Joins("JOIN task t ON t.id = tm.task_id").
			Where("t.project_id = ? AND tm.user_id = ? AND UPPER(t.status) IN ?", projectID, targetUserID, []string{"TODO", "IN_PROGRESS", "REVIEW"}).
			Scan(&affectedTaskIDs).Error; err != nil {
			return err
		}

		if len(affectedTaskIDs) > 0 {
			// Gỡ người dùng khỏi bảng task_member của các task chưa hoàn tất
			if err := tx.Table("task_member").
				Where("task_id IN ? AND user_id = ?", affectedTaskIDs, targetUserID).
				Delete(nil).Error; err != nil {
				return err
			}

			// Task nào sau khi gỡ không còn ai nhận sẽ trả về trạng thái TODO (Task mở)
			if err := tx.Exec(
				"UPDATE task SET status = 'TODO', updated_at = ? WHERE id IN ? AND NOT EXISTS (SELECT 1 FROM task_member tm WHERE tm.task_id = task.id)",
				now,
				affectedTaskIDs,
			).Error; err != nil {
				return err
			}
		}

		return nil
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cập nhật vai trò nội bộ dự án (OWNER / MEMBER) cho thành viên ACTIVE
// - Cách hoạt động : Kiểm tra dự án tồn tại, khóa hạ quyền Chủ nhiệm chính (project.owner_id),
//                    xác minh người nhận đang là thành viên ACTIVE trước khi đổi member_role
// - Lưu ý          : Bọc Transaction bảo đảm nhất quán dữ liệu giữa project và project_member
// --------------------------------------------------------------------------
func (r *repository) UpdateMemberRole(ctx context.Context, projectID uint, targetUserID uint, role string) error {
	cleanRole := strings.ToUpper(strings.TrimSpace(role))
	if cleanRole != projectmodel.MemberRoleOwner {
		cleanRole = projectmodel.MemberRoleMember
	}

	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var ownerID uint
		if err := tx.Table("project").
			Select("owner_id").Where("id = ?", projectID).
			Take(&ownerID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrProjectNotFound
			}
			return err
		}
		if ownerID == targetUserID && cleanRole != projectmodel.MemberRoleOwner {
			return ErrCannotDemotePrimaryOwner
		}

		var existing projectmodel.ProjectMember
		if err := tx.Where("project_id = ? AND user_id = ? AND UPPER(status) = ? AND leave_at IS NULL", projectID, targetUserID, projectmodel.MemberStatusActive).
			First(&existing).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrMemberNotFound
			}
			return err
		}

		return tx.Model(&projectmodel.ProjectMember{}).
			Where("id = ?", existing.ID).
			Update("member_role", cleanRole).Error
	})
}

func (r *repository) GetMemberDetail(ctx context.Context, projectID uint, userID uint) (*projectmodel.ProjectMemberResponse, error) {
	var row memberRow
	query := `
		SELECT 
			pm.id,
			pm.project_id,
			pm.user_id,
			COALESCE(u.user_name, 'Thành viên') AS user_name,
			COALESCE(u.email, '') AS email,
			COALESCE(u.avatar_url, '') AS avatar_url,
			COALESCE(r.role_name, 'Thành viên') AS role_name,
			CASE
				WHEN p.owner_id = pm.user_id THEN 'OWNER'
				WHEN UPPER(COALESCE(pm.status, '')) = 'ACTIVE' AND pm.leave_at IS NULL AND UPPER(COALESCE(pm.member_role, 'MEMBER')) = 'OWNER' THEN 'OWNER'
				ELSE 'MEMBER'
			END AS member_role,
			(p.owner_id = pm.user_id OR (UPPER(COALESCE(pm.status, '')) = 'ACTIVE' AND pm.leave_at IS NULL AND UPPER(COALESCE(pm.member_role, 'MEMBER')) = 'OWNER')) AS is_owner,
			(p.owner_id = pm.user_id) AS is_primary_owner,
			COALESCE(UPPER(pm.status), 'ACTIVE') AS status,
			pm.joined_at
		FROM project_member pm
		JOIN user_account u ON pm.user_id = u.id
		JOIN project p ON pm.project_id = p.id
		LEFT JOIN role r ON u.role_id = r.id
		WHERE pm.project_id = ? AND pm.user_id = ?
		LIMIT 1
	`
	if err := r.db.WithContext(ctx).Raw(query, projectID, userID).Scan(&row).Error; err != nil {
		return nil, err
	}
	if row.ID == 0 {
		return nil, gorm.ErrRecordNotFound
	}

	res := toMemberResponse(row)
	return &res, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Liệt kê các lời mời tham gia dự án đang chờ người dùng phản hồi (INVITED)
// - Cách hoạt động : Chỉ lấy các lời mời gắn với dự án đang ACTIVE (trừ ARCHIVED/ON_HOLD)
// - Lưu ý          : Dùng cho thông báo Sidebar, Dashboard và đầu trang Danh sách dự án
// --------------------------------------------------------------------------
func (r *repository) ListUserInvitations(ctx context.Context, userID uint) ([]projectmodel.ProjectInvitationResponse, error) {
	type invRow struct {
		ID          uint      `gorm:"column:id"`
		ProjectID   uint      `gorm:"column:project_id"`
		ProjectName string    `gorm:"column:project_name"`
		Description string    `gorm:"column:description"`
		Category    string    `gorm:"column:category_name"`
		OwnerID     uint      `gorm:"column:owner_id"`
		OwnerName   string    `gorm:"column:owner_name"`
		OwnerEmail  string    `gorm:"column:owner_email"`
		InvitedAt   time.Time `gorm:"column:invited_at"`
	}

	var rows []invRow
	sql := `
		SELECT
			pm.id,
			pm.project_id,
			p.project_name,
			COALESCE(p.description, '') AS description,
			COALESCE(c.category_name, 'Chưa phân loại') AS category_name,
			p.owner_id,
			COALESCE(u.user_name, 'Chủ nhiệm đề tài') AS owner_name,
			COALESCE(u.email, '') AS owner_email,
			pm.joined_at AS invited_at
		FROM project_member pm
		JOIN project p ON pm.project_id = p.id
		JOIN user_account u ON p.owner_id = u.id
		LEFT JOIN category c ON p.category_id = c.id
		WHERE pm.user_id = ?
		  AND UPPER(pm.status) = 'INVITED'
		  AND pm.leave_at IS NULL
		  AND UPPER(p.status) = 'ACTIVE'
		ORDER BY pm.joined_at DESC, pm.id DESC
	`
	if err := r.db.WithContext(ctx).Raw(sql, userID).Scan(&rows).Error; err != nil {
		return nil, err
	}

	res := make([]projectmodel.ProjectInvitationResponse, 0, len(rows))
	for _, row := range rows {
		invitedStr := ""
		if !row.InvitedAt.IsZero() {
			invitedStr = row.InvitedAt.Format("2006-01-02")
		}
		res = append(res, projectmodel.ProjectInvitationResponse{
			ID:          row.ID,
			ProjectID:   row.ProjectID,
			ProjectCode: fmt.Sprintf("PRJ-%03d", row.ProjectID),
			ProjectName: row.ProjectName,
			Description: row.Description,
			Category:    row.Category,
			OwnerID:     row.OwnerID,
			OwnerName:   row.OwnerName,
			OwnerEmail:  row.OwnerEmail,
			InvitedAt:   invitedStr,
		})
	}
	return res, nil
}

// AcceptInvitation chuyển lời mời INVITED sang ACTIVE nếu dự án vẫn đang ACTIVE
func (r *repository) AcceptInvitation(ctx context.Context, projectID uint, userID uint) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var projStatus string
		if err := tx.Table("project").Select("UPPER(status)").Where("id = ?", projectID).Take(&projStatus).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrProjectNotFound
			}
			return err
		}
		if projStatus != projectmodel.StatusActive {
			return ErrInvitationNotFound
		}

		res := tx.Model(&projectmodel.ProjectMember{}).
			Where("project_id = ? AND user_id = ? AND UPPER(status) = ? AND leave_at IS NULL", projectID, userID, projectmodel.MemberStatusInvited).
			Updates(map[string]interface{}{
				"status":      projectmodel.MemberStatusActive,
				"member_role": projectmodel.MemberRoleMember,
				"joined_at":   time.Now(),
				"leave_at":    nil,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return ErrInvitationNotFound
		}
		return nil
	})
}

// DeclineInvitation từ chối lời mời tham gia dự án (chuyển sang LEFT)
func (r *repository) DeclineInvitation(ctx context.Context, projectID uint, userID uint) error {
	now := time.Now()
	res := r.db.WithContext(ctx).Model(&projectmodel.ProjectMember{}).
		Where("project_id = ? AND user_id = ? AND UPPER(status) = ? AND leave_at IS NULL", projectID, userID, projectmodel.MemberStatusInvited).
		Updates(map[string]interface{}{
			"status":   projectmodel.MemberStatusLeft,
			"leave_at": &now,
		})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrInvitationNotFound
	}
	return nil
}
