package task

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	projectmodel "openresearch-backend/models/project"
	taskmodel "openresearch-backend/models/task"
	projectrepo "openresearch-backend/repo/project"
	taskrepo "openresearch-backend/repo/task"

	"gorm.io/gorm"
)

type ServiceError struct {
	StatusCode int
	Message    string
	Err        error
}

func (e *ServiceError) Error() string {
	if e.Err != nil {
		return e.Message + ": " + e.Err.Error()
	}
	return e.Message
}

type Service interface {
	ListTasks(ctx context.Context, userID uint, projectID uint, taskType string, workMode string, includeCancelled bool) (*taskmodel.TaskListResponse, *ServiceError)
	CreateTask(ctx context.Context, userID uint, projectID uint, req taskmodel.CreateTaskRequest) (*taskmodel.TaskResponse, *ServiceError)
	UpdateTask(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.UpdateTaskRequest) (*taskmodel.TaskResponse, *ServiceError)
	ClaimTask(ctx context.Context, userID uint, projectID uint, taskID uint) (*taskmodel.TaskResponse, *ServiceError)
	UpdateTaskStatus(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.UpdateTaskStatusRequest) (*taskmodel.TaskResponse, *ServiceError)
	AddTaskMedia(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.AddTaskMediaRequest) (*taskmodel.TaskResponse, *ServiceError)
	DeleteTaskMedia(ctx context.Context, userID uint, projectID uint, taskID uint, mediaID uint) (*taskmodel.TaskResponse, *ServiceError)
}

type service struct {
	taskRepo    taskrepo.Repository
	projectRepo projectrepo.Repository
}

func NewService(taskRepo taskrepo.Repository, projectRepo projectrepo.Repository) Service {
	return &service{
		taskRepo:    taskRepo,
		projectRepo: projectRepo,
	}
}

func (s *service) requireProjectMembership(ctx context.Context, projectID uint, userID uint) (*projectmodel.ProjectResponse, *ServiceError) {
	proj, err := s.projectRepo.FindByID(ctx, projectID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, &ServiceError{
				StatusCode: http.StatusNotFound,
				Message:    "Không tìm thấy dự án nghiên cứu",
			}
		}
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể kiểm tra thông tin dự án",
			Err:        err,
		}
	}

	isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, userID)
	if err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể xác minh quyền thành viên dự án",
			Err:        err,
		}
	}
	if !isMember {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Bạn không có quyền truy cập vào dự án nghiên cứu này",
		}
	}

	proj.IsOwner = proj.OwnerID == userID
	return proj, nil
}

func requireProjectActive(proj *projectmodel.ProjectResponse) *ServiceError {
	if !strings.EqualFold(strings.TrimSpace(proj.Status), projectmodel.StatusActive) {
		return &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Chỉ cho phép tạo và thao tác công việc khi dự án đang ở trạng thái Đang tiến hành (ACTIVE)",
		}
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Phân tích và kiểm tra hạn hoàn thành (due_date) hợp lệ
// - Cách hoạt động : Hỗ trợ YYYY-MM-DD hoặc RFC3339, chuẩn hóa về 23:59:59 cùng ngày
//                    theo múi giờ địa phương; cấm chọn ngày trong quá khứ nếu được yêu cầu
// - Lưu ý          : Tránh trường hợp chọn deadline hôm nay lại bị tính quá hạn ngay lập tức
// --------------------------------------------------------------------------
func parseDueDate(raw string, forbidPast bool) (time.Time, *ServiceError) {
	clean := strings.TrimSpace(raw)
	if clean == "" {
		return time.Time{}, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Hạn hoàn thành (deadline) là bắt buộc",
		}
	}

	var parsed time.Time
	var err error
	if len(clean) >= 10 && strings.Contains(clean, "T") {
		parsed, err = time.Parse(time.RFC3339, clean)
		if err != nil {
			parsed, err = time.ParseInLocation("2006-01-02", clean[:10], time.Local)
		}
	} else {
		parsed, err = time.ParseInLocation("2006-01-02", clean, time.Local)
	}
	if err != nil {
		return time.Time{}, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Định dạng hạn hoàn thành không hợp lệ (cần YYYY-MM-DD)",
		}
	}

	localParsed := parsed.In(time.Local)
	now := time.Now().In(time.Local)
	todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
	selectedStart := time.Date(localParsed.Year(), localParsed.Month(), localParsed.Day(), 0, 0, 0, 0, time.Local)

	if forbidPast && selectedStart.Before(todayStart) {
		return time.Time{}, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Hạn hoàn thành không được nhỏ hơn ngày hiện tại",
		}
	}

	// Lưu cuối ngày (23:59:59) để tính quá hạn sau khi kết thúc ngày deadline
	return time.Date(localParsed.Year(), localParsed.Month(), localParsed.Day(), 23, 59, 59, 0, time.Local), nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Kiểm tra chế độ Cá nhân/Nhóm, số lượng người tối đa và danh sách người nhận
