package task

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thông tin thành viên đang phụ trách một công việc
// - Cách hoạt động : Gộp thông tin từ task_member, user_account và cờ is_owner của dự án
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
type TaskAssigneeResponse struct {
	UserID     uint   `json:"user_id"`
	UserName   string `json:"user_name"`
	Email      string `json:"email"`
	AvatarURL  string `json:"avatar_url"`
	IsOwner    bool   `json:"is_owner"`
	AssignedAt string `json:"assigned_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thông tin tài liệu/minh chứng đính kèm của một công việc
// - Cách hoạt động : Ánh xạ bản ghi task_media trả về cho giao diện thẻ và modal chi tiết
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
// [CƠ CHẾ]: Dữ liệu chi tiết một công việc hiển thị trên bảng Kanban 4 cột
// - Cách hoạt động : Bao gồm trạng thái, nhãn tiếng Việt, danh sách người nhận, minh chứng
//                    và các cờ nghiệp vụ (is_overdue, is_assignee, can_claim)
// - Lưu ý          : DueDate định dạng YYYY-MM-DD phục vụ hiển thị và input date
// --------------------------------------------------------------------------
type TaskResponse struct {
	ID            uint                   `json:"id"`
	ProjectID     uint                   `json:"project_id"`
	CreatedBy     uint                   `json:"created_by"`
	Title         string                 `json:"title"`
	Description   string                 `json:"description"`
	TaskType      string                 `json:"task_type"`
	TaskTypeLabel string                 `json:"task_type_label"`
	WorkMode      string                 `json:"work_mode"`
	WorkModeLabel string                 `json:"work_mode_label"`
	MaxAssignees  uint                   `json:"max_assignees"`
	Status        string                 `json:"status"`
	StatusLabel   string                 `json:"status_label"`
	DueDate       string                 `json:"due_date"`
	IsOverdue     bool                   `json:"is_overdue"`
	IsAssignee    bool                   `json:"is_assignee"`
	CanClaim      bool                   `json:"can_claim"`
	Assignees     []TaskAssigneeResponse `json:"assignees"`
	Media         []TaskMediaResponse    `json:"media"`
	CreatedAt     string                 `json:"created_at"`
	UpdatedAt     string                 `json:"updated_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Dữ liệu phản hồi danh sách công việc kèm thống kê tiến độ dự án
// - Cách hoạt động : Progress tính theo công thức DONE / (TotalTasks - CancelledTasks) * 100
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
