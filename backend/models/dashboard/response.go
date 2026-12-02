package dashboard

type DashboardResponse struct {
	User      UserDTO       `json:"user"`
	Summary   SummaryKPI    `json:"summary"`
	Projects  []ProjectItem `json:"projects"`
	Documents []PaperItem   `json:"documents"`
	Tasks     []TaskItem    `json:"tasks"`
}

type UserDTO struct {
	ID        uint    `json:"id"`
	Name      string  `json:"name"` // BẮT BUỘC map từ cột user_name/full_name của bảng user_account sang json:"name" cho khớp với FE
	Email     string  `json:"email"`
	AvatarURL *string `json:"avatar_url"`
	Status    string  `json:"status"`
}

type SummaryKPI struct {
	TotalProjects    int64 `json:"total_projects"`
	TotalReferences  int64 `json:"total_references"`
	TotalManuscripts int64 `json:"total_manuscripts"`
	ActiveTasks      int64 `json:"active_tasks"`
}

type ProjectItem struct {
	ID               uint   `json:"id"`
	Code             string `json:"code"`
	Name             string `json:"name"`
	Description      string `json:"description"`
	Category         string `json:"category"`
	Status           string `json:"status"`
	StatusLabel      string `json:"status_label"`
	Progress         int    `json:"progress"`
	ReferencesCount  int64  `json:"references_count"`
	ManuscriptsCount int64  `json:"manuscripts_count"`
}

type PaperItem struct {
	ID            uint   `json:"id"`
	Title         string `json:"title"`
	Authors       string `json:"authors"`
	Year          int    `json:"year"`
	DOI           string `json:"doi"`
	Venue         string `json:"venue"`
	Volume        string `json:"volume,omitempty"`
	Issue         string `json:"issue,omitempty"`
	FirstPage     string `json:"first_page,omitempty"`
	LastPage      string `json:"last_page,omitempty"`
	Publisher     string `json:"publisher,omitempty"`
	ISSN          string `json:"issn,omitempty"`
	Language      string `json:"language,omitempty"`
	DocumentType  string `json:"document_type,omitempty"`
	CitationCount uint64 `json:"citation_count"`
	OpenAccess    bool   `json:"open_access"`
	OAStatus      string `json:"oa_status"`
	OpenAlexID    string `json:"openalex_id"`
	Source        string `json:"source"`
	Abstract      string `json:"abstract"`
	DocumentURL   string `json:"document_url"`
	FileURL       string `json:"file_url"`
}

type TaskItem struct {
	ID             uint   `json:"id"`
	ProjectID      uint   `json:"project_id"`
	Name           string `json:"name"`
	Type           string `json:"type"`
	TypeLabel      string `json:"type_label"`
	RelatedProject string `json:"related_project"`
	Priority       string `json:"priority"`
	PriorityLabel  string `json:"priority_label"`
	Status         string `json:"status"`
	StatusLabel    string `json:"status_label"`
	DueDate        string `json:"due_date"`
	DeadlineStatus string `json:"deadline_status"`
	DeadlineLabel  string `json:"deadline_label"`
	Timestamp      string `json:"timestamp"`
}
