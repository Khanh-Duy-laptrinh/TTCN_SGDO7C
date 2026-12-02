package rsdocument

import (
	"errors"
	"net/http"
	rsd "openresearch-backend/models/rsdocument"
	sv "openresearch-backend/services/rsdocument"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

type Controller struct {
	service sv.Service
}

func NewController(service sv.Service) *Controller {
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

func parseProjectID(param string) (uint, error) {
	clean := strings.TrimSpace(param)
	if strings.HasPrefix(strings.ToUpper(clean), "PRJ-") {
		parts := strings.Split(clean, "-")
		clean = parts[len(parts)-1]
	}
	id, err := strconv.ParseUint(clean, 10, 32)
	if err != nil {
		return 0, err
	}
	return uint(id), nil
}

func (c *Controller) SearchDocuments(ctx *gin.Context) {
	userID, ok := getUserID(ctx)
	if !ok {
		ctx.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	var filter rsd.DocumentFilter
	if err := ctx.ShouldBindQuery(&filter); err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Tham số tìm kiếm không hợp lệ",
		})
		return
	}

	res, err := c.service.SearchDocuments(ctx.Request.Context(), userID, filter)
	if err != nil {
		if errors.Is(err, sv.ErrUnauthorizedProject) {
			ctx.JSON(http.StatusForbidden, gin.H{
				"message": "Bạn không có quyền xem tài liệu của dự án này",
			})
			return
		}
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Lỗi khi tìm kiếm tài liệu",
			"error":   err.Error(),
		})
		return
	}
	ctx.JSON(http.StatusOK, res)
}

// GetDocumentDetail trả về chi tiết một tài liệu khoa học đã lưu trong hệ thống
func (c *Controller) GetDocumentDetail(ctx *gin.Context) {
	userID, ok := getUserID(ctx)
	if !ok {
		ctx.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	docIDVal, err := strconv.ParseUint(ctx.Param("id"), 10, 32)
	if err != nil || docIDVal == 0 {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID tài liệu không hợp lệ",
		})
		return
	}

	doc, err := c.service.GetDocumentDetail(ctx.Request.Context(), userID, uint(docIDVal))
	if err != nil {
		if errors.Is(err, sv.ErrDocumentNotFound) {
			ctx.JSON(http.StatusNotFound, gin.H{
				"message": "Không tìm thấy tài liệu khoa học trong hệ thống",
			})
			return
		}
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể tải chi tiết tài liệu khoa học",
			"error":   err.Error(),
		})
		return
	}
	ctx.JSON(http.StatusOK, doc)
}

// SaveReferenceToProject lưu bài báo vào dự án nghiên cứu
func (c *Controller) SaveReferenceToProject(ctx *gin.Context) {
	userID, ok := getUserID(ctx)
	if !ok {
		ctx.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	var req rsd.SaveReferenceRequest
	if err := ctx.ShouldBindJSON(&req); err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu bài báo không hợp lệ",
			"error":   err.Error(),
		})
		return
	}

	// Nếu URL có tham số :id (vd: /api/projects/:id/references), ưu tiên lấy từ URL
	if projectIDParam := ctx.Param("id"); projectIDParam != "" {
		if pid, err := parseProjectID(projectIDParam); err == nil && pid > 0 {
			req.ProjectID = pid
		}
	}

	if req.ProjectID == 0 {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Vui lòng chọn dự án nghiên cứu để lưu tài liệu",
		})
		return
	}

	res, alreadyExists, err := c.service.SaveReferenceToProject(ctx.Request.Context(), userID, req)
	if err != nil {
		if errors.Is(err, sv.ErrProjectNotFound) {
			ctx.JSON(http.StatusNotFound, gin.H{"message": err.Error()})
			return
		}
		if errors.Is(err, sv.ErrUnauthorizedProject) {
			ctx.JSON(http.StatusForbidden, gin.H{
				"message": "Bạn không có quyền thêm tài liệu vào dự án này",
			})
			return
		}
		if errors.Is(err, sv.ErrProjectNotActive) {
			ctx.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
			return
		}
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể lưu bài báo vào dự án",
			"error":   err.Error(),
		})
		return
	}

	if alreadyExists {
		ctx.JSON(http.StatusOK, gin.H{
			"message":        "Bài báo đã tồn tại trong danh mục tham khảo của dự án",
			"already_exists": true,
			"data":           res,
		})
		return
	}

	ctx.JSON(http.StatusCreated, gin.H{
		"message":        "Đã lưu bài báo vào danh mục tham khảo của dự án thành công",
		"already_exists": false,
		"data":           res,
	})
}

// GetProjectReferences lấy danh sách tài liệu tham khảo của một dự án
func (c *Controller) GetProjectReferences(ctx *gin.Context) {
	userID, ok := getUserID(ctx)
	if !ok {
		ctx.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	projectID, err := parseProjectID(ctx.Param("id"))
	if err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID dự án không hợp lệ",
		})
		return
	}

	references, err := c.service.GetProjectReferences(ctx.Request.Context(), userID, projectID)
	if err != nil {
		if errors.Is(err, sv.ErrUnauthorizedProject) {
			ctx.JSON(http.StatusForbidden, gin.H{
				"message": "Bạn không có quyền truy cập vào danh mục tài liệu của dự án này",
			})
			return
		}
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể tải danh sách tài liệu tham khảo",
			"error":   err.Error(),
		})
		return
	}

	ctx.JSON(http.StatusOK, gin.H{
		"references": references,
		"total":      len(references),
	})
}

// RemoveReferenceFromProject xóa tài liệu tham khảo khỏi dự án
func (c *Controller) RemoveReferenceFromProject(ctx *gin.Context) {
	userID, ok := getUserID(ctx)
	if !ok {
		ctx.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	projectID, err := parseProjectID(ctx.Param("id"))
	if err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID dự án không hợp lệ",
		})
		return
	}

	docIDVal, err := strconv.ParseUint(ctx.Param("docId"), 10, 32)
	if err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID tài liệu không hợp lệ",
		})
		return
	}

	err = c.service.RemoveReferenceFromProject(ctx.Request.Context(), userID, projectID, uint(docIDVal))
	if err != nil {
		if errors.Is(err, sv.ErrProjectNotFound) {
			ctx.JSON(http.StatusNotFound, gin.H{"message": err.Error()})
			return
		}
		if errors.Is(err, sv.ErrUnauthorizedProject) {
			ctx.JSON(http.StatusForbidden, gin.H{
				"message": "Bạn không có quyền xóa tài liệu khỏi dự án này",
			})
			return
		}
		if errors.Is(err, sv.ErrProjectNotActive) {
			ctx.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
			return
		}
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể xóa tài liệu khỏi dự án",
			"error":   err.Error(),
		})
		return
	}

	ctx.JSON(http.StatusOK, gin.H{
		"message": "Đã xóa tài liệu khỏi dự án thành công",
	})
}
