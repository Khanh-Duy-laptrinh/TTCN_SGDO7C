package project

import (
	"context"
	"errors"
	"log"
	"strings"
	"time"

	"openresearch-backend/configs"
	categorymodel "openresearch-backend/models/category"
	projectmodel "openresearch-backend/models/project"
	usermodel "openresearch-backend/models/user"
	categoryrepo "openresearch-backend/repo/category"
	projectrepo "openresearch-backend/repo/project"
	rolerepo "openresearch-backend/repo/role"
	userrepo "openresearch-backend/repo/user"

	"gorm.io/gorm"
)

var (
	ErrInvalidInput            = errors.New("dữ liệu dự án không hợp lệ")
	ErrUnauthorized            = errors.New("bạn không có quyền truy cập dự án này")
	ErrOwnerOnly               = errors.New("chỉ chủ nhiệm đề tài hoặc đồng chủ nhiệm mới có quyền thực hiện thao tác này")
	ErrPrimaryOwnerOnly        = errors.New("chỉ chủ nhiệm chính của đề tài mới có quyền thực hiện thao tác này")
	ErrNotFound                = errors.New("không tìm thấy dự án nghiên cứu")
	ErrUserNotFound            = errors.New("không tìm thấy tài khoản với email này trong hệ thống")
	ErrMemberExists            = errors.New("người dùng này đã là thành viên chính thức của dự án")
	ErrInvitationPending       = errors.New("đã gửi lời mời cho người dùng này, đang chờ phản hồi")
	ErrInvitationNotFound      = errors.New("không tìm thấy lời mời tham gia dự án hoặc lời mời đã được xử lý")
	ErrProjectNotActive        = errors.New("chỉ có thể mời thành viên khi dự án đang ở trạng thái Đang tiến hành")
	ErrProjectNotActiveForRole = errors.New("chỉ có thể thay đổi vai trò thành viên khi dự án đang ở trạng thái Đang tiến hành")
	ErrMemberNotFound          = errors.New("thành viên không thuộc dự án hoặc đã rời dự án")
	ErrCannotRemoveOwner       = errors.New("không thể xóa chủ nhiệm chính của đề tài khỏi dự án")
	ErrCannotRemoveCoOwner     = errors.New("chỉ chủ nhiệm chính mới có quyền xóa đồng chủ nhiệm khỏi dự án")
	ErrCannotDemotePrimaryOwner = errors.New("không thể hạ quyền chủ nhiệm chính; vui lòng chuyển quyền chủ nhiệm chính trước")
	ErrInvalidMemberRole       = errors.New("vai trò thành viên trong dự án chỉ chấp nhận OWNER hoặc MEMBER")
	ErrTargetUserInactive      = errors.New("không thể mời tài khoản đang bị khóa hoặc vô hiệu hóa vào dự án")
	ErrCannotAddAdmin          = errors.New("không thể mời tài khoản quản trị viên vào dự án nghiên cứu")
	ErrInvalidCategory         = errors.New("lĩnh vực nghiên cứu không tồn tại")
	ErrInvalidCategoryName     = errors.New("tên lĩnh vực nghiên cứu phải có từ 2 đến 100 ký tự")
	ErrNewOwnerNotFound        = errors.New("không tìm thấy tài khoản chủ nhiệm mới trong hệ thống")
	ErrNewOwnerInactive        = errors.New("không thể chuyển quyền chủ nhiệm cho tài khoản đang bị khóa hoặc vô hiệu hóa")
	ErrNewOwnerAdmin           = errors.New("không thể chuyển quyền chủ nhiệm dự án cho tài khoản quản trị viên")
)

