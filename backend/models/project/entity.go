package project

import "time"

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hằng số trạng thái dự án và thành viên dự án
// - Cách hoạt động : Dùng chung cho validation, service, repo tránh lệch chữ hoa/thường
// - Lưu ý          : Đồng bộ 100% với chk_project_status (ACTIVE/COMPLETED/ARCHIVED/ON_HOLD) và project_member.status
// --------------------------------------------------------------------------
const (
	StatusActive    = "ACTIVE"
	StatusCompleted = "COMPLETED"
	StatusArchived  = "ARCHIVED"
	StatusOnHold    = "ON_HOLD"

	MemberStatusActive = "ACTIVE"
	MemberStatusLeft   = "LEFT"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng project trong MySQL
// - Cách hoạt động : CategoryID dùng *uint vì cột category_id cho phép NULL trong DB
// - Lưu ý          : Cột project_name trong DB được ánh xạ vào trường Name
// --------------------------------------------------------------------------
type Project struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	OwnerID     uint      `json:"owner_id" gorm:"not null"`
	CategoryID  *uint     `json:"category_id" gorm:"column:category_id"`
	Name        string    `json:"name" gorm:"column:project_name;not null"`
	Description string    `json:"description"`
	Status      string    `json:"status" gorm:"column:status;size:30;not null;default:ACTIVE"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

func (Project) TableName() string {
	return "project"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng project_member trong MySQL
// - Cách hoạt động : Quản lý thành viên dự án theo cơ chế xóa mềm (LEFT + leave_at)
// - Lưu ý          : Cặp (project_id, user_id) có ràng buộc UNIQUE trong DB
// --------------------------------------------------------------------------
type ProjectMember struct {
	ID        uint       `json:"id" gorm:"primaryKey"`
	ProjectID uint       `json:"project_id" gorm:"column:project_id;not null;index"`
	UserID    uint       `json:"user_id" gorm:"column:user_id;not null;index"`
	JoinedAt  time.Time  `json:"joined_at" gorm:"column:joined_at;autoCreateTime"`
	Status    string     `json:"status" gorm:"column:status;size:50"`
	LeaveAt   *time.Time `json:"leave_at" gorm:"column:leave_at"`
}

func (ProjectMember) TableName() string {
	return "project_member"
}
