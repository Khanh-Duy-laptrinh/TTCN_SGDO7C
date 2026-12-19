package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"unicode"

	"openresearch-backend/configs"
	adminmodel "openresearch-backend/models/admin"
	categorymodel "openresearch-backend/models/category"
	papermodel "openresearch-backend/models/paper"
	usermodel "openresearch-backend/models/user"
	adminrepo "openresearch-backend/repo/admin"
	catrepo "openresearch-backend/repo/category"
	paperrepo "openresearch-backend/repo/paper"

	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

type ServiceError struct {
	StatusCode int
	Message    string
	Err        error
}

type Service interface {
	GetOverview(ctx context.Context) (*adminmodel.AdminOverviewResponse, *ServiceError)
	ListUsers(ctx context.Context, search string, status string, roleName string, page int, limit int) (*adminmodel.AdminUserListResponse, *ServiceError)
	CreateUser(ctx context.Context, req adminmodel.CreateUserRequest) (*adminmodel.CreateUserResponse, *ServiceError)
	UpdateUserStatus(ctx context.Context, currentAdminID uint, targetUserID uint, req adminmodel.UpdateUserStatusRequest) *ServiceError
	ResetUserPassword(ctx context.Context, currentAdminID uint, targetUserID uint, req adminmodel.ResetUserPasswordRequest) (*adminmodel.ResetUserPasswordResponse, *ServiceError)

	ListTemplates(ctx context.Context) ([]adminmodel.AdminTemplateItem, *ServiceError)
	CreateTemplate(ctx context.Context, adminID uint, req adminmodel.UpsertTemplateRequest) (*adminmodel.AdminTemplateItem, *ServiceError)
	UpdateTemplate(ctx context.Context, templateID uint, req adminmodel.UpsertTemplateRequest) (*adminmodel.AdminTemplateItem, *ServiceError)
	DeleteTemplate(ctx context.Context, templateID uint) *ServiceError

	ListCategories(ctx context.Context) ([]adminmodel.AdminCategoryItem, *ServiceError)
	CreateCategory(ctx context.Context, req adminmodel.UpsertCategoryRequest) (*adminmodel.AdminCategoryItem, *ServiceError)
	UpdateCategory(ctx context.Context, categoryID uint, req adminmodel.UpsertCategoryRequest) (*adminmodel.AdminCategoryItem, *ServiceError)
	DeleteCategory(ctx context.Context, categoryID uint) *ServiceError
}

type service struct {
	repo      adminrepo.Repository
	paperRepo paperrepo.Repository
	catRepo   catrepo.Repository
}

func NewService(repo adminrepo.Repository, paperRepo paperrepo.Repository, catRepo catrepo.Repository) Service {
	return &service{
		repo:      repo,
		paperRepo: paperRepo,
		catRepo:   catRepo,
	}
}

func (s *service) GetOverview(ctx context.Context) (*adminmodel.AdminOverviewResponse, *ServiceError) {
	_ = s.paperRepo.SeedDefaultsIfEmpty(ctx)
	_ = s.catRepo.SeedDefaultsIfEmpty(ctx)

	overview, err := s.repo.GetOverview(ctx)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải thống kê hệ thống", Err: err}
	}
	return overview, nil
}

func (s *service) ListUsers(ctx context.Context, search string, status string, roleName string, page int, limit int) (*adminmodel.AdminUserListResponse, *ServiceError) {
	if page < 1 {
		page = 1
	}
	if limit <= 0 {
		limit = 15
	}
	if limit > 50 {
		limit = 50
	}

	items, total, err := s.repo.ListUsers(ctx, search, status, roleName, page, limit)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải danh sách tài khoản", Err: err}
	}
	return &adminmodel.AdminUserListResponse{
		Users:          items,
		Total:          total,
		Page:           page,
		Limit:          limit,
		SMTPConfigured: configs.LoadMailerConfig().IsConfigured(),
	}, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cập nhật trạng thái tài khoản (ACTIVE / SUSPENDED / DISABLED) bởi Admin
