package task

import "time"

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hằng số trạng thái, công đoạn Systematic Review, chế độ nhóm, ưu tiên & loại bình luận
// - Cách hoạt động : Đồng bộ 100% chữ hoa với CHECK constraints trong MySQL 8.4
// - Lưu ý          : chk_task_status, chk_task_type, chk_task_work_mode, chk_task_priority, chk_task_comment_type
// --------------------------------------------------------------------------
const (
	StatusTodo       = "TODO"
	StatusInProgress = "IN_PROGRESS"
	StatusReview     = "REVIEW"
	StatusDone       = "DONE"
	StatusCancelled  = "CANCELLED"

	TypeResearchPlanning    = "RESEARCH_PLANNING"
	TypeLiteratureSearch    = "LITERATURE_SEARCH"
	TypeReferenceManagement = "REFERENCE_MANAGEMENT"
	TypeScreening           = "SCREENING"
	TypeDataExtraction      = "DATA_EXTRACTION"
	TypeQualityAssessment   = "QUALITY_ASSESSMENT"
	TypeDataSynthesis       = "DATA_SYNTHESIS"
	TypeWritingReporting    = "WRITING_REPORTING"
	TypeOther               = "OTHER"

	WorkModeIndividual = "INDIVIDUAL"
	WorkModeGroup      = "GROUP"

	PriorityLow    = "LOW"
	PriorityMedium = "MEDIUM"
	PriorityHigh   = "HIGH"
	PriorityUrgent = "URGENT"

	CommentTypeUser            = "USER"
	CommentTypeSystem          = "SYSTEM"
	CommentTypeRevisionRequest = "REVISION_REQUEST"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng task trong MySQL
// - Cách hoạt động : Lưu thông tin công việc, phân loại NCKH, mức ưu tiên, chế độ nhóm và hạn chót
// - Lưu ý          : MaxAssignees = 1 khi INDIVIDUAL; >= 2 khi GROUP (tự suy ra từ danh sách người nhận)
// --------------------------------------------------------------------------
type Task struct {
	ID           uint       `json:"id" gorm:"primaryKey"`
	ProjectID    uint       `json:"project_id" gorm:"column:project_id;not null;index"`
	CreatedBy    uint       `json:"created_by" gorm:"column:created_by;not null"`
	Title        string     `json:"title" gorm:"column:title;size:255;not null"`
	Description  string     `json:"description" gorm:"column:description;type:text"`
	TaskType     string     `json:"task_type" gorm:"column:task_type;size:50;not null;default:OTHER"`
	WorkMode     string     `json:"work_mode" gorm:"column:work_mode;size:20;not null;default:INDIVIDUAL"`
	MaxAssignees uint       `json:"max_assignees" gorm:"column:max_assignees;not null;default:1"`
	Priority     string     `json:"priority" gorm:"column:priority;size:20;not null;default:MEDIUM"`
	Status       string     `json:"status" gorm:"column:status;size:30;not null;default:TODO"`
	DueDate      *time.Time `json:"due_date" gorm:"column:due_date"`
	CreatedAt    time.Time  `json:"created_at" gorm:"column:created_at"`
	UpdatedAt    time.Time  `json:"updated_at" gorm:"column:updated_at"`
}

func (Task) TableName() string {
	return "task"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng task_member trong MySQL
// - Cách hoạt động : Liên kết N-N giữa task và user_account (ràng buộc UNIQUE task_id + user_id)
// - Lưu ý          : Tự động gỡ khi thành viên rời dự án đối với các task chưa kết toán
// --------------------------------------------------------------------------
type TaskMember struct {
	ID         uint      `json:"id" gorm:"primaryKey"`
	TaskID     uint      `json:"task_id" gorm:"column:task_id;not null;index"`
	UserID     uint      `json:"user_id" gorm:"column:user_id;not null;index"`
	AssignedAt time.Time `json:"assigned_at" gorm:"column:assigned_at;autoCreateTime"`
}

func (TaskMember) TableName() string {
	return "task_member"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng task_media trong MySQL
// - Cách hoạt động : Lưu liên kết tài liệu, mã nguồn hoặc minh chứng nộp bài cho task
// - Lưu ý          : Bị khóa thêm/xóa khi task đã DONE hoặc CANCELLED
// --------------------------------------------------------------------------
type TaskMedia struct {
	ID        uint      `json:"id" gorm:"primaryKey"`
	TaskID    uint      `json:"task_id" gorm:"column:task_id;not null;index"`
	FileName  string    `json:"file_name" gorm:"column:file_name;size:255;not null"`
	FileURL   string    `json:"file_url" gorm:"column:file_url;size:2048;not null"`
	MediaType string    `json:"media_type" gorm:"column:media_type;size:100"`
	CreatedAt time.Time `json:"created_at" gorm:"column:created_at;autoCreateTime"`
}

func (TaskMedia) TableName() string {
	return "task_media"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng task_subtask trong MySQL (Công việc nhỏ / Checklist)
// - Cách hoạt động : Lưu từng bước nhỏ thuộc 1 task để tính % tiến độ và kiểm soát trước REVIEW
// - Lưu ý          : IsCompleted ánh xạ kiểu TINYINT(1) trong MySQL
// --------------------------------------------------------------------------
type TaskSubtask struct {
	ID          uint       `json:"id" gorm:"primaryKey"`
	TaskID      uint       `json:"task_id" gorm:"column:task_id;not null;index"`
	Title       string     `json:"title" gorm:"column:title;size:255;not null"`
	IsCompleted bool       `json:"is_completed" gorm:"column:is_completed;not null;default:false"`
	CompletedBy *uint      `json:"completed_by" gorm:"column:completed_by"`
	CompletedAt *time.Time `json:"completed_at" gorm:"column:completed_at"`
	SortOrder   uint       `json:"sort_order" gorm:"column:sort_order;not null;default:0"`
	CreatedAt   time.Time  `json:"created_at" gorm:"column:created_at"`
	UpdatedAt   time.Time  `json:"updated_at" gorm:"column:updated_at"`
}

func (TaskSubtask) TableName() string {
	return "task_subtask"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng task_comment trong MySQL (Thảo luận & Nhật ký hợp nhất)
// - Cách hoạt động : Phân loại bằng CommentType (USER | SYSTEM | REVISION_REQUEST)
// - Lưu ý          : Chỉ Author hoặc Owner được xóa bình luận loại USER
// --------------------------------------------------------------------------
type TaskComment struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	TaskID      uint      `json:"task_id" gorm:"column:task_id;not null;index"`
	UserID      uint      `json:"user_id" gorm:"column:user_id;not null;index"`
	CommentType string    `json:"comment_type" gorm:"column:comment_type;size:30;not null;default:USER"`
	Content     string    `json:"content" gorm:"column:content;type:text;not null"`
	CreatedAt   time.Time `json:"created_at" gorm:"column:created_at"`
	UpdatedAt   time.Time `json:"updated_at" gorm:"column:updated_at"`
}

func (TaskComment) TableName() string {
	return "task_comment"
}
