package user

import (
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type AuthResponse struct {
	Token string `json:"token"`
	User  User   `json:"user"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cấu trúc thông tin hồ sơ người dùng trả về cho Frontend (Login & GetMe)
// - Cách hoạt động : Bao gồm thông tin tài khoản kèm role_name để FE phân biệt Researcher/Admin
// - Lưu ý          : Không bao giờ trả về password_hash
// --------------------------------------------------------------------------
type UserProfileResponse struct {
	Id                 uint      `json:"id"`
	RoleId             uint      `json:"role_id"`
	RoleName           string    `json:"role_name"`
	UserName           string    `json:"user_name"`
	Email              string    `json:"email"`
	AvatarUrl          *string   `json:"avatar_url"`
	Status             string    `json:"status"`
	MustChangePassword bool      `json:"must_change_password"`
	CreatedAt          time.Time `json:"created_at"`
}

type Claims struct {
	UserId uint   `json:"user_id"`
	Email  string `json:"email"`
	RoleId uint   `json:"role_id"`
	jwt.RegisteredClaims
}