// - Cách hoạt động : Kiểm tra không cho Admin tự khóa chính mình và không cho khóa Admin
//                    ACTIVE cuối cùng trong hệ thống trước khi cập nhật user_account.status
// - Lưu ý          : Chặn đăng nhập và vô hiệu API của tài khoản bị khóa ngay lập tức
// --------------------------------------------------------------------------
func (s *service) UpdateUserStatus(ctx context.Context, currentAdminID uint, targetUserID uint, req adminmodel.UpdateUserStatusRequest) *ServiceError {
	if targetUserID == currentAdminID {
		return &ServiceError{StatusCode: http.StatusBadRequest, Message: "Không thể tự khóa hoặc vô hiệu hóa tài khoản của chính bạn"}
	}

	nextStatus := strings.ToUpper(strings.TrimSpace(req.Status))
	targetUser, targetRoleName, err := s.repo.FindUserWithRole(ctx, targetUserID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy tài khoản yêu cầu"}
		}
		return &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Lỗi hệ thống", Err: err}
	}

	// Bảo vệ tối thiểu 1 Admin đang hoạt động trong hệ thống
	if strings.EqualFold(targetRoleName, "Admin") &&
		strings.EqualFold(strings.TrimSpace(targetUser.Status), usermodel.StatusActive) &&
		nextStatus != usermodel.StatusActive {
		activeAdmins, err := s.repo.CountActiveAdmins(ctx)
		if err != nil {
			return &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể kiểm tra số lượng Quản trị viên", Err: err}
		}
		if activeAdmins <= 1 {
			return &ServiceError{StatusCode: http.StatusBadRequest, Message: "Hệ thống phải có ít nhất một Quản trị viên đang hoạt động"}
		}
	}

	if err := s.repo.UpdateUserFields(ctx, targetUserID, map[string]interface{}{"status": nextStatus}); err != nil {
		return &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể cập nhật trạng thái tài khoản", Err: err}
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Sinh hoặc kiểm tra mật khẩu tạm thời và băm bcrypt (dùng chung)
// - Cách hoạt động : Nếu bật autoGenerate hoặc mật khẩu rỗng thì tự sinh chuỗi mạnh 10 ký tự;
//                    ngược lại kiểm tra độ dài 8..128 rồi băm bcrypt
// - Lưu ý          : Tái sử dụng chung cho Admin tạo tài khoản mới và Admin cấp lại mật khẩu
// --------------------------------------------------------------------------
func generateAndHashTemporaryPassword(rawPassword string, autoGenerate bool, invalidLenMsg string) (plainPwd string, hashedPwd string, svcErr *ServiceError) {
	effectivePwd := strings.TrimSpace(rawPassword)
	if autoGenerate || effectivePwd == "" {
		generated, genErr := configs.GenerateTemporaryPassword(10)
		if genErr != nil {
			return "", "", &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể sinh mật khẩu tạm thời ngẫu nhiên", Err: genErr}
		}
		effectivePwd = generated
	} else if runeLen := len([]rune(effectivePwd)); runeLen < 8 || runeLen > 128 {
		return "", "", &ServiceError{StatusCode: http.StatusBadRequest, Message: invalidLenMsg}
	}

	hashed, err := bcrypt.GenerateFromPassword([]byte(effectivePwd), bcrypt.DefaultCost)
	if err != nil {
		return "", "", &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể mã hóa mật khẩu tạm thời", Err: err}
	}
	return effectivePwd, string(hashed), nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Admin tạo mới & cấp phát tài khoản nội bộ (thay thế tự đăng ký công khai)
// - Cách hoạt động :
//   1. Chuẩn hóa Họ tên (2..100 rune), Email và kiểm tra trùng email (409 Conflict).
//   2. Gán vai trò được chọn ("Researcher" mặc định hoặc "Admin"), sinh/băm mật khẩu tạm
//      và luôn bật must_change_password = true để bắt buộc đổi MK ở lần đầu đăng nhập.
//   3. Gửi email thông báo qua SMTP nếu bật; trả mật khẩu tạm dự phòng 1 lần nếu chưa có SMTP.
// - Lưu ý          : Bảo vệ bởi AdminOnly; đóng hoàn toàn đường tự đăng ký công khai
// --------------------------------------------------------------------------
func (s *service) CreateUser(ctx context.Context, req adminmodel.CreateUserRequest) (*adminmodel.CreateUserResponse, *ServiceError) {
	cleanName := strings.Join(strings.Fields(strings.TrimSpace(req.UserName)), " ")
	if runeLen := len([]rune(cleanName)); runeLen < 2 || runeLen > 100 {
		return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Họ và tên phải có từ 2 đến 100 ký tự"}
	}

	email := strings.ToLower(strings.TrimSpace(req.Email))
	if email == "" || !strings.Contains(email, "@") || len(email) > 255 {
		return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Địa chỉ Email không hợp lệ"}
	}

	// Kiểm tra trùng Email trước khi cấp phát tài khoản mới
	if _, findErr := s.repo.FindUserByEmail(ctx, email); findErr == nil {
		return nil, &ServiceError{StatusCode: http.StatusConflict, Message: "Email này đã tồn tại trong hệ thống"}
	} else if !errors.Is(findErr, gorm.ErrRecordNotFound) {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể kiểm tra Email người dùng", Err: findErr}
	}

	roleName := "Researcher"
	if strings.EqualFold(strings.TrimSpace(req.RoleName), "Admin") {
		roleName = "Admin"
	}
	roleEntity, err := s.repo.FindRoleByName(ctx, roleName)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Không tìm thấy vai trò hệ thống hợp lệ"}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tra cứu vai trò tài khoản", Err: err}
	}

	effectivePwd, hashedPwd, pwdErr := generateAndHashTemporaryPassword(
		req.Password,
		req.AutoGenerate,
		"Mật khẩu tạm thời ban đầu phải có từ 8 đến 128 ký tự",
	)
	if pwdErr != nil {
		return nil, pwdErr
	}

	newUser := usermodel.User{
		Role_id:            roleEntity.Id,
		User_name:          cleanName,
		Email:              email,
		Password_hash:      hashedPwd,
		Status:             usermodel.StatusActive,
		MustChangePassword: true,
	}
	if err := s.repo.CreateUser(ctx, &newUser); err != nil {
		lowerErr := strings.ToLower(err.Error())
		if errors.Is(err, gorm.ErrDuplicatedKey) || strings.Contains(lowerErr, "duplicate") || strings.Contains(lowerErr, "1062") {
			return nil, &ServiceError{StatusCode: http.StatusConflict, Message: "Email này đã tồn tại trong hệ thống"}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tạo tài khoản người dùng mới", Err: err}
	}

	createdDate := ""
	if !newUser.CreatedAt.IsZero() {
		createdDate = newUser.CreatedAt.Format("2006-01-02")
	}
	userItem := adminmodel.AdminUserItem{
		ID:                 newUser.Id,
		UserName:           newUser.User_name,
		Email:              newUser.Email,
		RoleID:             newUser.Role_id,
		RoleName:           roleEntity.Name,
		AvatarURL:          "",
		Status:             newUser.Status,
		MustChangePassword: true,
		CreatedAt:          createdDate,
	}

	shouldSendEmail := req.SendEmail == nil || *req.SendEmail
	smtpReady := configs.LoadMailerConfig().IsConfigured()

	resp := &adminmodel.CreateUserResponse{
		User:               userItem,
		Email:              newUser.Email,
		UserName:           newUser.User_name,
		RoleName:           roleEntity.Name,
		SMTPConfigured:     smtpReady,
		MustChangePassword: true,
	}

	if shouldSendEmail && smtpReady {
		if mailErr := configs.SendAccountProvisionedEmail(ctx, newUser.Email, newUser.User_name, roleEntity.Name, effectivePwd); mailErr == nil {
			resp.EmailSent = true
			resp.Message = fmt.Sprintf("Đã tạo tài khoản và gửi Email bàn giao thông tin đăng nhập tới %s!", newUser.Email)
			return resp, nil
		} else {
			resp.EmailError = mailErr.Error()
			resp.TemporaryPassword = effectivePwd
			resp.Message = "Đã tạo tài khoản trong hệ thống, nhưng chưa gửi được Email tự động — vui lòng sao chép phiếu bàn giao dự phòng bên dưới."
			return resp, nil
		}
	}

	resp.TemporaryPassword = effectivePwd
	if !smtpReady {
		resp.Message = "Đã tạo tài khoản thành công (hệ thống chưa bật SMTP để gửi mail tự động — vui lòng dùng phiếu bàn giao bên dưới)."
	} else {
		resp.Message = "Đã tạo tài khoản thành công (vui lòng bàn giao mật khẩu tạm thời bên dưới cho người dùng)."
	}
	return resp, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Admin cấp lại mật khẩu tạm thời + Bật bắt buộc đổi MK + Gửi Email tự động
// - Cách hoạt động :
//   1. Hỗ trợ tự sinh mật khẩu tạm ngẫu nhiên mạnh hoặc dùng mật khẩu Admin nhập.
//   2. Lưu password_hash kèm must_change_password = 1 (xóa OTP cũ nếu có).
//   3. Tự động gửi Email đính kèm mật khẩu tạm qua SMTP; chỉ trả mật khẩu tạm về
//      màn hình Admin làm phương án dự phòng nếu SMTP chưa bật hoặc gửi mail lỗi.
// - Lưu ý          : Chặn đặt lại mật khẩu của Admin khác (trừ chính mình nếu cần)
// --------------------------------------------------------------------------
func (s *service) ResetUserPassword(ctx context.Context, currentAdminID uint, targetUserID uint, req adminmodel.ResetUserPasswordRequest) (*adminmodel.ResetUserPasswordResponse, *ServiceError) {
	targetUser, targetRoleName, err := s.repo.FindUserWithRole(ctx, targetUserID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy tài khoản yêu cầu"}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Lỗi hệ thống", Err: err}
	}

	if strings.EqualFold(targetRoleName, "Admin") && targetUserID != currentAdminID {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Không thể đặt lại mật khẩu của Quản trị viên khác; vui lòng tự đổi tại Hồ sơ cá nhân",
		}
	}

	effectivePwd, hashedPwd, pwdErr := generateAndHashTemporaryPassword(
		req.NewPassword,
		req.AutoGenerate,
		"Mật khẩu cấp lại phải có từ 8 đến 128 ký tự",
	)
	if pwdErr != nil {
		return nil, pwdErr
	}

	updates := map[string]interface{}{
		"password_hash":        hashedPwd,
		"must_change_password": true,
		"reset_otp_hash":       nil,
		"reset_otp_expires_at": nil,
	}
	if err := s.repo.UpdateUserFields(ctx, targetUserID, updates); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể đặt lại mật khẩu tài khoản", Err: err}
	}

	shouldSendEmail := req.SendEmail == nil || *req.SendEmail
	smtpReady := configs.LoadMailerConfig().IsConfigured()

	resp := &adminmodel.ResetUserPasswordResponse{
		Email:              targetUser.Email,
		UserName:           targetUser.User_name,
		SMTPConfigured:     smtpReady,
		MustChangePassword: true,
	}

	if shouldSendEmail && smtpReady {
		if mailErr := configs.SendTemporaryPasswordEmail(ctx, targetUser.Email, targetUser.User_name, effectivePwd, true); mailErr == nil {
			resp.EmailSent = true
			resp.Message = fmt.Sprintf("Đã cấp lại mật khẩu tạm thời và tự động gửi email thông báo tới %s!", targetUser.Email)
			return resp, nil
		} else {
			resp.EmailError = mailErr.Error()
			resp.TemporaryPassword = effectivePwd
			resp.Message = "Đã cập nhật mật khẩu tạm trong hệ thống, nhưng chưa gửi được Email tự động — vui lòng sao chép phiếu bàn giao dự phòng bên dưới."
			return resp, nil
		}
	}

	resp.TemporaryPassword = effectivePwd
	if !smtpReady {
		resp.Message = "Đã cấp lại mật khẩu tạm thời (hệ thống chưa bật SMTP để gửi mail tự động — vui lòng dùng phiếu bàn giao bên dưới)."
	} else {
		resp.Message = "Đã cấp lại mật khẩu tạm thời thành công."
	}
	return resp, nil
}

