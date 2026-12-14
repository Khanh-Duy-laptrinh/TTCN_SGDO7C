package paper

import (
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	papermodel "openresearch-backend/models/paper"
	paperservice "openresearch-backend/services/paper"

	"github.com/gin-gonic/gin"
)

type Controller struct {
	service paperservice.Service
}

func NewController(service paperservice.Service) *Controller {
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

func respondServiceError(c *gin.Context, err *paperservice.ServiceError) {
	if err.StatusCode >= http.StatusInternalServerError && err.Err != nil {
		log.Printf("[Paper] Lỗi nội bộ (%d): %v", err.StatusCode, err.Err)
	}
	c.JSON(err.StatusCode, gin.H{
		"message": err.Message,
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Phân tích userID, projectID, paperID và versionID từ Gin Context
// - Cách hoạt động : Tái sử dụng logic kiểm tra tham số URL nhằm giữ các handler gọn sạch
// - Lưu ý          : Tự động trả HTTP 400/401 nếu tham số đường dẫn không hợp lệ
// --------------------------------------------------------------------------
func extractPaperRouteContext(c *gin.Context, requirePaper bool, requireVersion bool) (userID uint, projectID uint, paperID uint, versionID uint, ok bool) {
	uid, exists := getUserID(c)
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Không tìm thấy thông tin xác thực"})
		return 0, 0, 0, 0, false
	}

	pid, err := parseUintParam(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã dự án không hợp lệ"})
		return 0, 0, 0, 0, false
	}

	if !requirePaper {
		return uid, pid, 0, 0, true
	}

	ppid, err := parseUintParam(c.Param("paperId"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã bản thảo không hợp lệ"})
		return 0, 0, 0, 0, false
	}

	if !requireVersion {
		return uid, pid, ppid, 0, true
	}

	vid, err := parseUintParam(c.Param("versionId"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã phiên bản không hợp lệ"})
		return 0, 0, 0, 0, false
	}

	return uid, pid, ppid, vid, true
}

func (ctrl *Controller) ListTemplates(c *gin.Context) {
	templates, svcErr := ctrl.service.ListTemplates(c.Request.Context())
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"templates": templates,
	})
}

func (ctrl *Controller) ListPapers(c *gin.Context) {
	userID, projectID, _, _, ok := extractPaperRouteContext(c, false, false)
	if !ok {
		return
	}
	includeArchived := strings.EqualFold(c.Query("include_archived"), "true")
	papers, svcErr := ctrl.service.ListPapers(c.Request.Context(), userID, projectID, includeArchived)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"papers": papers,
	})
}

func (ctrl *Controller) CreatePaper(c *gin.Context) {
	userID, projectID, _, _, ok := extractPaperRouteContext(c, false, false)
	if !ok {
		return
	}
	var req papermodel.CreatePaperRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu khởi tạo bản thảo không hợp lệ",
		})
		return
	}
	detail, svcErr := ctrl.service.CreatePaper(c.Request.Context(), userID, projectID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusCreated, detail)
}

func (ctrl *Controller) GetPaperDetail(c *gin.Context) {
	userID, projectID, paperID, _, ok := extractPaperRouteContext(c, true, false)
	if !ok {
		return
	}
	var versionID uint
	if rawVer := strings.TrimSpace(c.Query("version_id")); rawVer != "" {
		if parsedVer, err := parseUintParam(rawVer); err == nil {
			versionID = parsedVer
		}
	}
	detail, svcErr := ctrl.service.GetPaperDetail(c.Request.Context(), userID, projectID, paperID, versionID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, detail)
}

func (ctrl *Controller) UpdatePaper(c *gin.Context) {
	userID, projectID, paperID, _, ok := extractPaperRouteContext(c, true, false)
	if !ok {
		return
	}
	var req papermodel.UpdatePaperRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu cập nhật bản thảo không hợp lệ",
		})
		return
	}
	updated, svcErr := ctrl.service.UpdatePaper(c.Request.Context(), userID, projectID, paperID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, updated)
}

