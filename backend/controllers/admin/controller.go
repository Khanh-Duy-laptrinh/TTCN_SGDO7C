package admin

import (
	"net/http"
	"strconv"

	adminmodel "openresearch-backend/models/admin"
	adminservice "openresearch-backend/services/admin"

	"github.com/gin-gonic/gin"
)

type Controller struct {
	service adminservice.Service
}

func NewController(service adminservice.Service) *Controller {
	return &Controller{service: service}
}

func getAdminID(c *gin.Context) (uint, bool) {
	val, exists := c.Get("userID")
	id, ok := val.(uint)
	return id, exists && ok && id > 0
}

func parseUintParam(raw string) (uint, bool) {
	id, err := strconv.ParseUint(raw, 10, 32)
	if err != nil || id == 0 {
		return 0, false
	}
	return uint(id), true
}

func (ctrl *Controller) GetOverview(c *gin.Context) {
	overview, svcErr := ctrl.service.GetOverview(c.Request.Context())
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusOK, overview)
}

func (ctrl *Controller) ListUsers(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "15"))

	res, svcErr := ctrl.service.ListUsers(
		c.Request.Context(),
		c.Query("search"),
		c.Query("status"),
		c.Query("role"),
		page,
		limit,
	)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusOK, res)
}

// CreateUser xử lý POST /api/admin/users để Quản trị viên tạo & cấp phát tài khoản nội bộ mới
func (ctrl *Controller) CreateUser(c *gin.Context) {
	var req adminmodel.CreateUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Vui lòng nhập họ tên (2–100 ký tự), email hợp lệ và mật khẩu tối thiểu 8 ký tự (hoặc chọn tự động sinh)"})
		return
	}

	resp, svcErr := ctrl.service.CreateUser(c.Request.Context(), req)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusCreated, resp)
}

func (ctrl *Controller) UpdateUserStatus(c *gin.Context) {
	adminID, ok := getAdminID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Không tìm thấy thông tin xác thực"})
		return
	}
	targetID, ok := parseUintParam(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã tài khoản không hợp lệ"})
		return
	}

	var req adminmodel.UpdateUserStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Trạng thái tài khoản không hợp lệ (chỉ chấp nhận ACTIVE, SUSPENDED, DISABLED)"})
		return
	}

	if svcErr := ctrl.service.UpdateUserStatus(c.Request.Context(), adminID, targetID, req); svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Đã cập nhật trạng thái tài khoản thành công!"})
}

func (ctrl *Controller) ResetUserPassword(c *gin.Context) {
	adminID, ok := getAdminID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Không tìm thấy thông tin xác thực"})
		return
	}
	targetID, ok := parseUintParam(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã tài khoản không hợp lệ"})
		return
	}

	var req adminmodel.ResetUserPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mật khẩu cấp lại phải có từ 8 đến 128 ký tự (hoặc chọn tự động sinh mật khẩu)"})
		return
	}

	resp, svcErr := ctrl.service.ResetUserPassword(c.Request.Context(), adminID, targetUserIDValue(targetID), req)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusOK, resp)
}

func targetUserIDValue(id uint) uint {
	return id
}

func (ctrl *Controller) ListTemplates(c *gin.Context) {
	items, svcErr := ctrl.service.ListTemplates(c.Request.Context())
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusOK, gin.H{"templates": items})
}

func (ctrl *Controller) CreateTemplate(c *gin.Context) {
	adminID, ok := getAdminID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Không tìm thấy thông tin xác thực"})
		return
	}

	var req adminmodel.UpsertTemplateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Vui lòng nhập đầy đủ tên mẫu và ít nhất 1 đề mục cấu trúc"})
		return
	}

	item, svcErr := ctrl.service.CreateTemplate(c.Request.Context(), adminID, req)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusCreated, item)
}

func (ctrl *Controller) UpdateTemplate(c *gin.Context) {
	tplID, ok := parseUintParam(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã mẫu bài báo không hợp lệ"})
		return
	}

	var req adminmodel.UpsertTemplateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Vui lòng nhập đầy đủ tên mẫu và ít nhất 1 đề mục cấu trúc"})
		return
	}

	item, svcErr := ctrl.service.UpdateTemplate(c.Request.Context(), tplID, req)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusOK, item)
}

func (ctrl *Controller) DeleteTemplate(c *gin.Context) {
	tplID, ok := parseUintParam(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã mẫu bài báo không hợp lệ"})
		return
	}

	if svcErr := ctrl.service.DeleteTemplate(c.Request.Context(), tplID); svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Đã xóa mẫu bài báo khỏi hệ thống"})
}

func (ctrl *Controller) ListCategories(c *gin.Context) {
	items, svcErr := ctrl.service.ListCategories(c.Request.Context())
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusOK, gin.H{"categories": items})
}

func (ctrl *Controller) CreateCategory(c *gin.Context) {
	var req adminmodel.UpsertCategoryRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Tên lĩnh vực nghiên cứu phải có từ 2 đến 100 ký tự"})
		return
	}

	item, svcErr := ctrl.service.CreateCategory(c.Request.Context(), req)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusCreated, item)
}

func (ctrl *Controller) UpdateCategory(c *gin.Context) {
	catID, ok := parseUintParam(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã lĩnh vực không hợp lệ"})
		return
	}

	var req adminmodel.UpsertCategoryRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Tên lĩnh vực nghiên cứu phải có từ 2 đến 100 ký tự"})
		return
	}

	item, svcErr := ctrl.service.UpdateCategory(c.Request.Context(), catID, req)
	if svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusOK, item)
}

func (ctrl *Controller) DeleteCategory(c *gin.Context) {
	catID, ok := parseUintParam(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã lĩnh vực không hợp lệ"})
		return
	}

	if svcErr := ctrl.service.DeleteCategory(c.Request.Context(), catID); svcErr != nil {
		c.JSON(svcErr.StatusCode, gin.H{"message": svcErr.Message})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Đã xóa danh mục lĩnh vực khỏi hệ thống"})
}