// buildSlug tạo định danh ASCII gọn sạch cho key và section id của mẫu bài báo
func buildSlug(raw string, fallback string) string {
	var b strings.Builder
	prevDash := false
	for _, r := range strings.ToLower(strings.TrimSpace(raw)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			prevDash = false
		} else if unicode.IsSpace(r) || r == '-' || r == '_' {
			if !prevDash && b.Len() > 0 {
				b.WriteRune('-')
				prevDash = true
			}
		}
	}
	out := strings.Trim(b.String(), "-")
	if out == "" {
		return fallback
	}
	return out
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Kiểm tra và đóng gói cấu hình mẫu bài báo khoa học thành JSON hợp lệ
// - Cách hoạt động : Chuẩn hóa layout (single-column/two-column), citation_style (IEEE/APA),
//                    tagline và danh sách đề mục (sections) trước khi lưu vào template_config
// - Lưu ý          : Dùng chung cho CreateTemplate và UpdateTemplate để không lặp logic
// --------------------------------------------------------------------------
func buildTemplatePayload(req adminmodel.UpsertTemplateRequest) (cleanName string, cleanDesc string, configJSON string, svcErr *ServiceError) {
	cleanName = strings.Join(strings.Fields(strings.TrimSpace(req.TemplateName)), " ")
	if runeLen := len([]rune(cleanName)); runeLen < 2 || runeLen > 150 {
		return "", "", "", &ServiceError{StatusCode: http.StatusBadRequest, Message: "Tên mẫu bài báo phải từ 2 đến 150 ký tự"}
	}
	cleanDesc = strings.TrimSpace(req.Description)

	layout := "single-column"
	if strings.EqualFold(strings.TrimSpace(req.Layout), "two-column") {
		layout = "two-column"
	}

	citationStyle := "IEEE"
	if strings.EqualFold(strings.TrimSpace(req.CitationStyle), "APA") {
		citationStyle = "APA"
	}

	tagline := strings.TrimSpace(req.Tagline)
	if tagline == "" {
		tagline = fmt.Sprintf("%s • OpenResearch", cleanName)
	}

	type sectionCfg struct {
		ID          string `json:"id"`
		Title       string `json:"title"`
		Placeholder string `json:"placeholder"`
	}
	sections := make([]sectionCfg, 0, len(req.Sections))
	for idx, sec := range req.Sections {
		secTitle := strings.TrimSpace(sec.Title)
		if secTitle == "" {
			continue
		}
		secPlaceholder := strings.TrimSpace(sec.Placeholder)
		if secPlaceholder == "" {
			secPlaceholder = "Nhập nội dung nghiên cứu cho phần này..."
		}
		secID := buildSlug(sec.ID, "")
		if secID == "" {
			secID = fmt.Sprintf("sec-%d", idx+1)
		}
		sections = append(sections, sectionCfg{
			ID:          secID,
			Title:       secTitle,
			Placeholder: secPlaceholder,
		})
	}
	if len(sections) == 0 {
		return "", "", "", &ServiceError{StatusCode: http.StatusBadRequest, Message: "Mẫu bài báo phải có ít nhất 1 đề mục hợp lệ"}
	}

	cfg := struct {
		Key           string       `json:"key"`
		Layout        string       `json:"layout"`
		CitationStyle string       `json:"citation_style"`
		Tagline       string       `json:"tagline"`
		Sections      []sectionCfg `json:"sections"`
	}{
		Key:           buildSlug(cleanName, "custom-template"),
		Layout:        layout,
		CitationStyle: citationStyle,
		Tagline:       tagline,
		Sections:      sections,
	}
	encoded, _ := json.Marshal(cfg)
	return cleanName, cleanDesc, string(encoded), nil
}

