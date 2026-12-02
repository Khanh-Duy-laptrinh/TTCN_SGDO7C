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
// - Cách hoạt động : Kiểm tra SECRET_KEY khác rỗng, xác nhận đúng thuật toán ký HMAC
//                    (ngăn tấn công alg=none), giải mã JWT và lưu userID, email, roleID
// - Lưu ý          : Phải chạy trước các middleware phân quyền theo vai trò
// --------------------------------------------------------------------------
func AuthMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		jwtsecret := strings.TrimSpace(os.Getenv("SECRET_KEY"))
		if jwtsecret == "" {
			c.JSON(http.StatusInternalServerError, gin.H{
				"message": "Lỗi cấu hình hệ thống: thiếu khóa ký xác thực",
			})
			c.Abort()
			return
		}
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
			if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
				return nil, jwt.ErrSignatureInvalid
			}
			return jwtKey, nil
		})
		if err != nil || !token.Valid {
			c.JSON(http.StatusUnauthorized, gin.H{
				"message": "Token không hợp lệ hoặc đã hết hạn",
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

// loadVerifiedActiveUser kiểm tra userID trong Gin Context còn tồn tại, đang ACTIVE và lấy role tương ứng
func loadVerifiedActiveUser(c *gin.Context, userRepo userrepo.Repository, roleRepo rolerepo.Repository) (*usermodel.User, string, bool) {
	val, exists := c.Get("userID")
	userID, ok := val.(uint)
	if !exists || !ok || userID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		c.Abort()
		return nil, "", false
	}

	u, err := userRepo.FindByID(c.Request.Context(), userID)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Tài khoản không tồn tại hoặc phiên đăng nhập không hợp lệ",
		})
		c.Abort()
		return nil, "", false
	}

	// Chặn tài khoản đã bị vô hiệu hóa hoặc tạm khóa dù JWT vẫn còn hạn
	if !strings.EqualFold(strings.TrimSpace(u.Status), usermodel.StatusActive) {
		c.JSON(http.StatusForbidden, gin.H{
			"message": "Tài khoản của bạn đã bị khóa hoặc vô hiệu hóa",
		})
		c.Abort()
		return nil, "", false
	}

	role, err := roleRepo.FindByID(c.Request.Context(), u.Role_id)
	if err != nil {
		c.JSON(http.StatusForbidden, gin.H{
			"message": "Không thể xác minh vai trò tài khoản",
		})
		c.Abort()
		return nil, "", false
	}
	return u, strings.TrimSpace(role.Name), true
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bảo vệ các API không gian nghiên cứu (chỉ Researcher đang ACTIVE được truy cập)
// - Cách hoạt động : Kiểm tra user còn tồn tại, status == ACTIVE và role khác Admin
// - Lưu ý          : Chặn tuyệt đối Admin truy cập dự án/tài liệu cá nhân theo rule bảo mật
// --------------------------------------------------------------------------
func ResearcherOnly(userRepo userrepo.Repository, roleRepo rolerepo.Repository) gin.HandlerFunc {
	return func(c *gin.Context) {
		_, roleName, ok := loadVerifiedActiveUser(c, userRepo, roleRepo)
		if !ok {
			return
		}
		if strings.EqualFold(roleName, "Admin") {
			c.JSON(http.StatusForbidden, gin.H{
				"message": "Quản trị viên không được phép truy cập dữ liệu nghiên cứu cá nhân",
			})
			c.Abort()
			return
		}

		c.Next()
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bảo vệ các API quản trị hệ thống (chỉ Admin đang ACTIVE được truy cập)
// - Cách hoạt động : Tái sử dụng loadVerifiedActiveUser rồi xác nhận đúng vai trò Admin
// - Lưu ý          : Tách biệt tuyệt đối nhóm /api/admin khỏi nhóm /api/projects và /api/research
// --------------------------------------------------------------------------
func AdminOnly(userRepo userrepo.Repository, roleRepo rolerepo.Repository) gin.HandlerFunc {
	return func(c *gin.Context) {
		_, roleName, ok := loadVerifiedActiveUser(c, userRepo, roleRepo)
		if !ok {
			return
		}
		if !strings.EqualFold(roleName, "Admin") {
			c.JSON(http.StatusForbidden, gin.H{
				"message": "Chức năng này chỉ dành cho Quản trị viên hệ thống",
			})
			c.Abort()
			return
		}

		c.Next()
	}
}
