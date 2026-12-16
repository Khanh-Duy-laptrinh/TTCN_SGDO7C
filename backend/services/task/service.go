package task

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"openresearch-backend/configs"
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
	ListTasks(ctx context.Context, userID uint, projectID uint, taskType string, priority string, includeCancelled bool) (*taskmodel.TaskListResponse, *ServiceError)
	CreateTask(ctx context.Context, userID uint, projectID uint, req taskmodel.CreateTaskRequest) (*taskmodel.TaskResponse, *ServiceError)
	UpdateTask(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.UpdateTaskRequest) (*taskmodel.TaskResponse, *ServiceError)
	UpdateTaskStatus(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.UpdateTaskStatusRequest) (*taskmodel.TaskResponse, *ServiceError)
	AddTaskMedia(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.AddTaskMediaRequest) (*taskmodel.TaskResponse, *ServiceError)
	DeleteTaskMedia(ctx context.Context, userID uint, projectID uint, taskID uint, mediaID uint) (*taskmodel.TaskResponse, *ServiceError)
	AddSubtask(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.CreateSubtaskRequest) (*taskmodel.TaskResponse, *ServiceError)
	ToggleSubtask(ctx context.Context, userID uint, projectID uint, taskID uint, subtaskID uint) (*taskmodel.TaskResponse, *ServiceError)
	DeleteSubtask(ctx context.Context, userID uint, projectID uint, taskID uint, subtaskID uint) (*taskmodel.TaskResponse, *ServiceError)
	ListComments(ctx context.Context, userID uint, projectID uint, taskID uint) ([]taskmodel.TaskCommentResponse, *ServiceError)
	AddComment(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.CreateCommentRequest) ([]taskmodel.TaskCommentResponse, *ServiceError)
	DeleteComment(ctx context.Context, userID uint, projectID uint, taskID uint, commentID uint) ([]taskmodel.TaskCommentResponse, *ServiceError)
	SendProjectDeadlineReminders(ctx context.Context, userID uint, projectID uint) (int, int, *ServiceError)
	StartBackgroundDeadlineReminderWorker()
}

type service struct {
	taskRepo        taskrepo.Repository
	projectRepo     projectrepo.Repository
	reminderMu      sync.Mutex
	sentReminderLog map[string]string
}

func NewService(taskRepo taskrepo.Repository, projectRepo projectrepo.Repository) Service {
	return &service{
		taskRepo:        taskRepo,
		projectRepo:     projectRepo,
		sentReminderLog: make(map[string]string),
	}
}

func (s *service) requireProjectMembership(ctx context.Context, projectID uint, userID uint) (*projectmodel.ProjectResponse, *ServiceError) {
	proj, err := s.projectRepo.FindByIDForUser(ctx, projectID, userID)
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

	return proj, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Kiểm tra quyền cô lập tầm nhìn trên từng công việc cụ thể
// - Cách hoạt động : Xác thực người gọi thuộc dự án, tìm task và chỉ cho phép nếu
//                    người gọi là Owner hoặc đang có tên trong task_member
// - Lưu ý          : Chặn hoàn toàn Member xem trộm/sửa task không giao cho mình
// --------------------------------------------------------------------------
func (s *service) requireTaskAccess(ctx context.Context, projectID uint, taskID uint, userID uint) (*projectmodel.ProjectResponse, *taskmodel.TaskResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, nil, svcErr
	}

	existing, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		if errors.Is(err, taskrepo.ErrTaskNotFound) {
			return nil, nil, &ServiceError{
				StatusCode: http.StatusNotFound,
				Message:    "Không tìm thấy công việc trong dự án",
			}
		}
		return nil, nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể tải thông tin công việc",
			Err:        err,
		}
	}

	if !proj.IsOwner && !existing.IsAssignee {
		return nil, nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Bạn chỉ có quyền xem và thao tác trên các công việc được phân công cho mình",
		}
	}

	return proj, existing, nil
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
// [CƠ CHẾ]: Xác thực danh sách người được giao việc và tự động suy ra chế độ Cá nhân/Nhóm
// - Cách hoạt động : Bắt buộc Owner chọn ít nhất 1 thành viên ACTIVE trong dự án;
//                    1 người -> INDIVIDUAL (1), >= 2 người -> GROUP (N)
// - Lưu ý          : Khớp tuyệt đối với ràng buộc chk_task_work_mode và chk_task_max_assignees
// --------------------------------------------------------------------------
func (s *service) validateAndDeriveAssignees(ctx context.Context, projectID uint, rawAssignees []uint) (string, uint, []uint, *ServiceError) {
	seen := make(map[uint]bool, len(rawAssignees))
	cleanIDs := make([]uint, 0, len(rawAssignees))
	for _, uid := range rawAssignees {
		if uid == 0 || seen[uid] {
			continue
		}
		seen[uid] = true
		cleanIDs = append(cleanIDs, uid)
	}

	if len(cleanIDs) == 0 {
		return "", 0, nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Vui lòng chỉ định ít nhất 1 thành viên phụ trách công việc",
		}
	}
	if len(cleanIDs) > 50 {
		return "", 0, nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Số thành viên được chỉ định vượt quá giới hạn cho phép",
		}
	}

	for _, uid := range cleanIDs {
		isMember, err := s.projectRepo.CheckUserMembership(ctx, projectID, uid)
		if err != nil {
			return "", 0, nil, &ServiceError{
				StatusCode: http.StatusInternalServerError,
				Message:    "Không thể kiểm tra thành viên được phân công",
				Err:        err,
			}
		}
		if !isMember {
			return "", 0, nil, &ServiceError{
				StatusCode: http.StatusBadRequest,
				Message:    "Chỉ có thể giao việc cho thành viên đang hoạt động trong dự án",
			}
		}
	}

	if len(cleanIDs) == 1 {
		return taskmodel.WorkModeIndividual, 1, cleanIDs, nil
	}
	return taskmodel.WorkModeGroup, uint(len(cleanIDs)), cleanIDs, nil
}