func (s *service) ListTemplates(ctx context.Context) ([]adminmodel.AdminTemplateItem, *ServiceError) {
	_ = s.paperRepo.SeedDefaultsIfEmpty(ctx)
	items, err := s.repo.ListTemplates(ctx)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải danh sách mẫu bài báo", Err: err}
	}
	return items, nil
}

func (s *service) CreateTemplate(ctx context.Context, adminID uint, req adminmodel.UpsertTemplateRequest) (*adminmodel.AdminTemplateItem, *ServiceError) {
	name, desc, cfgJSON, svcErr := buildTemplatePayload(req)
	if svcErr != nil {
		return nil, svcErr
	}

	createdBy := adminID
	tpl := papermodel.Template{
		CreatedBy:      &createdBy,
		TemplateName:   name,
		Description:    desc,
		TemplateConfig: cfgJSON,
	}
	if err := s.repo.CreateTemplate(ctx, &tpl); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tạo mẫu bài báo mới", Err: err}
	}

	items, listErr := s.repo.ListTemplates(ctx)
	if listErr == nil {
		for _, item := range items {
			if item.ID == tpl.ID {
				return &item, nil
			}
		}
	}
	return &adminmodel.AdminTemplateItem{
		ID:             tpl.ID,
		CreatedBy:      tpl.CreatedBy,
		TemplateName:   tpl.TemplateName,
		Description:    tpl.Description,
		TemplateConfig: json.RawMessage(tpl.TemplateConfig),
	}, nil
}

