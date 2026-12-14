package task

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	taskmodel "openresearch-backend/models/task"

	"gorm.io/gorm"
)

var (
	ErrTaskNotFound    = errors.New("không tìm thấy công việc trong dự án")
	ErrMediaNotFound   = errors.New("không tìm thấy tài liệu đính kèm của công việc")
	ErrSubtaskNotFound = errors.New("không tìm thấy công việc nhỏ trong công việc này")
	ErrCommentNotFound = errors.New("không tìm thấy bình luận trong công việc này")
)

type Repository interface {
	ListByProject(ctx context.Context, projectID uint, viewerID uint, isOwner bool, taskType string, priority string, includeCancelled bool) ([]taskmodel.TaskResponse, error)
	FindByID(ctx context.Context, projectID uint, taskID uint, viewerID uint) (*taskmodel.TaskResponse, error)
	Create(ctx context.Context, t *taskmodel.Task, assigneeIDs []uint, subtaskTitles []string, initialLog *taskmodel.TaskComment) error
	UpdateTaskAndAssignees(ctx context.Context, taskID uint, updates map[string]interface{}, assigneeIDs *[]uint) error
	UpdateStatusWithEffects(ctx context.Context, taskID uint, newStatus string, autoCompleteSubtasks bool, actorUserID uint, comments []taskmodel.TaskComment) error
	AddMedia(ctx context.Context, media *taskmodel.TaskMedia, logComment *taskmodel.TaskComment) error
	DeleteMedia(ctx context.Context, taskID uint, mediaID uint) error
	AddSubtask(ctx context.Context, st *taskmodel.TaskSubtask) error
	ToggleSubtask(ctx context.Context, taskID uint, subtaskID uint, userID uint) error
	DeleteSubtask(ctx context.Context, taskID uint, subtaskID uint) error
	ListCommentsByTask(ctx context.Context, projectID uint, taskID uint, viewerID uint) ([]taskmodel.TaskCommentResponse, error)
	CreateComment(ctx context.Context, c *taskmodel.TaskComment) error
	FindCommentByID(ctx context.Context, taskID uint, commentID uint) (*taskmodel.TaskComment, error)
	DeleteComment(ctx context.Context, taskID uint, commentID uint) error
	CountProjectProgress(ctx context.Context, projectID uint) (totalValid int64, doneCount int64, overdueCount int64, cancelledCount int64, progress int, err error)
	ListDeadlineAlerts(ctx context.Context, projectID uint) ([]taskmodel.TaskDeadlineAlert, error)
}

