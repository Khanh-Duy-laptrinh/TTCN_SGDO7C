package dashboard

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	dashmodel "openresearch-backend/models/dashboard"
	rsd "openresearch-backend/models/rsdocument"

	"gorm.io/gorm"
)

type Repository interface {
	GetSummaryKPI(ctx context.Context, userID uint) (dashmodel.SummaryKPI, error)
	GetRecentProjects(ctx context.Context, userID uint, limit int) ([]dashmodel.ProjectItem, error)
	GetRecentPapers(ctx context.Context, userID uint, limit int) ([]dashmodel.PaperItem, error)
	GetRecentTasks(ctx context.Context, userID uint, limit int) ([]dashmodel.TaskItem, error)
}

type repository struct {
	db *gorm.DB
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

// Điều kiện lọc các dự án mà user hiện là Owner hoặc thành viên ACTIVE chưa rời nhóm
const activeProjectIDsSubquery = `SELECT p_scope.id FROM project p_scope WHERE p_scope.owner_id = ? OR p_scope.id IN (SELECT pm_scope.project_id FROM project_member pm_scope WHERE pm_scope.user_id = ? AND pm_scope.status = 'ACTIVE' AND pm_scope.leave_at IS NULL)`

// Điều kiện kiểm tra user là Chủ nhiệm chính hoặc Đồng chủ nhiệm đang ACTIVE của một dự án
func isProjectOwnerSQL(alias string) string {
	return fmt.Sprintf(
		`(%s.owner_id = ? OR EXISTS (SELECT 1 FROM project_member pm_own WHERE pm_own.project_id = %s.id AND pm_own.user_id = ? AND pm_own.status = 'ACTIVE' AND pm_own.leave_at IS NULL AND UPPER(pm_own.member_role) = 'OWNER'))`,
		alias, alias,
	)
}

func (r *repository) GetSummaryKPI(ctx context.Context, userID uint) (dashmodel.SummaryKPI, error) {
	var summary dashmodel.SummaryKPI

	// 1. Total projects (chỉ tính các dự án user là Owner hoặc thành viên ACTIVE chưa rời nhóm)
	var totalProjects int64
	err := r.db.WithContext(ctx).Table("project").
		Where("id IN ("+activeProjectIDsSubquery+")", userID, userID).
		Count(&totalProjects).Error
	if err != nil {
		return summary, err
	}
	summary.TotalProjects = totalProjects

	// 2. Total references (chỉ đếm reference thuộc dự án hợp lệ & thỏa phân quyền xem 3 cấp của user)
	var totalRefs int64
	err = r.db.WithContext(ctx).Table("reference_document ref").
		Joins("INNER JOIN project p_ref ON p_ref.id = ref.project_id").
		Joins("INNER JOIN research_document rd ON rd.id = ref.research_document_id").
		Where("ref.project_id IN ("+activeProjectIDsSubquery+")", userID, userID).
		Where(rsd.ProjectDocumentVisibilitySQL("rd", "p_ref"), rsd.ProjectDocumentVisibilityArgs(userID)...).
		Count(&totalRefs).Error
	if err != nil {
		return summary, err
	}
	summary.TotalReferences = totalRefs

	// 3. Total manuscripts (chỉ đếm bản thảo chưa lưu trữ thuộc dự án user đang còn quyền truy cập)
	var totalManuscripts int64
	err = r.db.WithContext(ctx).Table("paper").
		Where("UPPER(status) <> 'ARCHIVED' AND project_id IN ("+activeProjectIDsSubquery+")", userID, userID).
		Count(&totalManuscripts).Error
	if err != nil {
		return summary, err
	}
	summary.TotalManuscripts = totalManuscripts

	// 4. Active tasks (chỉ đếm công việc dự án đang mở theo đúng quyền: Chủ nhiệm chính/Đồng chủ nhiệm đếm tất cả, Member chỉ đếm task được giao)
	var activeTasks int64
	err = r.db.WithContext(ctx).Table("task").
		Joins("JOIN project p_task ON p_task.id = task.project_id").
		Where("UPPER(task.status) IN ('TODO', 'IN_PROGRESS', 'REVIEW') AND task.project_id IN ("+activeProjectIDsSubquery+")", userID, userID).
		Where(isProjectOwnerSQL("p_task")+" OR task.id IN (SELECT tm.task_id FROM task_member tm WHERE tm.user_id = ?)", userID, userID, userID).
		Count(&activeTasks).Error
	if err != nil {
		return summary, err
	}
	summary.ActiveTasks = activeTasks

	return summary, nil
}

type projectRow struct {
	ID               uint   `gorm:"column:id"`
	Name             string `gorm:"column:name"`
	Description      string `gorm:"column:description"`
	CategoryName     string `gorm:"column:category_name"`
	Status           string `gorm:"column:status"`
	ReferencesCount  int64  `gorm:"column:references_count"`
	ManuscriptsCount int64  `gorm:"column:manuscripts_count"`
	TotalTasks       int64  `gorm:"column:total_tasks"`
	CompletedTasks   int64  `gorm:"column:completed_tasks"`
}

func (r *repository) GetRecentProjects(ctx context.Context, userID uint, limit int) ([]dashmodel.ProjectItem, error) {
	if limit <= 0 {
		limit = 4
	}

	var rows []projectRow
	/*
		nếu giá trị trước đó không có thì COALESCE sẽ gán mặc định bằng giá trị đối số thứ 2
	*/
	query := `
		SELECT 
			p.id,
			p.project_name AS name,
			COALESCE(p.description, '') AS description,
			COALESCE(c.category_name, 'Trí tuệ nhân tạo (AI)') AS category_name,
			p.status,
			COALESCE((SELECT COUNT(*) FROM reference_document ref INNER JOIN research_document rd ON rd.id = ref.research_document_id WHERE ref.project_id = p.id AND ` + rsd.ProjectDocumentVisibilitySQL("rd", "p") + `), 0) AS references_count,
			COALESCE((SELECT COUNT(*) FROM paper pap WHERE pap.project_id = p.id AND UPPER(pap.status) <> 'ARCHIVED'), 0) AS manuscripts_count,
			COALESCE((SELECT COUNT(*) FROM task t WHERE t.project_id = p.id AND UPPER(t.status) <> 'CANCELLED'), 0) AS total_tasks,
			COALESCE((SELECT COUNT(*) FROM task t WHERE t.project_id = p.id AND UPPER(t.status) = 'DONE'), 0) AS completed_tasks
		FROM project p
		LEFT JOIN category c ON p.category_id = c.id
		WHERE UPPER(p.status) <> 'ARCHIVED'
		  AND (p.owner_id = ? OR p.id IN (SELECT pm.project_id FROM project_member pm WHERE pm.user_id = ? AND pm.status = 'ACTIVE' AND pm.leave_at IS NULL))
		ORDER BY p.updated_at DESC, p.id DESC
		LIMIT ?
	`
	projArgs := append(rsd.ProjectDocumentVisibilityArgs(userID), userID, userID, limit)
	err := r.db.WithContext(ctx).Raw(query, projArgs...).Scan(&rows).Error
	if err != nil {
		return nil, err
	}

	projects := make([]dashmodel.ProjectItem, 0, len(rows))
	for _, row := range rows {
		// Chuẩn hóa trạng thái về chữ hoa theo quy ước DB
		status := strings.ToUpper(strings.TrimSpace(row.Status))
		statusLabel := "Đang tiến hành"
		switch status {
		case "COMPLETED", "DONE":
			status = "COMPLETED"
			statusLabel = "Hoàn thành"
		case "ARCHIVED":
			statusLabel = "Lưu trữ"
		case "ON_HOLD":
			statusLabel = "Tạm dừng"
		case "ACTIVE", "IN_PROGRESS", "PROCESSING", "":
			status = "ACTIVE"
			statusLabel = "Đang tiến hành"
		default:
			statusLabel = status
		}

		progress := 0
		if row.TotalTasks > 0 {
			progress = int(row.CompletedTasks * 100 / row.TotalTasks)
		}

		projects = append(projects, dashmodel.ProjectItem{
			ID:               row.ID,
			Code:             fmt.Sprintf("PRJ-%03d", row.ID),
			Name:             row.Name,
			Description:      row.Description,
			Category:         row.CategoryName,
			Status:           status,
			StatusLabel:      statusLabel,
			Progress:         progress,
			ReferencesCount:  row.ReferencesCount,
			ManuscriptsCount: row.ManuscriptsCount,
		})
	}

	return projects, nil
}

type paperRow struct {
	ID            uint      `gorm:"column:id"`
	Title         string    `gorm:"column:title"`
	Authors       string    `gorm:"column:authors"`
	Year          int       `gorm:"column:year"`
	DOI           string    `gorm:"column:doi"`
	Venue         string    `gorm:"column:venue"`
	Volume        string    `gorm:"column:volume"`
	Issue         string    `gorm:"column:issue"`
	FirstPage     string    `gorm:"column:first_page"`
	LastPage      string    `gorm:"column:last_page"`
	Publisher     string    `gorm:"column:publisher"`
	ISSN          string    `gorm:"column:issn"`
	Language      string    `gorm:"column:language"`
	DocumentType  string    `gorm:"column:document_type"`
	CitationCount uint64    `gorm:"column:citation_count"`
	OpenAccess    bool      `gorm:"column:open_access"`
	OAStatus      string    `gorm:"column:oa_status"`
	OpenAlexID    string    `gorm:"column:openalex_id"`
	Source        string    `gorm:"column:source"`
	Abstract      string    `gorm:"column:abstract"`
	DocumentURL   string    `gorm:"column:document_url"`
	FileURL       string    `gorm:"column:file_url"`
	CreatedAt     time.Time `gorm:"column:created_at"`
}

func parseAuthors(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "[]" {
		return "Chưa rõ tác giả"
	}
	if strings.HasPrefix(raw, "[") {
		// Thử unmarshal dạng []map[string]interface{}
		var listObj []map[string]interface{}
		if err := json.Unmarshal([]byte(raw), &listObj); err == nil {
			names := make([]string, 0, len(listObj))
			for _, item := range listObj {
				if n, ok := item["name"].(string); ok && strings.TrimSpace(n) != "" {
					names = append(names, strings.TrimSpace(n))
				}
			}
			if len(names) > 0 {
				return strings.Join(names, ", ")
			}
			return "Chưa rõ tác giả"
		}
		// Thử unmarshal dạng []string
		var listStr []string
		if err := json.Unmarshal([]byte(raw), &listStr); err == nil {
			if len(listStr) > 0 {
				return strings.Join(listStr, ", ")
			}
			return "Chưa rõ tác giả"
		}
	}
	return raw
}

func (r *repository) GetRecentPapers(ctx context.Context, userID uint, limit int) ([]dashmodel.PaperItem, error) {
	if limit <= 0 {
		limit = 3
	}

	var rows []paperRow
	// Chỉ hiển thị tài liệu tham khảo thuộc các dự án user đang còn quyền truy cập, tránh rò rỉ dữ liệu sau khi rời dự án
	query := `
		SELECT 
			rd.id,
			rd.title,
			COALESCE(rd.authors, '') AS authors,
			COALESCE(NULLIF(rd.publication_year, 0), YEAR(rd.created_at)) AS year,
			COALESCE(rd.doi, '') AS doi,
			COALESCE(NULLIF(rd.venue, ''), rd.source, 'OpenResearch') AS venue,
			COALESCE(rd.volume, '') AS volume,
			COALESCE(rd.issue, '') AS issue,
			COALESCE(rd.first_page, '') AS first_page,
			COALESCE(rd.last_page, '') AS last_page,
			COALESCE(rd.publisher, '') AS publisher,
			COALESCE(rd.issn, '') AS issn,
			COALESCE(rd.language, '') AS language,
			COALESCE(rd.document_type, '') AS document_type,
			COALESCE(rd.citation_count, 0) AS citation_count,
			rd.is_open_access AS open_access,
			COALESCE(rd.oa_status, '') AS oa_status,
			COALESCE(rd.openalex_id, '') AS openalex_id,
			COALESCE(rd.source, 'openalex') AS source,
			COALESCE(rd.abstract, '') AS abstract,
			COALESCE(rd.document_url, '') AS document_url,
			COALESCE(rd.file_url, '') AS file_url,
			rd.created_at
		FROM research_document rd
		WHERE EXISTS (
			SELECT 1
			FROM reference_document ref
			INNER JOIN project p_vis ON p_vis.id = ref.project_id
			WHERE ref.research_document_id = rd.id
			  AND ref.project_id IN (` + activeProjectIDsSubquery + `)
			  AND ` + rsd.ProjectDocumentVisibilitySQL("rd", "p_vis") + `
		)
		ORDER BY rd.created_at DESC, rd.id DESC
		LIMIT ?
	`
	paperArgs := append([]interface{}{userID, userID}, rsd.ProjectDocumentVisibilityArgs(userID)...)
	paperArgs = append(paperArgs, limit)
	err := r.db.WithContext(ctx).Raw(query, paperArgs...).Scan(&rows).Error
	if err != nil {
		return nil, err
	}

	papers := make([]dashmodel.PaperItem, 0, len(rows))
	for _, row := range rows {
		papers = append(papers, dashmodel.PaperItem{
			ID:            row.ID,
			Title:         row.Title,
			Authors:       parseAuthors(row.Authors),
			Year:          row.Year,
			DOI:           row.DOI,
			Venue:         row.Venue,
			Volume:        strings.TrimSpace(row.Volume),
			Issue:         strings.TrimSpace(row.Issue),
			FirstPage:     strings.TrimSpace(row.FirstPage),
			LastPage:      strings.TrimSpace(row.LastPage),
			Publisher:     strings.TrimSpace(row.Publisher),
			ISSN:          strings.TrimSpace(row.ISSN),
			Language:      strings.TrimSpace(row.Language),
			DocumentType:  strings.TrimSpace(row.DocumentType),
			CitationCount: row.CitationCount,
			OpenAccess:    row.OpenAccess,
			OAStatus:      strings.TrimSpace(row.OAStatus),
			OpenAlexID:    strings.TrimSpace(row.OpenAlexID),
			Source:        strings.TrimSpace(row.Source),
			Abstract:      row.Abstract,
			DocumentURL:   row.DocumentURL,
			FileURL:       row.FileURL,
		})
	}

	return papers, nil
}

type taskRow struct {
	ID             uint       `gorm:"column:id"`
	ProjectID      uint       `gorm:"column:project_id"`
	Name           string     `gorm:"column:name"`
	RelatedProject string     `gorm:"column:related_project"`
	Priority       string     `gorm:"column:priority"`
	Status         string     `gorm:"column:status"`
	DueDate        *time.Time `gorm:"column:due_date"`
	CreatedAt      time.Time  `gorm:"column:created_at"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tính nhãn ưu tiên và cảnh báo hạn 3 cấp cho công việc Dashboard
// - Cách hoạt động : Chuẩn hóa priority sang tiếng Việt và so sánh ngày due_date
//                    với ngày hiện tại (đồng bộ công thức của phân hệ Task Kanban)
// - Lưu ý          : Các task đã DONE hoặc CANCELLED luôn trả về NORMAL
// --------------------------------------------------------------------------
func resolveTaskPriorityAndDeadline(priority string, dueDate *time.Time, status string, now time.Time) (string, string, string, string, string) {
	p := strings.ToUpper(strings.TrimSpace(priority))
	pLabel := "Trung bình"
	switch p {
	case "URGENT":
		pLabel = "Khẩn cấp"
	case "HIGH":
		pLabel = "Cao"
	case "LOW":
		pLabel = "Thấp"
	default:
		p = "MEDIUM"
		pLabel = "Trung bình"
	}

	if dueDate == nil {
		return p, pLabel, "", "NORMAL", ""
	}

	dueLocal := dueDate.In(time.Local)
	dueDateStr := dueLocal.Format("2006-01-02")
	if status == "DONE" || status == "CANCELLED" {
		return p, pLabel, dueDateStr, "NORMAL", ""
	}

	nowLocal := now.In(time.Local)
	todayStart := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), 0, 0, 0, 0, time.Local)
	dueDayStart := time.Date(dueLocal.Year(), dueLocal.Month(), dueLocal.Day(), 0, 0, 0, 0, time.Local)
	daysRemaining := int(dueDayStart.Sub(todayStart) / (24 * time.Hour))

	switch {
	case daysRemaining < 0:
		return p, pLabel, dueDateStr, "OVERDUE", fmt.Sprintf("Quá hạn %d ngày", -daysRemaining)
	case daysRemaining == 0:
		return p, pLabel, dueDateStr, "DUE_TODAY", "Hạn hôm nay"
	case daysRemaining <= 2:
		return p, pLabel, dueDateStr, "DUE_SOON", fmt.Sprintf("Còn %d ngày", daysRemaining)
	default:
		return p, pLabel, dueDateStr, "NORMAL", fmt.Sprintf("Còn %d ngày", daysRemaining)
	}
}

func (r *repository) GetRecentTasks(ctx context.Context, userID uint, limit int) ([]dashmodel.TaskItem, error) {
	if limit <= 0 {
		limit = 3
	}

	var rows []taskRow
	// Cô lập task theo phạm vi dự án hợp lệ và quyền phụ trách (Chủ nhiệm chính/Đồng chủ nhiệm thấy tất cả, Member chỉ thấy task được giao)
	query := `
		SELECT 
			t.id,
			t.project_id,
			t.title AS name,
			COALESCE(p.project_name, '') AS related_project,
			COALESCE(t.priority, 'MEDIUM') AS priority,
			t.status,
			t.due_date,
			t.created_at
		FROM task t
		LEFT JOIN project p ON t.project_id = p.id
		WHERE t.project_id IN (` + activeProjectIDsSubquery + `)
		  AND (` + isProjectOwnerSQL("p") + ` OR t.id IN (SELECT tm.task_id FROM task_member tm WHERE tm.user_id = ?))
		ORDER BY t.created_at DESC, t.id DESC
		LIMIT ?
	`
	err := r.db.WithContext(ctx).Raw(query, userID, userID, userID, userID, userID, limit).Scan(&rows).Error
	if err != nil {
		return nil, err
	}

	now := time.Now()
	tasks := make([]dashmodel.TaskItem, 0, len(rows))
	for _, row := range rows {
		// Chuẩn hóa status công việc dự án theo chk_task_status: TODO/IN_PROGRESS/REVIEW/DONE/CANCELLED
		status := strings.ToUpper(strings.TrimSpace(row.Status))
		statusLabel := "Chờ thực hiện"
		switch status {
		case "DONE", "COMPLETED":
			status = "DONE"
			statusLabel = "Hoàn thành"
		case "REVIEW":
			status = "REVIEW"
			statusLabel = "Đang duyệt"
		case "IN_PROGRESS", "PROCESSING", "RUNNING":
			status = "IN_PROGRESS"
			statusLabel = "Đang thực hiện"
		case "CANCELLED", "FAILED", "ERROR":
			status = "CANCELLED"
			statusLabel = "Đã hủy"
		case "TODO", "PENDING", "":
			status = "TODO"
			statusLabel = "Chờ thực hiện"
		default:
			statusLabel = status
		}

		priority, priorityLabel, dueDateStr, deadlineStatus, deadlineLabel := resolveTaskPriorityAndDeadline(row.Priority, row.DueDate, status, now)

		timeStr := row.CreatedAt.Format("2006-01-02 15:04")
		if time.Since(row.CreatedAt) < time.Minute*5 {
			timeStr = "Vừa xong"
		}

		tasks = append(tasks, dashmodel.TaskItem{
			ID:             row.ID,
			ProjectID:      row.ProjectID,
			Name:           row.Name,
			Type:           "project_task",
			TypeLabel:      "Công việc dự án",
			RelatedProject: row.RelatedProject,
			Priority:       priority,
			PriorityLabel:  priorityLabel,
			Status:         status,
			StatusLabel:    statusLabel,
			DueDate:        dueDateStr,
			DeadlineStatus: deadlineStatus,
			DeadlineLabel:  deadlineLabel,
			Timestamp:      timeStr,
		})
	}

	return tasks, nil
}
