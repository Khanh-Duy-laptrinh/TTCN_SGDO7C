package user

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
	"time"

	usermodel "openresearch-backend/models/user"
	rolerepo "openresearch-backend/repo/role"
	userrepo "openresearch-backend/repo/user"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

type ServiceError struct {
	StatusCode int
	Message    string
	Err        error
}

func (e *ServiceError) Error() string {
	if e.Err != nil {
		return e.Message + ": " + e.Err.Error()
	}
	return e.Message
}

type Service interface {
	Register(ctx context.Context, req usermodel.RegisterRequest) *ServiceError
	Login(ctx context.Context, req usermodel.LoginRequest) (string, *usermodel.UserProfileResponse, *ServiceError)
	GetCurrentUser(ctx context.Context, userID uint) (*usermodel.UserProfileResponse, *ServiceError)
}

type service struct {
	userRepo userrepo.Repository
	roleRepo rolerepo.Repository
}

func NewService(userRepo userrepo.Repository, roleRepo rolerepo.Repository) Service {
	return &service{
		userRepo: userRepo,
		roleRepo: roleRepo,
	}
}

func (s *service) Register(ctx context.Context, req usermodel.RegisterRequest) *ServiceError {
	email := strings.ToLower(strings.TrimSpace(req.Email))

	// Kiểm tra email đã tồn tại chưa
	if _, err := s.userRepo.FindByEmail(ctx, email); err == nil {
		return &ServiceError{
			StatusCode: http.StatusConflict,
			Message:    "Email đã được đăng ký",
		}
	}

	// Mã hóa mật khẩu
	hashedPassword, err := bcrypt.GenerateFromPassword(
		[]byte(req.Password),
		bcrypt.DefaultCost,
	)
	if err != nil {
		return &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể mã hóa mật khẩu",
			Err:        err,
		}
	}

	// Lấy vai trò mặc định "Researcher"
	role, err := s.roleRepo.FindByName(ctx, "Researcher")
	if err != nil {
		return &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không tìm thấy vai trò mặc định",
			Err:        err,
		}
	}

	newUser := usermodel.User{
		Email:         email,
		User_name:     req.User_name,
		Password_hash: string(hashedPassword),
		Role_id:       role.Id,
		Status:        usermodel.StatusActive, // Mặc định trạng thái tài khoản là ACTIVE
	}

	if err := s.userRepo.Create(ctx, &newUser); err != nil {
		return &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể tạo tài khoản",
			Err:        err,
		}
	}

	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuyển đổi entity User sang UserProfileResponse kèm role_name
// - Cách hoạt động : Tra cứu tên vai trò từ roleRepo theo Role_id (fallback Researcher)
// - Lưu ý          : Tách thành helper dùng chung cho Login và GetCurrentUser
// --------------------------------------------------------------------------
func (s *service) buildUserProfile(ctx context.Context, u *usermodel.User) *usermodel.UserProfileResponse {
	roleName := "Researcher"
	if role, err := s.roleRepo.FindByID(ctx, u.Role_id); err == nil && strings.TrimSpace(role.Name) != "" {
		roleName = strings.TrimSpace(role.Name)
	}
	return &usermodel.UserProfileResponse{
		Id:        u.Id,
		RoleId:    u.Role_id,
		RoleName:  roleName,
		UserName:  u.User_name,
		Email:     u.Email,
		AvatarUrl: u.Avatar_url,
		Status:    u.Status,
		CreatedAt: u.CreatedAt,
	}
}

func (s *service) Login(ctx context.Context, req usermodel.LoginRequest) (string, *usermodel.UserProfileResponse, *ServiceError) {
	email := strings.ToLower(strings.TrimSpace(req.Email))

	user, err := s.userRepo.FindByEmail(ctx, email)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil, &ServiceError{
				StatusCode: http.StatusUnauthorized,
				Message:    "Email hoặc mật khẩu không đúng",
			}
		}
		return "", nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Lỗi hệ thống",
			Err:        err,
		}
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.Password_hash), []byte(req.Password)); err != nil {
		return "", nil, &ServiceError{
			StatusCode: http.StatusUnauthorized,
			Message:    "Email hoặc mật khẩu không chính xác",
		}
	}

	// Kiểm tra trạng thái tài khoản theo chk_user_account_status (chỉ cho phép ACTIVE)
	normalizedStatus := strings.ToUpper(strings.TrimSpace(user.Status))
	if normalizedStatus == usermodel.StatusSuspended {
		return "", nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Tài khoản của bạn đã bị tạm khóa",
		}
	}
	if normalizedStatus == usermodel.StatusDisabled {
		return "", nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Tài khoản của bạn hiện đang bị vô hiệu hóa",
		}
	}
	if normalizedStatus != "" && normalizedStatus != usermodel.StatusActive {
		return "", nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Tài khoản của bạn hiện không thể đăng nhập",
		}
	}
	user.Status = usermodel.StatusActive

	secretKey := os.Getenv("SECRET_KEY")
	if secretKey == "" {
		return "", nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Lỗi hệ thống: thiếu biến môi trường",
		}
	}
	jwtKey := []byte(secretKey)

	tokenString, err := generateJWT(user.Id, user.Email, user.Role_id, jwtKey)
	if err != nil {
		return "", nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Lỗi hệ thống khi đăng nhập!",
			Err:        err,
		}
	}

	return tokenString, s.buildUserProfile(ctx, user), nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lấy thông tin người dùng hiện tại từ DB theo userID trong JWT
// - Cách hoạt động : Tìm user theo ID, kiểm tra trạng thái ACTIVE rồi dựng UserProfileResponse
// - Lưu ý          : Chặn ngay nếu tài khoản bị khóa/vô hiệu hóa sau khi đã cấp JWT
// --------------------------------------------------------------------------
func (s *service) GetCurrentUser(ctx context.Context, userID uint) (*usermodel.UserProfileResponse, *ServiceError) {
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, &ServiceError{
				StatusCode: http.StatusUnauthorized,
				Message:    "Tài khoản không tồn tại hoặc phiên đăng nhập không hợp lệ",
			}
		}
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Lỗi hệ thống khi xác thực tài khoản",
			Err:        err,
		}
	}

	normalizedStatus := strings.ToUpper(strings.TrimSpace(user.Status))
	if normalizedStatus != usermodel.StatusActive {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Tài khoản của bạn đã bị khóa hoặc vô hiệu hóa",
		}
	}
	user.Status = usermodel.StatusActive

	return s.buildUserProfile(ctx, user), nil
}

func generateJWT(userId uint, email string, roleId uint, jwtKey []byte) (string, error) {
	expirationTime := time.Now().Add(24 * time.Hour)

	claims := usermodel.Claims{
		UserId: userId,
		Email:  email,
		RoleId: roleId,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(expirationTime),
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString(jwtKey)
}
