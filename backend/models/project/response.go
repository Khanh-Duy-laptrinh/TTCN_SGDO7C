package project

type ProjectResponse struct {
	ID               uint   `json:"id"`
	Code             string `json:"code"`
	OwnerID          uint   `json:"owner_id"`
	IsOwner          bool   `json:"is_owner"`
	IsPrimaryOwner   bool   `json:"is_primary_owner"`
	MemberRole       string `json:"member_role"`
	Name             string `json:"name"`
	Description      string `json:"description"`
	Category         string `json:"category"`
	CategoryID       *uint  `json:"category_id"`
	Status           string `json:"status"`
	StatusLabel      string `json:"status_label"`
	Progress         int    `json:"progress"`
	TotalTasks       int64  `json:"total_tasks"`
	CompletedTasks   int64  `json:"completed_tasks"`
	MembersCount     int64  `json:"members_count"`
	ReferencesCount  int64  `json:"references_count"`
	ManuscriptsCount int64  `json:"manuscripts_count"`
	CreatedAt        string `json:"created_at"`
	UpdatedAt        string `json:"updated_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Dữ liệu phản hồi danh sách dự án kèm thống kê tổng quan và phân trang
// - Cách hoạt động : Trả về tối đa `Limit` dự án mỗi trang cùng `FilteredCount` để FE phân trang
// - Lưu ý          : TotalCount/ActiveCount/CompletedCount luôn đếm toàn bộ dự án của user
// --------------------------------------------------------------------------
type ProjectListResponse struct {
	Projects       []ProjectResponse `json:"projects"`
	TotalCount     int64             `json:"total_count"`
	ActiveCount    int64             `json:"active_count"`
	OnHoldCount    int64             `json:"on_hold_count"`
	CompletedCount int64             `json:"completed_count"`
	ArchivedCount  int64             `json:"archived_count"`
	FilteredCount  int64             `json:"filtered_count"`
	Page           int               `json:"page"`
	Limit          int               `json:"limit"`
}

type ProjectMemberResponse struct {
	ID             uint   `json:"id"`
	ProjectID      uint   `json:"project_id"`
	UserID         uint   `json:"user_id"`
	UserName       string `json:"user_name"`
	Email          string `json:"email"`
	AvatarURL      string `json:"avatar_url"`
	RoleName       string `json:"role_name"`
	MemberRole     string `json:"member_role"`
	IsOwner        bool   `json:"is_owner"`
	IsPrimaryOwner bool   `json:"is_primary_owner"`
	IsCurrent      bool   `json:"is_current"`
	Status         string `json:"status"`
	JoinedAt       string `json:"joined_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Dữ liệu lời mời tham gia dự án gửi tới người được mời (status = INVITED)
// - Cách hoạt động : Hiển thị tên đề tài, mã PRJ, lĩnh vực và thông tin Chủ nhiệm mời
// - Lưu ý          : Người dùng chỉ có quyền xem dữ liệu chi tiết dự án sau khi Chấp nhận
// --------------------------------------------------------------------------
type ProjectInvitationResponse struct {
	ID          uint   `json:"id"`
	ProjectID   uint   `json:"project_id"`
	ProjectCode string `json:"project_code"`
	ProjectName string `json:"project_name"`
	Description string `json:"description"`
	Category    string `json:"category"`
	OwnerID     uint   `json:"owner_id"`
	OwnerName   string `json:"owner_name"`
	OwnerEmail  string `json:"owner_email"`
	InvitedAt   string `json:"invited_at"`
}