func normalizePriority(raw string) string {
	upper := strings.ToUpper(strings.TrimSpace(raw))
	switch upper {
	case taskmodel.PriorityLow, taskmodel.PriorityMedium, taskmodel.PriorityHigh, taskmodel.PriorityUrgent:
		return upper
	default:
		return taskmodel.PriorityMedium
	}
}

func cleanSubtaskTitles(raw []string) []string {
	result := make([]string, 0, len(raw))
	for _, item := range raw {
		clean := strings.TrimSpace(item)
		if clean == "" {
			continue
		}
		// Cắt theo số ký tự Unicode (rune) để không làm gãy dấu tiếng Việt giữa byte UTF-8
		if runes := []rune(clean); len(runes) > 255 {
			clean = string(runes[:255])
		}
		result = append(result, clean)
	}
	return result
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Liệt kê công việc Kanban theo Cô lập tầm nhìn & Tính tiến độ tổng dự án
// - Cách hoạt động :
//   1. Truyền proj.IsOwner xuống ListByProject: Chủ nhiệm (CN/ĐCN) thấy 100% task,
//      Member thường chỉ nhìn thấy các task có tên mình trong bảng task_member.
//   2. CountProjectProgress vẫn tính phần trăm tiến độ chung toàn dự án:
//      floor(số DONE / tổng số task hợp lệ không tính CANCELLED * 100).
// - Lưu ý          : Chặn lọc chéo ngay ở SQL nên Member không thể xem lén việc người khác
// --------------------------------------------------------------------------
func (s *service) ListTasks(ctx context.Context, userID uint, projectID uint, taskType string, priority string, includeCancelled bool) (*taskmodel.TaskListResponse, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}

	tasks, err := s.taskRepo.ListByProject(ctx, projectID, userID, proj.IsOwner, taskType, priority, includeCancelled)
	if err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể tải danh sách công việc của dự án",
			Err:        err,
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
			Message:    "Chỉ Chủ nhiệm đề tài mới có quyền tạo và giao công việc mới",
		}
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	title := strings.TrimSpace(req.Title)
	if runeLen := len([]rune(title)); runeLen < 3 || runeLen > 255 {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Tiêu đề công việc phải từ 3 đến 255 ký tự",
		}
	}

	dueDate, svcErr := parseDueDate(req.DueDate, true)
	if svcErr != nil {
		return nil, svcErr
	}

	workMode, maxAssignees, assigneeIDs, svcErr := s.validateAndDeriveAssignees(ctx, projectID, req.AssigneeIDs)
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
		Priority:     normalizePriority(req.Priority),
		Status:       taskmodel.StatusTodo,
		DueDate:      &dueDate,
		CreatedAt:    now,
		UpdatedAt:    now,
	}

	subtasks := cleanSubtaskTitles(req.Subtasks)
	initialLog := &taskmodel.TaskComment{
		UserID:      userID,
		CommentType: taskmodel.CommentTypeSystem,
		Content:     fmt.Sprintf("Đã tạo công việc và phân công cho %d thành viên.", len(assigneeIDs)),
		CreatedAt:   now,
	}

	if err := s.taskRepo.Create(ctx, newTask, assigneeIDs, subtasks, initialLog); err != nil {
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

	// Gửi Email thông báo công việc mới cho thành viên được giao bằng 1 phiên SMTP duy nhất (best-effort ở nền)
	if configs.LoadMailerConfig().IsConfigured() && len(created.Assignees) > 0 {
		var batch []configs.EmailMessage
		for _, a := range created.Assignees {
			toEmail := strings.TrimSpace(a.Email)
			if toEmail == "" {
				continue
			}
			batch = append(batch, configs.BuildTaskAssignedEmail(
				toEmail,
				a.UserName,
				proj.Code,
				proj.Name,
				created.Title,
				created.DueDate,
				created.PriorityLabel,
				"Chủ nhiệm đề tài",
			))
		}
		if len(batch) > 0 {
			taskID := created.ID
			go func() {
				sendCtx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
				defer cancel()
				errs := configs.SendBatchEmails(sendCtx, batch)
				for idx, mailErr := range errs {
					if mailErr != nil {
						log.Printf("[Mail] Lỗi gửi email giao việc task=%d tới %s: %v", taskID, batch[idx].To, mailErr)
					}
				}
			}()
		}
	}

	return created, nil
}

