package project

import "time"

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hằng số trạng thái dự án và thành viên dự án
// - Cách hoạt động : Dùng chung cho validation, service, repo tránh lệch chữ hoa/thường
// - Lưu ý          : Đồng bộ 100% với chk_project_status và chk_project_member_status (INVITED/ACTIVE/LEFT)
// --------------------------------------------------------------------------
const (
	StatusActive    = "ACTIVE"
	StatusCompleted = "COMPLETED"
	StatusArchived  = "ARCHIVED"
	StatusOnHold    = "ON_HOLD"

	MemberStatusInvited = "INVITED"
	MemberStatusActive  = "ACTIVE"
	MemberStatusLeft    = "LEFT"

	MemberRoleOwner  = "OWNER"
	MemberRoleMember = "MEMBER"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng project trong MySQL
// - Cách hoạt động : CategoryID dùng *uint vì cột category_id cho phép NULL trong DB
// - Lưu ý          : Khai báo đầy đủ gorm:"column:..." để tránh GORM đổi sai tên cột
// --------------------------------------------------------------------------
type Project struct {
	ID          uint      `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	OwnerID     uint      `json:"owner_id" gorm:"column:owner_id;not null;index"`
	CategoryID  *uint     `json:"category_id" gorm:"column:category_id;index"`
	Name        string    `json:"name" gorm:"column:project_name;size:200;not null"`
	Description string    `json:"description" gorm:"column:description;type:text"`
	Status      string    `json:"status" gorm:"column:status;size:30;not null;default:ACTIVE"`
	CreatedAt   time.Time `json:"created_at" gorm:"column:created_at;autoCreateTime"`
	UpdatedAt   time.Time `json:"updated_at" gorm:"column:updated_at;autoUpdateTime"`
}

func (Project) TableName() string {
	return "project"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng project_member trong MySQL
// - Cách hoạt động : Quản lý thành viên dự án theo cơ chế xóa mềm (LEFT + leave_at)
//                    và phân vai trò nội bộ dự án (OWNER / MEMBER) qua cột member_role
// - Lưu ý          : Cặp (project_id, user_id) có ràng buộc UNIQUE trong DB
// --------------------------------------------------------------------------
type ProjectMember struct {
	ID         uint       `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	ProjectID  uint       `json:"project_id" gorm:"column:project_id;not null;index"`
	UserID     uint       `json:"user_id" gorm:"column:user_id;not null;index"`
	JoinedAt   time.Time  `json:"joined_at" gorm:"column:joined_at;autoCreateTime"`
	Status     string     `json:"status" gorm:"column:status;size:30;not null;default:INVITED"`
	MemberRole string     `json:"member_role" gorm:"column:member_role;size:20;not null;default:MEMBER"`
	LeaveAt    *time.Time `json:"leave_at" gorm:"column:leave_at"`
}

func (ProjectMember) TableName() string {
	return "project_member"
}