func (s *service) UpdateTemplate(ctx context.Context, templateID uint, req adminmodel.UpsertTemplateRequest) (*adminmodel.AdminTemplateItem, *ServiceError) {
	if _, err := s.repo.FindTemplateByID(ctx, templateID); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy mẫu bài báo"}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Lỗi hệ thống", Err: err}
	}

	name, desc, cfgJSON, svcErr := buildTemplatePayload(req)
	if svcErr != nil {
		return nil, svcErr
	}

	if err := s.repo.UpdateTemplate(ctx, templateID, map[string]interface{}{
		"template_name":   name,
		"description":     desc,
		"template_config": cfgJSON,
	}); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể cập nhật mẫu bài báo", Err: err}
	}

	items, listErr := s.repo.ListTemplates(ctx)
	if listErr == nil {
		for _, item := range items {
			if item.ID == templateID {
				return &item, nil
			}
		}
	}
	return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể đọc lại mẫu sau khi cập nhật"}
}

func (s *service) DeleteTemplate(ctx context.Context, templateID uint) *ServiceError {
	if err := s.repo.DeleteTemplateSafe(ctx, templateID); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy mẫu bài báo cần xóa"}
		}
		return &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể xóa mẫu bài báo", Err: err}
	}
	return nil
}

func validateCategoryInput(req adminmodel.UpsertCategoryRequest) (cleanName string, cleanDesc string, cleanURL string, svcErr *ServiceError) {
	cleanName = strings.Join(strings.Fields(strings.TrimSpace(req.Name)), " ")
	if runeLen := len([]rune(cleanName)); runeLen < 2 || runeLen > 100 {
		return "", "", "", &ServiceError{StatusCode: http.StatusBadRequest, Message: "Tên lĩnh vực nghiên cứu phải từ 2 đến 100 ký tự"}
	}
	cleanDesc = strings.TrimSpace(req.Description)
	cleanURL = strings.TrimSpace(req.URL)
	if cleanURL != "" {
		lower := strings.ToLower(cleanURL)
		validPrefix := strings.HasPrefix(lower, "http://") ||
			strings.HasPrefix(lower, "https://") ||
			(strings.HasPrefix(lower, "/") && !strings.HasPrefix(lower, "//"))
		if !validPrefix || len(cleanURL) > 255 {
			return "", "", "", &ServiceError{
				StatusCode: http.StatusBadRequest,
				Message:    "Đường dẫn mô tả lĩnh vực phải bắt đầu bằng http://, https:// hoặc / và tối đa 255 ký tự",
			}
		}
	}
	return cleanName, cleanDesc, cleanURL, nil
}

