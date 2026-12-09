package user

import "time"

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hằng số trạng thái tài khoản người dùng (user_account.status)
// - Cách hoạt động : Đồng bộ 100% với CHECK constraint chk_user_account_status trong MySQL
// - Lưu ý          : ACTIVE, DISABLED, SUSPENDED
// --------------------------------------------------------------------------
const (
	StatusActive    = "ACTIVE"
	StatusDisabled  = "DISABLED"  // Tài khoản bị vô hiệu hóa, không thể đăng nhập
	StatusSuspended = "SUSPENDED" // Tài khoản bị tạm khóa, không thể đăng nhập
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng user_account trong MySQL
// - Cách hoạt động : Khai báo tường minh toàn bộ gorm:"column:..." khớp schema MySQL
// - Lưu ý          : Avatar_url dùng *string để khớp cột avatar_url cho phép NULL trong DB
// --------------------------------------------------------------------------
type User struct {
	Id                 uint       `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	Role_id            uint       `json:"role_id" gorm:"column:role_id;not null;index"`
	User_name          string     `json:"user_name" gorm:"column:user_name;size:100;not null"`
	Email              string     `json:"email" gorm:"column:email;size:255;uniqueIndex;not null"`
	Password_hash      string     `json:"-" gorm:"column:password_hash;size:255;not null"`
	Avatar_url         *string    `json:"avatar_url" gorm:"column:avatar_url;size:255"`
	Status             string     `json:"status" gorm:"column:status;size:30;not null;default:ACTIVE"`
	MustChangePassword bool       `json:"must_change_password" gorm:"column:must_change_password;not null;default:false"`
	ResetOTPHash       *string    `json:"-" gorm:"column:reset_otp_hash;size:255"`
	ResetOTPExpiresAt  *time.Time `json:"-" gorm:"column:reset_otp_expires_at"`
	CreatedAt          time.Time  `json:"created_at" gorm:"column:created_at;autoCreateTime"`
}

func (User) TableName() string {
	return "user_account"
}
