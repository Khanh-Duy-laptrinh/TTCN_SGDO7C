package task

import (
	"log"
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
	if err.StatusCode >= http.StatusInternalServerError && err.Err != nil {
		log.Printf("[Task] Lỗi nội bộ (%d): %v", err.StatusCode, err.Err)
	}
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
	priority := c.Query("priority")
	includeCancelled := strings.EqualFold(c.Query("include_cancelled"), "true")

	res, svcErr := ctrl.service.ListTasks(c.Request.Context(), userID, projectID, taskType, priority, includeCancelled)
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
			"message": "Dữ liệu tạo công việc không hợp lệ (cần tiêu đề, hạn chót và ít nhất 1 thành viên)",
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

func (ctrl *Controller) UpdateTaskStatus(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	var req taskmodel.UpdateTaskStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Trạng thái công việc không hợp lệ",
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

func (ctrl *Controller) AddSubtask(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	var req taskmodel.CreateSubtaskRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Tên công việc nhỏ không hợp lệ",
		})
		return
	}

	res, svcErr := ctrl.service.AddSubtask(c.Request.Context(), userID, projectID, taskID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusCreated, res)
}

func (ctrl *Controller) ToggleSubtask(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	subtaskID, err := parseUintParam(c.Param("subtaskId"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã công việc nhỏ không hợp lệ",
		})
		return
	}

	res, svcErr := ctrl.service.ToggleSubtask(c.Request.Context(), userID, projectID, taskID, subtaskID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusOK, res)
}

func (ctrl *Controller) DeleteSubtask(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	subtaskID, err := parseUintParam(c.Param("subtaskId"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã công việc nhỏ không hợp lệ",
		})
		return
	}

	res, svcErr := ctrl.service.DeleteSubtask(c.Request.Context(), userID, projectID, taskID, subtaskID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusOK, res)
}

func (ctrl *Controller) ListComments(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	comments, svcErr := ctrl.service.ListComments(c.Request.Context(), userID, projectID, taskID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"comments": comments,
	})
}

func (ctrl *Controller) AddComment(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	var req taskmodel.CreateCommentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Nội dung bình luận không hợp lệ",
		})
		return
	}

	comments, svcErr := ctrl.service.AddComment(c.Request.Context(), userID, projectID, taskID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusCreated, gin.H{
		"comments": comments,
	})
}

func (ctrl *Controller) DeleteComment(c *gin.Context) {
	userID, projectID, taskID, ok := extractProjectTaskContext(c, true)
	if !ok {
		return
	}

	commentID, err := parseUintParam(c.Param("commentId"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã bình luận không hợp lệ",
		})
		return
	}

	comments, svcErr := ctrl.service.DeleteComment(c.Request.Context(), userID, projectID, taskID, commentID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"comments": comments,
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xử lý POST /api/projects/:id/task-reminders gửi Email nhắc hạn 3 cấp
// - Cách hoạt động : Chỉ Chủ nhiệm đề tài trong dự án ACTIVE mới được gọi
// - Lưu ý          : Trả số email đã gửi thành công và tổng số lượt đến hạn
// --------------------------------------------------------------------------
func (ctrl *Controller) RemindProjectDeadlines(c *gin.Context) {
	userID, projectID, _, ok := extractProjectTaskContext(c, false)
	if !ok {
		return
	}

	sentCount, totalAlerts, svcErr := ctrl.service.SendProjectDeadlineReminders(c.Request.Context(), userID, projectID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	msg := "Hiện không có công việc nào sắp đến hạn hoặc quá hạn cần nhắc"
	if totalAlerts > 0 {
		msg = "Đã gửi " + strconv.Itoa(sentCount) + "/" + strconv.Itoa(totalAlerts) + " lượt email nhắc hạn công việc"
	}
	c.JSON(http.StatusOK, gin.H{
		"message":      msg,
		"sent_count":   sentCount,
		"total_alerts": totalAlerts,
	})
}