func (s *service) UpdateTask(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.UpdateTaskRequest) (*taskmodel.TaskResponse, *ServiceError) {
	proj, existing, svcErr := s.requireTaskAccess(ctx, projectID, taskID, userID)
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

	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã kết toán hoặc đã hủy, hãy mở lại trước khi chỉnh sửa",
		}
	}

	updates := make(map[string]interface{})
	if strings.TrimSpace(req.Title) != "" {
		title := strings.TrimSpace(req.Title)
		if runeLen := len([]rune(title)); runeLen < 3 || runeLen > 255 {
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
	if req.Priority != "" {
		updates["priority"] = normalizePriority(req.Priority)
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

	var assigneesToSync *[]uint
	if req.AssigneeIDs != nil {
		workMode, maxAssignees, validatedIDs, modeErr := s.validateAndDeriveAssignees(ctx, projectID, *req.AssigneeIDs)
		if modeErr != nil {
			return nil, modeErr
		}
		updates["work_mode"] = workMode
		updates["max_assignees"] = maxAssignees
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

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Kiểm soát ma trận kéo-thả Kanban 4 cột, ràng buộc Subtask và tự động ghi log
// - Cách hoạt động :
//   1. Member (Assignee): Kéo 2 chiều TODO <-> IN_PROGRESS <-> REVIEW; chặn REVIEW nếu
//      còn subtask chưa xong; cấm tuyệt đối vào/ra cột DONE.
//   2. Owner: Kéo tự do 4 cột; kéo sang DONE tự động tích 100% subtask; kéo trả từ
//      REVIEW về IN_PROGRESS có thể đính kèm revision_note (REVISION_REQUEST).
// - Lưu ý          : Tự động lưu nhật ký SYSTEM vào task_comment
// --------------------------------------------------------------------------
func (s *service) UpdateTaskStatus(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.UpdateTaskStatusRequest) (*taskmodel.TaskResponse, *ServiceError) {
	proj, existing, svcErr := s.requireTaskAccess(ctx, projectID, taskID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	cur := existing.Status
	next := strings.ToUpper(strings.TrimSpace(req.Status))
	if cur == next {
		return existing, nil
	}

	isOwner := proj.IsOwner
	autoCompleteSubtasks := false
	var comments []taskmodel.TaskComment

	// 1. Task đã kết toán (DONE) hoặc đã hủy (CANCELLED): đóng băng, chỉ Owner được mở lại
	if cur == taskmodel.StatusDone || cur == taskmodel.StatusCancelled {
		if !isOwner {
			return nil, &ServiceError{
				StatusCode: http.StatusForbidden,
				Message:    "Công việc đã kết toán hoặc đã hủy, chỉ Chủ nhiệm đề tài mới có quyền mở lại",
			}
		}
		if next == taskmodel.StatusCancelled || next == taskmodel.StatusDone {
			return nil, &ServiceError{
				StatusCode: http.StatusBadRequest,
				Message:    "Trạng thái mở lại công việc không hợp lệ",
			}
		}
		comments = append(comments, taskmodel.TaskComment{
			UserID:      userID,
			CommentType: taskmodel.CommentTypeSystem,
			Content:     fmt.Sprintf("Đã mở lại công việc từ %s sang %s.", statusVietnamese(cur), statusVietnamese(next)),
		})
	} else {
		switch next {
		case taskmodel.StatusCancelled:
			if !isOwner {
				return nil, &ServiceError{
					StatusCode: http.StatusForbidden,
					Message:    "Chỉ Chủ nhiệm đề tài mới có quyền hủy công việc",
				}
			}
			comments = append(comments, taskmodel.TaskComment{
				UserID:      userID,
				CommentType: taskmodel.CommentTypeSystem,
				Content:     "Đã hủy công việc.",
			})

		case taskmodel.StatusDone:
			if !isOwner {
				return nil, &ServiceError{
					StatusCode: http.StatusForbidden,
					Message:    "Chỉ Chủ nhiệm đề tài mới có quyền kéo công việc sang cột Đã hoàn thành",
				}
			}
			autoCompleteSubtasks = true
			comments = append(comments, taskmodel.TaskComment{
				UserID:      userID,
				CommentType: taskmodel.CommentTypeSystem,
				Content:     "Đã nghiệm thu và kết toán hoàn thành công việc (100%).",
			})

		case taskmodel.StatusReview:
			// Khi Member kéo sang REVIEW mà vẫn còn công việc nhỏ chưa tích xong -> chặn thẳng
			if !isOwner && existing.SubtasksCount > 0 && existing.CompletedSubtasksCount < existing.SubtasksCount {
				return nil, &ServiceError{
					StatusCode: http.StatusBadRequest,
					Message: fmt.Sprintf(
						"Chưa hoàn thành toàn bộ công việc nhỏ (%d/%d), không thể chuyển sang Chờ nghiệm thu",
						existing.CompletedSubtasksCount,
						existing.SubtasksCount,
					),
				}
			}
			comments = append(comments, taskmodel.TaskComment{
				UserID:      userID,
				CommentType: taskmodel.CommentTypeSystem,
				Content:     "Đã chuyển công việc sang Chờ nghiệm thu.",
			})

		case taskmodel.StatusInProgress:
			if cur == taskmodel.StatusReview {
				note := strings.TrimSpace(req.RevisionNote)
				if isOwner && note != "" {
					comments = append(comments, taskmodel.TaskComment{
						UserID:      userID,
						CommentType: taskmodel.CommentTypeRevisionRequest,
						Content:     note,
					})
				} else if isOwner {
					comments = append(comments, taskmodel.TaskComment{
						UserID:      userID,
						CommentType: taskmodel.CommentTypeSystem,
						Content:     "Chủ nhiệm đã trả công việc về Đang thực hiện để chỉnh sửa.",
					})
				} else {
					comments = append(comments, taskmodel.TaskComment{
						UserID:      userID,
						CommentType: taskmodel.CommentTypeSystem,
						Content:     "Đã rút công việc từ Chờ nghiệm thu về Đang thực hiện.",
					})
				}
			} else if cur == taskmodel.StatusTodo {
				comments = append(comments, taskmodel.TaskComment{
					UserID:      userID,
					CommentType: taskmodel.CommentTypeSystem,
					Content:     "Đã bắt đầu thực hiện công việc.",
				})
			}

		case taskmodel.StatusTodo:
			comments = append(comments, taskmodel.TaskComment{
				UserID:      userID,
				CommentType: taskmodel.CommentTypeSystem,
				Content:     "Đã đưa công việc về trạng thái Chờ thực hiện.",
			})

		default:
			return nil, &ServiceError{
				StatusCode: http.StatusBadRequest,
				Message:    "Chuyển trạng thái công việc không hợp lệ",
			}
		}
	}

	if err := s.taskRepo.UpdateStatusWithEffects(ctx, taskID, next, autoCompleteSubtasks, userID, comments); err != nil {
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

func statusVietnamese(status string) string {
	switch status {
	case taskmodel.StatusInProgress:
		return "Đang thực hiện"
	case taskmodel.StatusReview:
		return "Chờ nghiệm thu"
	case taskmodel.StatusDone:
		return "Đã hoàn thành"
	case taskmodel.StatusCancelled:
		return "Đã hủy"
	default:
		return "Chờ thực hiện"
	}
}

func (s *service) AddTaskMedia(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.AddTaskMediaRequest) (*taskmodel.TaskResponse, *ServiceError) {
	proj, existing, svcErr := s.requireTaskAccess(ctx, projectID, taskID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã đóng băng, không thể đính kèm thêm tài liệu minh chứng",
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
	fileName := strings.TrimSpace(req.FileName)

	media := &taskmodel.TaskMedia{
		TaskID:    taskID,
		FileName:  fileName,
		FileURL:   fileURL,
		MediaType: mediaType,
		CreatedAt: time.Now(),
	}
	logComment := &taskmodel.TaskComment{
		UserID:      userID,
		CommentType: taskmodel.CommentTypeSystem,
		Content:     fmt.Sprintf("Đã đính kèm minh chứng \"%s\".", fileName),
	}

	if err := s.taskRepo.AddMedia(ctx, media, logComment); err != nil {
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
	proj, existing, svcErr := s.requireTaskAccess(ctx, projectID, taskID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}

	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã đóng băng, không thể xóa tài liệu minh chứng",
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

func (s *service) AddSubtask(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.CreateSubtaskRequest) (*taskmodel.TaskResponse, *ServiceError) {
	proj, existing, svcErr := s.requireTaskAccess(ctx, projectID, taskID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if !proj.IsOwner {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Chỉ Chủ nhiệm đề tài mới có quyền thêm công việc nhỏ",
		}
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}
	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã đóng băng, không thể thêm công việc nhỏ",
		}
	}

	title := strings.TrimSpace(req.Title)
	if title == "" {
		return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Tên công việc nhỏ không được để trống"}
	}

	st := &taskmodel.TaskSubtask{
		TaskID:      taskID,
		Title:       title,
		IsCompleted: false,
	}
	if err := s.taskRepo.AddSubtask(ctx, st); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể thêm công việc nhỏ", Err: err}
	}

	updated, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải lại chi tiết công việc", Err: err}
	}
	return updated, nil
}

func (s *service) ToggleSubtask(ctx context.Context, userID uint, projectID uint, taskID uint, subtaskID uint) (*taskmodel.TaskResponse, *ServiceError) {
	proj, existing, svcErr := s.requireTaskAccess(ctx, projectID, taskID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}
	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã đóng băng, không thể thay đổi trạng thái công việc nhỏ",
		}
	}

	if err := s.taskRepo.ToggleSubtask(ctx, taskID, subtaskID, userID); err != nil {
		if errors.Is(err, taskrepo.ErrSubtaskNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể cập nhật công việc nhỏ", Err: err}
	}

	updated, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải lại chi tiết công việc", Err: err}
	}
	return updated, nil
}

func (s *service) DeleteSubtask(ctx context.Context, userID uint, projectID uint, taskID uint, subtaskID uint) (*taskmodel.TaskResponse, *ServiceError) {
	proj, existing, svcErr := s.requireTaskAccess(ctx, projectID, taskID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if !proj.IsOwner {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Chỉ Chủ nhiệm đề tài mới có quyền xóa công việc nhỏ",
		}
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}
	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã đóng băng, không thể xóa công việc nhỏ",
		}
	}

	if err := s.taskRepo.DeleteSubtask(ctx, taskID, subtaskID); err != nil {
		if errors.Is(err, taskrepo.ErrSubtaskNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể xóa công việc nhỏ", Err: err}
	}

	updated, err := s.taskRepo.FindByID(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải lại chi tiết công việc", Err: err}
	}
	return updated, nil
}

func (s *service) ListComments(ctx context.Context, userID uint, projectID uint, taskID uint) ([]taskmodel.TaskCommentResponse, *ServiceError) {
	if _, _, svcErr := s.requireTaskAccess(ctx, projectID, taskID, userID); svcErr != nil {
		return nil, svcErr
	}

	comments, err := s.taskRepo.ListCommentsByTask(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể tải danh sách bình luận của công việc",
			Err:        err,
		}
	}
	return comments, nil
}

func (s *service) AddComment(ctx context.Context, userID uint, projectID uint, taskID uint, req taskmodel.CreateCommentRequest) ([]taskmodel.TaskCommentResponse, *ServiceError) {
	proj, existing, svcErr := s.requireTaskAccess(ctx, projectID, taskID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}
	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã đóng băng, không thể gửi thêm bình luận",
		}
	}

	content := strings.TrimSpace(req.Content)
	if content == "" {
		return nil, &ServiceError{StatusCode: http.StatusBadRequest, Message: "Nội dung bình luận không được để trống"}
	}

	comment := &taskmodel.TaskComment{
		TaskID:      taskID,
		UserID:      userID,
		CommentType: taskmodel.CommentTypeUser,
		Content:     content,
	}
	if err := s.taskRepo.CreateComment(ctx, comment); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể gửi bình luận", Err: err}
	}

	comments, err := s.taskRepo.ListCommentsByTask(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải lại danh sách bình luận", Err: err}
	}
	return comments, nil
}

