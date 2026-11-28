package user

import (
	"net/http"
	"os"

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
			"error":   err.Error(),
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

func (ctrl *Controller) Login(c *gin.Context) {
	var req usermodel.LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu đăng nhập không hợp lệ!",
			"error":   err.Error(),
		})
		return
	}

	tokenString, user, svcErr := ctrl.service.Login(c.Request.Context(), req)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{
			"message": svcErr.Message,
		})
		return
	}

	c.SetCookie(
		"auth_token",        // 1. Tên Cookie
		tokenString,         // 2. Giá trị (Chuỗi JWT vừa tạo)
		3600*24,             // 3. MaxAge (24 giờ)
		"/",                 // 4. Path
		os.Getenv("DOMAIN"), // 5. Domain
		false,               // 6. Secure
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
// - Lưu ý          : Giữ nguyên Path, Domain, HttpOnly khớp với lúc SetCookie khi Login
// --------------------------------------------------------------------------
func clearAuthCookie(c *gin.Context) {
	c.SetCookie(
		"auth_token",
		"",
		-1,
		"/",
		os.Getenv("DOMAIN"),
		false,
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