// - Cách hoạt động : Chuẩn hóa max_assignees theo work_mode, loại bỏ ID trùng lặp và xác
//                    minh toàn bộ assignee_ids đều là thành viên ACTIVE của dự án
// - Lưu ý          : INDIVIDUAL cố định max_assignees = 1; GROUP yêu cầu >= 2
// --------------------------------------------------------------------------
func (s *service) validateWorkModeAndAssignees(ctx context.Context, projectID uint, workMode string, requestedMax uint, rawAssignees []uint) (uint, []uint, *ServiceError) {
	mode := strings.ToUpper(strings.TrimSpace(workMode))
	var maxAssignees uint

	switch mode {
	case taskmodel.WorkModeIndividual:
		if requestedMax > 1 {
			return 0, nil, &ServiceError{
				StatusCode: http.StatusBadRequest,
				Message:    "Công việc cá nhân chỉ cho phép tối đa 1 người phụ trách",
			}
		}
		maxAssignees = 1
	case taskmodel.WorkModeGroup:
		if requestedMax < 2 || requestedMax > 50 {
			return 0, nil, &ServiceError{
				StatusCode: http.StatusBadRequest,
				Message:    "Công việc theo nhóm phải yêu cầu từ 2 đến 50 thành viên",
			}
		}
		maxAssignees = requestedMax
	default:
		return 0, nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Chế độ thực hiện công việc không hợp lệ",
		}
	}

	seen := make(map[uint]bool, len(rawAssignees))
	cleanIDs := make([]uint, 0, len(rawAssignees))
	for _, uid := range rawAssignees {
		if uid == 0 || seen[uid] {
			continue
		}
		seen[uid] = true
		cleanIDs = append(cleanIDs, uid)
	}

	if uint(len(cleanIDs)) > maxAssignees {
		return 0, nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Số thành viên được chỉ định vượt quá giới hạn của công việc",
		}
	}

	for _, uid := range cleanIDs {
		isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, uid)
		if err != nil {
			return 0, nil, &ServiceError{
				StatusCode: http.StatusInternalServerError,
				Message:    "Không thể kiểm tra thành viên được phân công",
				Err:        err,
			}
		}
		if !isMember {
			return 0, nil, &ServiceError{
				StatusCode: http.StatusBadRequest,
				Message:    "Chỉ có thể giao việc cho thành viên đang hoạt động trong dự án",
			}
		}
	}

	return maxAssignees, cleanIDs, nil
}

func (s *service) ListTasks(ctx context.Context, userID uint, projectID uint, taskType string, workMode string, includeCancelled bool) (*taskmodel.TaskListResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}

	tasks, err := s.taskRepo.ListByProject(ctx, projectID, userID, taskType, workMode, includeCancelled)
	if err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể tải danh sách công việc của dự án",
			Err:        err,
		}
	}

	// Khóa cờ can_claim nếu dự án không ở trạng thái ACTIVE
	isProjectActive := strings.EqualFold(strings.TrimSpace(proj.Status), projectmodel.StatusActive)
	if !isProjectActive {
		for i := range tasks {
			tasks[i].CanClaim = false
		}
	}

	totalValid, doneCount, overdueCount, cancelledCount, progress, err := s.taskRepo.CountProjectProgress(ctx, projectID)
	if err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể tính toán tiến độ công việc của dự án",
			Err:        err,
		}
	}

	return &taskmodel.TaskListResponse{
		Tasks:          tasks,
		TotalTasks:     totalValid,
		DoneTasks:      doneCount,
		OverdueTasks:   overdueCount,
		CancelledTasks: cancelledCount,
		Progress:       progress,
	}, nil
}

