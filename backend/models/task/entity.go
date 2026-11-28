package task

import "time"

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hằng số trạng thái, loại công việc và chế độ làm việc của Task
// - Cách hoạt động : Đồng bộ 100% chữ hoa với CHECK constraints trong MySQL 8.4
// - Lưu ý          : chk_task_status, chk_task_type, chk_task_work_mode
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
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng task trong MySQL
// - Cách hoạt động : Lưu thông tin công việc, phân loại nghiên cứu, chế độ nhóm và hạn chót
// - Lưu ý          : MaxAssignees = 1 khi INDIVIDUAL; >= 2 khi GROUP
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
// - Lưu ý          : Tự động xóa khi thành viên rời dự án đối với các task chưa kết toán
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
