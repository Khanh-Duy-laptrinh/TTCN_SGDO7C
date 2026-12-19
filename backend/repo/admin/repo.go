package admin

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	adminmodel "openresearch-backend/models/admin"
	categorymodel "openresearch-backend/models/category"
	papermodel "openresearch-backend/models/paper"
	rolemodel "openresearch-backend/models/role"
	usermodel "openresearch-backend/models/user"

	"gorm.io/gorm"
)

type Repository interface {
	GetOverview(ctx context.Context) (*adminmodel.AdminOverviewResponse, error)
	ListUsers(ctx context.Context, search string, status string, roleName string, page int, limit int) ([]adminmodel.AdminUserItem, int64, error)
	FindUserByEmail(ctx context.Context, email string) (*usermodel.User, error)
	FindRoleByName(ctx context.Context, roleName string) (*rolemodel.Role, error)
	CreateUser(ctx context.Context, u *usermodel.User) error
	FindUserWithRole(ctx context.Context, userID uint) (*usermodel.User, string, error)
	CountActiveAdmins(ctx context.Context) (int64, error)
	UpdateUserFields(ctx context.Context, userID uint, updates map[string]interface{}) error

	ListTemplates(ctx context.Context) ([]adminmodel.AdminTemplateItem, error)
	FindTemplateByID(ctx context.Context, id uint) (*papermodel.Template, error)
	CreateTemplate(ctx context.Context, tpl *papermodel.Template) error
	UpdateTemplate(ctx context.Context, id uint, updates map[string]interface{}) error
	DeleteTemplateSafe(ctx context.Context, id uint) error

	ListCategories(ctx context.Context) ([]adminmodel.AdminCategoryItem, error)
	FindCategoryByID(ctx context.Context, id uint) (*categorymodel.Category, error)
	FindCategoryByNameExcludingID(ctx context.Context, name string, excludeID uint) (*categorymodel.Category, error)
	CreateCategory(ctx context.Context, cat *categorymodel.Category) error
	UpdateCategory(ctx context.Context, id uint, updates map[string]interface{}) error
	DeleteCategorySafe(ctx context.Context, id uint) error
}

