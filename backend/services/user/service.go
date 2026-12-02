package user

import (
	"context"
	"errors"
	"log"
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
	Login(ctx context.Context, req usermodel.LoginRequest) (string, *usermodel.UserProfileResponse, int, *ServiceError)
	GetCurrentUser(ctx context.Context, userID uint) (*usermodel.UserProfileResponse, *ServiceError)
	UpdateProfile(ctx context.Context, userID uint, req usermodel.UpdateProfileRequest) (*usermodel.UserProfileResponse, *ServiceError)
	ChangePassword(ctx context.Context, userID uint, req usermodel.ChangePasswordRequest) *ServiceError
	BootstrapDefaultAdmin(ctx context.Context) error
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
	cleanName := strings.Join(strings.Fields(strings.TrimSpace(req.User_name)), " ")
	if runeLen := len([]rune(cleanName)); runeLen < 2 || runeLen > 100 {
		return &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Họ và tên phải có từ 2 đến 100 ký tự",
		}
	}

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
		User_name:     cleanName,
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

func (s *service) Login(ctx context.Context, req usermodel.LoginRequest) (string, *usermodel.UserProfileResponse, int, *ServiceError) {
	email := strings.ToLower(strings.TrimSpace(req.Email))

	user, err := s.userRepo.FindByEmail(ctx, email)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil, 0, &ServiceError{
				StatusCode: http.StatusUnauthorized,
				Message:    "Email hoặc mật khẩu không chính xác",
			}
		}
		return "", nil, 0, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Lỗi hệ thống",
			Err:        err,
		}
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.Password_hash), []byte(req.Password)); err != nil {
		return "", nil, 0, &ServiceError{
			StatusCode: http.StatusUnauthorized,
			Message:    "Email hoặc mật khẩu không chính xác",
		}
	}

	// Kiểm tra trạng thái tài khoản theo chk_user_account_status (chỉ cho phép ACTIVE)
	normalizedStatus := strings.ToUpper(strings.TrimSpace(user.Status))
	if normalizedStatus == usermodel.StatusSuspended {
		return "", nil, 0, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Tài khoản của bạn đã bị tạm khóa",
		}
	}
	if normalizedStatus == usermodel.StatusDisabled {
		return "", nil, 0, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Tài khoản của bạn hiện đang bị vô hiệu hóa",
		}
	}
	if normalizedStatus != "" && normalizedStatus != usermodel.StatusActive {
		return "", nil, 0, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Tài khoản của bạn hiện không thể đăng nhập",
		}
	}
	user.Status = usermodel.StatusActive

	secretKey := strings.TrimSpace(os.Getenv("SECRET_KEY"))
	if secretKey == "" {
		return "", nil, 0, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Lỗi hệ thống: thiếu biến môi trường",
		}
	}
	jwtKey := []byte(secretKey)

	// Ghi nhớ đăng nhập: 7 ngày nếu bật remember_me, ngược lại 24 giờ
	ttl := 24 * time.Hour
	maxAgeSeconds := 3600 * 24
	if req.RememberMe {
		ttl = 7 * 24 * time.Hour
		maxAgeSeconds = 3600 * 24 * 7
	}

	tokenString, err := generateJWT(user.Id, user.Email, user.Role_id, jwtKey, ttl)
	if err != nil {
		return "", nil, 0, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Lỗi hệ thống khi đăng nhập!",
			Err:        err,
		}
	}

	return tokenString, s.buildUserProfile(ctx, user), maxAgeSeconds, nil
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

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cập nhật hồ sơ cá nhân (tên hiển thị và đường dẫn ảnh đại diện)
// - Cách hoạt động : Kiểm tra user đang ACTIVE, chuẩn hóa user_name, kiểm tra định dạng
//                    avatar_url (http/https hoặc /, <= 255 ký tự, rỗng lưu NULL) rồi lưu DB
// - Lưu ý          : Cả Researcher và Admin đều dùng chung endpoint tự phục vụ này
// --------------------------------------------------------------------------
func (s *service) UpdateProfile(ctx context.Context, userID uint, req usermodel.UpdateProfileRequest) (*usermodel.UserProfileResponse, *ServiceError) {
	u, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusUnauthorized, Message: "Không tìm thấy tài khoản"}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Lỗi hệ thống", Err: err}
	}
	if !strings.EqualFold(strings.TrimSpace(u.Status), usermodel.StatusActive) {
		return nil, &ServiceError{StatusCode: http.StatusForbidden, Message: "Tài khoản đang bị khóa"}
	}

	cleanName := strings.Join(strings.Fields(strings.TrimSpace(req.UserName)), " ")
	if runeLen := len([]rune(cleanName)); runeLen < 2 || runeLen > 100 {
		return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Họ và tên phải có từ 2 đến 100 ký tự"}
	}

	updates := map[string]interface{}{
		"user_name": cleanName,
	}

	if req.AvatarURL != nil {
		cleanAvatar := strings.TrimSpace(*req.AvatarURL)
		if cleanAvatar == "" {
			updates["avatar_url"] = nil
			u.Avatar_url = nil
		} else {
			lowerAvatar := strings.ToLower(cleanAvatar)
			validPrefix := strings.HasPrefix(lowerAvatar, "http://") ||
				strings.HasPrefix(lowerAvatar, "https://") ||
				(strings.HasPrefix(lowerAvatar, "/") && !strings.HasPrefix(lowerAvatar, "//"))
			if !validPrefix || len(cleanAvatar) > 255 {
				return nil, &ServiceError{
					StatusCode: http.StatusBadRequest,
					Message:    "Đường dẫn ảnh đại diện phải bắt đầu bằng http://, https:// hoặc / và tối đa 255 ký tự",
				}
			}
			updates["avatar_url"] = cleanAvatar
			u.Avatar_url = &cleanAvatar
		}
	}

	if err := s.userRepo.UpdateFields(ctx, userID, updates); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể cập nhật hồ sơ cá nhân", Err: err}
	}
	u.User_name = cleanName
	return s.buildUserProfile(ctx, u), nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đổi mật khẩu cá nhân sau khi xác minh đúng mật khẩu hiện tại