func (s *service) ListCategories(ctx context.Context) ([]adminmodel.AdminCategoryItem, *ServiceError) {
	_ = s.catRepo.SeedDefaultsIfEmpty(ctx)
	items, err := s.repo.ListCategories(ctx)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải danh sách lĩnh vực", Err: err}
	}
	return items, nil
}

func (s *service) CreateCategory(ctx context.Context, req adminmodel.UpsertCategoryRequest) (*adminmodel.AdminCategoryItem, *ServiceError) {
	cleanName, cleanDesc, cleanURL, svcErr := validateCategoryInput(req)
	if svcErr != nil {
		return nil, svcErr
	}

	if _, err := s.repo.FindCategoryByNameExcludingID(ctx, cleanName, 0); err == nil {
		return nil, &ServiceError{StatusCode: http.StatusConflict, Message: "Tên lĩnh vực này đã tồn tại trong hệ thống"}
	}

	cat := categorymodel.Category{
		Name:        cleanName,
		Description: cleanDesc,
		URL:         cleanURL,
	}
	if err := s.repo.CreateCategory(ctx, &cat); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tạo lĩnh vực mới", Err: err}
	}
	return &adminmodel.AdminCategoryItem{
		ID:            cat.ID,
		Name:          cat.Name,
		Description:   cat.Description,
		URL:           cat.URL,
		ProjectsCount: 0,
	}, nil
}

