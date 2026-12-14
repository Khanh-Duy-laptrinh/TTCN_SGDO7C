package task

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thông tin thành viên đang phụ trách một công việc
// - Cách hoạt động : Gộp thông tin từ task_member, user_account và cờ is_owner của dự án
// - Lưu ý          : Dùng UserID để Frontend ánh xạ màu định danh nhất quán
// --------------------------------------------------------------------------
type TaskAssigneeResponse struct {
	UserID         uint   `json:"user_id"`
	UserName       string `json:"user_name"`
	Email          string `json:"email"`
	AvatarURL      string `json:"avatar_url"`
	IsOwner        bool   `json:"is_owner"`
	IsPrimaryOwner bool   `json:"is_primary_owner"`
	AssignedAt     string `json:"assigned_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thông tin tài liệu/minh chứng đính kèm của một công việc
// - Cách hoạt động : Ánh xạ bản ghi task_media trả về cho thẻ và modal chi tiết
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
type TaskMediaResponse struct {
	ID        uint   `json:"id"`
	TaskID    uint   `json:"task_id"`
	FileName  string `json:"file_name"`
	FileURL   string `json:"file_url"`
	MediaType string `json:"media_type"`
	CreatedAt string `json:"created_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thông tin một công việc nhỏ (Checklist / Subtask) thuộc Task
// - Cách hoạt động : Cho biết tiến độ từng bước và ai là người đã tích hoàn thành
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
type TaskSubtaskResponse struct {
	ID              uint   `json:"id"`
	TaskID          uint   `json:"task_id"`
	Title           string `json:"title"`
	IsCompleted     bool   `json:"is_completed"`
	CompletedBy     *uint  `json:"completed_by"`
	CompletedByName string `json:"completed_by_name"`
	CompletedAt     string `json:"completed_at"`
	SortOrder       uint   `json:"sort_order"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thông tin một mục trong luồng Thảo luận & Nhật ký hợp nhất của Task
// - Cách hoạt động : Phân loại bằng comment_type (USER | SYSTEM | REVISION_REQUEST)
// - Lưu ý          : IsCurrentUser hỗ trợ UI phân biệt tin nhắn của chính mình để cho phép xóa
// --------------------------------------------------------------------------
type TaskCommentResponse struct {
	ID             uint   `json:"id"`
	TaskID         uint   `json:"task_id"`
	UserID         uint   `json:"user_id"`
	UserName       string `json:"user_name"`
	Email          string `json:"email"`
	AvatarURL      string `json:"avatar_url"`
	IsOwner        bool   `json:"is_owner"`
	IsPrimaryOwner bool   `json:"is_primary_owner"`
	IsCurrentUser  bool   `json:"is_current_user"`
	CommentType    string `json:"comment_type"`
	Content        string `json:"content"`
	CreatedAt      string `json:"created_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Dữ liệu chi tiết một công việc hiển thị trên bảng Kanban 4 cột
// - Cách hoạt động : Bao gồm mức độ ưu tiên, cảnh báo hạn 3 cấp, tiến độ nội bộ từ subtask,
//                    danh sách thành viên đảm nhận, minh chứng và số lượng bình luận
// - Lưu ý          : DeadlineStatus gồm OVERDUE | DUE_TODAY | DUE_SOON | NORMAL
// --------------------------------------------------------------------------
type TaskResponse struct {
	ID                     uint                   `json:"id"`
	ProjectID              uint                   `json:"project_id"`
	CreatedBy              uint                   `json:"created_by"`
	Title                  string                 `json:"title"`
	Description            string                 `json:"description"`
	TaskType               string                 `json:"task_type"`
	TaskTypeLabel          string                 `json:"task_type_label"`
	WorkMode               string                 `json:"work_mode"`
	WorkModeLabel          string                 `json:"work_mode_label"`
	MaxAssignees           uint                   `json:"max_assignees"`
	Priority               string                 `json:"priority"`
	PriorityLabel          string                 `json:"priority_label"`
	Status                 string                 `json:"status"`
	StatusLabel            string                 `json:"status_label"`
	DueDate                string                 `json:"due_date"`
	IsOverdue              bool                   `json:"is_overdue"`
	DeadlineStatus         string                 `json:"deadline_status"`
	DeadlineLabel          string                 `json:"deadline_label"`
	DaysRemaining          int                    `json:"days_remaining"`
	IsAssignee             bool                   `json:"is_assignee"`
	TaskProgress           int                    `json:"task_progress"`
	SubtasksCount          int                    `json:"subtasks_count"`
	CompletedSubtasksCount int                    `json:"completed_subtasks_count"`
	CommentsCount          int                    `json:"comments_count"`
	Assignees              []TaskAssigneeResponse `json:"assignees"`
	Subtasks               []TaskSubtaskResponse  `json:"subtasks"`
	Media                  []TaskMediaResponse    `json:"media"`
	CreatedAt              string                 `json:"created_at"`
	UpdatedAt              string                 `json:"updated_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Dữ liệu phản hồi danh sách công việc kèm thống kê tiến độ dự án
// - Cách hoạt động : Progress tính theo công thức DONE / (TotalTasks) * 100
// - Lưu ý          : TotalTasks đã loại trừ các công việc CANCELLED
// --------------------------------------------------------------------------
type TaskListResponse struct {
	Tasks          []TaskResponse `json:"tasks"`
	TotalTasks     int64          `json:"total_tasks"`
	DoneTasks      int64          `json:"done_tasks"`
	OverdueTasks   int64          `json:"overdue_tasks"`
	CancelledTasks int64          `json:"cancelled_tasks"`
	Progress       int            `json:"progress"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bản ghi cảnh báo hạn công việc phục vụ gửi Email nhắc hạn SMTP
// - Cách hoạt động : Kết hợp thông tin task chưa kết toán (OVERDUE/DUE_TODAY/DUE_SOON)
//                    với thông tin dự án ACTIVE và từng thành viên đang phụ trách
// - Lưu ý          : Dùng chung cho nút nhắc thủ công và worker quét định kỳ 6 giờ
// --------------------------------------------------------------------------
type TaskDeadlineAlert struct {
	TaskID         uint   `json:"task_id"`
	ProjectID      uint   `json:"project_id"`
	ProjectCode    string `json:"project_code"`
	ProjectName    string `json:"project_name"`
	TaskTitle      string `json:"task_title"`
	Status         string `json:"status"`
	DueDate        string `json:"due_date"`
	DeadlineStatus string `json:"deadline_status"`
	DeadlineLabel  string `json:"deadline_label"`
	AssigneeUserID uint   `json:"assignee_user_id"`
	AssigneeName   string `json:"assignee_name"`
	AssigneeEmail  string `json:"assignee_email"`
}