// - Cách hoạt động : Kiểm tra mật khẩu cũ qua bcrypt, từ chối mật khẩu trùng cũ,
//                    băm mật khẩu mới và lưu vào password_hash
// - Lưu ý          : Yêu cầu mật khẩu mới tối thiểu 8 ký tự
// --------------------------------------------------------------------------
func (s *service) ChangePassword(ctx context.Context, userID uint, req usermodel.ChangePasswordRequest) *ServiceError {
	u, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return &ServiceError{StatusCode: http.StatusUnauthorized, Message: "Không tìm thấy tài khoản"}
		}
		return &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Lỗi hệ thống", Err: err}
	}
	if !strings.EqualFold(strings.TrimSpace(u.Status), usermodel.StatusActive) {
		return &ServiceError{StatusCode: http.StatusForbidden, Message: "Tài khoản đang bị khóa"}
	}

	if err := bcrypt.CompareHashAndPassword([]byte(u.Password_hash), []byte(req.CurrentPassword)); err != nil {
		return &ServiceError{StatusCode: http.StatusBadRequest, Message: "Mật khẩu hiện tại không chính xác"}
	}

	if req.NewPassword == req.CurrentPassword {
		return &ServiceError{StatusCode: http.StatusBadRequest, Message: "Mật khẩu mới phải khác mật khẩu hiện tại"}
	}

	hashed, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		return &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể mã hóa mật khẩu mới", Err: err}
	}

	if err := s.userRepo.UpdateFields(ctx, userID, map[string]interface{}{"password_hash": string(hashed)}); err != nil {
		return &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể cập nhật mật khẩu mới", Err: err}
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tự khởi tạo tài khoản Quản trị viên (Admin) bảo mật khi hệ thống chưa có Admin
// - Cách hoạt động :
//   1. Đảm bảo 2 vai trò chuẩn ("Admin", "Researcher") tồn tại trong bảng role.
//   2. Đếm số tài khoản thuộc role Admin; nếu > 0 thì kết thúc ngay (idempotent).
//   3. Đọc ADMIN_BOOTSTRAP_EMAIL và ADMIN_BOOTSTRAP_PASSWORD từ biến môi trường;
//      bắt buộc mật khẩu >= 10 ký tự và email hợp lệ, băm bcrypt cost 12 rồi tạo Admin.
// - Lưu ý bảo mật  : Tuyệt đối không hardcode mật khẩu trong mã nguồn Go và không ghi log mật khẩu
// --------------------------------------------------------------------------
func (s *service) BootstrapDefaultAdmin(ctx context.Context) error {
	adminRole, err := s.roleRepo.EnsureRole(ctx, "Admin", "Quản trị viên hệ thống")
	if err != nil {
		return err
	}
	if _, err := s.roleRepo.EnsureRole(ctx, "Researcher", "Người nghiên cứu (Sinh viên / Giảng viên)"); err != nil {
		return err
	}

	adminCount, err := s.userRepo.CountByRoleID(ctx, adminRole.Id)
	if err != nil {
		return err
	}
	if adminCount > 0 {
		return nil
	}

	email := strings.ToLower(strings.TrimSpace(os.Getenv("ADMIN_BOOTSTRAP_EMAIL")))
	password := os.Getenv("ADMIN_BOOTSTRAP_PASSWORD")
	displayName := strings.TrimSpace(os.Getenv("ADMIN_BOOTSTRAP_NAME"))
	if displayName == "" {
		displayName = "Quản trị viên Hệ thống"
	}

	if email == "" || !strings.Contains(email, "@") || len(password) < 10 {
		log.Println("[Cảnh báo bảo mật] Hệ thống chưa có Admin và thiếu ADMIN_BOOTSTRAP_EMAIL/ADMIN_BOOTSTRAP_PASSWORD hợp lệ (>= 10 ký tự) trong .env; bỏ qua tự khởi tạo Admin.")
		return nil
	}

	if _, findErr := s.userRepo.FindByEmail(ctx, email); findErr == nil {
		log.Printf("[Cảnh báo] Email %s đã tồn tại trong bảng user_account, không thể dùng để bootstrap Admin mới.", email)
		return nil
	}

	hashed, err := bcrypt.GenerateFromPassword([]byte(password), 12)
	if err != nil {
		return err
	}

	adminUser := usermodel.User{
		Role_id:       adminRole.Id,
		User_name:     displayName,
		Email:         email,
		Password_hash: string(hashed),
		Status:        usermodel.StatusActive,
	}
	if err := s.userRepo.Create(ctx, &adminUser); err != nil {
		return err
	}
	log.Printf("[Bootstrap] Đã khởi tạo tài khoản Quản trị viên hệ thống (%s) thành công.", email)
	return nil
}

func generateJWT(userId uint, email string, roleId uint, jwtKey []byte, ttl time.Duration) (string, error) {
	if ttl <= 0 {
		ttl = 24 * time.Hour
	}
	expirationTime := time.Now().Add(ttl)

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