func (s *service) CreateTask(ctx context.Context, userID uint, projectID uint, req taskmodel.CreateTaskRequest) (*taskmodel.TaskResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if !proj.IsOwner {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Chỉ Chủ nhiệm đề tài mới có quyền tạo công việc mới",
		}
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	title := strings.TrimSpace(req.Title)
	if len(title) < 3 || len(title) > 255 {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Tiêu đề công việc phải từ 3 đến 255 ký tự",
		}
	}

	dueDate, svcErr := parseDueDate(req.DueDate, true)
	if svcErr != nil {
		return nil, svcErr
	}

	workMode := strings.ToUpper(strings.TrimSpace(req.WorkMode))
	maxAssignees, assigneeIDs, svcErr := s.validateWorkModeAndAssignees(ctx, projectID, workMode, req.MaxAssignees, req.AssigneeIDs)
	if svcErr != nil {
		return nil, svcErr
	}

	now := time.Now()
	newTask := &taskmodel.Task{
		ProjectID:    projectID,
		CreatedBy:    userID,
		Title:        title,
		Description:  strings.TrimSpace(req.Description),
		TaskType:     strings.ToUpper(strings.TrimSpace(req.TaskType)),
		WorkMode:     workMode,
		MaxAssignees: maxAssignees,
		Status:       taskmodel.StatusTodo,
		DueDate:      &dueDate,
		CreatedAt:    now,
		UpdatedAt:    now,
	}

	if err := s.taskRepo.Create(ctx, newTask, assigneeIDs); err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể tạo công việc mới",
			Err:        err,
		}
	}

	created, err := s.taskRepo.FindByID(ctx, projectID, newTask.ID, userID)
	if err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Đã tạo công việc nhưng không thể tải lại chi tiết",
			Err:        err,
		}
	}
	return created, nil
}

func (s *service) UpdateTask(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.UpdateTaskRequest) (*taskmodel.TaskResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if !proj.IsOwner {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Chỉ Chủ nhiệm đề tài mới có quyền chỉnh sửa thuộc tính công việc",
		}
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	existing, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		if errors.Is(err, taskrepo.ErrTaskNotFound) {
			return nil, &ServiceError{
				StatusCode: http.StatusNotFound,
				Message:    "Không tìm thấy công việc cần cập nhật",
			}
		}
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể tải thông tin công việc",
			Err:        err,
		}
	}

	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã kết toán hoặc đã hủy, hãy mở lại trước khi chỉnh sửa",
		}
	}

	updates := make(map[string]interface{})
	if strings.TrimSpace(req.Title) != "" {
		title := strings.TrimSpace(req.Title)
		if len(title) < 3 || len(title) > 255 {
			return nil, &ServiceError{
				StatusCode: http.StatusBadRequest,
				Message:    "Tiêu đề công việc phải từ 3 đến 255 ký tự",
			}
		}
		updates["title"] = title
	}
	if req.Description != nil {
		updates["description"] = strings.TrimSpace(*req.Description)
	}
	if req.TaskType != "" {
		updates["task_type"] = strings.ToUpper(strings.TrimSpace(req.TaskType))
	}

	// Chỉ kiểm tra >= ngày hiện tại nếu người dùng thay đổi deadline sang ngày khác
	if strings.TrimSpace(req.DueDate) != "" {
		cleanInputDate := strings.TrimSpace(req.DueDate)
		if len(cleanInputDate) >= 10 {
			cleanInputDate = cleanInputDate[:10]
		}
		if cleanInputDate != existing.DueDate {
			parsedDue, dueErr := parseDueDate(req.DueDate, true)
			if dueErr != nil {
				return nil, dueErr
			}
			updates["due_date"] = parsedDue
		}
	}

	nextMode := existing.WorkMode
	if req.WorkMode != "" {
		nextMode = strings.ToUpper(strings.TrimSpace(req.WorkMode))
	}
	nextMax := existing.MaxAssignees
	if req.MaxAssignees != nil {
		nextMax = *req.MaxAssignees
	} else if nextMode == taskmodel.WorkModeIndividual {
		nextMax = 1
	}

	currentAssigneeIDs := make([]uint, 0, len(existing.Assignees))
	for _, a := range existing.Assignees {
		currentAssigneeIDs = append(currentAssigneeIDs, a.UserID)
	}
	targetAssignees := currentAssigneeIDs
	if req.AssigneeIDs != nil {
		targetAssignees = *req.AssigneeIDs
	}

	validatedMax, validatedIDs, modeErr := s.validateWorkModeAndAssignees(ctx, projectID, nextMode, nextMax, targetAssignees)
	if modeErr != nil {
		return nil, modeErr
	}
	updates["work_mode"] = nextMode
	updates["max_assignees"] = validatedMax

	var assigneesToSync *[]uint
	if req.AssigneeIDs != nil {
		assigneesToSync = &validatedIDs
	}

	if err := s.taskRepo.UpdateTaskAndAssignees(ctx, taskID, updates, assigneesToSync); err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể cập nhật thông tin công việc",
			Err:        err,
		}
	}

	updated, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Đã cập nhật nhưng không thể tải lại chi tiết công việc",
			Err:        err,
		}
	}
	return updated, nil
}

