package ai

import (
	"context"
	"time"

	aimodel "openresearch-backend/models/ai"
	papermodel "openresearch-backend/models/paper"
	rsd "openresearch-backend/models/rsdocument"

	"gorm.io/gorm"
)

// AuthorizedTaskItem đại diện một công việc hợp lệ mà user hiện tại ĐƯỢC PHÉP nhìn thấy
type AuthorizedTaskItem struct {
	TaskID            uint       `gorm:"column:task_id"`
	ProjectID         uint       `gorm:"column:project_id"`
	ProjectCode       string     `gorm:"column:project_code"`
	ProjectName       string     `gorm:"column:project_name"`
	Title             string     `gorm:"column:title"`
	Description       string     `gorm:"column:description"`
	TaskType          string     `gorm:"column:task_type"`
	Priority          string     `gorm:"column:priority"`
	Status            string     `gorm:"column:status"`
	DueDate           *time.Time `gorm:"column:due_date"`
	SubtasksTotal     int64      `gorm:"column:subtasks_total"`
	SubtasksCompleted int64      `gorm:"column:subtasks_completed"`
}

// AuthorizedManuscriptContext gói đầy đủ dữ liệu bản thảo mới nhất phục vụ AI chấm chuẩn khoa học
type AuthorizedManuscriptContext struct {
	Paper       papermodel.Paper
	Template    *papermodel.Template
	Version     *papermodel.Version
	Citations   []papermodel.VersionCitation
	ProjectRefs []rsd.Entity
}

type Repository interface {
	CreateSession(ctx context.Context, session *aimodel.ChatSession) error
	GetSessionByID(ctx context.Context, sessionID uint) (*aimodel.ChatSession, error)
	ListSessionsByUser(ctx context.Context, userID uint, projectID *uint, globalOnly bool) ([]aimodel.ChatSessionResponse, error)
	TouchSession(ctx context.Context, sessionID uint) error
	DeleteSessionByUser(ctx context.Context, sessionID uint, userID uint) (int64, error)

	CreateMessage(ctx context.Context, msg *aimodel.ChatMessage) error
	ListMessagesBySession(ctx context.Context, sessionID uint, limit int) ([]aimodel.ChatMessage, error)
	ListRecentMessagesForContext(ctx context.Context, sessionID uint, limit int) ([]aimodel.ChatMessage, error)

	GetDocumentByID(ctx context.Context, docID uint) (*rsd.Entity, error)
	CanUserViewDocument(ctx context.Context, docID uint, userID uint) (bool, error)
	UpdateDocumentRAGState(ctx context.Context, docID uint, updates map[string]interface{}) error
	GetProjectReferenceDocIDs(ctx context.Context, projectID uint, viewerUserID uint) ([]uint, error)
	GetProjectReferenceDocs(ctx context.Context, projectID uint, viewerUserID uint) ([]rsd.Entity, error)

	GetAuthorizedProjectTasks(ctx context.Context, projectID uint, userID uint, isOwner bool) ([]AuthorizedTaskItem, error)
	GetAuthorizedGlobalTasks(ctx context.Context, userID uint) ([]AuthorizedTaskItem, error)
	GetAuthorizedManuscriptContext(ctx context.Context, projectID uint, paperID uint, versionID *uint, viewerUserID uint) (*AuthorizedManuscriptContext, error)
}

