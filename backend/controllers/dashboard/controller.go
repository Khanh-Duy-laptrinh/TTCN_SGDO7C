package dashboard

import (
	"log"
	"net/http"

	dashservice "openresearch-backend/services/dashboard"

	"github.com/gin-gonic/gin"
)

type Controller struct {
	service dashservice.Service
}

func NewController(service dashservice.Service) *Controller {
	return &Controller{service: service}
}

func (ctrl *Controller) LoadDashboard(c *gin.Context) {
	val, exists := c.Get("userID")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	var userID uint
	switch v := val.(type) {
	case uint:
		userID = v
	case int:
		userID = uint(v)
	case float64:
		userID = uint(v)
	default:
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "ID người dùng không hợp lệ",
		})
		return
	}

	res, err := ctrl.service.LoadDashboardData(c.Request.Context(), userID)
	if err != nil {
		log.Printf("[Dashboard] Lỗi tải dữ liệu dashboard user=%d: %v", userID, err)
		c.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể tải dữ liệu dashboard",
		})
		return
	}

	c.JSON(http.StatusOK, res)
}