func (s *service) DeleteComment(ctx context.Context, userID uint, projectID uint, taskID uint, commentID uint) ([]taskmodel.TaskCommentResponse, *ServiceError) {
	proj, existing, svcErr := s.requireTaskAccess(ctx, projectID, taskID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return nil, svcErr
	}
	if existing.Status == taskmodel.StatusDone || existing.Status == taskmodel.StatusCancelled {
		return nil, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Công việc đã đóng băng, không thể xóa bình luận",
		}
	}

	comment, err := s.taskRepo.FindCommentByID(ctx, taskID, commentID)
	if err != nil {
		if errors.Is(err, taskrepo.ErrCommentNotFound) {
			return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tìm bình luận cần xóa", Err: err}
	}

	if strings.EqualFold(comment.CommentType, taskmodel.CommentTypeSystem) {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Không thể xóa nhật ký hoạt động của hệ thống",
		}
	}
	if !proj.IsOwner && comment.UserID != userID {
		return nil, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Bạn chỉ có thể xóa bình luận do chính mình viết",
		}
	}

	if err := s.taskRepo.DeleteComment(ctx, taskID, commentID); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể xóa bình luận", Err: err}
	}

	comments, err := s.taskRepo.ListCommentsByTask(ctx, projectID, taskID, userID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải lại danh sách bình luận", Err: err}
	}
	return comments, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Khử trùng trong RAM tránh gửi lặp Email nhắc hạn nhiều lần cùng ngày
