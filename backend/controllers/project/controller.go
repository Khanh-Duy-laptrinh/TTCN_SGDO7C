package project

import (
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"

	projectmodel "openresearch-backend/models/project"
	projectservice "openresearch-backend/services/project"

	"github.com/gin-gonic/gin"
)

type Controller struct {
	service projectservice.Service
}

func NewController(service projectservice.Service) *Controller {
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

func (ctrl *Controller) CreateProject(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	var req projectmodel.CreateProjectRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu tạo dự án không hợp lệ",
		})
		return
	}

	res, err := ctrl.service.CreateProject(c.Request.Context(), userID, req)
	if err != nil {
		if errors.Is(err, projectservice.ErrInvalidInput) ||
			errors.Is(err, projectservice.ErrInvalidCategoryName) {
			c.JSON(http.StatusBadRequest, gin.H{
				"message": err.Error(),
			})
			return
		}
		log.Printf("[Project] Lỗi tạo dự án user=%d: %v", userID, err)
		c.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể tạo dự án nghiên cứu",
		})
		return
	}

	c.JSON(http.StatusCreated, res)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xử lý HTTP GET /api/projects lấy danh sách dự án có lọc và phân trang
// - Cách hoạt động : Đọc query param status/category/search cùng page/limit (mặc định 10)
// - Lưu ý          : Giới hạn tối đa 50 phần tử/trang được chuẩn hóa ở tầng Service/Repo
// --------------------------------------------------------------------------
func (ctrl *Controller) GetProjects(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	status := c.Query("status")
	category := c.Query("category")
	search := c.Query("search")

	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	if page < 1 {
		page = 1
	}
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "10"))
	if limit <= 0 {
		limit = 10
	}

	res, err := ctrl.service.GetProjects(c.Request.Context(), userID, status, category, search, page, limit)
	if err != nil {
		log.Printf("[Project] Lỗi lấy danh sách dự án user=%d: %v", userID, err)
		c.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể lấy danh sách dự án",
		})
		return
	}

	c.JSON(http.StatusOK, res)
}

func (ctrl *Controller) GetProjectDetail(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	projectID, err := parseProjectID(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID dự án không hợp lệ",
		})
		return
	}

	res, err := ctrl.service.GetProjectDetail(c.Request.Context(), userID, projectID)
	if err != nil {
		if errors.Is(err, projectservice.ErrNotFound) {
			c.JSON(http.StatusNotFound, gin.H{
				"message": "Không tìm thấy dự án nghiên cứu",
			})
			return
		}
		if errors.Is(err, projectservice.ErrUnauthorized) {
			c.JSON(http.StatusForbidden, gin.H{
				"message": "Bạn không có quyền truy cập vào dự án này",
			})
			return
		}
		log.Printf("[Project] Lỗi lấy chi tiết dự án=%d: %v", projectID, err)
		c.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể lấy thông tin chi tiết dự án",
		})
		return
	}

	c.JSON(http.StatusOK, res)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xử lý HTTP PUT /api/projects/:id cập nhật thông tin và đổi chủ dự án
