package task

import (
	"net/http"
	"strconv"
	"strings"

	taskmodel "openresearch-backend/models/task"
	taskservice "openresearch-backend/services/task"

	"github.com/gin-gonic/gin"
)

type Controller struct {
	service taskservice.Service
}

func NewController(service taskservice.Service) *Controller {
	return &Controller{service: service}
}

func getUserID(c *gin.Context) (uint, bool) {
	val, exists := c.Get("userID")
	if !exists {
		return 0, false
	}
	switch v := val.(type) {
	case uint:
		return v, true
	case int:
		return uint(v), true
	case float64:
		return uint(v), true
	default:
		return 0, false
	}
}

func parseUintParam(raw string) (uint, error) {
	clean := strings.TrimSpace(raw)
	if strings.HasPrefix(strings.ToUpper(clean), "PRJ-") {
		parts := strings.Split(clean, "-")
		clean = parts[len(parts)-1]
	}
	id, err := strconv.ParseUint(clean, 10, 32)
	if err != nil || id == 0 {
		return 0, strconv.ErrSyntax
	}
	return uint(id), nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Trích xuất đồng thời userID, projectID (và taskID nếu có) từ Gin Context
// - Cách hoạt động : Kiểm tra xác thực và parse ID kiểu uint tránh lặp code ở các handler
// - Lưu ý          : Tự động trả về HTTP 400/401 nếu tham số không hợp lệ
// --------------------------------------------------------------------------
func extractProjectTaskContext(c *gin.Context, requireTaskID bool) (uint, uint, uint, bool) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return 0, 0, 0, false
	}

	projectID, err := parseUintParam(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID dự án không hợp lệ",
		})
		return 0, 0, 0, false
	}

	if !requireTaskID {
		return userID, projectID, 0, true
	}

	taskID, err := parseUintParam(c.Param("taskId"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã công việc không hợp lệ",
		})
		return 0, 0, 0, false
	}
	return userID, projectID, taskID, true
}

func respondServiceError(c *gin.Context, err *taskservice.ServiceError) {
	c.JSON(err.StatusCode, gin.H{
		"message": err.Message,
	})
}

func (ctrl *Controller) ListTasks(c *gin.Context) {
	userID, projectID, _, ok := extractProjectTaskContext(c, false)
	if !ok {
		return
	}

	taskType := c.Query("task_type")
	workMode := c.Query("work_mode")
	includeCancelled := strings.EqualFold(c.Query("include_cancelled"), "true")

	res, svcErr := ctrl.service.ListTasks(c.Request.Context(), userID, projectID, taskType, workMode, includeCancelled)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusOK, res)
}

func (ctrl *Controller) CreateTask(c *gin.Context) {
	userID, projectID, _, ok := extractProjectTaskContext(c, false)
	if !ok {
		return
	}

	var req taskmodel.CreateTaskRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu tạo công việc không hợp lệ",
			"error":   err.Error(),
		})
		return
	}

	res, svcErr := ctrl.service.CreateTask(c.Request.Context(), userID, projectID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusCreated, res)
}

func (ctrl *Controller) UpdateTask(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	var req taskmodel.UpdateTaskRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu cập nhật công việc không hợp lệ",
			"error":   err.Error(),
		})
		return
	}

	res, svcErr := ctrl.service.UpdateTask(c.Request.Context(), userID, projectID, taskID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusOK, res)
}

func (ctrl *Controller) ClaimTask(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	res, svcErr := ctrl.service.ClaimTask(c.Request.Context(), userID, projectID, taskID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusOK, res)
}

func (ctrl *Controller) UpdateTaskStatus(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	var req taskmodel.UpdateTaskStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Trạng thái công việc không hợp lệ",
			"error":   err.Error(),
		})
		return
	}

	res, svcErr := ctrl.service.UpdateTaskStatus(c.Request.Context(), userID, projectID, taskID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusOK, res)
}

func (ctrl *Controller) AddTaskMedia(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	var req taskmodel.AddTaskMediaRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu tài liệu đính kèm không hợp lệ",
			"error":   err.Error(),
		})
		return
	}

	res, svcErr := ctrl.service.AddTaskMedia(c.Request.Context(), userID, projectID, taskID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusCreated, res)
}

func (ctrl *Controller) DeleteTaskMedia(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	mediaID, err := parseUintParam(c.Param("mediaId"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã tài liệu đính kèm không hợp lệ",
		})
		return
	}

	res, svcErr := ctrl.service.DeleteTaskMedia(c.Request.Context(), userID, projectID, taskID, mediaID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusOK, res)
}
