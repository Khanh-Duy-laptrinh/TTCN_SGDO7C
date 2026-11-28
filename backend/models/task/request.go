package task

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload tạo công việc mới trong dự án (chỉ Chủ nhiệm đề tài)
// - Cách hoạt động : Bắt buộc tiêu đề, loại việc, chế độ cá nhân/nhóm và hạn hoàn thành
// - Lưu ý          : AssigneeIDs có thể rỗng để tạo Task mở cho thành viên tự nhận
// --------------------------------------------------------------------------
type CreateTaskRequest struct {
	Title        string `json:"title" binding:"required,min=3,max=255"`
	Description  string `json:"description"`
	TaskType     string `json:"task_type" binding:"required,oneof=RESEARCH_PLANNING LITERATURE_SEARCH REFERENCE_MANAGEMENT SCREENING DATA_EXTRACTION QUALITY_ASSESSMENT DATA_SYNTHESIS WRITING_REPORTING OTHER"`
	WorkMode     string `json:"work_mode" binding:"required,oneof=INDIVIDUAL GROUP"`
	MaxAssignees uint   `json:"max_assignees"`
	DueDate      string `json:"due_date" binding:"required"`
	AssigneeIDs  []uint `json:"assignee_ids"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload cập nhật thông tin công việc (chỉ Chủ nhiệm đề tài)
// - Cách hoạt động : Các trường nil sẽ giữ nguyên giá trị cũ trong DB
// - Lưu ý          : AssigneeIDs là con trỏ slice để phân biệt "không đổi" (nil) và "xóa hết" ([])
// --------------------------------------------------------------------------
type UpdateTaskRequest struct {
	Title        string  `json:"title" binding:"omitempty,min=3,max=255"`
	Description  *string `json:"description"`
	TaskType     string  `json:"task_type" binding:"omitempty,oneof=RESEARCH_PLANNING LITERATURE_SEARCH REFERENCE_MANAGEMENT SCREENING DATA_EXTRACTION QUALITY_ASSESSMENT DATA_SYNTHESIS WRITING_REPORTING OTHER"`
	WorkMode     string  `json:"work_mode" binding:"omitempty,oneof=INDIVIDUAL GROUP"`
	MaxAssignees *uint   `json:"max_assignees"`
	DueDate      string  `json:"due_date"`
	AssigneeIDs  *[]uint `json:"assignee_ids"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload chuyển trạng thái công việc trên Kanban
// - Cách hoạt động : Kiểm tra enum 5 trạng thái chuẩn CHECK constraint trước khi vào Service
// - Lưu ý          : Quyền chuyển từng bước được siết chặt ở tầng Service
// --------------------------------------------------------------------------
type UpdateTaskStatusRequest struct {
	Status string `json:"status" binding:"required,oneof=TODO IN_PROGRESS REVIEW DONE CANCELLED"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload đính kèm liên kết minh chứng/tài liệu bàn giao cho công việc
// - Cách hoạt động : Lưu tên hiển thị, URL tài liệu và phân loại minh chứng
// - Lưu ý          : Chỉ hợp lệ khi task chưa kết toán (DONE) hoặc hủy (CANCELLED)
// --------------------------------------------------------------------------
type AddTaskMediaRequest struct {
	FileName  string `json:"file_name" binding:"required,min=1,max=255"`
	FileURL   string `json:"file_url" binding:"required,min=1,max=2048"`
	MediaType string `json:"media_type" binding:"max=100"`
}