// - Cách hoạt động : Xác thực userID, parse ID dự án, bind JSON rồi chuyển xuống Service
// - Lưu ý          : Trả 400 cho lỗi dữ liệu/điều kiện chủ mới, 403 cho lỗi phân quyền
// --------------------------------------------------------------------------
func (ctrl *Controller) UpdateProject(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	projectID, err := parseProjectID(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID dự án không hợp lệ",
		})
		return
	}

	var req projectmodel.UpdateProjectRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu cập nhật dự án không hợp lệ",
		})
		return
	}

	res, err := ctrl.service.UpdateProject(c.Request.Context(), userID, projectID, req)
	if err != nil {
		if errors.Is(err, projectservice.ErrNotFound) {
			c.JSON(http.StatusNotFound, gin.H{
				"message": "Không tìm thấy dự án nghiên cứu",
			})
			return
		}
		if errors.Is(err, projectservice.ErrInvalidInput) ||
			errors.Is(err, projectservice.ErrInvalidCategory) ||
			errors.Is(err, projectservice.ErrInvalidCategoryName) ||
			errors.Is(err, projectservice.ErrMemberNotFound) ||
			errors.Is(err, projectservice.ErrNewOwnerNotFound) ||
			errors.Is(err, projectservice.ErrNewOwnerInactive) ||
			errors.Is(err, projectservice.ErrNewOwnerAdmin) {
			c.JSON(http.StatusBadRequest, gin.H{
				"message": err.Error(),
			})
			return
		}
		if errors.Is(err, projectservice.ErrOwnerOnly) ||
			errors.Is(err, projectservice.ErrPrimaryOwnerOnly) ||
			errors.Is(err, projectservice.ErrUnauthorized) {
			c.JSON(http.StatusForbidden, gin.H{
				"message": err.Error(),
			})
			return
		}
		log.Printf("[Project] Lỗi cập nhật dự án=%d: %v", projectID, err)
		c.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể cập nhật dự án",
		})
		return
	}

	c.JSON(http.StatusOK, res)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xử lý HTTP DELETE /api/projects/:id xóa mềm dự án bằng trạng thái ARCHIVED
// - Cách hoạt động : Chỉ Chủ nhiệm dự án mới được chuyển dự án sang trạng thái ARCHIVED
// - Lưu ý          : Trả về 200 kèm object project đã cập nhật để Frontend đồng bộ UI/cache
// --------------------------------------------------------------------------
func (ctrl *Controller) DeleteProject(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	projectID, err := parseProjectID(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID dự án không hợp lệ",
		})
		return
	}

	res, err := ctrl.service.DeleteProject(c.Request.Context(), userID, projectID)
	if err != nil {
		if errors.Is(err, projectservice.ErrNotFound) {
			c.JSON(http.StatusNotFound, gin.H{
				"message": "Không tìm thấy dự án nghiên cứu",
			})
			return
		}
		if errors.Is(err, projectservice.ErrOwnerOnly) ||
			errors.Is(err, projectservice.ErrPrimaryOwnerOnly) ||
			errors.Is(err, projectservice.ErrUnauthorized) {
			c.JSON(http.StatusForbidden, gin.H{
				"message": err.Error(),
			})
			return
		}
		log.Printf("[Project] Lỗi đóng dự án=%d: %v", projectID, err)
		c.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể đóng & ẩn dự án",
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Đã đóng & ẩn dự án (có thể mở lại bất cứ lúc nào trong tab Đã ẩn)",
		"project": res,
	})
}

func (ctrl *Controller) GetCategories(c *gin.Context) {
	categories, err := ctrl.service.GetCategories(c.Request.Context())
	if err != nil {
		log.Printf("[Project] Lỗi tải danh mục lĩnh vực: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể tải danh sách lĩnh vực",
		})
		return
	}

	c.JSON(http.StatusOK, categories)
}

func (ctrl *Controller) GetProjectMembers(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	projectID, err := parseProjectID(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID dự án không hợp lệ",
		})
		return
	}

	includeInvited := strings.EqualFold(strings.TrimSpace(c.Query("include_invited")), "true")
	members, err := ctrl.service.GetProjectMembers(c.Request.Context(), userID, projectID, includeInvited)
	if err != nil {
		if errors.Is(err, projectservice.ErrNotFound) {
			c.JSON(http.StatusNotFound, gin.H{
				"message": "Không tìm thấy dự án nghiên cứu",
			})
			return
		}
		if errors.Is(err, projectservice.ErrUnauthorized) {
			c.JSON(http.StatusForbidden, gin.H{
				"message": "Bạn không có quyền xem danh sách thành viên dự án này",
			})
			return
		}
		log.Printf("[Project] Lỗi tải thành viên dự án=%d: %v", projectID, err)
		c.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể tải danh sách thành viên",
		})
		return
	}

	c.JSON(http.StatusOK, members)
}

