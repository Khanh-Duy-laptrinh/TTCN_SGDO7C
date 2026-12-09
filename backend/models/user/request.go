package user

type RegisterRequest struct {
	User_name string `json:"user_name" binding:"required,min=2,max=100"`
	Email     string `json:"email" binding:"required,email"`
	Password  string `json:"password" binding:"required,min=8,max=128"`
}

type LoginRequest struct {
	Email      string `json:"email" binding:"required,email"`
	Password   string `json:"password" binding:"required"`
	RememberMe bool   `json:"remember_me"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload cập nhật hồ sơ cá nhân người dùng (tên hiển thị & ảnh đại diện)
// - Cách hoạt động : Kiểm tra độ dài tên 2-100 ký tự; avatar_url cho phép rỗng để xóa ảnh
// - Lưu ý          : Không cho phép đổi email hoặc role tại endpoint tự phục vụ
// --------------------------------------------------------------------------
type UpdateProfileRequest struct {
	UserName  string  `json:"user_name" binding:"required,min=2,max=100"`
	AvatarURL *string `json:"avatar_url"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload đổi mật khẩu cá nhân
// - Cách hoạt động : Yêu cầu đúng mật khẩu hiện tại và mật khẩu mới tối thiểu 8 ký tự
// - Lưu ý          : Kiểm tra mật khẩu mới khác mật khẩu cũ ở tầng Service
// --------------------------------------------------------------------------
type ChangePasswordRequest struct {
	CurrentPassword string `json:"current_password" binding:"required"`
	NewPassword     string `json:"new_password" binding:"required,min=8,max=128"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload yêu cầu gửi mã OTP 6 số khôi phục mật khẩu qua Email
// - Cách hoạt động : Nhận email tài khoản, kiểm tra hợp lệ trước khi sinh OTP
// - Lưu ý          : Chống dò tài khoản bằng phản hồi trung tính ở Service/Controller
// --------------------------------------------------------------------------
type ForgotPasswordRequest struct {
	Email string `json:"email" binding:"required,email"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload xác minh OTP 6 số để hệ thống cấp & gửi mật khẩu tạm thời mới
// - Cách hoạt động : Kiểm tra đủ 6 chữ số OTP kèm email đã yêu cầu khôi phục
// - Lưu ý          : Khóa OTP sau tối đa 5 lần nhập sai
// --------------------------------------------------------------------------
type VerifyResetOTPRequest struct {
	Email string `json:"email" binding:"required,email"`
	OTP   string `json:"otp" binding:"required,min=6,max=6"`
}