func (ctrl *Controller) DeletePaper(c *gin.Context) {
	userID, projectID, paperID, _, ok := extractPaperRouteContext(c, true, false)
	if !ok {
		return
	}
	if svcErr := ctrl.service.DeletePaper(c.Request.Context(), userID, projectID, paperID); svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"message": "Đã đóng & ẩn bản thảo (có thể khôi phục lại bất cứ lúc nào)",
	})
}

func (ctrl *Controller) SaveVersionContent(c *gin.Context) {
	userID, projectID, paperID, versionID, ok := extractPaperRouteContext(c, true, true)
	if !ok {
		return
	}
	var req papermodel.SaveVersionContentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Nội dung phiên bản không hợp lệ",
		})
		return
	}
	saved, svcErr := ctrl.service.SaveVersionContent(c.Request.Context(), userID, projectID, paperID, versionID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, saved)
}

func (ctrl *Controller) CreateVersionSnapshot(c *gin.Context) {
	userID, projectID, paperID, _, ok := extractPaperRouteContext(c, true, false)
	if !ok {
		return
	}
	var req papermodel.CreateVersionSnapshotRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Vui lòng nhập tóm tắt thay đổi cho phiên bản mới (tối thiểu 2 ký tự)",
		})
		return
	}
	detail, svcErr := ctrl.service.CreateVersionSnapshot(c.Request.Context(), userID, projectID, paperID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusCreated, detail)
}

func (ctrl *Controller) GetVersionDetail(c *gin.Context) {
	userID, projectID, paperID, versionID, ok := extractPaperRouteContext(c, true, true)
	if !ok {
		return
	}
	detail, svcErr := ctrl.service.GetVersionDetail(c.Request.Context(), userID, projectID, paperID, versionID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, detail)
}

func (ctrl *Controller) GetPaperHistory(c *gin.Context) {
	userID, projectID, paperID, _, ok := extractPaperRouteContext(c, true, false)
	if !ok {
		return
	}
	history, svcErr := ctrl.service.GetPaperHistory(c.Request.Context(), userID, projectID, paperID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"history": history,
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chạy kiểm tra tương đồng nội bộ theo phiên bản đang mở
// - Cách hoạt động : Bind version_id/scope/force, gọi Service sau khi xác thực thành viên
// - Lưu ý          : Trả 200 nếu dùng lại báo cáo khớp content+corpus, trả 202 nếu đang quét nền
// --------------------------------------------------------------------------
func (ctrl *Controller) StartIntegrityCheck(c *gin.Context) {
	userID, projectID, paperID, _, ok := extractPaperRouteContext(c, true, false)
	if !ok {
		return
	}
	var req papermodel.StartIntegrityCheckRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Dữ liệu kiểm tra tương đồng không hợp lệ"})
		return
	}
	result, reused, svcErr := ctrl.service.StartIntegrityCheck(c.Request.Context(), userID, projectID, paperID, req)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	statusCode := http.StatusAccepted
	if reused && result.Status == papermodel.IntegrityStatusCompleted {
		statusCode = http.StatusOK
	}
	c.JSON(statusCode, result)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Liệt kê báo cáo tương đồng của một phiên bản bản thảo
// - Cách hoạt động : Bắt buộc version_id và xác thực thành viên ACTIVE của dự án
// - Lưu ý          : Trả kèm is_current & is_corpus_current, không tự kết luận đạo văn
// --------------------------------------------------------------------------
func (ctrl *Controller) ListIntegrityChecks(c *gin.Context) {
	userID, projectID, paperID, _, ok := extractPaperRouteContext(c, true, false)
	if !ok {
		return
	}
	var versionID uint
	if raw := strings.TrimSpace(c.Query("version_id")); raw != "" {
		parsed, err := parseUintParam(raw)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Mã phiên bản không hợp lệ"})
			return
		}
		versionID = parsed
	}
	if versionID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Vui lòng chọn phiên bản cần xem báo cáo"})
		return
	}
	checks, svcErr := ctrl.service.ListIntegrityChecks(c.Request.Context(), userID, projectID, paperID, versionID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, gin.H{"checks": checks})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đọc chi tiết & trạng thái xử lý một báo cáo tương đồng (Polling)
// - Cách hoạt động : Frontend gọi định kỳ khi check đang ở PENDING / PROCESSING
// - Lưu ý          : Kiểm tra quyền thành viên dự án trước khi trả kết quả
// --------------------------------------------------------------------------
func (ctrl *Controller) GetIntegrityCheck(c *gin.Context) {
	userID, projectID, paperID, _, ok := extractPaperRouteContext(c, true, false)
	if !ok {
		return
	}
	checkID, err := parseUintParam(c.Param("checkId"))
	if err != nil || checkID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã báo cáo tương đồng không hợp lệ"})
		return
	}
	check, svcErr := ctrl.service.GetIntegrityCheck(c.Request.Context(), userID, projectID, paperID, checkID)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, check)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xuất gói dự án LaTeX (.zip Overleaf) hoặc xem trước mã nguồn (.tex/.bib)