func (ctrl *Controller) AddProjectMember(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	projectID, err := parseProjectID(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID dự án không hợp lệ",
		})
		return
	}

	var req projectmodel.AddMemberRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu thêm thành viên không hợp lệ",
		})
		return
	}

	member, err := ctrl.service.AddProjectMember(c.Request.Context(), userID, projectID, req)
	if err != nil {
		if errors.Is(err, projectservice.ErrNotFound) {
			c.JSON(http.StatusNotFound, gin.H{
				"message": "Không tìm thấy dự án nghiên cứu",
			})
			return
		}
		if errors.Is(err, projectservice.ErrUserNotFound) {
			c.JSON(http.StatusNotFound, gin.H{
				"message": "Không tìm thấy người dùng với email này trong hệ thống",
			})
			return
		}
		if errors.Is(err, projectservice.ErrMemberExists) || errors.Is(err, projectservice.ErrInvitationPending) {
			c.JSON(http.StatusConflict, gin.H{
				"message": err.Error(),
			})
			return
		}
		if errors.Is(err, projectservice.ErrOwnerOnly) || errors.Is(err, projectservice.ErrUnauthorized) || errors.Is(err, projectservice.ErrCannotAddAdmin) {
			c.JSON(http.StatusForbidden, gin.H{
				"message": err.Error(),
			})
			return
		}
		if errors.Is(err, projectservice.ErrTargetUserInactive) || errors.Is(err, projectservice.ErrProjectNotActive) {
			c.JSON(http.StatusBadRequest, gin.H{
				"message": err.Error(),
			})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{
			"message": err.Error(),
		})
		return
	}

	c.JSON(http.StatusCreated, member)
}

func (ctrl *Controller) RemoveProjectMember(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	projectID, err := parseProjectID(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID dự án không hợp lệ",
		})
		return
	}

	targetUserIDVal, err := strconv.ParseUint(c.Param("userId"), 10, 32)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã thành viên không hợp lệ",
		})
		return
	}

	err = ctrl.service.RemoveProjectMember(c.Request.Context(), userID, projectID, uint(targetUserIDVal))
	if err != nil {
		if errors.Is(err, projectservice.ErrNotFound) || errors.Is(err, projectservice.ErrMemberNotFound) {
			c.JSON(http.StatusNotFound, gin.H{
				"message": err.Error(),
			})
			return
		}
		if errors.Is(err, projectservice.ErrCannotRemoveOwner) {
			c.JSON(http.StatusBadRequest, gin.H{
				"message": err.Error(),
			})
			return
		}
		if errors.Is(err, projectservice.ErrOwnerOnly) ||
			errors.Is(err, projectservice.ErrPrimaryOwnerOnly) ||
			errors.Is(err, projectservice.ErrCannotRemoveCoOwner) ||
			errors.Is(err, projectservice.ErrUnauthorized) {
			c.JSON(http.StatusForbidden, gin.H{
				"message": err.Error(),
			})
			return
		}
		log.Printf("[Project] Lỗi xóa thành viên dự án=%d: %v", projectID, err)
		c.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể xóa thành viên khỏi dự án",
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Đã cập nhật thành viên dự án thành công",
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xử lý HTTP PATCH /api/projects/:id/members/:userId/role bổ nhiệm/miễn nhiệm Đồng chủ nhiệm
// - Cách hoạt động : Chỉ Chủ nhiệm chính được phép gọi khi dự án ACTIVE; validate userId và role
// - Lưu ý          : Trả 403 nếu Đồng chủ nhiệm hoặc Thành viên gọi, 400 nếu hạ quyền Chủ nhiệm chính
// --------------------------------------------------------------------------
func (ctrl *Controller) UpdateProjectMemberRole(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{
			"message": "Không tìm thấy thông tin xác thực",
		})
		return
	}

	projectID, err := parseProjectID(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã ID dự án không hợp lệ",
		})
		return
	}

	targetUserIDVal, err := strconv.ParseUint(c.Param("userId"), 10, 32)
	if err != nil || targetUserIDVal == 0 {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Mã thành viên không hợp lệ",
		})
		return
	}

	var req projectmodel.UpdateMemberRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"message": "Dữ liệu phân quyền thành viên không hợp lệ",
		})
		return
	}

	member, err := ctrl.service.UpdateProjectMemberRole(c.Request.Context(), userID, projectID, uint(targetUserIDVal), req)
	if err != nil {
		if errors.Is(err, projectservice.ErrNotFound) || errors.Is(err, projectservice.ErrMemberNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"message": err.Error()})
			return
		}
		if errors.Is(err, projectservice.ErrOwnerOnly) ||
			errors.Is(err, projectservice.ErrPrimaryOwnerOnly) ||
			errors.Is(err, projectservice.ErrUnauthorized) ||
			errors.Is(err, projectservice.ErrCannotAddAdmin) {
			c.JSON(http.StatusForbidden, gin.H{"message": err.Error()})
			return
		}
		if errors.Is(err, projectservice.ErrInvalidMemberRole) ||
			errors.Is(err, projectservice.ErrCannotDemotePrimaryOwner) ||
			errors.Is(err, projectservice.ErrProjectNotActiveForRole) ||
			errors.Is(err, projectservice.ErrTargetUserInactive) {
			c.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
			return
		}
		log.Printf("[Project] Lỗi cập nhật vai trò thành viên dự án=%d: %v", projectID, err)
		c.JSON(http.StatusInternalServerError, gin.H{
			"message": "Không thể cập nhật vai trò thành viên",
		})
		return
	}

	actionMsg := "Đã cập nhật thành viên về vai trò Thành viên thường"
	if strings.EqualFold(member.MemberRole, projectmodel.MemberRoleOwner) {
		actionMsg = "Đã bổ nhiệm thành viên làm Đồng chủ nhiệm đề tài"
	}
	c.JSON(http.StatusOK, gin.H{
		"message": actionMsg,
		"member":  member,
	})
}

