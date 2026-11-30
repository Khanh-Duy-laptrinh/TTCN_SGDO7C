package task

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload tạo công việc mới trong dự án (chỉ Chủ nhiệm đề tài)
// - Cách hoạt động : Bắt buộc tiêu đề, loại việc, hạn hoàn thành và ít nhất 1 người nhận
// - Lưu ý          : Hệ thống tự suy ra work_mode/max_assignees dựa trên số lượng assignee_ids
// --------------------------------------------------------------------------
type CreateTaskRequest struct {
	Title        string   `json:"title" binding:"required,min=3,max=255"`
	Description  string   `json:"description"`
	TaskType     string   `json:"task_type" binding:"required,oneof=RESEARCH_PLANNING LITERATURE_SEARCH REFERENCE_MANAGEMENT SCREENING DATA_EXTRACTION QUALITY_ASSESSMENT DATA_SYNTHESIS WRITING_REPORTING OTHER"`
	WorkMode     string   `json:"work_mode" binding:"omitempty,oneof=INDIVIDUAL GROUP"`
	MaxAssignees uint     `json:"max_assignees"`
	Priority     string   `json:"priority" binding:"omitempty,oneof=LOW MEDIUM HIGH URGENT"`
	DueDate      string   `json:"due_date" binding:"required"`
	AssigneeIDs  []uint   `json:"assignee_ids" binding:"required,min=1"`
	Subtasks     []string `json:"subtasks"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload cập nhật thông tin công việc (chỉ Chủ nhiệm đề tài)
// - Cách hoạt động : Các trường nil sẽ giữ nguyên giá trị cũ trong DB
// - Lưu ý          : AssigneeIDs là con trỏ slice để chỉ đồng bộ lại khi người dùng có truyền lên
// --------------------------------------------------------------------------
type UpdateTaskRequest struct {
	Title        string  `json:"title" binding:"omitempty,min=3,max=255"`
	Description  *string `json:"description"`
	TaskType     string  `json:"task_type" binding:"omitempty,oneof=RESEARCH_PLANNING LITERATURE_SEARCH REFERENCE_MANAGEMENT SCREENING DATA_EXTRACTION QUALITY_ASSESSMENT DATA_SYNTHESIS WRITING_REPORTING OTHER"`
	WorkMode     string  `json:"work_mode" binding:"omitempty,oneof=INDIVIDUAL GROUP"`
	MaxAssignees *uint   `json:"max_assignees"`
	Priority     string  `json:"priority" binding:"omitempty,oneof=LOW MEDIUM HIGH URGENT"`
	DueDate      string  `json:"due_date"`
	AssigneeIDs  *[]uint `json:"assignee_ids"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload chuyển trạng thái công việc khi kéo-thả trên Kanban
// - Cách hoạt động : Kiểm tra enum 5 trạng thái và nhận thêm revision_note khi trả bài
// - Lưu ý          : Quyền kéo từng cột được kiểm soát chặt ở tầng Service
// --------------------------------------------------------------------------
type UpdateTaskStatusRequest struct {
	Status       string `json:"status" binding:"required,oneof=TODO IN_PROGRESS REVIEW DONE CANCELLED"`
	RevisionNote string `json:"revision_note" binding:"max=2000"`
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

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload thêm công việc nhỏ (Subtask) vào một công việc (chỉ Owner)
// - Cách hoạt động : Nhận tiêu đề ngắn gọn cho từng bước nhỏ trong checklist
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
type CreateSubtaskRequest struct {
	Title string `json:"title" binding:"required,min=1,max=255"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Payload gửi bình luận trao đổi mới vào trong công việc
// - Cách hoạt động : Nhận nội dung văn bản từ Owner hoặc Assignee của task đó
// - Lưu ý          : Giới hạn tối đa 5000 ký tự
// --------------------------------------------------------------------------
type CreateCommentRequest struct {
	Content string `json:"content" binding:"required,min=1,max=5000"`
}