type repository struct {
	db *gorm.DB
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Truy vấn thống kê tổng hợp ẩn danh cấp toàn hệ thống cho Admin
//   - Cách hoạt động : Chỉ thực hiện các câu đếm COUNT(*)/SUM(...) trên user_account,
//     category, templates, research_document và project; tuyệt đối không
//     đọc nội dung chi tiết dự án hay bản thảo của người dùng
//   - Lưu ý          : An toàn kể cả khi các bảng còn trống (COALESCE về 0)
//
// --------------------------------------------------------------------------
func (r *repository) GetOverview(ctx context.Context) (*adminmodel.AdminOverviewResponse, error) {
	type userAggRow struct {
		Total        int64 `gorm:"column:total"`
		Active       int64 `gorm:"column:active"`
		Suspended    int64 `gorm:"column:suspended"`
		Disabled     int64 `gorm:"column:disabled"`
		Researchers  int64 `gorm:"column:researchers"`
		Admins       int64 `gorm:"column:admins"`
		NewLast7Days int64 `gorm:"column:new_last_7_days"`
	}
	var uRow userAggRow
	since7Days := time.Now().AddDate(0, 0, -7)
	userSQL := `
		SELECT
			COUNT(*) AS total,
			COALESCE(SUM(CASE WHEN UPPER(ua.status) = 'ACTIVE' THEN 1 ELSE 0 END), 0) AS active,
			COALESCE(SUM(CASE WHEN UPPER(ua.status) = 'SUSPENDED' THEN 1 ELSE 0 END), 0) AS suspended,
			COALESCE(SUM(CASE WHEN UPPER(ua.status) = 'DISABLED' THEN 1 ELSE 0 END), 0) AS disabled,
			COALESCE(SUM(CASE WHEN LOWER(COALESCE(r.role_name, 'researcher')) <> 'admin' THEN 1 ELSE 0 END), 0) AS researchers,
			COALESCE(SUM(CASE WHEN LOWER(COALESCE(r.role_name, '')) = 'admin' THEN 1 ELSE 0 END), 0) AS admins,
			COALESCE(SUM(CASE WHEN ua.created_at >= ? THEN 1 ELSE 0 END), 0) AS new_last_7_days
		FROM user_account ua
		LEFT JOIN role r ON ua.role_id = r.id
	`
	if err := r.db.WithContext(ctx).Raw(userSQL, since7Days).Scan(&uRow).Error; err != nil {
		return nil, err
	}

	type sysAggRow struct {
		TotalCategories      int64 `gorm:"column:total_categories"`
		TotalTemplates       int64 `gorm:"column:total_templates"`
		TotalSystemDocuments int64 `gorm:"column:total_system_documents"`
		OpenAccessDocuments  int64 `gorm:"column:open_access_documents"`
		TotalProjectsCount   int64 `gorm:"column:total_projects_count"`
	}
	var sRow sysAggRow
	sysSQL := `
		SELECT
			(SELECT COUNT(*) FROM category) AS total_categories,
			(SELECT COUNT(*) FROM templates) AS total_templates,
			(SELECT COUNT(*) FROM research_document) AS total_system_documents,
			(SELECT COUNT(*) FROM research_document WHERE is_open_access = 1) AS open_access_documents,
			(SELECT COUNT(*) FROM project) AS total_projects_count
	`
	if err := r.db.WithContext(ctx).Raw(sysSQL).Scan(&sRow).Error; err != nil {
		return nil, err
	}

	return &adminmodel.AdminOverviewResponse{
		Users: adminmodel.AdminUsersSummary{
			Total:        uRow.Total,
			Active:       uRow.Active,
			Suspended:    uRow.Suspended,
			Disabled:     uRow.Disabled,
			Researchers:  uRow.Researchers,
			Admins:       uRow.Admins,
			NewLast7Days: uRow.NewLast7Days,
		},
		System: adminmodel.AdminSystemSummary{
			TotalCategories:      sRow.TotalCategories,
			TotalTemplates:       sRow.TotalTemplates,
			TotalSystemDocuments: sRow.TotalSystemDocuments,
			OpenAccessDocuments:  sRow.OpenAccessDocuments,
			TotalProjectsCount:   sRow.TotalProjectsCount,
		},
	}, nil
}

func (r *repository) ListUsers(ctx context.Context, search string, status string, roleName string, page int, limit int) ([]adminmodel.AdminUserItem, int64, error) {
	if page < 1 {
		page = 1
	}
	if limit <= 0 {
		limit = 15
	}
	if limit > 50 {
		limit = 50
	}
	offset := (page - 1) * limit

	where := "FROM user_account ua LEFT JOIN role r ON ua.role_id = r.id WHERE 1=1"
	var args []interface{}

	if cleanSearch := strings.TrimSpace(search); cleanSearch != "" {
		like := "%" + cleanSearch + "%"
		where += " AND (ua.user_name LIKE ? OR ua.email LIKE ?)"
		args = append(args, like, like)
	}

	cleanStatus := strings.ToUpper(strings.TrimSpace(status))
	if cleanStatus != "" && cleanStatus != "ALL" {
		where += " AND UPPER(ua.status) = ?"
		args = append(args, cleanStatus)
	}

	cleanRole := strings.TrimSpace(roleName)
	if cleanRole != "" && !strings.EqualFold(cleanRole, "ALL") {
		where += " AND LOWER(COALESCE(r.role_name, '')) = ?"
		args = append(args, strings.ToLower(cleanRole))
	}

	var total int64
	if err := r.db.WithContext(ctx).Raw("SELECT COUNT(*) "+where, args...).Scan(&total).Error; err != nil {
		return nil, 0, err
	}

	type userRow struct {
		ID                 uint      `gorm:"column:id"`
		UserName           string    `gorm:"column:user_name"`
		Email              string    `gorm:"column:email"`
		RoleID             uint      `gorm:"column:role_id"`
		RoleName           string    `gorm:"column:role_name"`
		AvatarURL          string    `gorm:"column:avatar_url"`
		Status             string    `gorm:"column:status"`
		MustChangePassword bool      `gorm:"column:must_change_password"`
		CreatedAt          time.Time `gorm:"column:created_at"`
	}

	var rows []userRow
	dataSQL := `
		SELECT
			ua.id,
			COALESCE(ua.user_name, '') AS user_name,
			COALESCE(ua.email, '') AS email,
			ua.role_id,
			COALESCE(r.role_name, 'Researcher') AS role_name,
			COALESCE(ua.avatar_url, '') AS avatar_url,
			COALESCE(UPPER(ua.status), 'ACTIVE') AS status,
			COALESCE(ua.must_change_password, 0) AS must_change_password,
			ua.created_at
	` + where + " ORDER BY ua.created_at DESC, ua.id DESC LIMIT ? OFFSET ?"

	queryArgs := append(append([]interface{}{}, args...), limit, offset)
	if err := r.db.WithContext(ctx).Raw(dataSQL, queryArgs...).Scan(&rows).Error; err != nil {
		return nil, 0, err
	}

	items := make([]adminmodel.AdminUserItem, 0, len(rows))
	for _, row := range rows {
		createdStr := ""
		if !row.CreatedAt.IsZero() {
			createdStr = row.CreatedAt.Format("2006-01-02")
		}
		items = append(items, adminmodel.AdminUserItem{
			ID:                 row.ID,
			UserName:           row.UserName,
			Email:              row.Email,
			RoleID:             row.RoleID,
			RoleName:           row.RoleName,
			AvatarURL:          row.AvatarURL,
			Status:             row.Status,
			MustChangePassword: row.MustChangePassword,
			CreatedAt:          createdStr,
		})
	}
	return items, total, nil
}

func (r *repository) FindUserByEmail(ctx context.Context, email string) (*usermodel.User, error) {
	var u usermodel.User
	if err := r.db.WithContext(ctx).Where("LOWER(TRIM(email)) = ?", strings.ToLower(strings.TrimSpace(email))).First(&u).Error; err != nil {
		return nil, err
	}
	return &u, nil
}

func (r *repository) FindRoleByName(ctx context.Context, roleName string) (*rolemodel.Role, error) {
	var role rolemodel.Role
	if err := r.db.WithContext(ctx).Where("LOWER(role_name) = ?", strings.ToLower(strings.TrimSpace(roleName))).First(&role).Error; err != nil {
		return nil, err
	}
	return &role, nil
}

func (r *repository) CreateUser(ctx context.Context, u *usermodel.User) error {
	return r.db.WithContext(ctx).Create(u).Error
}

func (r *repository) FindUserWithRole(ctx context.Context, userID uint) (*usermodel.User, string, error) {
	var u usermodel.User
	if err := r.db.WithContext(ctx).Where("id = ?", userID).First(&u).Error; err != nil {
		return nil, "", err
	}
	var roleName string
	_ = r.db.WithContext(ctx).Table("role").Select("COALESCE(role_name, 'Researcher')").Where("id = ?", u.Role_id).Take(&roleName).Error
	return &u, strings.TrimSpace(roleName), nil
}

func (r *repository) CountActiveAdmins(ctx context.Context) (int64, error) {
	var count int64
	sql := `
		SELECT COUNT(*)
		FROM user_account ua
		JOIN role r ON ua.role_id = r.id
		WHERE LOWER(r.role_name) = 'admin' AND UPPER(ua.status) = 'ACTIVE'
	`
	err := r.db.WithContext(ctx).Raw(sql).Scan(&count).Error
	return count, err
}

func (r *repository) UpdateUserFields(ctx context.Context, userID uint, updates map[string]interface{}) error {
	if len(updates) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).Model(&usermodel.User{}).Where("id = ?", userID).Updates(updates).Error
}