type Service interface {
	CreateProject(ctx context.Context, userID uint, req projectmodel.CreateProjectRequest) (*projectmodel.ProjectResponse, error)
	GetProjects(ctx context.Context, userID uint, status string, category string, search string, page int, limit int) (*projectmodel.ProjectListResponse, error)
	GetProjectDetail(ctx context.Context, userID uint, projectID uint) (*projectmodel.ProjectResponse, error)
	UpdateProject(ctx context.Context, userID uint, projectID uint, req projectmodel.UpdateProjectRequest) (*projectmodel.ProjectResponse, error)
	DeleteProject(ctx context.Context, userID uint, projectID uint) (*projectmodel.ProjectResponse, error)
	GetCategories(ctx context.Context) ([]categorymodel.Category, error)
	GetProjectMembers(ctx context.Context, currentUserID uint, projectID uint, includeInvited bool) ([]projectmodel.ProjectMemberResponse, error)
	AddProjectMember(ctx context.Context, currentUserID uint, projectID uint, req projectmodel.AddMemberRequest) (*projectmodel.ProjectMemberResponse, error)
	RemoveProjectMember(ctx context.Context, currentUserID uint, projectID uint, targetUserID uint) error
	UpdateProjectMemberRole(ctx context.Context, currentUserID uint, projectID uint, targetUserID uint, req projectmodel.UpdateMemberRoleRequest) (*projectmodel.ProjectMemberResponse, error)
	GetMyInvitations(ctx context.Context, currentUserID uint) ([]projectmodel.ProjectInvitationResponse, error)
	AcceptInvitation(ctx context.Context, currentUserID uint, projectID uint) (*projectmodel.ProjectResponse, error)
	DeclineInvitation(ctx context.Context, currentUserID uint, projectID uint) error
}

type service struct {
	projectRepo projectrepo.Repository
	catRepo     categoryrepo.Repository
	userRepo    userrepo.Repository
	roleRepo    rolerepo.Repository
}

func NewService(projectRepo projectrepo.Repository, catRepo categoryrepo.Repository, userRepo userrepo.Repository, roleRepo rolerepo.Repository) Service {
	return &service{
		projectRepo: projectRepo,
		catRepo:     catRepo,
		userRepo:    userRepo,
		roleRepo:    roleRepo,
	}
}