// - Cách hoạt động :
//   1. Hỗ trợ query ?version_id=, ?layout= (single-column|two-column),
//      ?citation_style= (IEEE|APA) và ?mode=preview trả JSON thay vì tải .zip.
//   2. Phân quyền qua ResearcherOnly + CheckUserMembership giống GetPaperDetail
//      (hỗ trợ xuất cả khi bản thảo đang Ở chế độ chỉ xem hoặc phiên bản lịch sử).
// - Lưu ý          : Thiết lập cả filename ASCII và filename*=UTF-8'' theo RFC 5987
// --------------------------------------------------------------------------
func (ctrl *Controller) ExportLaTeX(c *gin.Context) {
	userID, projectID, paperID, _, ok := extractPaperRouteContext(c, true, false)
	if !ok {
		return
	}
	var versionID uint
	if rawVer := strings.TrimSpace(c.Query("version_id")); rawVer != "" {
		if parsedVer, err := parseUintParam(rawVer); err == nil {
			versionID = parsedVer
		}
	}
	layoutOverride := strings.TrimSpace(c.Query("layout"))
	styleOverride := strings.TrimSpace(c.Query("citation_style"))
	mode := strings.ToLower(strings.TrimSpace(c.Query("mode")))

	result, svcErr := ctrl.service.ExportPaperLaTeX(
		c.Request.Context(),
		userID,
		projectID,
		paperID,
		versionID,
		layoutOverride,
		styleOverride,
	)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}

	if mode == "preview" {
		c.JSON(http.StatusOK, papermodel.LaTeXPreviewResponse{
			MainTex:       result.MainTex,
			ReferencesBib: result.ReferencesBib,
			Filename:      result.ArchiveFilename,
			FiguresCount:  result.FiguresCount,
			Warnings:      result.Warnings,
		})
		return
	}

	escapedName := url.PathEscape(result.ArchiveFilename)
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, result.ArchiveFilename, escapedName))
	c.Header("X-Latex-Figures-Count", strconv.Itoa(result.FiguresCount))
	c.Header("X-Latex-Warnings-Count", strconv.Itoa(len(result.Warnings)))
	c.Data(http.StatusOK, "application/zip", result.ZipBytes)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cập nhật heartbeat hiện diện đồng tác giả đang mở cùng bản thảo
// - Cách hoạt động : Nhận version_id (tùy chọn), cập nhật bảng hiện diện trong RAM
//                    và trả danh sách đồng tác giả khác đang hoạt động (TTL 35 giây)
// - Lưu ý          : Không lưu xuống MySQL
// --------------------------------------------------------------------------
func (ctrl *Controller) TouchPresence(c *gin.Context) {
	userID, projectID, paperID, _, ok := extractPaperRouteContext(c, true, false)
	if !ok {
		return
	}
	var req papermodel.TouchPresenceRequest
	_ = c.ShouldBindJSON(&req)

	peers, svcErr := ctrl.service.TouchPaperPresence(c.Request.Context(), userID, projectID, paperID, req.VersionID, req.Action)
	if svcErr != nil {
		respondServiceError(c, svcErr)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"peers": peers,
	})
}
