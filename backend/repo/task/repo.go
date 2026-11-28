package task

import (
	"context"
	"errors"
	"strings"
	"time"

	taskmodel "openresearch-backend/models/task"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrTaskNotFound     = errors.New("không tìm thấy công việc trong dự án")
	ErrMediaNotFound    = errors.New("không tìm thấy tài liệu đính kèm của công việc")
	ErrTaskNotClaimable = errors.New("công việc hiện không ở trạng thái cho phép tự nhận")
	ErrAlreadyAssigned  = errors.New("bạn đã nhận hoặc đã được phân công vào công việc này")
	ErrTaskFull         = errors.New("công việc đã đủ số lượng thành viên thực hiện")
)

type Repository interface {
	ListByProject(ctx context.Context, projectID uint, viewerID uint, taskType string, workMode string, includeCancelled bool) ([]taskmodel.TaskResponse, error)
	FindByID(ctx context.Context, projectID uint, taskID uint, viewerID uint) (*taskmodel.TaskResponse, error)
	Create(ctx context.Context, t *taskmodel.Task, assigneeIDs []uint) error
	UpdateTaskAndAssignees(ctx context.Context, taskID uint, updates map[string]interface{}, assigneeIDs *[]uint) error
	ClaimTask(ctx context.Context, projectID uint, taskID uint, userID uint) error
	UpdateStatus(ctx context.Context, taskID uint, newStatus string) error
	AddMedia(ctx context.Context, media *taskmodel.TaskMedia) error
	DeleteMedia(ctx context.Context, taskID uint, mediaID uint) error
	CountProjectProgress(ctx context.Context, projectID uint) (totalValid int64, doneCount int64, overdueCount int64, cancelledCount int64, progress int, err error)
}