func (r *repository) ListTemplates(ctx context.Context) ([]adminmodel.AdminTemplateItem, error) {
	type tplRow struct {
		ID               uint   `gorm:"column:id"`
		CreatedBy        *uint  `gorm:"column:created_by"`
		CreatedByName    string `gorm:"column:created_by_name"`
		TemplateName     string `gorm:"column:template_name"`
		Description      string `gorm:"column:description"`
		TemplateConfig   string `gorm:"column:template_config"`
		PapersUsageCount int64  `gorm:"column:papers_usage_count"`
	}

	var rows []tplRow
	sql := `
		SELECT
			t.id,
			t.created_by,
			COALESCE(ua.user_name, 'Hệ thống mặc định') AS created_by_name,
			t.template_name,
			COALESCE(t.description, '') AS description,
			COALESCE(CAST(t.template_config AS CHAR), '{}') AS template_config,
			(
				(SELECT COUNT(*) FROM paper p WHERE p.template_id = t.id) +
				(SELECT COUNT(*) FROM research_document rd WHERE rd.template_id = t.id)
			) AS papers_usage_count
		FROM templates t
		LEFT JOIN user_account ua ON t.created_by = ua.id
		ORDER BY t.id ASC
	`
	if err := r.db.WithContext(ctx).Raw(sql).Scan(&rows).Error; err != nil {
		return nil, err
	}

	res := make([]adminmodel.AdminTemplateItem, 0, len(rows))
	for _, row := range rows {
		rawCfg := json.RawMessage(`{}`)
		if json.Valid([]byte(row.TemplateConfig)) && strings.TrimSpace(row.TemplateConfig) != "" {
			rawCfg = json.RawMessage(row.TemplateConfig)
		}
		res = append(res, adminmodel.AdminTemplateItem{
			ID:               row.ID,
			CreatedBy:        row.CreatedBy,
			CreatedByName:    row.CreatedByName,
			IsSystemDefault:  row.CreatedBy == nil,
			TemplateName:     row.TemplateName,
			Description:      row.Description,
			TemplateConfig:   rawCfg,
			PapersUsageCount: row.PapersUsageCount,
		})
	}
	return res, nil
}

