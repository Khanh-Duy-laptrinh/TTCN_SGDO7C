package admin

import "encoding/json"

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thống kê tổng hợp ẩn danh cho màn hình Tổng quan Quản trị (Admin)
//   - Cách hoạt động : Chỉ chứa các con số đếm COUNT(*) cấp toàn hệ thống; tuyệt đối
//     không trả về tên dự án, bản thảo hay nội dung nghiên cứu riêng tư
//   - Lưu ý          : Tuân thủ tuyệt đối quy tắc bảo mật dữ liệu nghiên cứu cá nhân
//
// --------------------------------------------------------------------------
type AdminUsersSummary struct {
	Total        int64 `json:"total"`
	Active       int64 `json:"active"`
	Suspended    int64 `json:"suspended"`
	Disabled     int64 `json:"disabled"`
	Researchers  int64 `json:"researchers"`
	Admins       int64 `json:"admins"`
	NewLast7Days int64 `json:"new_last_7_days"`
}

type AdminSystemSummary struct {
	TotalCategories      int64 `json:"total_categories"`
	TotalTemplates       int64 `json:"total_templates"`
	TotalSystemDocuments int64 `json:"total_system_documents"`
	OpenAccessDocuments  int64 `json:"open_access_documents"`
	TotalProjectsCount   int64 `json:"total_projects_count"`
}

type AdminOverviewResponse struct {
	Users  AdminUsersSummary  `json:"users"`
	System AdminSystemSummary `json:"system"`
}

// AdminUserItem đại diện thông tin hành chính 1 tài khoản hiển thị trong bảng Quản trị
type AdminUserItem struct {
	ID                 uint   `json:"id"`
	UserName           string `json:"user_name"`
	Email              string `json:"email"`
	RoleID             uint   `json:"role_id"`
	RoleName           string `json:"role_name"`
	AvatarURL          string `json:"avatar_url"`
	Status             string `json:"status"`
	MustChangePassword bool   `json:"must_change_password"`
	CreatedAt          string `json:"created_at"`
}

type AdminUserListResponse struct {
	Users          []AdminUserItem `json:"users"`
	Total          int64           `json:"total"`
	Page           int             `json:"page"`
	Limit          int             `json:"limit"`
	SMTPConfigured bool            `json:"smtp_configured"`
}

// ResetUserPasswordResponse báo cáo kết quả cấp lại mật khẩu tạm thời và trạng thái gửi Email tự động
type ResetUserPasswordResponse struct {
	Message            string `json:"message"`
	Email              string `json:"email"`
	UserName           string `json:"user_name"`
	EmailSent          bool   `json:"email_sent"`
	SMTPConfigured     bool   `json:"smtp_configured"`
	EmailError         string `json:"email_error,omitempty"`
	TemporaryPassword  string `json:"temporary_password,omitempty"`
	MustChangePassword bool   `json:"must_change_password"`
}

// CreateUserResponse báo cáo kết quả Admin tạo mới & bàn giao tài khoản nội bộ
type CreateUserResponse struct {
	User               AdminUserItem `json:"user"`
	Message            string        `json:"message"`
	Email              string        `json:"email"`
	UserName           string        `json:"user_name"`
	RoleName           string        `json:"role_name"`
	EmailSent          bool          `json:"email_sent"`
	SMTPConfigured     bool          `json:"smtp_configured"`
	EmailError         string        `json:"email_error,omitempty"`
	TemporaryPassword  string        `json:"temporary_password,omitempty"`
	MustChangePassword bool          `json:"must_change_password"`
}

// AdminTemplateItem ánh xạ mẫu cấu trúc bài báo kèm lượt sử dụng ẩn danh
type AdminTemplateItem struct {
	ID               uint            `json:"id"`
	CreatedBy        *uint           `json:"created_by"`
	CreatedByName    string          `json:"created_by_name"`
	IsSystemDefault  bool            `json:"is_system_default"`
	TemplateName     string          `json:"template_name"`
	Description      string          `json:"description"`
	TemplateConfig   json.RawMessage `json:"template_config"`
	PapersUsageCount int64           `json:"papers_usage_count"`
}

// AdminCategoryItem ánh xạ danh mục lĩnh vực kèm tổng số dự án ẩn danh
type AdminCategoryItem struct {
	ID            uint   `json:"id"`
	Name          string `json:"name"`
	Description   string `json:"description"`
	URL           string `json:"url"`
	ProjectsCount int64  `json:"projects_count"`
}
