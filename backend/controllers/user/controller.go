package user

import (
	"net/http"
	"os"
	"strings"

	usermodel "openresearch-backend/models/user"
	userservice "openresearch-backend/services/user"

	"github.com/gin-gonic/gin"
)

type Controller struct {
	service userservice.Service
}

func NewController(service userservice.Service) *Controller {
	return &Controller{service: service}
}

func (ctrl *Controller) Register(c *gin.Context) {
	var req usermodel.RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu đăng ký không hợp lệ",
		})
		return
	}

	if svcErr := ctrl.service.Register(c.Request.Context(), req); svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{
			"message": svcErr.Message,
		})
		return
	}

	c.JSON(http.StatusCreated, gin.H{
		"message": "Đăng ký tài khoản thành công",
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xử lý HTTP POST /api/auth/login & Đóng gói JWT vào Cookie HttpOnly
// - Cách hoạt động : Gọi Service kiểm tra tài khoản -> gắn JWT vào cookie "auth_token" với cờ
//                    HttpOnly=true (chặn JavaScript đọc trộm khi bị XSS) & SameSite=Lax
// - Lưu ý          : Mọi request sau đó trình duyệt tự gửi kèm cookie nếu FE bật credentials: "include"
// --------------------------------------------------------------------------
func (ctrl *Controller) Login(c *gin.Context) {
	var req usermodel.LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu đăng nhập không hợp lệ!",
		})
		return
	}

	tokenString, user, maxAgeSeconds, svcErr := ctrl.service.Login(c.Request.Context(), req)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{
			"message": svcErr.Message,
		})
		return
	}

	secure := strings.EqualFold(strings.TrimSpace(os.Getenv("COOKIE_SECURE")), "true")
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(
		"auth_token",        // 1. Tên Cookie
		tokenString,         // 2. Giá trị (Chuỗi JWT vừa tạo)
		maxAgeSeconds,       // 3. MaxAge (7 ngày nếu remember_me, ngược lại 24 giờ)
		"/",                 // 4. Path
		os.Getenv("DOMAIN"), // 5. Domain
		secure,              // 6. Secure (bật khi COOKIE_SECURE=true)
		true,                // 7. HttpOnly
	)

	c.JSON(http.StatusOK, gin.H{
		"message": "Đăng nhập thành công",
		"token":   tokenString,
		"user":    user,
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xóa cookie auth_token khỏi trình duyệt khi đăng xuất hoặc phiên không hợp lệ
// - Cách hoạt động : Ghi đè cookie auth_token với giá trị rỗng và MaxAge = -1
// - Lưu ý          : Giữ nguyên Path, Domain, SameSite, Secure, HttpOnly khớp lúc Login
// --------------------------------------------------------------------------
func clearAuthCookie(c *gin.Context) {
	secure := strings.EqualFold(strings.TrimSpace(os.Getenv("COOKIE_SECURE")), "true")
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(
		"auth_token",
		"",
		-1,
		"/",
		os.Getenv("DOMAIN"),
		secure,
		true,
	)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xử lý HTTP GET /api/auth/me khôi phục phiên đăng nhập hiện tại từ cookie JWT
// - Cách hoạt động : Đọc userID do AuthMiddleware giải mã, lấy hồ sơ và vai trò từ DB
// - Lưu ý          : Nếu tài khoản không còn tồn tại hoặc bị khóa sẽ xóa luôn cookie auth_token
// --------------------------------------------------------------------------
func (ctrl *Controller) GetMe(c *gin.Context) {
	val, exists := c.Get("userID")
	userID, ok := val.(uint)
	if !exists || !ok || userID == 0 {
		clearAuthCookie(c)
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	userProfile, svcErr := ctrl.service.GetCurrentUser(c.Request.Context(), userID)
	if svcErr != nil {
		// Xóa cookie để trình duyệt không gửi lặp lại phiên đã bị vô hiệu hóa
		clearAuthCookie(c)
		c.JSON(svcErr.StatusCode, gin.H{
			"message": svcErr.Message,
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"user": userProfile,
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xử lý HTTP POST /api/auth/logout đăng xuất và xóa cookie xác thực
// - Cách hoạt động : Xóa cookie HttpOnly auth_token trên trình duyệt (idempotent)
// - Lưu ý          : Không yêu cầu cookie còn hạn để người dùng luôn đăng xuất sạch sẽ
// --------------------------------------------------------------------------
func (ctrl *Controller) Logout(c *gin.Context) {
	clearAuthCookie(c)
	c.JSON(http.StatusOK, gin.H{
		"message": "Đăng xuất thành công",
	})
}

// UpdateProfile xử lý HTTP PUT /api/auth/profile cập nhật tên hiển thị và avatar cá nhân
func (ctrl *Controller) UpdateProfile(c *gin.Context) {
	val, exists := c.Get("userID")
	userID, ok := val.(uint)
	if !exists || !ok || userID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Không tìm thấy thông tin xác thực"})
		return
	}

	var req usermodel.UpdateProfileRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Họ và tên phải có từ 2 đến 100 ký tự"})
		return
	}

	profile, svcErr := ctrl.service.UpdateProfile(c.Request.Context(), userID, req)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Đã cập nhật hồ sơ cá nhân!",
		"user":    profile,
	})
}

// ChangePassword xử lý HTTP PUT /api/auth/password đổi mật khẩu tài khoản hiện tại
func (ctrl *Controller) ChangePassword(c *gin.Context) {
	val, exists := c.Get("userID")
	userID, ok := val.(uint)
	if !exists || !ok || userID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Không tìm thấy thông tin xác thực"})
		return
	}

	var req usermodel.ChangePasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới (tối thiểu 8 ký tự)"})
		return
	}

	profile, svcErr := ctrl.service.ChangePassword(c.Request.Context(), userID, req)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Đổi mật khẩu thành công!",
		"user":    profile,
	})
}

// ForgotPassword xử lý HTTP POST /api/auth/forgot-password gửi mã OTP 6 số qua Email
func (ctrl *Controller) ForgotPassword(c *gin.Context) {
	var req usermodel.ForgotPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Vui lòng nhập địa chỉ email học thuật hợp lệ"})
		return
	}

	if svcErr := ctrl.service.RequestForgotPasswordOTP(c.Request.Context(), req); svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Nếu email tồn tại và đang hoạt động, mã OTP 6 số (hiệu lực 10 phút) đã được gửi tới hộp thư của bạn.",
	})
}

// ConfirmResetOTP xử lý HTTP POST /api/auth/reset-password-otp xác nhận OTP & gửi MK tạm qua Email
func (ctrl *Controller) ConfirmResetOTP(c *gin.Context) {
	var req usermodel.VerifyResetOTPRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Vui lòng nhập đầy đủ email hợp lệ và mã OTP 6 chữ số"})
		return
	}

	if svcErr := ctrl.service.VerifyOTPAndSendTempPassword(c.Request.Context(), req); svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Xác minh OTP thành công! Mật khẩu tạm thời mới đã được gửi tới email của bạn. Vui lòng đăng nhập và đổi sang mật khẩu cá nhân mới.",
	})
}