func (s *service) UpdateCategory(ctx context.Context, categoryID uint, req adminmodel.UpsertCategoryRequest) (*adminmodel.AdminCategoryItem, *ServiceError) {
	if _, err := s.repo.FindCategoryByID(ctx, categoryID); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy lĩnh vực nghiên cứu"}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Lỗi hệ thống", Err: err}
	}

	cleanName, cleanDesc, cleanURL, svcErr := validateCategoryInput(req)
	if svcErr != nil {
		return nil, svcErr
	}

	if _, err := s.repo.FindCategoryByNameExcludingID(ctx, cleanName, categoryID); err == nil {
		return nil, &ServiceError{StatusCode: http.StatusConflict, Message: "Tên lĩnh vực này đã trùng với một lĩnh vực khác"}
	}

	if err := s.repo.UpdateCategory(ctx, categoryID, map[string]interface{}{
		"category_name": cleanName,
		"description":   cleanDesc,
		"url":           cleanURL,
	}); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể cập nhật lĩnh vực", Err: err}
	}

	items, listErr := s.repo.ListCategories(ctx)
	if listErr == nil {
		for _, item := range items {
			if item.ID == categoryID {
				return &item, nil
			}
		}
	}
	return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể đọc lại lĩnh vực sau khi cập nhật"}
}

func (s *service) DeleteCategory(ctx context.Context, categoryID uint) *ServiceError {
	if err := s.repo.DeleteCategorySafe(ctx, categoryID); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy lĩnh vực cần xóa"}
		}
		return &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể xóa lĩnh vực nghiên cứu", Err: err}
	}
	return nil
}
