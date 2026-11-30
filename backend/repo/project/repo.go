package project

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	projectmodel "openresearch-backend/models/project"

	"gorm.io/gorm"
)

var (
	ErrMemberExists      = errors.New("người dùng này đã là thành viên của dự án")
	ErrCannotRemoveOwner = errors.New("không thể xóa chủ nhiệm đề tài khỏi dự án")
	ErrMemberNotFound    = errors.New("thành viên không thuộc dự án hoặc đã rời dự án")
	ErrProjectNotFound   = errors.New("không tìm thấy dự án nghiên cứu")
)

type Repository interface {
	Create(ctx context.Context, p *projectmodel.Project) error
	ListByUserID(ctx context.Context, userID uint, status string, category string, search string, page int, limit int) ([]projectmodel.ProjectResponse, int64, error)
	FindByID(ctx context.Context, projectID uint) (*projectmodel.ProjectResponse, error)
	CheckUserMembership(ctx context.Context, projectID uint, userID uint) (bool, error)
	Update(ctx context.Context, projectID uint, updates map[string]interface{}) error
	CountStatsByUserID(ctx context.Context, userID uint) (total int64, active int64, completed int64, err error)
	CountStatusBreakdownByUserID(ctx context.Context, userID uint) (total int64, active int64, onHold int64, completed int64, archived int64, err error)
	ListMembers(ctx context.Context, projectID uint) ([]projectmodel.ProjectMemberResponse, error)
	AddMember(ctx context.Context, projectID uint, userID uint) error
	RemoveMember(ctx context.Context, projectID uint, targetUserID uint) error
	GetMemberDetail(ctx context.Context, projectID uint, userID uint) (*projectmodel.ProjectMemberResponse, error)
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

		// Tự động thêm chủ nhiệm đề tài vào bảng project_member với trạng thái ACTIVE
		member := projectmodel.ProjectMember{
			ProjectID: p.ID,
			UserID:    p.OwnerID,
			JoinedAt:  time.Now(),
			Status:    projectmodel.MemberStatusActive,
		}

		return tx.Create(&member).Error
	})
}

