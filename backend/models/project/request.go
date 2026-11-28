package project

type CreateProjectRequest struct {
	Name        string `json:"name" binding:"required,min=3,max=200"`
	Description string `json:"description"`
	Category    string `json:"category"`
	CategoryID  uint   `json:"category_id"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload cập nhật thông tin dự án và chuyển quyền Chủ nhiệm đề tài
// - Cách hoạt động : Các trường không truyền lên sẽ giữ nguyên giá trị cũ trong DB
// - Lưu ý          : NewOwnerID > 0 và khác owner hiện tại sẽ kích hoạt luồng đổi chủ
// --------------------------------------------------------------------------
type UpdateProjectRequest struct {
	Name        string  `json:"name" binding:"omitempty,min=3,max=200"`
	Description *string `json:"description"`
	Category    string  `json:"category"`
	CategoryID  uint    `json:"category_id"`
	Status      string  `json:"status" binding:"omitempty,oneof=ACTIVE COMPLETED ARCHIVED ON_HOLD"`
	NewOwnerID  uint    `json:"new_owner_id"`
}

type AddMemberRequest struct {
	Email  string `json:"email" binding:"omitempty,email"`
	UserID uint   `json:"user_id" binding:"omitempty"`
}