type repository struct {
	db *gorm.DB
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

type assigneeRow struct {
	TaskID     uint      `gorm:"column:task_id"`
	UserID     uint      `gorm:"column:user_id"`
	UserName   string    `gorm:"column:user_name"`
	Email      string    `gorm:"column:email"`
	AvatarURL  string    `gorm:"column:avatar_url"`
	IsOwner    bool      `gorm:"column:is_owner"`
	AssignedAt time.Time `gorm:"column:assigned_at"`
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
// [CƠ CHẾ]: Nạp kèm danh sách thành viên (task_member) và minh chứng (task_media) theo lô
// - Cách hoạt động : Gom toàn bộ taskID rồi truy vấn 2 câu batch tránh N+1 query trên MySQL
// - Lưu ý          : Tính toán sẵn is_overdue, is_assignee và can_claim theo viewerID
// --------------------------------------------------------------------------
func (r *repository) hydrateTasks(ctx context.Context, tasks []taskmodel.Task, viewerID uint) ([]taskmodel.TaskResponse, error) {
	if len(tasks) == 0 {
		return []taskmodel.TaskResponse{}, nil
	}

	taskIDs := make([]uint, 0, len(tasks))
	for _, t := range tasks {
		taskIDs = append(taskIDs, t.ID)
	}

	// 1. Truy vấn hàng loạt người được phân công kèm thông tin user và cờ chủ nhiệm
	var assigneeRows []assigneeRow
	assigneeQuery := `
		SELECT
			tm.task_id,
			tm.user_id,
			COALESCE(u.user_name, 'Thành viên') AS user_name,
			COALESCE(u.email, '') AS email,
			COALESCE(u.avatar_url, '') AS avatar_url,
			(p.owner_id = tm.user_id) AS is_owner,
			tm.assigned_at
		FROM task_member tm
		JOIN task t ON t.id = tm.task_id
		JOIN project p ON p.id = t.project_id
		JOIN user_account u ON u.id = tm.user_id
		WHERE tm.task_id IN ?
		ORDER BY is_owner DESC, tm.assigned_at ASC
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
			UserID:     row.UserID,
			UserName:   row.UserName,
			Email:      row.Email,
			AvatarURL:  row.AvatarURL,
			IsOwner:    row.IsOwner,
			AssignedAt: assignedStr,
		})
	}

	// 2. Truy vấn hàng loạt tài liệu/minh chứng đính kèm của các task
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

	now := time.Now()
	result := make([]taskmodel.TaskResponse, 0, len(tasks))
	for _, t := range tasks {
		status := strings.ToUpper(strings.TrimSpace(t.Status))
		taskType := strings.ToUpper(strings.TrimSpace(t.TaskType))
		workMode := strings.ToUpper(strings.TrimSpace(t.WorkMode))
		maxAssignees := t.MaxAssignees
		if workMode == taskmodel.WorkModeIndividual || maxAssignees == 0 {
			maxAssignees = 1
		}

		assignees := assigneeMap[t.ID]
		if assignees == nil {
			assignees = []taskmodel.TaskAssigneeResponse{}
		}
		mediaList := mediaMap[t.ID]
		if mediaList == nil {
			mediaList = []taskmodel.TaskMediaResponse{}
		}

		dueDateStr := ""
		isOverdue := false
		if t.DueDate != nil {
			dueDateStr = t.DueDate.Format("2006-01-02")
			if status != taskmodel.StatusDone && status != taskmodel.StatusCancelled && now.After(*t.DueDate) {
				isOverdue = true
			}
		}

		isAssignee := false
		for _, a := range assignees {
			if viewerID > 0 && a.UserID == viewerID {
				isAssignee = true
				break
			}
		}

		canClaim := viewerID > 0 &&
			!isAssignee &&
			(status == taskmodel.StatusTodo || status == taskmodel.StatusInProgress) &&
			uint(len(assignees)) < maxAssignees

		result = append(result, taskmodel.TaskResponse{
			ID:            t.ID,
			ProjectID:     t.ProjectID,
			CreatedBy:     t.CreatedBy,
			Title:         t.Title,
			Description:   t.Description,
			TaskType:      taskType,
			TaskTypeLabel: taskTypeLabel(taskType),
			WorkMode:      workMode,
			WorkModeLabel: workModeLabel(workMode),
			MaxAssignees:  maxAssignees,
			Status:        status,
			StatusLabel:   taskStatusLabel(status),
			DueDate:       dueDateStr,
			IsOverdue:     isOverdue,
			IsAssignee:    isAssignee,
			CanClaim:      canClaim,
			Assignees:     assignees,
			Media:         mediaList,
			CreatedAt:     t.CreatedAt.Format("2006-01-02 15:04"),
			UpdatedAt:     t.UpdatedAt.Format("2006-01-02 15:04"),
		})
	}

	return result, nil
}

func (r *repository) ListByProject(ctx context.Context, projectID uint, viewerID uint, taskType string, workMode string, includeCancelled bool) ([]taskmodel.TaskResponse, error) {
	query := r.db.WithContext(ctx).Model(&taskmodel.Task{}).Where("project_id = ?", projectID)

	if !includeCancelled {
		query = query.Where("UPPER(status) <> ?", taskmodel.StatusCancelled)
	}
	if cleanType := strings.ToUpper(strings.TrimSpace(taskType)); cleanType != "" && cleanType != "ALL" {
		query = query.Where("UPPER(task_type) = ?", cleanType)
	}
	if cleanMode := strings.ToUpper(strings.TrimSpace(workMode)); cleanMode != "" && cleanMode != "ALL" {
		query = query.Where("UPPER(work_mode) = ?", cleanMode)
	}

	var tasks []taskmodel.Task
	if err := query.Order("due_date ASC, id DESC").Find(&tasks).Error; err != nil {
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

func (r *repository) Create(ctx context.Context, t *taskmodel.Task, assigneeIDs []uint) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(t).Error; err != nil {
			return err
		}

		if len(assigneeIDs) > 0 {
			now := time.Now()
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
// [CƠ CHẾ]: Tự nhận công việc (Claim) an toàn trước xung đột đồng thời
// - Cách hoạt động : Khóa dòng task bằng FOR UPDATE, kiểm tra còn chỗ trống và chưa nhận,
//                    thêm bản ghi task_member và tự động chuyển task sang IN_PROGRESS
// - Lưu ý          : Chống race condition khi nhiều thành viên cùng bấm nhận task cuối cùng
// --------------------------------------------------------------------------
func (r *repository) ClaimTask(ctx context.Context, projectID uint, taskID uint, userID uint) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var t taskmodel.Task
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND project_id = ?", taskID, projectID).
			First(&t).Error
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrTaskNotFound
			}
			return err
		}

		status := strings.ToUpper(strings.TrimSpace(t.Status))
		if status != taskmodel.StatusTodo && status != taskmodel.StatusInProgress {
			return ErrTaskNotClaimable
		}

		var alreadyCount int64
		if err := tx.Model(&taskmodel.TaskMember{}).
			Where("task_id = ? AND user_id = ?", taskID, userID).
			Count(&alreadyCount).Error; err != nil {
			return err
		}
		if alreadyCount > 0 {
			return ErrAlreadyAssigned
		}

		var currentCount int64
		if err := tx.Model(&taskmodel.TaskMember{}).
			Where("task_id = ?", taskID).
			Count(&currentCount).Error; err != nil {
			return err
		}
		maxAssignees := t.MaxAssignees
		if strings.ToUpper(strings.TrimSpace(t.WorkMode)) == taskmodel.WorkModeIndividual || maxAssignees == 0 {
			maxAssignees = 1
		}
		if currentCount >= int64(maxAssignees) {
			return ErrTaskFull
		}

		now := time.Now()
		member := taskmodel.TaskMember{
			TaskID:     taskID,
			UserID:     userID,
			AssignedAt: now,
		}
		if err := tx.Create(&member).Error; err != nil {
			return err
		}

		return tx.Model(&taskmodel.Task{}).
			Where("id = ?", taskID).
			Updates(map[string]interface{}{
				"status":     taskmodel.StatusInProgress,
				"updated_at": now,
			}).Error
	})
}

func (r *repository) UpdateStatus(ctx context.Context, taskID uint, newStatus string) error {
	return r.db.WithContext(ctx).Model(&taskmodel.Task{}).
		Where("id = ?", taskID).
		Updates(map[string]interface{}{
			"status":     strings.ToUpper(strings.TrimSpace(newStatus)),
			"updated_at": time.Now(),
		}).Error
}

func (r *repository) AddMedia(ctx context.Context, media *taskmodel.TaskMedia) error {
	return r.db.WithContext(ctx).Create(media).Error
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