func (s *service) ClaimTask(ctx context.Context, userID uint, projectID uint, taskID uint) (*taskmodel.TaskResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	if err := s.taskRepo.ClaimTask(ctx, projectID, taskID, userID); err != nil {
		switch {
		case errors.Is(err, taskrepo.ErrTaskNotFound):
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		case errors.Is(err, taskrepo.ErrAlreadyAssigned), errors.Is(err, taskrepo.ErrTaskFull), errors.Is(err, taskrepo.ErrTaskNotClaimable):
			return nil, &ServiceError{StatusCode: http.StatusConflict, Message: err.Error()}
		default:
			return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể nhận công việc", Err: err}
		}
	}

	updated, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Đã nhận việc nhưng không thể tải lại thông tin công việc",
			Err:        err,
		}
	}
	return updated, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Kiểm soát chặt chẽ ma trận chuyển trạng thái công việc trên Kanban
// - Cách hoạt động : Xác thực dự án ACTIVE, khóa chỉnh sửa task đã DONE/CANCELLED (trừ Owner
//                    mở lại), giới hạn quyền nghiệm thu/sửa/hủy/kết toán nhanh cho Owner
// - Lưu ý          : Thành viên chỉ được TODO -> IN_PROGRESS và IN_PROGRESS -> REVIEW trên task của mình
// --------------------------------------------------------------------------
func (s *service) UpdateTaskStatus(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.UpdateTaskStatusRequest) (*taskmodel.TaskResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	existing, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		if errors.Is(err, taskrepo.ErrTaskNotFound) {
			return nil, &ServiceError{
				StatusCode: http.StatusNotFound,
				Message:    "Không tìm thấy công việc cần chuyển trạng thái",
			}
		}
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể tải thông tin công việc",
			Err:        err,
		}
	}

	cur := existing.Status
	next := strings.ToUpper(strings.TrimSpace(req.Status))
	if cur == next {
		return existing, nil
	}

	isOwner := proj.IsOwner
	isAssignee := existing.IsAssignee

	// 1. Task đã kết toán (DONE) hoặc đã hủy (CANCELLED): bị đóng băng, chỉ Owner được mở lại
	if cur == taskmodel.StatusDone || cur == taskmodel.StatusCancelled {
		if !isOwner {
			return nil, &ServiceError{
				StatusCode: http.StatusForbidden,
				Message:    "Công việc đã kết toán hoặc đã hủy, chỉ Chủ nhiệm đề tài mới có quyền mở lại",
			}
		}
		if next != taskmodel.StatusTodo && next != taskmodel.StatusInProgress {
			return nil, &ServiceError{
				StatusCode: http.StatusBadRequest,
				Message:    "Chỉ có thể mở lại công việc về trạng thái Chờ thực hiện hoặc Đang thực hiện",
			}
		}
	} else {
		switch next {
		case taskmodel.StatusCancelled:
			if !isOwner {
				return nil, &ServiceError{
					StatusCode: http.StatusForbidden,
					Message:    "Chỉ Chủ nhiệm đề tài mới có quyền hủy công việc",
				}
			}
		case taskmodel.StatusDone:
			// Nghiệm thu từ REVIEW hoặc kết toán nhanh chỉ dành cho Chủ nhiệm đề tài
			if !isOwner {
				return nil, &ServiceError{
					StatusCode: http.StatusForbidden,
					Message:    "Chỉ Chủ nhiệm đề tài mới có quyền duyệt hoàn thành công việc",
				}
			}
		case taskmodel.StatusInProgress:
			if cur == taskmodel.StatusTodo {
				if !isOwner && !isAssignee {
					return nil, &ServiceError{
						StatusCode: http.StatusForbidden,
						Message:    "Chỉ thành viên phụ trách công việc hoặc Chủ nhiệm đề tài mới được bắt đầu thực hiện",
					}
				}
			} else if cur == taskmodel.StatusReview {
				if !isOwner {
					return nil, &ServiceError{
						StatusCode: http.StatusForbidden,
						Message:    "Chỉ Chủ nhiệm đề tài mới có quyền yêu cầu chỉnh sửa công việc đang chờ nghiệm thu",
					}
				}
			} else {
				return nil, &ServiceError{
					StatusCode: http.StatusBadRequest,
					Message:    "Chuyển trạng thái công việc không hợp lệ",
				}
			}
		case taskmodel.StatusReview:
			if cur != taskmodel.StatusInProgress {
				return nil, &ServiceError{
					StatusCode: http.StatusBadRequest,
					Message:    "Chỉ có thể nộp nghiệm thu từ trạng thái Đang thực hiện",
				}
			}
			if !isOwner && !isAssignee {
				return nil, &ServiceError{
					StatusCode: http.StatusForbidden,
					Message:    "Chỉ thành viên phụ trách công việc hoặc Chủ nhiệm đề tài mới được nộp nghiệm thu",
				}
			}
		default:
			return nil, &ServiceError{
				StatusCode: http.StatusBadRequest,
				Message:    "Chuyển trạng thái công việc không hợp lệ",
			}
		}
	}

	if err := s.taskRepo.UpdateStatus(ctx, taskID, next); err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể cập nhật trạng thái công việc",
			Err:        err,
		}
	}

	updated, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Đã đổi trạng thái nhưng không thể tải lại công việc",
			Err:        err,
		}
	}
	return updated, nil
}