func (s *service) CreateProject(ctx context.Context, userID uint, req projectmodel.CreateProjectRequest) (*projectmodel.ProjectResponse, error) {
	name := strings.TrimSpace(req.Name)
	if runeLen := len([]rune(name)); runeLen < 3 || runeLen > 200 {
		return nil, ErrInvalidInput
	}

	// Xác định category
	var categoryID uint
	if req.CategoryID > 0 {
		cat, err := s.catRepo.FindByID(ctx, req.CategoryID)
		if err == nil {
			categoryID = cat.ID
		}
	}

	if categoryID == 0 {
		catName := strings.Join(strings.Fields(strings.TrimSpace(req.Category)), " ")
		if catName == "" {
			catName = "Trí tuệ nhân tạo (AI)"
		} else if runeLen := len([]rune(catName)); runeLen < 2 || runeLen > 100 {
			return nil, ErrInvalidCategoryName
		}
		cat, err := s.catRepo.FindOrCreateByName(ctx, catName)
		if err != nil {
			return nil, err
		}
		categoryID = cat.ID
	}

	var categoryIDPtr *uint
	if categoryID > 0 {
		idCopy := categoryID
		categoryIDPtr = &idCopy
	}

	newProj := projectmodel.Project{
		OwnerID:     userID,
		CategoryID:  categoryIDPtr,
		Name:        name,
		Description: strings.TrimSpace(req.Description),
		Status:      projectmodel.StatusActive, // Trạng thái khởi tạo chuẩn chữ hoa ACTIVE
		CreatedAt:   time.Now(),
		UpdatedAt:   time.Now(),
	}

	if err := s.projectRepo.Create(ctx, &newProj); err != nil {
		return nil, err
	}

	res, err := s.projectRepo.FindByIDForUser(ctx, newProj.ID, userID)
	if err != nil {
		return nil, err
	}
	res.IsOwner = true
	res.IsPrimaryOwner = true
	res.MemberRole = projectmodel.MemberRoleOwner
	return res, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Kiểm tra dự án tồn tại và xác thực user là Chủ nhiệm chính, Đồng chủ nhiệm hoặc thành viên ACTIVE
// - Cách hoạt động : Tách rõ lỗi 404 (dự án không tồn tại) và 403 (không có quyền); nạp sẵn IsOwner/IsPrimaryOwner
// - Lưu ý          : Thành viên đã rời (status = LEFT) hoặc đang INVITED bị từ chối ở CheckUserMembership
// --------------------------------------------------------------------------
func (s *service) requireProjectMembership(ctx context.Context, projectID uint, userID uint) (*projectmodel.ProjectResponse, error) {
	proj, err := s.projectRepo.FindByIDForUser(ctx, projectID, userID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}

	isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, userID)
	if err != nil {
		return nil, err
	}
	if !isMember {
		return nil, ErrUnauthorized
	}

	return proj, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xác thực thao tác dành cho Chủ nhiệm chính hoặc Đồng chủ nhiệm (Owner)
// - Cách hoạt động : Kiểm tra thành viên trước, sau đó kiểm tra proj.IsOwner
// - Lưu ý          : Ngăn Member thường sửa thông tin dự án hoặc mời thành viên
// --------------------------------------------------------------------------
func (s *service) requireProjectOwner(ctx context.Context, projectID uint, userID uint) (*projectmodel.ProjectResponse, error) {
	proj, err := s.requireProjectMembership(ctx, projectID, userID)
	if err != nil {
		return nil, err
	}
	if !proj.IsOwner {
		return nil, ErrOwnerOnly
	}
	return proj, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xác thực thao tác tối cao chỉ dành riêng cho Chủ nhiệm chính (project.owner_id)
// - Cách hoạt động : Dùng cho bổ nhiệm/miễn nhiệm Đồng chủ nhiệm, đổi trạng thái, chuyển chủ và lưu trữ dự án
// - Lưu ý          : Đồng chủ nhiệm (Co-Owner) vẫn bị chặn 403 ở các thao tác này (Phương án A)
// --------------------------------------------------------------------------
func (s *service) requireProjectPrimaryOwner(ctx context.Context, projectID uint, userID uint) (*projectmodel.ProjectResponse, error) {
	proj, err := s.requireProjectMembership(ctx, projectID, userID)
	if err != nil {
		return nil, err
	}
	if !proj.IsPrimaryOwner {
		return nil, ErrPrimaryOwnerOnly
	}
	return proj, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lấy danh sách dự án theo trang kèm thống kê tổng quan của người dùng
//   - Cách hoạt động : Chuẩn hóa page/limit (mặc định 10), gọi ListByUserID lấy đúng
//     1 trang dữ liệu và CountStatsByUserID lấy tổng số theo trạng thái
//   - Lưu ý          : Không có
//
// --------------------------------------------------------------------------
func (s *service) GetProjects(ctx context.Context, userID uint, status string, category string, search string, page int, limit int) (*projectmodel.ProjectListResponse, error) {
	if page < 1 {
		page = 1
	}
	if limit <= 0 {
		limit = 10
	}
	if limit > 50 {
		limit = 50
	}

	projects, filteredCount, err := s.projectRepo.ListByUserID(ctx, userID, status, category, search, page, limit)
	if err != nil {
		return nil, err
	}

	total, active, onHold, completed, archived, err := s.projectRepo.CountStatusBreakdownByUserID(ctx, userID)
	if err != nil {
		total = int64(len(projects))
	}

	return &projectmodel.ProjectListResponse{
		Projects:       projects,
		TotalCount:     total,
		ActiveCount:    active,
		OnHoldCount:    onHold,
		CompletedCount: completed,
		ArchivedCount:  archived,
		FilteredCount:  filteredCount,
		Page:           page,
		Limit:          limit,
	}, nil
}

func (s *service) GetProjectDetail(ctx context.Context, userID uint, projectID uint) (*projectmodel.ProjectResponse, error) {
	return s.requireProjectMembership(ctx, projectID, userID)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xác thực người dùng được chuyển quyền Chủ nhiệm đề tài
//   - Cách hoạt động : Kiểm tra lần lượt 4 điều kiện: (1) đang là thành viên ACTIVE
//     của dự án, (2) tài khoản tồn tại, (3) trạng thái ACTIVE,
//     (4) vai trò không phải Admin
//   - Lưu ý          : Tách riêng để hàm UpdateProject giữ độ lồng ghép nông, dễ đọc
//
// --------------------------------------------------------------------------
func (s *service) validateNewOwner(ctx context.Context, projectID uint, newOwnerID uint) error {
	// Điều kiện 1: Phải đang là thành viên hoạt động trong dự án
	isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, newOwnerID)
	if err != nil {
		return err
	}
	if !isMember {
		return ErrMemberNotFound
	}

	// Điều kiện 2: Tài khoản phải tồn tại trong hệ thống
	targetUser, err := s.userRepo.FindByID(ctx, newOwnerID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrNewOwnerNotFound
		}
		return err
	}

	// Điều kiện 3: Tài khoản phải đang ở trạng thái ACTIVE
	if !strings.EqualFold(strings.TrimSpace(targetUser.Status), usermodel.StatusActive) {
		return ErrNewOwnerInactive
	}

	// Điều kiện 4: Tài khoản không được phép là Admin (bảo mật nghiên cứu cá nhân)
	targetRole, err := s.roleRepo.FindByID(ctx, targetUser.Role_id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errors.New("không thể xác minh vai trò tài khoản chủ nhiệm mới")
		}
		return err
	}
	if strings.EqualFold(strings.TrimSpace(targetRole.Name), "Admin") {
		return ErrNewOwnerAdmin
	}

	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cập nhật thông tin, trạng thái và chuyển quyền Chủ nhiệm chính dự án
//   - Cách hoạt động : Cả Chủ nhiệm chính và Đồng chủ nhiệm được sửa tên, mô tả, lĩnh vực;
//     riêng đổi trạng thái dự án (status) và chuyển quyền Chủ nhiệm chính (new_owner_id)
//     chỉ dành cho Chủ nhiệm chính (IsPrimaryOwner)
//   - Lưu ý          : Đọc lại bằng FindByIDForUser để phản ánh chính xác vai trò mới sau khi đổi chủ
//
// --------------------------------------------------------------------------
func (s *service) UpdateProject(ctx context.Context, userID uint, projectID uint, req projectmodel.UpdateProjectRequest) (*projectmodel.ProjectResponse, error) {
	// Cho phép Chủ nhiệm chính hoặc Đồng chủ nhiệm truy cập bước đầu
	proj, err := s.requireProjectOwner(ctx, projectID, userID)
	if err != nil {
		return nil, err
	}

	updates := make(map[string]interface{})
	if strings.TrimSpace(req.Name) != "" {
		name := strings.TrimSpace(req.Name)
		if runeLen := len([]rune(name)); runeLen < 3 || runeLen > 200 {
			return nil, ErrInvalidInput
		}
		updates["project_name"] = name
	}

	if req.Description != nil {
		updates["description"] = strings.TrimSpace(*req.Description)
	}

	if strings.TrimSpace(req.Status) != "" {
		nextStatus := strings.ToUpper(strings.TrimSpace(req.Status))
		if nextStatus != strings.ToUpper(strings.TrimSpace(proj.Status)) {
			if !proj.IsPrimaryOwner {
				return nil, ErrPrimaryOwnerOnly
			}
			updates["status"] = nextStatus
		}
	}

	if req.CategoryID > 0 {
		if _, err := s.catRepo.FindByID(ctx, req.CategoryID); err != nil {
			return nil, ErrInvalidCategory
		}
		updates["category_id"] = req.CategoryID
	} else if strings.TrimSpace(req.Category) != "" {
		catName := strings.Join(strings.Fields(strings.TrimSpace(req.Category)), " ")
		if runeLen := len([]rune(catName)); runeLen < 2 || runeLen > 100 {
			return nil, ErrInvalidCategoryName
		}
		cat, err := s.catRepo.FindOrCreateByName(ctx, catName)
		if err != nil {
			return nil, err
		}
		updates["category_id"] = cat.ID
	}

	// Chỉ Chủ nhiệm chính hiện tại mới được chuyển giao ghế Chủ nhiệm chính
	if req.NewOwnerID > 0 && req.NewOwnerID != proj.OwnerID {
		if !proj.IsPrimaryOwner {
			return nil, ErrPrimaryOwnerOnly
		}
		if err := s.validateNewOwner(ctx, projectID, req.NewOwnerID); err != nil {
			return nil, err
		}
		updates["owner_id"] = req.NewOwnerID
	}

	if len(updates) > 0 {
		if err := s.projectRepo.Update(ctx, projectID, updates); err != nil {
			if errors.Is(err, projectrepo.ErrProjectNotFound) {
				return nil, ErrNotFound
			}
			if errors.Is(err, projectrepo.ErrMemberNotFound) {
				return nil, ErrMemberNotFound
			}
			return nil, err
		}
	}

	return s.projectRepo.FindByIDForUser(ctx, projectID, userID)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xóa mềm dự án bằng cách chuyển trạng thái sang ARCHIVED
// - Cách hoạt động : Chỉ Chủ nhiệm chính mới được phép gọi; cập nhật status = 'ARCHIVED' trên bảng project
// - Lưu ý          : Không xóa cứng để bảo toàn bản thảo, tài liệu tham khảo và lịch sử nghiên cứu
// --------------------------------------------------------------------------
func (s *service) DeleteProject(ctx context.Context, userID uint, projectID uint) (*projectmodel.ProjectResponse, error) {
	if _, err := s.requireProjectPrimaryOwner(ctx, projectID, userID); err != nil {
		return nil, err
	}

	updates := map[string]interface{}{
		"status": projectmodel.StatusArchived,
	}
	if err := s.projectRepo.Update(ctx, projectID, updates); err != nil {
		if errors.Is(err, projectrepo.ErrProjectNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}

	return s.projectRepo.FindByIDForUser(ctx, projectID, userID)
}

func (s *service) GetCategories(ctx context.Context) ([]categorymodel.Category, error) {
	_ = s.catRepo.SeedDefaultsIfEmpty(ctx) // kiểm tra và gieo dữ liệu mẫu nếu bảng category chưa có gì
	return s.catRepo.FindAll(ctx)
}

func (s *service) GetProjectMembers(ctx context.Context, currentUserID uint, projectID uint, includeInvited bool) ([]projectmodel.ProjectMemberResponse, error) {
	if _, err := s.requireProjectMembership(ctx, projectID, currentUserID); err != nil {
		return nil, err
	}

	var (
		members []projectmodel.ProjectMemberResponse
		err     error
	)
	if includeInvited {
		members, err = s.projectRepo.ListMembersWithInvited(ctx, projectID)
	} else {
		members, err = s.projectRepo.ListMembers(ctx, projectID)
	}
	if err != nil {
		return nil, err
	}
	for i := range members {
		members[i].IsCurrent = members[i].UserID == currentUserID
	}
	return members, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Gửi lời mời tham gia dự án (trạng thái INVITED) thay vì thêm thẳng
// - Cách hoạt động : Xác nhận Owner và dự án đang ACTIVE, kiểm tra tài khoản hợp lệ
//                    không phải Admin, lưu bản ghi INVITED để người nhận tự Chấp nhận/Từ chối
// - Lưu ý          : Người đang INVITED chưa xuất hiện trong danh sách thành viên chính thức
// --------------------------------------------------------------------------
func (s *service) AddProjectMember(ctx context.Context, currentUserID uint, projectID uint, req projectmodel.AddMemberRequest) (*projectmodel.ProjectMemberResponse, error) {
	// Chỉ Chủ nhiệm đề tài mới có quyền mời thành viên mới
	proj, err := s.requireProjectOwner(ctx, projectID, currentUserID)
	if err != nil {
		return nil, err
	}
	if !strings.EqualFold(strings.TrimSpace(proj.Status), projectmodel.StatusActive) {
		return nil, ErrProjectNotActive
	}

	var targetUser *usermodel.User
	if req.UserID > 0 {
		targetUser, err = s.userRepo.FindByID(ctx, req.UserID)
		if err != nil {
			return nil, ErrUserNotFound
		}
	} else {
		email := strings.ToLower(strings.TrimSpace(req.Email))
		if email == "" {
			return nil, errors.New("vui lòng cung cấp email của thành viên cần mời")
		}
		targetUser, err = s.userRepo.FindByEmail(ctx, email)
		if err != nil {
			return nil, ErrUserNotFound
		}
	}

	// Chỉ cho phép mời tài khoản đang hoạt động (ACTIVE)
	if !strings.EqualFold(strings.TrimSpace(targetUser.Status), usermodel.StatusActive) {
		return nil, ErrTargetUserInactive
	}

	// Bảo mật tuyệt đối: không cho phép mời tài khoản Admin vào dự án nghiên cứu
	if targetRole, roleErr := s.roleRepo.FindByID(ctx, targetUser.Role_id); roleErr == nil {
		if strings.EqualFold(strings.TrimSpace(targetRole.Name), "Admin") {
			return nil, ErrCannotAddAdmin
		}
	}

	if targetUser.Id == proj.OwnerID {
		return nil, ErrMemberExists
	}

	if err := s.projectRepo.InviteMember(ctx, projectID, targetUser.Id); err != nil {
		if errors.Is(err, projectrepo.ErrMemberExists) {
			return nil, ErrMemberExists
		}
		if errors.Is(err, projectrepo.ErrInvitationPending) {
			return nil, ErrInvitationPending
		}
		return nil, err
	}

	detail, err := s.projectRepo.GetMemberDetail(ctx, projectID, targetUser.Id)
	if err != nil {
		return nil, err
	}
	detail.IsCurrent = detail.UserID == currentUserID

	// Gửi Email lời mời tham gia dự án ở nền (best-effort, không chặn luồng API)
	if toEmail := strings.TrimSpace(targetUser.Email); toEmail != "" && configs.LoadMailerConfig().IsConfigured() {
		inviterName := "Chủ nhiệm đề tài"
		if inviter, uErr := s.userRepo.FindByID(ctx, currentUserID); uErr == nil && inviter != nil && strings.TrimSpace(inviter.User_name) != "" {
			inviterName = strings.TrimSpace(inviter.User_name)
		}
		inviteeName := strings.TrimSpace(targetUser.User_name)
		projectCode := proj.Code
		projectName := proj.Name
		go func() {
			sendCtx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
			defer cancel()
			if mailErr := configs.SendProjectInvitationEmail(sendCtx, toEmail, inviteeName, inviterName, projectCode, projectName); mailErr != nil {
				log.Printf("[Mail] Không thể gửi email lời mời dự án %s tới %s: %v", projectCode, toEmail, mailErr)
			}
		}()
	}

	return detail, nil
}

func (s *service) RemoveProjectMember(ctx context.Context, currentUserID uint, projectID uint, targetUserID uint) error {
	proj, err := s.requireProjectMembership(ctx, projectID, currentUserID)
	if err != nil {
		return err
	}

	if targetUserID == proj.OwnerID {
		return ErrCannotRemoveOwner
	}

	// Nếu không phải Chủ nhiệm (Chủ nhiệm chính/Đồng chủ nhiệm) thì chỉ được tự rời dự án
	if !proj.IsOwner && targetUserID != currentUserID {
		return ErrOwnerOnly
	}

	// Đồng chủ nhiệm không được phép xóa Đồng chủ nhiệm khác (chỉ Chủ nhiệm chính được quyền này)
	if targetUserID != currentUserID && !proj.IsPrimaryOwner {
		targetDetail, detailErr := s.projectRepo.GetMemberDetail(ctx, projectID, targetUserID)
		if detailErr == nil &&
			strings.EqualFold(targetDetail.Status, projectmodel.MemberStatusActive) &&
			strings.EqualFold(targetDetail.MemberRole, projectmodel.MemberRoleOwner) {
			return ErrCannotRemoveCoOwner
		}
	}

	if err := s.projectRepo.RemoveMember(ctx, projectID, targetUserID); err != nil {
		if errors.Is(err, projectrepo.ErrCannotRemoveOwner) {
			return ErrCannotRemoveOwner
		}
		if errors.Is(err, projectrepo.ErrMemberNotFound) {
			return ErrMemberNotFound
		}
		if errors.Is(err, projectrepo.ErrProjectNotFound) {
			return ErrNotFound
		}
		return err
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bổ nhiệm hoặc miễn nhiệm vai trò Đồng chủ nhiệm (OWNER / MEMBER)
// - Cách hoạt động : Chỉ Chủ nhiệm chính được gọi khi dự án ACTIVE; không cho hạ quyền
//                    Chủ nhiệm chính và chỉ áp dụng cho thành viên ACTIVE không phải Admin
// - Lưu ý          : Trả về ProjectMemberResponse mới nhất để Frontend cập nhật danh sách ngay
// --------------------------------------------------------------------------
func (s *service) UpdateProjectMemberRole(ctx context.Context, currentUserID uint, projectID uint, targetUserID uint, req projectmodel.UpdateMemberRoleRequest) (*projectmodel.ProjectMemberResponse, error) {
	proj, err := s.requireProjectPrimaryOwner(ctx, projectID, currentUserID)
	if err != nil {
		return nil, err
	}
	if !strings.EqualFold(strings.TrimSpace(proj.Status), projectmodel.StatusActive) {
		return nil, ErrProjectNotActiveForRole
	}

	nextRole := strings.ToUpper(strings.TrimSpace(req.Role))
	if nextRole != projectmodel.MemberRoleOwner && nextRole != projectmodel.MemberRoleMember {
		return nil, ErrInvalidMemberRole
	}

	if targetUserID == proj.OwnerID && nextRole != projectmodel.MemberRoleOwner {
		return nil, ErrCannotDemotePrimaryOwner
	}

	targetUser, err := s.userRepo.FindByID(ctx, targetUserID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrMemberNotFound
		}
		return nil, err
	}
	if !strings.EqualFold(strings.TrimSpace(targetUser.Status), usermodel.StatusActive) {
		return nil, ErrTargetUserInactive
	}
	if targetRole, roleErr := s.roleRepo.FindByID(ctx, targetUser.Role_id); roleErr == nil {
		if strings.EqualFold(strings.TrimSpace(targetRole.Name), "Admin") {
			return nil, ErrCannotAddAdmin
		}
	}

	if err := s.projectRepo.UpdateMemberRole(ctx, projectID, targetUserID, nextRole); err != nil {
		if errors.Is(err, projectrepo.ErrCannotDemotePrimaryOwner) {
			return nil, ErrCannotDemotePrimaryOwner
		}
		if errors.Is(err, projectrepo.ErrMemberNotFound) {
			return nil, ErrMemberNotFound
		}
		if errors.Is(err, projectrepo.ErrProjectNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}

	detail, err := s.projectRepo.GetMemberDetail(ctx, projectID, targetUserID)
	if err != nil {
		return nil, err
	}
	detail.IsCurrent = detail.UserID == currentUserID
	return detail, nil
}

func (s *service) GetMyInvitations(ctx context.Context, currentUserID uint) ([]projectmodel.ProjectInvitationResponse, error) {
	return s.projectRepo.ListUserInvitations(ctx, currentUserID)
}

func (s *service) AcceptInvitation(ctx context.Context, currentUserID uint, projectID uint) (*projectmodel.ProjectResponse, error) {
	if err := s.projectRepo.AcceptInvitation(ctx, projectID, currentUserID); err != nil {
		if errors.Is(err, projectrepo.ErrProjectNotFound) {
			return nil, ErrNotFound
		}
		if errors.Is(err, projectrepo.ErrInvitationNotFound) {
			return nil, ErrInvitationNotFound
		}
		return nil, err
	}

	return s.projectRepo.FindByIDForUser(ctx, projectID, currentUserID)
}

func (s *service) DeclineInvitation(ctx context.Context, currentUserID uint, projectID uint) error {
	if err := s.projectRepo.DeclineInvitation(ctx, projectID, currentUserID); err != nil {
		if errors.Is(err, projectrepo.ErrInvitationNotFound) {
			return ErrInvitationNotFound
		}
		return err
	}
	return nil
}