// - Cách hoạt động : Lưu khóa "taskID:userID" kèm ngày YYYY-MM-DD, đồng thời dọn
//                    các mục của ngày cũ mỗi khi kiểm tra.
// - Lưu ý          : Nếu gửi thủ công bởi Chủ nhiệm, vẫn cập nhật lại dấu ngày hôm nay.
// --------------------------------------------------------------------------
func (s *service) shouldSendAutoReminder(taskID uint, assigneeID uint, today string) bool {
	s.reminderMu.Lock()
	defer s.reminderMu.Unlock()

	if s.sentReminderLog == nil {
		s.sentReminderLog = make(map[string]string)
	}
	for k, day := range s.sentReminderLog {
		if day != today {
			delete(s.sentReminderLog, k)
		}
	}
	key := fmt.Sprintf("%d:%d", taskID, assigneeID)
	if s.sentReminderLog[key] == today {
		return false
	}
	return true
}

func (s *service) markReminderSent(taskID uint, assigneeID uint, today string) {
	s.reminderMu.Lock()
	defer s.reminderMu.Unlock()
	if s.sentReminderLog == nil {
		s.sentReminderLog = make(map[string]string)
	}
	key := fmt.Sprintf("%d:%d", taskID, assigneeID)
	s.sentReminderLog[key] = today
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chủ nhiệm kích hoạt gửi Email nhắc hạn thủ công cho 1 dự án ACTIVE
// - Cách hoạt động : Xác nhận Owner + ACTIVE + SMTP cấu hình, lấy toàn bộ
//                    công việc quá hạn/hạn hôm nay/còn <= 2 ngày để gửi email
// - Lưu ý          : Trả về (số email gửi thành công, tổng số lượt cảnh báo)
// --------------------------------------------------------------------------
func (s *service) SendProjectDeadlineReminders(ctx context.Context, userID uint, projectID uint) (int, int, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return 0, 0, svcErr
	}
	if !proj.IsOwner {
		return 0, 0, &ServiceError{
			StatusCode: http.StatusForbidden,
			Message:    "Chỉ Chủ nhiệm đề tài mới có quyền gửi email nhắc hạn cho cả dự án",
		}
	}
	if svcErr := requireProjectActive(proj); svcErr != nil {
		return 0, 0, svcErr
	}
	if !configs.LoadMailerConfig().IsConfigured() {
		return 0, 0, &ServiceError{
			StatusCode: http.StatusBadRequest,
			Message:    "Chưa cấu hình máy chủ SMTP (SMTP_HOST/SMTP_USER/SMTP_PASS) trong backend/.env",
		}
	}

	alerts, err := s.taskRepo.ListDeadlineAlerts(ctx, projectID)
	if err != nil {
		return 0, 0, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể tổng hợp danh sách công việc đến hạn của dự án",
			Err:        err,
		}
	}
	if len(alerts) == 0 {
		return 0, 0, nil
	}

	today := time.Now().Format("2006-01-02")
	batch := make([]configs.EmailMessage, 0, len(alerts))
	for _, al := range alerts {
		batch = append(batch, configs.BuildTaskDeadlineReminderEmail(
			al.AssigneeEmail,
			al.AssigneeName,
			al.ProjectCode,
			al.ProjectName,
			al.TaskTitle,
			al.DueDate,
			al.DeadlineLabel,
		))
	}

	batchCtx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	errs := configs.SendBatchEmails(batchCtx, batch)

	sentCount := 0
	for idx, al := range alerts {
		if mailErr := errs[idx]; mailErr != nil {
			log.Printf("[Mail] Lỗi gửi nhắc hạn task=%d tới %s: %v", al.TaskID, al.AssigneeEmail, mailErr)
			continue
		}
		sentCount++
		s.markReminderSent(al.TaskID, al.AssigneeUserID, today)
	}
	return sentCount, len(alerts), nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Worker chạy nền định kỳ mỗi 6 giờ tự động gửi Email nhắc hạn 3 cấp