func (s *service) AddTaskMedia(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.AddTaskMediaRequest) (*taskmodel.TaskResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	existing, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		if errors.Is(err, taskrepo.ErrTaskNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy công việc"}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải thông tin công việc", Err: err}
	}

	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã đóng băng, không thể đính kèm thêm tài liệu minh chứng",
		}
	}

	if !proj.IsOwner && !existing.IsAssignee {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Chỉ thành viên phụ trách công việc hoặc Chủ nhiệm đề tài mới được đính kèm minh chứng",
		}
	}

	fileURL := strings.TrimSpace(req.FileURL)
	lowerURL := strings.ToLower(fileURL)
	if !strings.HasPrefix(lowerURL, "http://") && !strings.HasPrefix(lowerURL, "https://") && !strings.HasPrefix(lowerURL, "/") {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Đường dẫn minh chứng phải bắt đầu bằng http://, https:// hoặc /",
		}
	}

	mediaType := strings.TrimSpace(req.MediaType)
	if mediaType == "" {
		mediaType = "LINK"
	}

	media := &taskmodel.TaskMedia{
		TaskID:    taskID,
		FileName:  strings.TrimSpace(req.FileName),
		FileURL:   fileURL,
		MediaType: mediaType,
		CreatedAt: time.Now(),
	}
	if err := s.taskRepo.AddMedia(ctx, media); err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể lưu tài liệu đính kèm",
			Err:        err,
		}
	}

	updated, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải lại chi tiết công việc", Err: err}
	}
	return updated, nil
}

func (s *service) DeleteTaskMedia(ctx context.Context, userID uint, projectID uint, taskID uint, mediaID uint) (*taskmodel.TaskResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	existing, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		if errors.Is(err, taskrepo.ErrTaskNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy công việc"}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải thông tin công việc", Err: err}
	}

	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã đóng băng, không thể xóa tài liệu minh chứng",
		}
	}

	if !proj.IsOwner && !existing.IsAssignee {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Chỉ thành viên phụ trách công việc hoặc Chủ nhiệm đề tài mới được xóa minh chứng",
		}
	}

	if err := s.taskRepo.DeleteMedia(ctx, taskID, mediaID); err != nil {
		if errors.Is(err, taskrepo.ErrMediaNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể xóa tài liệu đính kèm", Err: err}
	}

	updated, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải lại chi tiết công việc", Err: err}
	}
	return updated, nil
}