func (r *repository) FindTemplateByID(ctx context.Context, id uint) (*papermodel.Template, error) {
	var tpl papermodel.Template
	if err := r.db.WithContext(ctx).Where("id = ?", id).First(&tpl).Error; err != nil {
		return nil, err
	}
	return &tpl, nil
}

func (r *repository) CreateTemplate(ctx context.Context, tpl *papermodel.Template) error {
	return r.db.WithContext(ctx).Create(tpl).Error
}

func (r *repository) UpdateTemplate(ctx context.Context, id uint, updates map[string]interface{}) error {
	res := r.db.WithContext(ctx).Model(&papermodel.Template{}).Where("id = ?", id).Updates(updates)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xóa mẫu bản thảo an toàn trong Transaction
//   - Cách hoạt động : Gỡ liên kết template_id = NULL ở paper và research_document trước,
//     sau đó xóa bản ghi trong templates (không ảnh hưởng nội dung bản thảo)
//   - Lưu ý          : Nội dung bài viết đã lưu snapshot độc lập trong bảng version
//
// --------------------------------------------------------------------------
func (r *repository) DeleteTemplateSafe(ctx context.Context, id uint) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Table("paper").Where("template_id = ?", id).Update("template_id", nil).Error; err != nil {
			return err
		}
		if err := tx.Table("research_document").Where("template_id = ?", id).Update("template_id", nil).Error; err != nil {
			return err
		}
		res := tx.Where("id = ?", id).Delete(&papermodel.Template{})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
}

func (r *repository) ListCategories(ctx context.Context) ([]adminmodel.AdminCategoryItem, error) {
	type catRow struct {
		ID            uint   `gorm:"column:id"`
		Name          string `gorm:"column:category_name"`
		Description   string `gorm:"column:description"`
		URL           string `gorm:"column:url"`
		ProjectsCount int64  `gorm:"column:projects_count"`
	}

	var rows []catRow
	sql := `
		SELECT
			c.id,
			c.category_name,
			COALESCE(c.description, '') AS description,
			COALESCE(c.url, '') AS url,
			(SELECT COUNT(*) FROM project p WHERE p.category_id = c.id) AS projects_count
		FROM category c
		ORDER BY c.id ASC
	`
	if err := r.db.WithContext(ctx).Raw(sql).Scan(&rows).Error; err != nil {
		return nil, err
	}

	res := make([]adminmodel.AdminCategoryItem, 0, len(rows))
	for _, row := range rows {
		res = append(res, adminmodel.AdminCategoryItem{
			ID:            row.ID,
			Name:          row.Name,
			Description:   row.Description,
			URL:           row.URL,
			ProjectsCount: row.ProjectsCount,
		})
	}
	return res, nil
}

func (r *repository) FindCategoryByID(ctx context.Context, id uint) (*categorymodel.Category, error) {
	var cat categorymodel.Category
	if err := r.db.WithContext(ctx).Where("id = ?", id).First(&cat).Error; err != nil {
		return nil, err
	}
	return &cat, nil
}

func (r *repository) FindCategoryByNameExcludingID(ctx context.Context, name string, excludeID uint) (*categorymodel.Category, error) {
	var cat categorymodel.Category
	query := r.db.WithContext(ctx).Where("LOWER(TRIM(category_name)) = ?", strings.ToLower(strings.TrimSpace(name)))
	if excludeID > 0 {
		query = query.Where("id <> ?", excludeID)
	}
	if err := query.First(&cat).Error; err != nil {
		return nil, err
	}
	return &cat, nil
}

func (r *repository) CreateCategory(ctx context.Context, cat *categorymodel.Category) error {
	return r.db.WithContext(ctx).Create(cat).Error
}

func (r *repository) UpdateCategory(ctx context.Context, id uint, updates map[string]interface{}) error {
	res := r.db.WithContext(ctx).Model(&categorymodel.Category{}).Where("id = ?", id).Updates(updates)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xóa danh mục lĩnh vực an toàn trong Transaction
// - Cách hoạt động : Đặt category_id = NULL trên các dự án đang liên kết trước khi xóa category
// - Lưu ý          : Tránh vi phạm khóa ngoại và bảo toàn dữ liệu dự án nghiên cứu
// --------------------------------------------------------------------------
func (r *repository) DeleteCategorySafe(ctx context.Context, id uint) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Table("project").Where("category_id = ?", id).Update("category_id", nil).Error; err != nil {
			return err
		}
		res := tx.Where("id = ?", id).Delete(&categorymodel.Category{})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
}

var _ = errors.Is
