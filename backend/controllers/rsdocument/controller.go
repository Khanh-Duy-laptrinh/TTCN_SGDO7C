package rsdocument

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"openresearch-backend/configs"
	rsd "openresearch-backend/models/rsdocument"
	sv "openresearch-backend/services/rsdocument"
	"path/filepath"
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
		log.Printf("[Research] Lỗi tìm kiếm tài liệu user=%d: %v", userID, err)
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Lỗi khi tìm kiếm tài liệu",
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
		if errors.Is(err, sv.ErrUnauthorizedDocument) {
			ctx.JSON(http.StatusForbidden, gin.H{
				"message": err.Error(),
			})
			return
		}
		log.Printf("[Research] Lỗi tải chi tiết tài liệu doc=%d: %v", docIDVal, err)
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể tải chi tiết tài liệu khoa học",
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
		if errors.Is(err, sv.ErrUnauthorizedProject) || errors.Is(err, sv.ErrUnauthorizedDocument) {
			ctx.JSON(http.StatusForbidden, gin.H{
				"message": err.Error(),
			})
			return
		}
		if errors.Is(err, sv.ErrProjectNotActive) {
			ctx.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
			return
		}
		log.Printf("[Research] Lỗi lưu tài liệu vào dự án=%d: %v", req.ProjectID, err)
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể lưu bài báo vào dự án",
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
		log.Printf("[Research] Lỗi tải tài liệu tham khảo dự án=%d: %v", projectID, err)
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể tải danh sách tài liệu tham khảo",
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
		log.Printf("[Research] Lỗi xóa tài liệu doc=%d khỏi dự án=%d: %v", docIDVal, projectID, err)
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể xóa tài liệu khỏi dự án",
		})
		return
	}

	ctx.JSON(http.StatusOK, gin.H{
		"message": "Đã xóa tài liệu khỏi dự án thành công",
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Nhận Multipart FormData tải tệp PDF từ máy và lưu vào dự án
// - Cách hoạt động : Chặn payload > 16MB bằng MaxBytesReader, đọc tối đa 15MB+1
//                    từ field "file", xác thực %PDF- ở Service rồi trả 201/200
// - Lưu ý          : Chạy đồng thời bước lập chỉ mục Qdrant & OCR ở nền
// --------------------------------------------------------------------------
func (c *Controller) UploadPDFReference(ctx *gin.Context) {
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

	ctx.Request.Body = http.MaxBytesReader(ctx.Writer, ctx.Request.Body, configs.MaxPDFUploadBytes+(1<<20))
	fileHeader, err := ctx.FormFile("file")
	if err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Vui lòng chọn tệp PDF hợp lệ (tối đa 15MB)",
		})
		return
	}
	file, err := fileHeader.Open()
	if err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Không thể đọc tệp PDF vừa tải lên",
		})
		return
	}
	defer file.Close()

	pdfBytes, err := io.ReadAll(io.LimitReader(file, configs.MaxPDFUploadBytes+1))
	if err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Lỗi khi đọc dữ liệu nhị phân tệp PDF",
		})
		return
	}
	if int64(len(pdfBytes)) > configs.MaxPDFUploadBytes {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": configs.ErrPDFTooLarge.Error(),
		})
		return
	}

	var pubYear uint16
	if rawYear := strings.TrimSpace(ctx.PostForm("publication_year")); rawYear != "" {
		if parsedY, yErr := strconv.ParseUint(rawYear, 10, 16); yErr == nil {
			pubYear = uint16(parsedY)
		}
	}

	var allowedUserIDs []uint
	if rawAllowed := strings.TrimSpace(ctx.PostForm("allowed_user_ids")); rawAllowed != "" {
		if strings.HasPrefix(rawAllowed, "[") {
			_ = json.Unmarshal([]byte(rawAllowed), &allowedUserIDs)
		} else {
			for _, part := range strings.Split(rawAllowed, ",") {
				if uid, pErr := strconv.ParseUint(strings.TrimSpace(part), 10, 32); pErr == nil && uid > 0 {
					allowedUserIDs = append(allowedUserIDs, uint(uid))
				}
			}
		}
	}

	meta := rsd.UploadPDFMetadataInput{
		ProjectID:        projectID,
		OriginalFilename: filepath.Base(fileHeader.Filename),
		Title:            strings.TrimSpace(ctx.PostForm("title")),
		Authors:          ctx.PostForm("authors"),
		PublicationYear:  pubYear,
		Venue:            ctx.PostForm("venue"),
		DOI:              ctx.PostForm("doi"),
		Abstract:         ctx.PostForm("abstract"),
		VisibilityScope:  strings.TrimSpace(ctx.PostForm("visibility_scope")),
		AllowedUserIDs:   allowedUserIDs,
	}

	res, alreadyExists, err := c.service.UploadPDFReference(ctx.Request.Context(), userID, meta, pdfBytes)
	if err != nil {
		if errors.Is(err, sv.ErrProjectNotFound) {
			ctx.JSON(http.StatusNotFound, gin.H{"message": err.Error()})
			return
		}
		if errors.Is(err, sv.ErrUnauthorizedProject) {
			ctx.JSON(http.StatusForbidden, gin.H{"message": err.Error()})
			return
		}
		if errors.Is(err, sv.ErrProjectNotActive) ||
			errors.Is(err, configs.ErrInvalidPDFFile) ||
			errors.Is(err, configs.ErrPDFTooLarge) ||
			errors.Is(err, sv.ErrInvalidVisibilityScope) ||
			strings.Contains(err.Error(), "tiêu đề") {
			ctx.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
			return
		}
		log.Printf("[Research] Lỗi tải lên PDF dự án=%d: %v", projectID, err)
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể lưu tệp PDF vào dự án",
		})
		return
	}

	if alreadyExists {
		ctx.JSON(http.StatusOK, gin.H{
			"message":        "Tài liệu PDF này đã tồn tại trong danh mục tham khảo của dự án",
			"already_exists": true,
			"data":           res,
		})
		return
	}
	ctx.JSON(http.StatusCreated, gin.H{
		"message":        "Đã tải lên tệp PDF vào dự án thành công (đang xử lý chỉ mục AI)",
		"already_exists": false,
		"data":           res,
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Phục vụ tệp PDF nội bộ từ storage/pdfs có kiểm tra quyền dự án
// - Cách hoạt động : Kiểm tra tên tệp SHA-256 nghiêm ngặt, xác thực quyền truy cập
//                    rồi trả Content-Disposition: inline cho trình đọc PDF trình duyệt
// - Lưu ý          : Route này phải đặt trước /api/research/:id trong router.go
// --------------------------------------------------------------------------
func (c *Controller) StreamUploadedPDF(ctx *gin.Context) {
	userID, ok := getUserID(ctx)
	if !ok {
		ctx.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	filename := strings.TrimSpace(ctx.Param("filename"))
	localPath, err := c.service.ResolveAuthorizedLocalPDF(ctx.Request.Context(), userID, filename)
	if err != nil {
		if errors.Is(err, sv.ErrUnauthorizedPDFFile) {
			ctx.JSON(http.StatusForbidden, gin.H{"message": err.Error()})
			return
		}
		if errors.Is(err, sv.ErrDocumentNotFound) {
			ctx.JSON(http.StatusNotFound, gin.H{"message": "Không tìm thấy tệp PDF yêu cầu"})
			return
		}
		log.Printf("[Research] Lỗi phục vụ PDF file=%s: %v", filename, err)
		ctx.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể mở tệp PDF",
		})
		return
	}

	safeName := filepath.Base(localPath)
	ctx.Header("Content-Type", "application/pdf")
	ctx.Header("Content-Disposition", `inline; filename="`+safeName+`"`)
	ctx.File(localPath)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cập nhật phân quyền hiển thị 3 cấp cho tài liệu PDF đã tải lên
// - Cách hoạt động : Nhận PUT /api/projects/:id/references/:docId/visibility kèm
//                    { visibility_scope, allowed_user_ids } và kiểm tra quyền sở hữu
// - Lưu ý          : Khóa nếu dự án không ở trạng thái ACTIVE
// --------------------------------------------------------------------------
func (c *Controller) UpdateDocumentVisibility(ctx *gin.Context) {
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
	if err != nil || docIDVal == 0 {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID tài liệu không hợp lệ",
		})
		return
	}

	var req rsd.UpdateDocumentVisibilityRequest
	if err := ctx.ShouldBindJSON(&req); err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{
			"message": "Vui lòng chọn mức phân quyền hiển thị hợp lệ",
		})
		return
	}

	updated, err := c.service.UpdateDocumentVisibility(ctx.Request.Context(), userID, projectID, uint(docIDVal), req)
	if err != nil {
		switch {
		case errors.Is(err, sv.ErrProjectNotFound), errors.Is(err, sv.ErrDocumentNotFound):
			ctx.JSON(http.StatusNotFound, gin.H{"message": err.Error()})
		case errors.Is(err, sv.ErrUnauthorizedProject), errors.Is(err, sv.ErrCannotManageVisibility):
			ctx.JSON(http.StatusForbidden, gin.H{"message": err.Error()})
		case errors.Is(err, sv.ErrProjectNotActive),
			errors.Is(err, sv.ErrInvalidVisibilityScope),
			errors.Is(err, sv.ErrVisibilityOnlyForUpload),
			errors.Is(err, sv.ErrSharedPublicDocLocked):
			ctx.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
		default:
			log.Printf("[Research] Lỗi cập nhật phân quyền doc=%d dự án=%d: %v", docIDVal, projectID, err)
			ctx.JSON(http.StatusInternalServerError, gin.H{
				"message": "Không thể cập nhật phân quyền hiển thị tài liệu",
			})
		}
		return
	}

	ctx.JSON(http.StatusOK, gin.H{
		"message": "Đã cập nhật phân quyền hiển thị tài liệu thành công",
		"data":    updated,
	})
}