type repository struct {
	db *gorm.DB
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

type assigneeRow struct {
	TaskID         uint      `gorm:"column:task_id"`
	UserID         uint      `gorm:"column:user_id"`
	UserName       string    `gorm:"column:user_name"`
	Email          string    `gorm:"column:email"`
	AvatarURL      string    `gorm:"column:avatar_url"`
	IsOwner        bool      `gorm:"column:is_owner"`
	IsPrimaryOwner bool      `gorm:"column:is_primary_owner"`
	AssignedAt     time.Time `gorm:"column:assigned_at"`
}

type subtaskRow struct {
	ID              uint       `gorm:"column:id"`
	TaskID          uint       `gorm:"column:task_id"`
	Title           string     `gorm:"column:title"`
	IsCompleted     bool       `gorm:"column:is_completed"`
	CompletedBy     *uint      `gorm:"column:completed_by"`
	CompletedByName string     `gorm:"column:completed_by_name"`
	CompletedAt     *time.Time `gorm:"column:completed_at"`
	SortOrder       uint       `gorm:"column:sort_order"`
}

type commentCountRow struct {
	TaskID uint `gorm:"column:task_id"`
	Total  int  `gorm:"column:total"`
}

type commentDetailRow struct {
	ID             uint      `gorm:"column:id"`
	TaskID         uint      `gorm:"column:task_id"`
	UserID         uint      `gorm:"column:user_id"`
	UserName       string    `gorm:"column:user_name"`
	Email          string    `gorm:"column:email"`
	AvatarURL      string    `gorm:"column:avatar_url"`
	IsOwner        bool      `gorm:"column:is_owner"`
	IsPrimaryOwner bool      `gorm:"column:is_primary_owner"`
	CommentType    string    `gorm:"column:comment_type"`
	Content        string    `gorm:"column:content"`
	CreatedAt      time.Time `gorm:"column:created_at"`
}

func taskTypeLabel(taskType string) string {
	switch strings.ToUpper(strings.TrimSpace(taskType)) {
	case taskmodel.TypeResearchPlanning:
		return "Lập kế hoạch nghiên cứu (Research Planning)"
	case taskmodel.TypeLiteratureSearch:
		return "Tìm kiếm tài liệu (Literature Search)"
	case taskmodel.TypeReferenceManagement:
		return "Quản lý tài liệu tham khảo (Reference Management)"
	case taskmodel.TypeScreening:
		return "Sàng lọc tài liệu (Screening)"
	case taskmodel.TypeDataExtraction:
		return "Trích xuất dữ liệu (Data Extraction)"
	case taskmodel.TypeQualityAssessment:
		return "Đánh giá chất lượng (Quality Assessment)"
	case taskmodel.TypeDataSynthesis:
		return "Tổng hợp dữ liệu (Data Synthesis)"
	case taskmodel.TypeWritingReporting:
		return "Viết & Báo cáo (Writing & Reporting)"
	default:
		return "Công việc khác (Other)"
	}
}

func workModeLabel(workMode string) string {
	if strings.ToUpper(strings.TrimSpace(workMode)) == taskmodel.WorkModeGroup {
		return "Theo nhóm"
	}
	return "Cá nhân"
}

func priorityLabel(priority string) string {
	switch strings.ToUpper(strings.TrimSpace(priority)) {
	case taskmodel.PriorityUrgent:
		return "Khẩn cấp"
	case taskmodel.PriorityHigh:
		return "Cao"
	case taskmodel.PriorityLow:
		return "Thấp"
	default:
		return "Trung bình"
	}
}

func taskStatusLabel(status string) string {
	switch strings.ToUpper(strings.TrimSpace(status)) {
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

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tính toán trạng thái cảnh báo hạn 3 cấp theo ngày lịch địa phương
// - Cách hoạt động : So sánh ngày due_date với ngày hôm nay để phân loại OVERDUE,
//                    DUE_TODAY, DUE_SOON (1-2 ngày) hoặc NORMAL
// - Lưu ý          : Các task đã DONE hoặc CANCELLED luôn trả về NORMAL (không báo quá hạn)
// --------------------------------------------------------------------------
func evaluateDeadline(dueDate *time.Time, status string, now time.Time) (string, bool, string, string, int) {
	if dueDate == nil {
		return "", false, "NORMAL", "", 0
	}

	dueLocal := dueDate.In(time.Local)
	dueDateStr := dueLocal.Format("2006-01-02")
	if status == taskmodel.StatusDone || status == taskmodel.StatusCancelled {
		return dueDateStr, false, "NORMAL", "", 0
	}

	nowLocal := now.In(time.Local)
	todayStart := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), 0, 0, 0, 0, time.Local)
	dueDayStart := time.Date(dueLocal.Year(), dueLocal.Month(), dueLocal.Day(), 0, 0, 0, 0, time.Local)
	daysRemaining := int(dueDayStart.Sub(todayStart) / (24 * time.Hour))

	switch {
	case daysRemaining < 0:
		return dueDateStr, true, "OVERDUE", fmt.Sprintf("Quá hạn %d ngày", -daysRemaining), daysRemaining
	case daysRemaining == 0:
		return dueDateStr, false, "DUE_TODAY", "Hạn hôm nay", 0
	case daysRemaining <= 2:
		return dueDateStr, false, "DUE_SOON", fmt.Sprintf("Còn %d ngày", daysRemaining), daysRemaining
	default:
		return dueDateStr, false, "NORMAL", fmt.Sprintf("Còn %d ngày", daysRemaining), daysRemaining
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tính phần trăm tiến độ nội bộ của 1 công việc
// - Cách hoạt động : Nếu có công việc nhỏ (subtask) thì tính theo tỷ lệ subtask hoàn thành;
//                    nếu chưa chia công việc nhỏ thì quy đổi theo cột trạng thái Kanban
// - Lưu ý          : Khi task đã DONE luôn đảm bảo đạt 100%
// --------------------------------------------------------------------------
func computeTaskProgress(status string, subtasks []taskmodel.TaskSubtaskResponse) (int, int) {
	completed := 0
	for _, st := range subtasks {
		if st.IsCompleted {
			completed++
		}
	}

	if status == taskmodel.StatusDone {
		return 100, completed
	}
	if status == taskmodel.StatusCancelled {
		return 0, completed
	}
	if len(subtasks) > 0 {
		return completed * 100 / len(subtasks), completed
	}

	switch status {
	case taskmodel.StatusInProgress:
		return 50, 0
	case taskmodel.StatusReview:
		return 80, 0
	default:
		return 0, 0
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Nạp kèm thành viên (task_member), việc nhỏ (task_subtask), minh chứng (task_media)
//           và bộ đếm bình luận (task_comment) theo lô cho danh sách task
// - Cách hoạt động : Gom toàn bộ taskID rồi chạy 4 câu truy vấn batch tránh N+1 query
// - Lưu ý          : Tự động tính is_assignee, task_progress và deadline_status cho từng thẻ
// --------------------------------------------------------------------------
func (r *repository) hydrateTasks(ctx context.Context, tasks []taskmodel.Task, viewerID uint) ([]taskmodel.TaskResponse, error) {
	if len(tasks) == 0 {
		return []taskmodel.TaskResponse{}, nil
	}

	taskIDs := make([]uint, 0, len(tasks))
	for _, t := range tasks {
		taskIDs = append(taskIDs, t.ID)
	}

	// 1. Nạp danh sách thành viên được giao việc
	var assigneeRows []assigneeRow
	assigneeQuery := `
		SELECT
			tm.task_id,
			tm.user_id,
			COALESCE(u.user_name, 'Thành viên') AS user_name,
			COALESCE(u.email, '') AS email,
			COALESCE(u.avatar_url, '') AS avatar_url,
			(p.owner_id = tm.user_id) AS is_primary_owner,
			(p.owner_id = tm.user_id OR EXISTS (
				SELECT 1 FROM project_member pm_own
				WHERE pm_own.project_id = p.id
				  AND pm_own.user_id = tm.user_id
				  AND pm_own.status = 'ACTIVE'
				  AND pm_own.leave_at IS NULL
				  AND UPPER(pm_own.member_role) = 'OWNER'
			)) AS is_owner,
			tm.assigned_at
		FROM task_member tm
		JOIN task t ON t.id = tm.task_id
		JOIN project p ON p.id = t.project_id
		JOIN user_account u ON u.id = tm.user_id
		WHERE tm.task_id IN ?
		ORDER BY is_primary_owner DESC, is_owner DESC, tm.assigned_at ASC
	`
	if err := r.db.WithContext(ctx).Raw(assigneeQuery, taskIDs).Scan(&assigneeRows).Error; err != nil {
		return nil, err
	}
	assigneeMap := make(map[uint][]taskmodel.TaskAssigneeResponse)
	for _, row := range assigneeRows {
		assignedStr := ""
		if !row.AssignedAt.IsZero() {
			assignedStr = row.AssignedAt.Format("2006-01-02 15:04")
		}
		assigneeMap[row.TaskID] = append(assigneeMap[row.TaskID], taskmodel.TaskAssigneeResponse{
			UserID:         row.UserID,
			UserName:       row.UserName,
			Email:          row.Email,
			AvatarURL:      row.AvatarURL,
			IsOwner:        row.IsOwner,
			IsPrimaryOwner: row.IsPrimaryOwner,
			AssignedAt:     assignedStr,
		})
	}

	// 2. Nạp danh sách công việc nhỏ (task_subtask)
	var subtaskRows []subtaskRow
	subtaskQuery := `
		SELECT
			ts.id,
			ts.task_id,
			ts.title,
			ts.is_completed,
			ts.completed_by,
			COALESCE(u.user_name, '') AS completed_by_name,
			ts.completed_at,
			ts.sort_order
		FROM task_subtask ts
		LEFT JOIN user_account u ON u.id = ts.completed_by
		WHERE ts.task_id IN ?
		ORDER BY ts.sort_order ASC, ts.id ASC
	`
	if err := r.db.WithContext(ctx).Raw(subtaskQuery, taskIDs).Scan(&subtaskRows).Error; err != nil {
		return nil, err
	}
	subtaskMap := make(map[uint][]taskmodel.TaskSubtaskResponse)
	for _, row := range subtaskRows {
		completedAtStr := ""
		if row.CompletedAt != nil && !row.CompletedAt.IsZero() {
			completedAtStr = row.CompletedAt.Format("2006-01-02 15:04")
		}
		subtaskMap[row.TaskID] = append(subtaskMap[row.TaskID], taskmodel.TaskSubtaskResponse{
			ID:              row.ID,
			TaskID:          row.TaskID,
			Title:           row.Title,
			IsCompleted:     row.IsCompleted,
			CompletedBy:     row.CompletedBy,
			CompletedByName: row.CompletedByName,
			CompletedAt:     completedAtStr,
			SortOrder:       row.SortOrder,
		})
	}

	// 3. Nạp danh sách tài liệu/minh chứng đính kèm
	var mediaRows []taskmodel.TaskMedia
	if err := r.db.WithContext(ctx).
		Where("task_id IN ?", taskIDs).
		Order("created_at DESC, id DESC").
		Find(&mediaRows).Error; err != nil {
		return nil, err
	}
	mediaMap := make(map[uint][]taskmodel.TaskMediaResponse)
	for _, m := range mediaRows {
		mediaMap[m.TaskID] = append(mediaMap[m.TaskID], taskmodel.TaskMediaResponse{
			ID:        m.ID,
			TaskID:    m.TaskID,
			FileName:  m.FileName,
			FileURL:   m.FileURL,
			MediaType: m.MediaType,
			CreatedAt: m.CreatedAt.Format("2006-01-02 15:04"),
		})
	}

	// 4. Đếm số lượng bình luận trao đổi thực tế (USER và REVISION_REQUEST) theo lô
	var commentCounts []commentCountRow
	commentCountQuery := `
		SELECT task_id, COUNT(*) AS total
		FROM task_comment
		WHERE task_id IN ? AND UPPER(comment_type) IN ('USER', 'REVISION_REQUEST')
		GROUP BY task_id
	`
	if err := r.db.WithContext(ctx).Raw(commentCountQuery, taskIDs).Scan(&commentCounts).Error; err != nil {
		return nil, err
	}
	commentCountMap := make(map[uint]int, len(commentCounts))
	for _, c := range commentCounts {
		commentCountMap[c.TaskID] = c.Total
	}

	now := time.Now()
	result := make([]taskmodel.TaskResponse, 0, len(tasks))
	for _, t := range tasks {
		status := strings.ToUpper(strings.TrimSpace(t.Status))
		taskType := strings.ToUpper(strings.TrimSpace(t.TaskType))
		workMode := strings.ToUpper(strings.TrimSpace(t.WorkMode))
		priority := strings.ToUpper(strings.TrimSpace(t.Priority))
		if priority == "" {
			priority = taskmodel.PriorityMedium
		}
		maxAssignees := t.MaxAssignees
		if workMode == taskmodel.WorkModeIndividual || maxAssignees == 0 {
			maxAssignees = 1
		}

		assignees := assigneeMap[t.ID]
		if assignees == nil {
			assignees = []taskmodel.TaskAssigneeResponse{}
		}
		subtasks := subtaskMap[t.ID]
		if subtasks == nil {
			subtasks = []taskmodel.TaskSubtaskResponse{}
		}
		mediaList := mediaMap[t.ID]
		if mediaList == nil {
			mediaList = []taskmodel.TaskMediaResponse{}
		}

		dueDateStr, isOverdue, deadlineStatus, deadlineLabel, daysRemaining := evaluateDeadline(t.DueDate, status, now)
		taskProgress, completedSubtasksCount := computeTaskProgress(status, subtasks)

		isAssignee := false
		for _, a := range assignees {
			if viewerID > 0 && a.UserID == viewerID {
				isAssignee = true
				break
			}
		}

		result = append(result, taskmodel.TaskResponse{
			ID:                     t.ID,
			ProjectID:              t.ProjectID,
			CreatedBy:              t.CreatedBy,
			Title:                  t.Title,
			Description:            t.Description,
			TaskType:               taskType,
			TaskTypeLabel:          taskTypeLabel(taskType),
			WorkMode:               workMode,
			WorkModeLabel:          workModeLabel(workMode),
			MaxAssignees:           maxAssignees,
			Priority:               priority,
			PriorityLabel:          priorityLabel(priority),
			Status:                 status,
			StatusLabel:            taskStatusLabel(status),
			DueDate:                dueDateStr,
			IsOverdue:              isOverdue,
			DeadlineStatus:         deadlineStatus,
			DeadlineLabel:          deadlineLabel,
			DaysRemaining:          daysRemaining,
			IsAssignee:             isAssignee,
			TaskProgress:           taskProgress,
			SubtasksCount:          len(subtasks),
			CompletedSubtasksCount: completedSubtasksCount,
			CommentsCount:          commentCountMap[t.ID],
			Assignees:              assignees,
			Subtasks:               subtasks,
			Media:                  mediaList,
			CreatedAt:              t.CreatedAt.Format("2006-01-02 15:04"),
			UpdatedAt:              t.UpdatedAt.Format("2006-01-02 15:04"),
		})
	}

	return result, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Truy vấn danh sách công việc theo quyền cô lập tầm nhìn (Owner vs Member)
// - Cách hoạt động : Owner thấy toàn bộ 100% task của dự án; Member chỉ thấy các task
//                    có tên mình trong task_member; sắp xếp ưu tiên việc khẩn cấp lên đầu
// - Lưu ý          : Hỗ trợ lọc theo task_type, priority và include_cancelled
// --------------------------------------------------------------------------
func (r *repository) ListByProject(ctx context.Context, projectID uint, viewerID uint, isOwner bool, taskType string, priority string, includeCancelled bool) ([]taskmodel.TaskResponse, error) {
	query := r.db.WithContext(ctx).Model(&taskmodel.Task{}).Where("project_id = ?", projectID)

	if !isOwner {
		query = query.Where("id IN (SELECT tm.task_id FROM task_member tm WHERE tm.user_id = ?)", viewerID)
	}
	if !includeCancelled {
		query = query.Where("UPPER(status) <> ?", taskmodel.StatusCancelled)
	}
	if cleanType := strings.ToUpper(strings.TrimSpace(taskType)); cleanType != "" && cleanType != "ALL" {
		query = query.Where("UPPER(task_type) = ?", cleanType)
	}
	if cleanPriority := strings.ToUpper(strings.TrimSpace(priority)); cleanPriority != "" && cleanPriority != "ALL" {
		query = query.Where("UPPER(priority) = ?", cleanPriority)
	}

	var tasks []taskmodel.Task
	if err := query.
		Order("FIELD(UPPER(priority), 'URGENT', 'HIGH', 'MEDIUM', 'LOW'), due_date ASC, id DESC").
		Find(&tasks).Error; err != nil {
		return nil, err
	}

	return r.hydrateTasks(ctx, tasks, viewerID)
}

func (r *repository) FindByID(ctx context.Context, projectID uint, taskID uint, viewerID uint) (*taskmodel.TaskResponse, error) {
	var t taskmodel.Task
	err := r.db.WithContext(ctx).
		Where("id = ? AND project_id = ?", taskID, projectID).
		First(&t).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrTaskNotFound
		}
		return nil, err
	}

	hydrated, err := r.hydrateTasks(ctx, []taskmodel.Task{t}, viewerID)
	if err != nil {
		return nil, err
	}
	if len(hydrated) == 0 {
		return nil, ErrTaskNotFound
	}
	return &hydrated[0], nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tạo mới công việc kèm danh sách người nhận, công việc nhỏ và nhật ký ban đầu
// - Cách hoạt động : Chạy nguyên tử trong 1 Transaction cho 4 bảng task, task_member,
//                    task_subtask và task_comment (SYSTEM)
// - Lưu ý          : Rollback toàn bộ nếu bất kỳ bước chèn nào thất bại
// --------------------------------------------------------------------------
func (r *repository) Create(ctx context.Context, t *taskmodel.Task, assigneeIDs []uint, subtaskTitles []string, initialLog *taskmodel.TaskComment) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(t).Error; err != nil {
			return err
		}

		now := time.Now()
		if len(assigneeIDs) > 0 {
			members := make([]taskmodel.TaskMember, 0, len(assigneeIDs))
			for _, uid := range assigneeIDs {
				members = append(members, taskmodel.TaskMember{
					TaskID:     t.ID,
					UserID:     uid,
					AssignedAt: now,
				})
			}
			if err := tx.Create(&members).Error; err != nil {
				return err
			}
		}

		if len(subtaskTitles) > 0 {
			subtasks := make([]taskmodel.TaskSubtask, 0, len(subtaskTitles))
			for idx, title := range subtaskTitles {
				subtasks = append(subtasks, taskmodel.TaskSubtask{
					TaskID:      t.ID,
					Title:       title,
					IsCompleted: false,
					SortOrder:   uint(idx + 1),
					CreatedAt:   now,
					UpdatedAt:   now,
				})
			}
			if err := tx.Create(&subtasks).Error; err != nil {
				return err
			}
		}

		if initialLog != nil {
			initialLog.TaskID = t.ID
			if initialLog.CreatedAt.IsZero() {
				initialLog.CreatedAt = now
			}
			initialLog.UpdatedAt = now
			if err := tx.Create(initialLog).Error; err != nil {
				return err
			}
		}

		return nil
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cập nhật thông tin công việc và đồng bộ danh sách người phụ trách nguyên tử
// - Cách hoạt động : Bọc Transaction cập nhật bảng task; nếu assigneeIDs != nil thì gỡ
//                    người bỏ chọn và thêm người mới (giữ nguyên assigned_at của người cũ)
// - Lưu ý          : Không chạm vào task_member nếu assigneeIDs == nil
// --------------------------------------------------------------------------
func (r *repository) UpdateTaskAndAssignees(ctx context.Context, taskID uint, updates map[string]interface{}, assigneeIDs *[]uint) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if len(updates) > 0 {
			updates["updated_at"] = time.Now()
			if err := tx.Model(&taskmodel.Task{}).Where("id = ?", taskID).Updates(updates).Error; err != nil {
				return err
			}
		}

		if assigneeIDs == nil {
			return nil
		}

		targetIDs := *assigneeIDs
		if len(targetIDs) == 0 {
			return tx.Where("task_id = ?", taskID).Delete(&taskmodel.TaskMember{}).Error
		}

		// Xóa những thành viên không còn nằm trong danh sách được chọn
		if err := tx.Where("task_id = ? AND user_id NOT IN ?", taskID, targetIDs).
			Delete(&taskmodel.TaskMember{}).Error; err != nil {
			return err
		}

		// Đọc danh sách thành viên hiện giữ để chỉ chèn thêm người chưa có
		var existingIDs []uint
		if err := tx.Model(&taskmodel.TaskMember{}).
			Where("task_id = ?", taskID).
			Pluck("user_id", &existingIDs).Error; err != nil {
			return err
		}
		existingSet := make(map[uint]bool, len(existingIDs))
		for _, id := range existingIDs {
			existingSet[id] = true
		}

		now := time.Now()
		var toInsert []taskmodel.TaskMember
		for _, uid := range targetIDs {
			if !existingSet[uid] {
				toInsert = append(toInsert, taskmodel.TaskMember{
					TaskID:     taskID,
					UserID:     uid,
					AssignedAt: now,
				})
			}
		}
		if len(toInsert) > 0 {
			return tx.Create(&toInsert).Error
		}
		return nil
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuyển trạng thái Kanban kèm hiệu ứng phụ nguyên tử (Subtasks + Comments)
// - Cách hoạt động : Cập nhật task.status; nếu autoCompleteSubtasks = true thì tích xong
//                    toàn bộ subtask chưa hoàn thành; đồng thời ghi nhận xét/nhật ký hệ thống
// - Lưu ý          : Dùng khi kéo-thả trên bảng Kanban 4 cột
// --------------------------------------------------------------------------
func (r *repository) UpdateStatusWithEffects(ctx context.Context, taskID uint, newStatus string, autoCompleteSubtasks bool, actorUserID uint, comments []taskmodel.TaskComment) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		now := time.Now()
		if err := tx.Model(&taskmodel.Task{}).
			Where("id = ?", taskID).
			Updates(map[string]interface{}{
				"status":     strings.ToUpper(strings.TrimSpace(newStatus)),
				"updated_at": now,
			}).Error; err != nil {
			return err
		}

		if autoCompleteSubtasks {
			if err := tx.Model(&taskmodel.TaskSubtask{}).
				Where("task_id = ? AND is_completed = ?", taskID, false).
				Updates(map[string]interface{}{
					"is_completed": true,
					"completed_by": actorUserID,
					"completed_at": now,
					"updated_at":   now,
				}).Error; err != nil {
				return err
			}
		}

		if len(comments) > 0 {
			for i := range comments {
				comments[i].TaskID = taskID
				if comments[i].CreatedAt.IsZero() {
					comments[i].CreatedAt = now
				}
				comments[i].UpdatedAt = now
			}
			if err := tx.Create(&comments).Error; err != nil {
				return err
			}
		}

		return nil
	})
}

func (r *repository) AddMedia(ctx context.Context, media *taskmodel.TaskMedia, logComment *taskmodel.TaskComment) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(media).Error; err != nil {
			return err
		}
		if logComment != nil {
			now := time.Now()
			logComment.TaskID = media.TaskID
			if logComment.CreatedAt.IsZero() {
				logComment.CreatedAt = now
			}
			logComment.UpdatedAt = now
			if err := tx.Create(logComment).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func (r *repository) DeleteMedia(ctx context.Context, taskID uint, mediaID uint) error {
	res := r.db.WithContext(ctx).
		Where("id = ? AND task_id = ?", mediaID, taskID).
		Delete(&taskmodel.TaskMedia{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrMediaNotFound
	}
	return nil
}

func (r *repository) AddSubtask(ctx context.Context, st *taskmodel.TaskSubtask) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var maxOrder uint
		_ = tx.Model(&taskmodel.TaskSubtask{}).
			Select("COALESCE(MAX(sort_order), 0)").
			Where("task_id = ?", st.TaskID).
			Scan(&maxOrder).Error
		st.SortOrder = maxOrder + 1
		now := time.Now()
		st.CreatedAt = now
		st.UpdatedAt = now
		if err := tx.Create(st).Error; err != nil {
			return err
		}
		return tx.Model(&taskmodel.Task{}).Where("id = ?", st.TaskID).Update("updated_at", now).Error
	})
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đảo trạng thái hoàn thành của một công việc nhỏ (Subtask)
// - Cách hoạt động : Lưu/xóa người tích hoàn thành (completed_by) và thời điểm (completed_at)
// - Lưu ý          : Cập nhật updated_at của task cha để đồng bộ thời gian sửa mới nhất
// --------------------------------------------------------------------------
func (r *repository) ToggleSubtask(ctx context.Context, taskID uint, subtaskID uint, userID uint) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var st taskmodel.TaskSubtask
		err := tx.Where("id = ? AND task_id = ?", subtaskID, taskID).First(&st).Error
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrSubtaskNotFound
			}
			return err
		}

		now := time.Now()
		nextCompleted := !st.IsCompleted
		updates := map[string]interface{}{
			"is_completed": nextCompleted,
			"updated_at":   now,
		}
		if nextCompleted {
			updates["completed_by"] = userID
			updates["completed_at"] = now
		} else {
			updates["completed_by"] = nil
			updates["completed_at"] = nil
		}

		if err := tx.Model(&taskmodel.TaskSubtask{}).
			Where("id = ? AND task_id = ?", subtaskID, taskID).
			Updates(updates).Error; err != nil {
			return err
		}
		return tx.Model(&taskmodel.Task{}).Where("id = ?", taskID).Update("updated_at", now).Error
	})
}

