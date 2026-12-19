package admin

// CreateUserRequest dùng để Admin tạo mới & cấp phát tài khoản nội bộ cho giảng viên/sinh viên trường
type CreateUserRequest struct {
	UserName     string `json:"user_name" binding:"required,min=2,max=100"`
	Email        string `json:"email" binding:"required,email,max=255"`
	RoleName     string `json:"role_name" binding:"omitempty,oneof=Researcher Admin researcher admin"`
	Password     string `json:"password" binding:"omitempty,min=8,max=128"`
	AutoGenerate bool   `json:"auto_generate"`
	SendEmail    *bool  `json:"send_email"`
}

// UpdateUserStatusRequest dùng để Admin khóa tạm, vô hiệu hóa hoặc kích hoạt lại tài khoản
type UpdateUserStatusRequest struct {
	Status string `json:"status" binding:"required,oneof=ACTIVE SUSPENDED DISABLED active suspended disabled"`
}

// ResetUserPasswordRequest dùng để Admin cấp lại mật khẩu tạm thời & tự động gửi Email thông báo
type ResetUserPasswordRequest struct {
	NewPassword  string `json:"new_password" binding:"omitempty,min=8,max=128"`
	AutoGenerate bool   `json:"auto_generate"`
	SendEmail    *bool  `json:"send_email"`
}

// TemplateSectionInput mô tả một đề mục chuẩn nằm trong mẫu cấu trúc bài báo
type TemplateSectionInput struct {
	ID          string `json:"id"`
	Title       string `json:"title" binding:"required"`
	Placeholder string `json:"placeholder"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload tạo hoặc cập nhật mẫu bài báo chuẩn (templates) bởi Admin
//   - Cách hoạt động : Nhận thông tin trực quan từ form UI (bố cục, chuẩn trích dẫn, danh sách
//     đề mục) để Service đóng gói thành JSON template_config chuẩn xác
//   - Lưu ý          : Bắt buộc có ít nhất 1 đề mục (section)
//
// --------------------------------------------------------------------------
type UpsertTemplateRequest struct {
	TemplateName  string                 `json:"template_name" binding:"required,min=2,max=150"`
	Description   string                 `json:"description"`
	Layout        string                 `json:"layout"`
	CitationStyle string                 `json:"citation_style"`
	Tagline       string                 `json:"tagline"`
	Sections      []TemplateSectionInput `json:"sections" binding:"required,min=1"`
}

// UpsertCategoryRequest dùng để Admin thêm mới hoặc chỉnh sửa danh mục lĩnh vực nghiên cứu
type UpsertCategoryRequest struct {
	Name        string `json:"name" binding:"required,min=2,max=100"`
	Description string `json:"description"`
	URL         string `json:"url"`
}