type projectRow struct {
	ID               uint      `gorm:"column:id"`
	OwnerID          uint      `gorm:"column:owner_id"`
	Name             string    `gorm:"column:name"`
	Description      string    `gorm:"column:description"`
	CategoryName     string    `gorm:"column:category_name"`
	CategoryID       *uint     `gorm:"column:category_id"`
	Status           string    `gorm:"column:status"`
	CreatedAt        time.Time `gorm:"column:created_at"`
	UpdatedAt        time.Time `gorm:"column:updated_at"`
	MembersCount     int64     `gorm:"column:members_count"`
	ReferencesCount  int64     `gorm:"column:references_count"`
	ManuscriptsCount int64     `gorm:"column:manuscripts_count"`
	TotalTasks       int64     `gorm:"column:total_tasks"`
	CompletedTasks   int64     `gorm:"column:completed_tasks"`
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
		return projectmodel.StatusArchived, "Lưu trữ"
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
// - Cách hoạt động : Tính % tiến độ từ task DONE, gán quyền IsOwner theo viewerID
// - Lưu ý          : Dùng chung cho ListByUserID và FindByID để tránh trùng lặp
// --------------------------------------------------------------------------
func toProjectResponse(row projectRow, viewerID uint) projectmodel.ProjectResponse {
	status, statusLabel := normalizeProjectStatus(row.Status)

	progress := 0
	if row.TotalTasks > 0 {
		progress = int(row.CompletedTasks * 100 / row.TotalTasks)
	}

	return projectmodel.ProjectResponse{
		ID:               row.ID,
		Code:             fmt.Sprintf("PRJ-%03d", row.ID),
		OwnerID:          row.OwnerID,
		IsOwner:          viewerID > 0 && row.OwnerID == viewerID,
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
			p.project_name AS name,
			COALESCE(p.description, '') AS description,
			COALESCE(c.category_name, 'Trí tuệ nhân tạo (AI)') AS category_name,
			p.category_id,
			p.status,
			p.created_at,
			p.updated_at,
			COALESCE((SELECT COUNT(*) FROM project_member pm WHERE pm.project_id = p.id AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL), 1) AS members_count,
			COALESCE((SELECT COUNT(*) FROM reference_document ref WHERE ref.project_id = p.id), 0) AS references_count,
			COALESCE((SELECT COUNT(*) FROM paper pap WHERE pap.project_id = p.id), 0) AS manuscripts_count,
			COALESCE((SELECT COUNT(*) FROM task t WHERE t.project_id = p.id AND UPPER(t.status) <> 'CANCELLED'), 0) AS total_tasks,
			COALESCE((SELECT COUNT(*) FROM task t WHERE t.project_id = p.id AND UPPER(t.status) = 'DONE'), 0) AS completed_tasks
	` + whereClause + " ORDER BY p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?"

	// Tạo slice tham số mới để tránh ghi đè lên filterArgs
	queryArgs := append(append([]interface{}{}, filterArgs...), limit, offset)
	if err := r.db.WithContext(ctx).Raw(query, queryArgs...).Scan(&rows).Error; err != nil {
		return nil, 0, err
	}

	result := make([]projectmodel.ProjectResponse, 0, len(rows))
	for _, row := range rows {
		result = append(result, toProjectResponse(row, userID))
	}

	return result, filteredCount, nil
}

func (r *repository) FindByID(ctx context.Context, projectID uint) (*projectmodel.ProjectResponse, error) {
	var row projectRow
	query := `
		SELECT 
			p.id,
			p.owner_id,
			p.project_name AS name,
			COALESCE(p.description, '') AS description,
			COALESCE(c.category_name, 'Trí tuệ nhân tạo (AI)') AS category_name,
			p.category_id,
			p.status,
			p.created_at,
			p.updated_at,
			COALESCE((SELECT COUNT(*) FROM project_member pm WHERE pm.project_id = p.id AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL), 1) AS members_count,
			COALESCE((SELECT COUNT(*) FROM reference_document ref WHERE ref.project_id = p.id), 0) AS references_count,
			COALESCE((SELECT COUNT(*) FROM paper pap WHERE pap.project_id = p.id), 0) AS manuscripts_count,
			COALESCE((SELECT COUNT(*) FROM task t WHERE t.project_id = p.id AND UPPER(t.status) <> 'CANCELLED'), 0) AS total_tasks,
			COALESCE((SELECT COUNT(*) FROM task t WHERE t.project_id = p.id AND UPPER(t.status) = 'DONE'), 0) AS completed_tasks
		FROM project p
		LEFT JOIN category c ON p.category_id = c.id
		WHERE p.id = ?
		LIMIT 1
	`
	if err := r.db.WithContext(ctx).Raw(query, projectID).Scan(&row).Error; err != nil {
		return nil, err
	}
	if row.ID == 0 {
		return nil, gorm.ErrRecordNotFound
	}

	res := toProjectResponse(row, 0)
	return &res, nil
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
// [CƠ CHẾ]: Đảm bảo người dùng luôn có bản ghi ACTIVE trong project_member trong Transaction
//   - Cách hoạt động : Nếu đã có bản ghi nhưng từng rời dự án (LEFT) thì khôi phục ACTIVE;
//     nếu chưa có bản ghi thì chèn mới với trạng thái ACTIVE
//   - Lưu ý          : Giữ nguyên joined_at cũ nếu bản ghi đã tồn tại
//
// --------------------------------------------------------------------------
func ensureActiveMemberTx(tx *gorm.DB, projectID uint, userID uint) error {
	var existing projectmodel.ProjectMember
	err := tx.Where("project_id = ? AND user_id = ?", projectID, userID).First(&existing).Error
	if err == nil {
		if strings.EqualFold(existing.Status, projectmodel.MemberStatusActive) && existing.LeaveAt == nil {
			return nil
		}
		memberUpdates := map[string]interface{}{
			"status":   projectmodel.MemberStatusActive,
			"leave_at": nil,
		}
		if existing.JoinedAt.IsZero() {
			memberUpdates["joined_at"] = time.Now()
		}
		return tx.Model(&projectmodel.ProjectMember{}).Where("id = ?", existing.ID).Updates(memberUpdates).Error
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		newMember := projectmodel.ProjectMember{
			ProjectID: projectID,
			UserID:    userID,
			JoinedAt:  time.Now(),
			Status:    projectmodel.MemberStatusActive,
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

		// Giữ nguyên quyền truy cập dự án cho chủ cũ dưới vai trò thành viên ACTIVE
		if oldOwnerID != newOwnerID {
			return ensureActiveMemberTx(tx, projectID, oldOwnerID)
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
	ID        uint      `gorm:"column:id"`
	ProjectID uint      `gorm:"column:project_id"`
	UserID    uint      `gorm:"column:user_id"`
	UserName  string    `gorm:"column:user_name"`
	Email     string    `gorm:"column:email"`
	AvatarURL string    `gorm:"column:avatar_url"`
	RoleName  string    `gorm:"column:role_name"`
	IsOwner   bool      `gorm:"column:is_owner"`
	Status    string    `gorm:"column:status"`
	JoinedAt  time.Time `gorm:"column:joined_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuyển đổi bản ghi SQL thành viên dự án sang ProjectMemberResponse
// - Cách hoạt động : Chuẩn hóa status chữ hoa và định dạng ngày tham gia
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

	return projectmodel.ProjectMemberResponse{
		ID:        row.ID,
		ProjectID: row.ProjectID,
		UserID:    row.UserID,
		UserName:  row.UserName,
		Email:     row.Email,
		AvatarURL: row.AvatarURL,
		RoleName:  row.RoleName,
		IsOwner:   row.IsOwner,
		Status:    status,
		JoinedAt:  joinedStr,
	}
}

func (r *repository) ListMembers(ctx context.Context, projectID uint) ([]projectmodel.ProjectMemberResponse, error) {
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
			(p.owner_id = pm.user_id) AS is_owner,
			COALESCE(UPPER(pm.status), 'ACTIVE') AS status,
			pm.joined_at
		FROM project_member pm
		JOIN user_account u ON pm.user_id = u.id
		JOIN project p ON pm.project_id = p.id
		LEFT JOIN role r ON u.role_id = r.id
		WHERE pm.project_id = ? AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL
		ORDER BY is_owner DESC, pm.joined_at ASC
	`
	if err := r.db.WithContext(ctx).Raw(query, projectID).Scan(&rows).Error; err != nil {
		return nil, err
	}

	res := make([]projectmodel.ProjectMemberResponse, 0, len(rows))
	for _, row := range rows {
		res = append(res, toMemberResponse(row))
	}
	return res, nil
}

func (r *repository) AddMember(ctx context.Context, projectID uint, userID uint) error {
	var existing projectmodel.ProjectMember
	err := r.db.WithContext(ctx).
		Where("project_id = ? AND user_id = ?", projectID, userID).
		First(&existing).Error

	if err == nil {
		// Nếu thành viên đang hoạt động thì từ chối thêm trùng
		if strings.EqualFold(existing.Status, projectmodel.MemberStatusActive) && existing.LeaveAt == nil {
			return ErrMemberExists
		}
		// Khôi phục bản ghi thành viên đã rời dự án trước đó để giữ nguyên ràng buộc UNIQUE
		return r.db.WithContext(ctx).Model(&projectmodel.ProjectMember{}).
			Where("id = ?", existing.ID).
			Updates(map[string]interface{}{
				"status":    projectmodel.MemberStatusActive,
				"joined_at": time.Now(),
				"leave_at":  nil,
			}).Error
	} else if errors.Is(err, gorm.ErrRecordNotFound) {
		newMember := projectmodel.ProjectMember{
			ProjectID: projectID,
			UserID:    userID,
			JoinedAt:  time.Now(),
			Status:    projectmodel.MemberStatusActive,
		}
		return r.db.WithContext(ctx).Create(&newMember).Error
	}
	return err
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xóa mềm thành viên khỏi dự án và giải phóng các công việc chưa kết toán
// - Cách hoạt động : Bọc Transaction cập nhật project_member sang LEFT, gỡ người dùng
//                    khỏi task_member của các task TODO/IN_PROGRESS/REVIEW trong dự án;
//                    nếu task không còn ai phụ trách sẽ tự động trả về trạng thái TODO
// - Lưu ý          : Giữ nguyên lịch sử người làm ở các task đã DONE hoặc CANCELLED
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

		// Xóa mềm: chỉ cập nhật các thành viên đang ACTIVE và leave_at IS NULL
		now := time.Now()
		res := tx.Model(&projectmodel.ProjectMember{}).
			Where("project_id = ? AND user_id = ? AND status = ? AND leave_at IS NULL", projectID, targetUserID, projectmodel.MemberStatusActive).
			Updates(map[string]interface{}{
				"status":   projectmodel.MemberStatusLeft,
				"leave_at": &now,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return ErrMemberNotFound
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
			(p.owner_id = pm.user_id) AS is_owner,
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