func (r *repository) DeleteSubtask(ctx context.Context, taskID uint, subtaskID uint) error {
	res := r.db.WithContext(ctx).
		Where("id = ? AND task_id = ?", subtaskID, taskID).
		Delete(&taskmodel.TaskSubtask{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrSubtaskNotFound
	}
	return nil
}

func (r *repository) ListCommentsByTask(ctx context.Context, projectID uint, taskID uint, viewerID uint) ([]taskmodel.TaskCommentResponse, error) {
	var rows []commentDetailRow
	query := `
		SELECT
			tc.id,
			tc.task_id,
			tc.user_id,
			COALESCE(u.user_name, 'Thành viên') AS user_name,
			COALESCE(u.email, '') AS email,
			COALESCE(u.avatar_url, '') AS avatar_url,
			(p.owner_id = tc.user_id) AS is_primary_owner,
			(p.owner_id = tc.user_id OR EXISTS (
				SELECT 1 FROM project_member pm_own
				WHERE pm_own.project_id = p.id
				  AND pm_own.user_id = tc.user_id
				  AND pm_own.status = 'ACTIVE'
				  AND pm_own.leave_at IS NULL
				  AND UPPER(pm_own.member_role) = 'OWNER'
			)) AS is_owner,
			UPPER(COALESCE(tc.comment_type, 'USER')) AS comment_type,
			tc.content,
			tc.created_at
		FROM task_comment tc
		JOIN task t ON t.id = tc.task_id
		JOIN project p ON p.id = t.project_id
		JOIN user_account u ON u.id = tc.user_id
		WHERE tc.task_id = ? AND t.project_id = ?
		ORDER BY tc.created_at ASC, tc.id ASC
	`
	if err := r.db.WithContext(ctx).Raw(query, taskID, projectID).Scan(&rows).Error; err != nil {
		return nil, err
	}

	result := make([]taskmodel.TaskCommentResponse, 0, len(rows))
	for _, row := range rows {
		result = append(result, taskmodel.TaskCommentResponse{
			ID:             row.ID,
			TaskID:         row.TaskID,
			UserID:         row.UserID,
			UserName:       row.UserName,
			Email:          row.Email,
			AvatarURL:      row.AvatarURL,
			IsOwner:        row.IsOwner,
			IsPrimaryOwner: row.IsPrimaryOwner,
			IsCurrentUser:  viewerID > 0 && row.UserID == viewerID,
			CommentType:    row.CommentType,
			Content:        row.Content,
			CreatedAt:      row.CreatedAt.Format("2006-01-02 15:04"),
		})
	}
	return result, nil
}

func (r *repository) CreateComment(ctx context.Context, c *taskmodel.TaskComment) error {
	now := time.Now()
	if c.CreatedAt.IsZero() {
		c.CreatedAt = now
	}
	c.UpdatedAt = now
	return r.db.WithContext(ctx).Create(c).Error
}

func (r *repository) FindCommentByID(ctx context.Context, taskID uint, commentID uint) (*taskmodel.TaskComment, error) {
	var c taskmodel.TaskComment
	err := r.db.WithContext(ctx).Where("id = ? AND task_id = ?", commentID, taskID).First(&c).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrCommentNotFound
		}
		return nil, err
	}
	return &c, nil
}