// - Cách hoạt động : Kiểm tra biến AUTO_REMINDER_WORKER (đặt "false" trong make dev
//                    để không tự động bắn email lúc dev); khi bật, chờ 20s rồi
//                    quét toàn bộ dự án ACTIVE và gửi theo lô trên 1 phiên SMTP.
// - Lưu ý          : Bỏ qua êm ái nếu chưa cấu hình SMTP hoặc AUTO_REMINDER_WORKER=false
// --------------------------------------------------------------------------
func (s *service) StartBackgroundDeadlineReminderWorker() {
	if strings.EqualFold(strings.TrimSpace(os.Getenv("AUTO_REMINDER_WORKER")), "false") {
		log.Println("[Task Reminder Worker] Tạm tắt chạy tự động trong môi trường dev (AUTO_REMINDER_WORKER=false); nút Nhắc hạn Email thủ công vẫn hoạt động.")
		return
	}

	runOnce := func() {
		if !configs.LoadMailerConfig().IsConfigured() {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()

		alerts, err := s.taskRepo.ListDeadlineAlerts(ctx, 0)
		if err != nil {
			log.Printf("[Task Reminder Worker] Lỗi truy vấn danh sách công việc đến hạn: %v", err)
			return
		}
		if len(alerts) == 0 {
			return
		}

		today := time.Now().Format("2006-01-02")
		pending := make([]taskmodel.TaskDeadlineAlert, 0, len(alerts))
		batch := make([]configs.EmailMessage, 0, len(alerts))
		for _, al := range alerts {
			if !s.shouldSendAutoReminder(al.TaskID, al.AssigneeUserID, today) {
				continue
			}
			pending = append(pending, al)
			batch = append(batch, configs.BuildTaskDeadlineReminderEmail(
				al.AssigneeEmail,
				al.AssigneeName,
				al.ProjectCode,
				al.ProjectName,
				al.TaskTitle,
				al.DueDate,
				al.DeadlineLabel,
			))
		}
		if len(batch) == 0 {
			return
		}

		errs := configs.SendBatchEmails(ctx, batch)
		for idx, al := range pending {
			if mailErr := errs[idx]; mailErr != nil {
				log.Printf("[Task Reminder Worker] Không gửi được email tới %s: %v", al.AssigneeEmail, mailErr)
				continue
			}
			s.markReminderSent(al.TaskID, al.AssigneeUserID, today)
		}
	}

	// Chờ 20 giây để MySQL và HTTP server ổn định rồi quét lượt đầu
	timer := time.NewTimer(20 * time.Second)
	<-timer.C
	runOnce()

	ticker := time.NewTicker(6 * time.Hour)
	defer ticker.Stop()
	for range ticker.C {
		runOnce()
	}
}
