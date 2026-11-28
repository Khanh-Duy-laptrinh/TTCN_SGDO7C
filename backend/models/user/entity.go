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
// - Cách hoạt động : Ánh xạ trực tiếp các cột của bảng user_account sang struct Go
// - Lưu ý          : Avatar_url dùng *string để khớp cột avatar_url cho phép NULL trong DB
// --------------------------------------------------------------------------
type User struct {
	Id            uint      `binding:"required" json:"id" gorm:"primaryKey"`
	Role_id       uint      `binding:"required" json:"role_id"`
	User_name     string    `binding:"required" json:"user_name"`
	Email         string    `binding:"email,required" json:"email" gorm:"uniqueIndex;not null"`
	Password_hash string    `binding:"required" json:"-"`
	Avatar_url    *string   `binding:"-" json:"avatar_url"`
	Status        string    `json:"status" gorm:"column:status;size:30;not null;default:ACTIVE"`
	CreatedAt     time.Time `binding:"required" json:"created_at"`
}

func (User) TableName() string {
	return "user_account"
}