type repository struct {
	db *gorm.DB
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

func (r *repository) CreateSession(ctx context.Context, session *aimodel.ChatSession) error {
	return r.db.WithContext(ctx).Create(session).Error
}

func (r *repository) GetSessionByID(ctx context.Context, sessionID uint) (*aimodel.ChatSession, error) {
	var s aimodel.ChatSession
	err := r.db.WithContext(ctx).Where("id = ?", sessionID).First(&s).Error
	if err != nil {
		return nil, err
	}
	return &s, nil
}

func (r *repository) ListSessionsByUser(ctx context.Context, userID uint, projectID *uint, globalOnly bool) ([]aimodel.ChatSessionResponse, error) {
	type row struct {
		ID           uint
		ProjectID    *uint
		ProjectName  string
		Title        string
		MessageCount int64
		CreatedAt    time.Time
		UpdatedAt    time.Time
	}

	q := r.db.WithContext(ctx).
		Table("chatsession AS cs").
		Select(`
			cs.id,
			cs.project_id,
			COALESCE(p.project_name, '') AS project_name,
			COALESCE(NULLIF(cs.title, ''), 'Phiên trò chuyện mới') AS title,
			(SELECT COUNT(*) FROM chat_message cm WHERE cm.session_id = cs.id) AS message_count,
			cs.created_at,
			cs.updated_at
		`).
		Joins("LEFT JOIN project p ON p.id = cs.project_id").
		Where("cs.user_id = ?", userID)

	if globalOnly {
		q = q.Where("cs.project_id IS NULL")
	} else if projectID != nil && *projectID > 0 {
		q = q.Where("cs.project_id = ?", *projectID)
	}

	var rows []row
	if err := q.Order("cs.updated_at DESC, cs.id DESC").Limit(40).Scan(&rows).Error; err != nil {
		return nil, err
	}

	out := make([]aimodel.ChatSessionResponse, 0, len(rows))
	for _, item := range rows {
		code := ""
		if item.ProjectID != nil && *item.ProjectID > 0 {
			code = formatProjectCode(*item.ProjectID)
		}
		out = append(out, aimodel.ChatSessionResponse{
			ID:           item.ID,
			ProjectID:    item.ProjectID,
			ProjectCode:  code,
			ProjectName:  item.ProjectName,
			Title:        item.Title,
			MessageCount: item.MessageCount,
			CreatedAt:    item.CreatedAt.Format("2006-01-02 15:04"),
			UpdatedAt:    item.UpdatedAt.Format("2006-01-02 15:04"),
		})
	}
	return out, nil
}

func formatProjectCode(projectID uint) string {
	if projectID == 0 {
		return ""
	}
	s := ""
	if projectID < 10 {
		s = "00" + uintToStr(projectID)
	} else if projectID < 100 {
		s = "0" + uintToStr(projectID)
	} else {
		s = uintToStr(projectID)
	}
	return "PRJ-" + s
}

func uintToStr(n uint) string {
	if n == 0 {
		return "0"
	}
	buf := [20]byte{}
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}

func (r *repository) TouchSession(ctx context.Context, sessionID uint) error {
	return r.db.WithContext(ctx).
		Model(&aimodel.ChatSession{}).
		Where("id = ?", sessionID).
		Update("updated_at", time.Now()).Error
}

func (r *repository) DeleteSessionByUser(ctx context.Context, sessionID uint, userID uint) (int64, error) {
	tx := r.db.WithContext(ctx).Where("id = ? AND user_id = ?", sessionID, userID).Delete(&aimodel.ChatSession{})
	return tx.RowsAffected, tx.Error
}

func (r *repository) CreateMessage(ctx context.Context, msg *aimodel.ChatMessage) error {
	return r.db.WithContext(ctx).Create(msg).Error
}

func (r *repository) ListMessagesBySession(ctx context.Context, sessionID uint, limit int) ([]aimodel.ChatMessage, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	var msgs []aimodel.ChatMessage
	err := r.db.WithContext(ctx).
		Where("session_id = ?", sessionID).
		Order("created_at ASC, id ASC").
		Limit(limit).
		Find(&msgs).Error
	return msgs, err
}

func (r *repository) ListRecentMessagesForContext(ctx context.Context, sessionID uint, limit int) ([]aimodel.ChatMessage, error) {
	if limit <= 0 {
		limit = 10
	}
	var desc []aimodel.ChatMessage
	if err := r.db.WithContext(ctx).
		Where("session_id = ?", sessionID).
		Order("created_at DESC, id DESC").
		Limit(limit).
		Find(&desc).Error; err != nil {
		return nil, err
	}
	// Đảo ngược lại đúng trình tự thời gian cũ -> mới để truyền cho Gemini
	for i, j := 0, len(desc)-1; i < j; i, j = i+1, j-1 {
		desc[i], desc[j] = desc[j], desc[i]
	}
	return desc, nil
}

func (r *repository) GetDocumentByID(ctx context.Context, docID uint) (*rsd.Entity, error) {
	var doc rsd.Entity
	err := r.db.WithContext(ctx).Where("id = ?", docID).First(&doc).Error
	if err != nil {
		return nil, err
	}
	return &doc, nil
}

func (r *repository) CanUserViewDocument(ctx context.Context, docID uint, userID uint) (bool, error) {
	if docID == 0 || userID == 0 {
		return false, nil
	}
	var count int64
	args := append([]interface{}{docID}, rsd.GlobalDocumentVisibilityArgs(userID)...)
	query := "SELECT COUNT(*) FROM research_document rd WHERE rd.id = ? AND " + rsd.GlobalDocumentVisibilitySQL("rd")
	if err := r.db.WithContext(ctx).Raw(query, args...).Scan(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

func (r *repository) UpdateDocumentRAGState(ctx context.Context, docID uint, updates map[string]interface{}) error {
	if len(updates) == 0 {
		return nil
	}
	updates["updated_at"] = time.Now()
	return r.db.WithContext(ctx).Model(&rsd.Entity{}).Where("id = ?", docID).Updates(updates).Error
}

func (r *repository) GetProjectReferenceDocIDs(ctx context.Context, projectID uint, viewerUserID uint) ([]uint, error) {
	var ids []uint
	q := r.db.WithContext(ctx).
		Table("reference_document AS ref").
		Joins("INNER JOIN project p ON p.id = ref.project_id").
		Joins("INNER JOIN research_document rd ON rd.id = ref.research_document_id").
		Where("ref.project_id = ?", projectID)
	if viewerUserID > 0 {
		q = q.Where(rsd.ProjectDocumentVisibilitySQL("rd", "p"), rsd.ProjectDocumentVisibilityArgs(viewerUserID)...)
	}
	err := q.Pluck("ref.research_document_id", &ids).Error
	return ids, err
}

func (r *repository) GetProjectReferenceDocs(ctx context.Context, projectID uint, viewerUserID uint) ([]rsd.Entity, error) {
	var docs []rsd.Entity
	q := r.db.WithContext(ctx).
		Table("research_document AS rd").
		Select("rd.*").
		Joins("INNER JOIN reference_document ref ON ref.research_document_id = rd.id").
		Joins("INNER JOIN project p ON p.id = ref.project_id").
		Where("ref.project_id = ?", projectID)
	if viewerUserID > 0 {
		q = q.Where(rsd.ProjectDocumentVisibilitySQL("rd", "p"), rsd.ProjectDocumentVisibilityArgs(viewerUserID)...)
	}
	err := q.Order("ref.added_at DESC").Find(&docs).Error
	return docs, err
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Truy vấn công việc trong 1 dự án theo rào chắn quyền Owner vs Member
// - Cách hoạt động :
//   - Nếu isOwner = true  : trả về các công việc chưa hủy trong dự án.
//   - Nếu isOwner = false : BẮT BUỘC INNER JOIN task_member tm ON tm.user_id = userID.
// - Lưu ý          : Chốt chặn vật lý ngăn Member A hỏi AI lấy trộm danh sách task người khác
// --------------------------------------------------------------------------
func (r *repository) GetAuthorizedProjectTasks(ctx context.Context, projectID uint, userID uint, isOwner bool) ([]AuthorizedTaskItem, error) {
	q := r.db.WithContext(ctx).
		Table("task AS t").
		Select(`
			t.id AS task_id,
			t.project_id,
			p.project_name,
			t.title,
			COALESCE(t.description, '') AS description,
			t.task_type,
			t.priority,
			t.status,
			t.due_date,
			(SELECT COUNT(*) FROM task_subtask ts WHERE ts.task_id = t.id) AS subtasks_total,
			(SELECT COUNT(*) FROM task_subtask ts WHERE ts.task_id = t.id AND ts.is_completed = 1) AS subtasks_completed
		`).
		Joins("INNER JOIN project p ON p.id = t.project_id").
		Where("t.project_id = ? AND t.status <> 'CANCELLED'", projectID)

	if !isOwner {
		q = q.Joins("INNER JOIN task_member tm ON tm.task_id = t.id AND tm.user_id = ?", userID)
	}

	var rows []AuthorizedTaskItem
	err := q.Order("CASE WHEN t.status = 'DONE' THEN 1 ELSE 0 END ASC, t.due_date IS NULL ASC, t.due_date ASC, t.id DESC").
		Limit(30).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for i := range rows {
		rows[i].ProjectCode = formatProjectCode(rows[i].ProjectID)
	}
	return rows, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Truy vấn các công việc đang mở của user trên toàn bộ dự án đang tham gia
// - Cách hoạt động : Chỉ lấy ở dự án ACTIVE mà user là thành viên ACTIVE, đồng thời lọc
//                    Chủ nhiệm chính/Đồng chủ nhiệm (member_role = 'OWNER') OR EXISTS(task_member)
// - Lưu ý          : Bảo đảm cô lập hoàn toàn công việc của đồng đội ở dự án làm Member
// --------------------------------------------------------------------------
func (r *repository) GetAuthorizedGlobalTasks(ctx context.Context, userID uint) ([]AuthorizedTaskItem, error) {
	var rows []AuthorizedTaskItem
	err := r.db.WithContext(ctx).
		Table("task AS t").
		Select(`
			t.id AS task_id,
			t.project_id,
			p.project_name,
			t.title,
			COALESCE(t.description, '') AS description,
			t.task_type,
			t.priority,
			t.status,
			t.due_date,
			(SELECT COUNT(*) FROM task_subtask ts WHERE ts.task_id = t.id) AS subtasks_total,
			(SELECT COUNT(*) FROM task_subtask ts WHERE ts.task_id = t.id AND ts.is_completed = 1) AS subtasks_completed
		`).
		Joins("INNER JOIN project p ON p.id = t.project_id").
		Joins("INNER JOIN project_member pm ON pm.project_id = p.id AND pm.user_id = ? AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL", userID).
		Where("p.status = 'ACTIVE' AND t.status NOT IN ('DONE', 'CANCELLED')").
		Where("(p.owner_id = ? OR UPPER(pm.member_role) = 'OWNER' OR EXISTS (SELECT 1 FROM task_member tm WHERE tm.task_id = t.id AND tm.user_id = ?))", userID, userID).
		Order("t.due_date IS NULL ASC, t.due_date ASC, FIELD(t.priority, 'URGENT', 'HIGH', 'MEDIUM', 'LOW') ASC").
		Limit(25).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for i := range rows {
		rows[i].ProjectCode = formatProjectCode(rows[i].ProjectID)
	}
	return rows, nil
}

// GetAuthorizedManuscriptContext nạp bản thảo, mẫu templates, phiên bản được chọn (hoặc mới nhất), trích dẫn đã chèn và kho tài liệu dự án theo quyền người xem
func (r *repository) GetAuthorizedManuscriptContext(ctx context.Context, projectID uint, paperID uint, versionID *uint, viewerUserID uint) (*AuthorizedManuscriptContext, error) {
	var p papermodel.Paper
	if err := r.db.WithContext(ctx).
		Where("id = ? AND project_id = ?", paperID, projectID).
		First(&p).Error; err != nil {
		return nil, err
	}

	ctxData := &AuthorizedManuscriptContext{Paper: p}
	if p.TemplateID != nil && *p.TemplateID > 0 {
		var tpl papermodel.Template
		if err := r.db.WithContext(ctx).Where("id = ?", *p.TemplateID).First(&tpl).Error; err == nil {
			ctxData.Template = &tpl
		}
	}

	var targetVer papermodel.Version
	loaded := false
	if versionID != nil && *versionID > 0 {
		if err := r.db.WithContext(ctx).
			Where("id = ? AND paper_id = ?", *versionID, p.ID).
			First(&targetVer).Error; err == nil {
			loaded = true
		}
	}
	if !loaded {
		if err := r.db.WithContext(ctx).
			Where("paper_id = ?", p.ID).
			Order("version_number DESC").
			First(&targetVer).Error; err == nil {
			loaded = true
		}
	}
	if loaded {
		ctxData.Version = &targetVer
		var cits []papermodel.VersionCitation
		if err := r.db.WithContext(ctx).
			Where("version_id = ?", targetVer.ID).
			Order("id ASC").
			Find(&cits).Error; err == nil {
			ctxData.Citations = cits
		}
	}

	if refs, err := r.GetProjectReferenceDocs(ctx, projectID, viewerUserID); err == nil {
		ctxData.ProjectRefs = refs
	}

	return ctxData, nil
}