func (r *repository) DeleteComment(ctx context.Context, taskID uint, commentID uint) error {
	res := r.db.WithContext(ctx).
		Where("id = ? AND task_id = ?", commentID, taskID).
		Delete(&taskmodel.TaskComment{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrCommentNotFound
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tính thống kê và tỷ lệ hoàn thành (%) công việc của dự án
// - Cách hoạt động : Loại trừ các task CANCELLED khỏi mẫu số tính progress %
// - Lưu ý          : Khớp công thức với ProjectRepo và DashboardRepo
// --------------------------------------------------------------------------
func (r *repository) CountProjectProgress(ctx context.Context, projectID uint) (int64, int64, int64, int64, int, error) {
	type progressRow struct {
		TotalValid     int64 `gorm:"column:total_valid"`
		DoneCount      int64 `gorm:"column:done_count"`
		OverdueCount   int64 `gorm:"column:overdue_count"`
		CancelledCount int64 `gorm:"column:cancelled_count"`
	}
	var row progressRow
	query := `
		SELECT
			COALESCE(SUM(CASE WHEN UPPER(status) <> 'CANCELLED' THEN 1 ELSE 0 END), 0) AS total_valid,
			COALESCE(SUM(CASE WHEN UPPER(status) = 'DONE' THEN 1 ELSE 0 END), 0) AS done_count,
			COALESCE(SUM(CASE WHEN UPPER(status) NOT IN ('DONE', 'CANCELLED') AND due_date IS NOT NULL AND due_date < ? THEN 1 ELSE 0 END), 0) AS overdue_count,
			COALESCE(SUM(CASE WHEN UPPER(status) = 'CANCELLED' THEN 1 ELSE 0 END), 0) AS cancelled_count
		FROM task
		WHERE project_id = ?
	`
	if err := r.db.WithContext(ctx).Raw(query, time.Now(), projectID).Scan(&row).Error; err != nil {
		return 0, 0, 0, 0, 0, err
	}

	progress := 0
	if row.TotalValid > 0 {
		progress = int(row.DoneCount * 100 / row.TotalValid)
	}
	return row.TotalValid, row.DoneCount, row.OverdueCount, row.CancelledCount, progress, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Truy vấn danh sách công việc sắp đến hạn / hạn hôm nay / quá hạn
// - Cách hoạt động : Lọc các công việc chưa DONE/CANCELLED thuộc dự án ACTIVE,
//                    đánh giá bằng evaluateDeadline dùng chung chuẩn 3 cấp với Kanban
// - Lưu ý          : Nếu projectID > 0 chỉ lấy trong dự án đó; projectID == 0 quét toàn hệ thống
// --------------------------------------------------------------------------
func (r *repository) ListDeadlineAlerts(ctx context.Context, projectID uint) ([]taskmodel.TaskDeadlineAlert, error) {
	type rawAlertRow struct {
		TaskID        uint       `gorm:"column:task_id"`
		ProjectID     uint       `gorm:"column:project_id"`
		ProjectName   string     `gorm:"column:project_name"`
		TaskTitle     string     `gorm:"column:task_title"`
		Status        string     `gorm:"column:status"`
		DueDate       *time.Time `gorm:"column:due_date"`
		AssigneeID    uint       `gorm:"column:assignee_user_id"`
		AssigneeName  string     `gorm:"column:assignee_name"`
		AssigneeEmail string     `gorm:"column:assignee_email"`
	}

	var rows []rawAlertRow
	args := []interface{}{}
	projectFilter := ""
	if projectID > 0 {
		projectFilter = " AND p.id = ?"
		args = append(args, projectID)
	}

	query := fmt.Sprintf(`
		SELECT
			t.id AS task_id,
			p.id AS project_id,
			COALESCE(p.project_name, '') AS project_name,
			t.title AS task_title,
			t.status AS status,
			t.due_date AS due_date,
			u.id AS assignee_user_id,
			COALESCE(u.user_name, 'Thành viên') AS assignee_name,
			COALESCE(u.email, '') AS assignee_email
		FROM task t
		JOIN project p ON p.id = t.project_id
		JOIN task_member tm ON tm.task_id = t.id
		JOIN user_account u ON u.id = tm.user_id
		WHERE UPPER(p.status) = 'ACTIVE'
		  AND UPPER(t.status) NOT IN ('DONE', 'CANCELLED')
		  AND t.due_date IS NOT NULL
		  AND UPPER(u.status) = 'ACTIVE'
		  AND TRIM(COALESCE(u.email, '')) <> ''
		  AND (p.owner_id = u.id OR EXISTS (
			  SELECT 1 FROM project_member pm
			  WHERE pm.project_id = p.id
			    AND pm.user_id = u.id
			    AND UPPER(pm.status) = 'ACTIVE'
			    AND pm.leave_at IS NULL
		  ))
		  %s
		ORDER BY t.due_date ASC, t.id ASC
	`, projectFilter)

	if err := r.db.WithContext(ctx).Raw(query, args...).Scan(&rows).Error; err != nil {
		return nil, err
	}

	now := time.Now()
	alerts := make([]taskmodel.TaskDeadlineAlert, 0, len(rows))
	for _, row := range rows {
		status := strings.ToUpper(strings.TrimSpace(row.Status))
		dueStr, _, dlStatus, dlLabel, _ := evaluateDeadline(row.DueDate, status, now)
		if dlStatus != "OVERDUE" && dlStatus != "DUE_TODAY" && dlStatus != "DUE_SOON" {
			continue
		}
		alerts = append(alerts, taskmodel.TaskDeadlineAlert{
			TaskID:         row.TaskID,
			ProjectID:      row.ProjectID,
			ProjectCode:    fmt.Sprintf("PRJ-%03d", row.ProjectID),
			ProjectName:    strings.TrimSpace(row.ProjectName),
			TaskTitle:      strings.TrimSpace(row.TaskTitle),
			Status:         status,
			DueDate:        dueStr,
			DeadlineStatus: dlStatus,
			DeadlineLabel:  dlLabel,
			AssigneeUserID: row.AssigneeID,
			AssigneeName:   strings.TrimSpace(row.AssigneeName),
			AssigneeEmail:  strings.TrimSpace(row.AssigneeEmail),
		})
	}
	return alerts, nil
}