// GetMyInvitations xử lý GET /api/projects/invitations liệt kê các lời mời tham gia dự án của người dùng hiện tại
func (ctrl *Controller) GetMyInvitations(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Không tìm thấy thông tin xác thực"})
		return
	}

	invitations, err := ctrl.service.GetMyInvitations(c.Request.Context(), userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Không thể tải danh sách lời mời tham gia dự án"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"invitations": invitations})
}

// AcceptInvitation xử lý POST /api/projects/:id/invitation/accept chấp nhận lời mời vào dự án
func (ctrl *Controller) AcceptInvitation(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Không tìm thấy thông tin xác thực"})
		return
	}
	projectID, err := parseProjectID(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã ID dự án không hợp lệ"})
		return
	}

	proj, err := ctrl.service.AcceptInvitation(c.Request.Context(), userID, projectID)
	if err != nil {
		if errors.Is(err, projectservice.ErrNotFound) || errors.Is(err, projectservice.ErrInvitationNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"message": err.Error()})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Không thể chấp nhận lời mời tham gia dự án"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"message": "Bạn đã tham gia dự án thành công!",
		"project": proj,
	})
}

// DeclineInvitation xử lý POST /api/projects/:id/invitation/decline từ chối lời mời vào dự án
func (ctrl *Controller) DeclineInvitation(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Không tìm thấy thông tin xác thực"})
		return
	}
	projectID, err := parseProjectID(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Mã ID dự án không hợp lệ"})
		return
	}

	if err := ctrl.service.DeclineInvitation(c.Request.Context(), userID, projectID); err != nil {
		if errors.Is(err, projectservice.ErrInvitationNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"message": err.Error()})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Không thể từ chối lời mời tham gia dự án"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Đã từ chối lời mời tham gia dự án"})
}
