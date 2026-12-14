package ai

import (
	"errors"
	"net/http"
	aimodel "openresearch-backend/models/ai"
	service "openresearch-backend/services/ai"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

type Controller interface {
	GetStatus(c *gin.Context)
	ListSessions(c *gin.Context)
	CreateSession(c *gin.Context)
	GetSessionMessages(c *gin.Context)
	DeleteSession(c *gin.Context)
	SendChat(c *gin.Context)
	SyncProjectReferences(c *gin.Context)
	SyncSingleReference(c *gin.Context)
	GenerateProjectReferenceMindmap(c *gin.Context)
	GeneratePaperSummaryBrief(c *gin.Context)
}

type controller struct {
	service service.Service
}

func NewController(s service.Service) Controller {
	return &controller{service: s}
}

func extractUserID(c *gin.Context) (uint, bool) {
	raw, exists := c.Get("userID")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Chưa xác thực người dùng"})
		return 0, false
	}
	switch v := raw.(type) {
	case uint:
		return v, true
	case int:
		if v > 0 {
			return uint(v), true
		}
	case float64:
		if v > 0 {
			return uint(v), true
		}
	}
	c.JSON(http.StatusUnauthorized, gin.H{"message": "Thông tin xác thực không hợp lệ"})
	return 0, false
}

func handleServiceError(c *gin.Context, err *service.ServiceError, fallback string) {
	if err == nil {
		return
	}
	code := err.StatusCode
	if code <= 0 {
		code = http.StatusInternalServerError
	}
	msg := err.Message
	if msg == "" {
		msg = fallback
	}
	c.JSON(code, gin.H{"message": msg})
}

func (ctrl *controller) GetStatus(c *gin.Context) {
	res, svcErr := ctrl.service.GetStatus(c.Request.Context())
	if svcErr != nil {
		handleServiceError(c, svcErr, "Không thể kiểm tra trạng thái AI")
		return
	}
	c.JSON(http.StatusOK, res)
}

// parseProjectIDParam phân tích cả ID số nguyên lẫn mã PRJ-xxx cho thống nhất toàn API
func parseProjectIDParam(raw string) (uint, error) {
	clean := strings.TrimSpace(raw)
	if strings.HasPrefix(strings.ToUpper(clean), "PRJ-") {
		parts := strings.Split(clean, "-")
		clean = parts[len(parts)-1]
	}
	parsed, err := strconv.ParseUint(clean, 10, 32)
	if err != nil || parsed == 0 {
		return 0, strconv.ErrSyntax
	}
	return uint(parsed), nil
}

func (ctrl *controller) ListSessions(c *gin.Context) {
	userID, ok := extractUserID(c)
	if !ok {
		return
	}

	var projectID *uint
	globalOnly := c.Query("scope") == "global"
	if rawPID := c.Query("project_id"); rawPID != "" {
		parsed, err := parseProjectIDParam(rawPID)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Mã dự án không hợp lệ"})
			return
		}
		projectID = &parsed
		globalOnly = false
	}

	sessions, svcErr := ctrl.service.ListSessions(c.Request.Context(), userID, projectID, globalOnly)
	if svcErr != nil {
		handleServiceError(c, svcErr, "Không thể tải danh sách phiên trò chuyện")
		return
	}
	c.JSON(http.StatusOK, gin.H{"sessions": sessions})
}

func (ctrl *controller) CreateSession(c *gin.Context) {
	userID, ok := extractUserID(c)
	if !ok {
		return
	}

	var req aimodel.CreateSessionRequest
	if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, http.ErrBodyReadAfterClose) {
		// Cho phép body rỗng để tạo phiên mặc định
		req = aimodel.CreateSessionRequest{}
	}

	session, svcErr := ctrl.service.CreateSession(c.Request.Context(), userID, req)
	if svcErr != nil {
		handleServiceError(c, svcErr, "Không thể tạo phiên trò chuyện")
		return
	}
	c.JSON(http.StatusCreated, session)
}

