package middleware

import (
	"net/http"
	"os"
	"strings"

	usermodel "openresearch-backend/models/user"
	rolerepo "openresearch-backend/repo/role"
	userrepo "openresearch-backend/repo/user"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xác thực JWT từ cookie auth_token và gắn thông tin người dùng vào Context
// - Cách hoạt động : Giải mã JWT, lưu email, userID và roleID vào Gin Context
// - Lưu ý          : Phải chạy trước các middleware phân quyền theo vai trò
// --------------------------------------------------------------------------
func AuthMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		jwtsecret := os.Getenv("SECRET_KEY")
		jwtKey := []byte(jwtsecret)
		tokenString, err := c.Cookie("auth_token")
		if err != nil {
			c.JSON(http.StatusUnauthorized, gin.H{
				"message": "Không tìm thấy token xác thực",
			})
			c.Abort()
			return
		}
		claims := &usermodel.Claims{}
		token, err := jwt.ParseWithClaims(tokenString, claims, func(token *jwt.Token) (interface{}, error) {
			return jwtKey, nil
		})
		if err != nil || !token.Valid {
			c.JSON(http.StatusUnauthorized, gin.H{
				"message": "Token không hợp lệ",
			})
			c.Abort()
			return
		}
		c.Set("email", claims.Email)
		c.Set("userID", claims.UserId)
		c.Set("roleID", claims.RoleId)
		c.Next()
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bảo vệ các API không gian nghiên cứu (chỉ Researcher đang ACTIVE được truy cập)
// - Cách hoạt động : Kiểm tra user còn tồn tại, status == ACTIVE và role khác Admin
// - Lưu ý          : Chặn tuyệt đối Admin truy cập dự án/tài liệu cá nhân theo rule bảo mật
// --------------------------------------------------------------------------
func ResearcherOnly(userRepo userrepo.Repository, roleRepo rolerepo.Repository) gin.HandlerFunc {
	return func(c *gin.Context) {
		val, exists := c.Get("userID")
		userID, ok := val.(uint)
		if !exists || !ok || userID == 0 {
			c.JSON(http.StatusUnauthorized, gin.H{
				"message": "Không tìm thấy thông tin xác thực",
			})
			c.Abort()
			return
		}

		u, err := userRepo.FindByID(c.Request.Context(), userID)
		if err != nil {
			c.JSON(http.StatusUnauthorized, gin.H{
				"message": "Tài khoản không tồn tại hoặc phiên đăng nhập không hợp lệ",
			})
			c.Abort()
			return
		}

		// Chặn tài khoản đã bị vô hiệu hóa hoặc tạm khóa dù JWT vẫn còn hạn
		if !strings.EqualFold(strings.TrimSpace(u.Status), usermodel.StatusActive) {
			c.JSON(http.StatusForbidden, gin.H{
				"message": "Tài khoản của bạn đã bị khóa hoặc vô hiệu hóa",
			})
			c.Abort()
			return
		}

		// Chặn Admin truy cập dữ liệu nghiên cứu cá nhân của người dùng
		role, err := roleRepo.FindByID(c.Request.Context(), u.Role_id)
		if err != nil {
			c.JSON(http.StatusForbidden, gin.H{
				"message": "Không thể xác minh vai trò tài khoản",
			})
			c.Abort()
			return
		}
		if strings.EqualFold(strings.TrimSpace(role.Name), "Admin") {
			c.JSON(http.StatusForbidden, gin.H{
				"message": "Quản trị viên không được phép truy cập dữ liệu nghiên cứu cá nhân",
			})
			c.Abort()
			return
		}

		c.Next()
	}
}