func (ctrl *controller) GetSessionMessages(c *gin.Context) {
	userID, ok := extractUserID(c)
	if !ok {
		return
	}
	sid, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || sid == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã phiên trò chuyện không hợp lệ"})
		return
	}

	msgs, svcErr := ctrl.service.GetSessionMessages(c.Request.Context(), userID, uint(sid))
	if svcErr != nil {
		handleServiceError(c, svcErr, "Không thể tải lịch sử trò chuyện")
		return
	}
	c.JSON(http.StatusOK, gin.H{"messages": msgs})
}

func (ctrl *controller) DeleteSession(c *gin.Context) {
	userID, ok := extractUserID(c)
	if !ok {
		return
	}
	sid, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || sid == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã phiên trò chuyện không hợp lệ"})
		return
	}

	if svcErr := ctrl.service.DeleteSession(c.Request.Context(), userID, uint(sid)); svcErr != nil {
		handleServiceError(c, svcErr, "Không thể xóa phiên trò chuyện")
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Đã xóa phiên trò chuyện"})
}

func (ctrl *controller) SendChat(c *gin.Context) {
	userID, ok := extractUserID(c)
	if !ok {
		return
	}

	var req aimodel.SendChatRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Nội dung gửi AI không hợp lệ (bắt buộc nhập câu hỏi)"})
		return
	}

	turn, svcErr := ctrl.service.SendChat(c.Request.Context(), userID, req)
	if svcErr != nil {
		handleServiceError(c, svcErr, "Trợ lý AI gặp sự cố khi xử lý yêu cầu")
		return
	}
	c.JSON(http.StatusOK, turn)
}

func (ctrl *controller) SyncProjectReferences(c *gin.Context) {
	userID, ok := extractUserID(c)
	if !ok {
		return
	}
	pid, err := parseProjectIDParam(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã dự án không hợp lệ"})
		return
	}

	res, svcErr := ctrl.service.SyncProjectReferences(c.Request.Context(), userID, pid, 0)
	if svcErr != nil {
		handleServiceError(c, svcErr, "Không thể đồng bộ tài liệu dự án sang Qdrant")
		return
	}
	c.JSON(http.StatusOK, res)
}

func (ctrl *controller) SyncSingleReference(c *gin.Context) {
	userID, ok := extractUserID(c)
	if !ok {
		return
	}
	pid, err := parseProjectIDParam(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã dự án không hợp lệ"})
		return
	}
	did, err := strconv.ParseUint(c.Param("docId"), 10, 32)
	if err != nil || did == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã tài liệu không hợp lệ"})
		return
	}

	res, svcErr := ctrl.service.SyncProjectReferences(c.Request.Context(), userID, pid, uint(did))
	if svcErr != nil {
		handleServiceError(c, svcErr, "Không thể đồng bộ tài liệu sang Qdrant")
		return
	}
	c.JSON(http.StatusOK, res)
}

// GenerateProjectReferenceMindmap gọi AI gom cụm các tài liệu tham khảo của dự án thành sơ đồ Mindmap 3 tầng
func (ctrl *controller) GenerateProjectReferenceMindmap(c *gin.Context) {
	userID, ok := extractUserID(c)
	if !ok {
		return
	}
	pid, err := parseProjectIDParam(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã dự án không hợp lệ"})
		return
	}

	res, svcErr := ctrl.service.GenerateProjectReferenceMindmap(c.Request.Context(), userID, pid)
	if svcErr != nil {
		handleServiceError(c, svcErr, "Không thể tạo sơ đồ tư duy từ tài liệu dự án")
		return
	}
	c.JSON(http.StatusOK, res)
}

// GeneratePaperSummaryBrief tổng hợp Phiếu Tóm tắt Học thuật có cấu trúc cho 1 bài báo để xem & xuất file PDF
func (ctrl *controller) GeneratePaperSummaryBrief(c *gin.Context) {
	userID, ok := extractUserID(c)
	if !ok {
		return
	}
	var req aimodel.PaperSummaryBriefRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Dữ liệu yêu cầu tóm tắt bài báo không hợp lệ"})
		return
	}

	res, svcErr := ctrl.service.GeneratePaperSummaryBrief(c.Request.Context(), userID, req)
	if svcErr != nil {
		handleServiceError(c, svcErr, "Không thể tạo phiếu tóm tắt bài báo")
		return
	}
	c.JSON(http.StatusOK, res)
}
