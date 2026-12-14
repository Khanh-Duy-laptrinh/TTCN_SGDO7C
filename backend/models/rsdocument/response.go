package rsdocument

import "strings"

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thông tin dự án mà bài báo đang được liên kết trong reference_document
// - Cách hoạt động : Gắn kèm vào kết quả tìm kiếm để người dùng nhận diện bài đã lưu
// - Lưu ý          : Chỉ trả về các dự án mà người dùng hiện tại còn quyền truy cập
// --------------------------------------------------------------------------
type ProjectTag struct {
	ProjectID   uint   `json:"project_id"`
	ProjectCode string `json:"project_code"`
	ProjectName string `json:"project_name"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cấu trúc thống kê nhanh (Facets) phục vụ cột Refine Results bên phải
// - Cách hoạt động : Đếm số lượng bài báo theo Venue và OA Status từ tập kết quả lọc được
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
type FacetOption struct {
	Value string `json:"value"`
	Count int    `json:"count"`
}

type SearchFacets struct {
	Venues     []FacetOption `json:"venues"`
	OAStatuses []FacetOption `json:"oa_statuses"`
}

type SearchDocumentsResponse struct {
	Results         []EntitySearchResult `json:"results"`
	Total           int64                `json:"total"`
	Page            int                  `json:"page"`
	PageSize        int                  `json:"page_size"`
	Facets          SearchFacets         `json:"facets"`
	ExternalWarning string               `json:"external_warning,omitempty"`
}

// WorkAuthorInfo chuẩn hóa tác giả kèm họ/tên, đơn vị công tác & ORCID khi lưu/trả JSON
type WorkAuthorInfo struct {
	Name        string `json:"name"`
	GivenName   string `json:"given_name,omitempty"`
	FamilyName  string `json:"family_name,omitempty"`
	Affiliation string `json:"affiliation,omitempty"`
	ORCID       string `json:"orcid,omitempty"`
}

type EntitySearchResult struct {
	ID                  uint         `json:"id" gorm:"primaryKey"`
	AddedBy             *uint        `json:"added_by,omitempty"`
	Source              string       `json:"source"`
	VisibilityScope     string       `json:"visibility_scope"`
	AllowedUserIDs      []uint       `json:"allowed_user_ids,omitempty"`
	CanManageVisibility bool         `json:"can_manage_visibility"`
	InSystem            bool         `json:"in_system"`
	OpenAlexID          string       `json:"openalex_id"`
	ArxivID             string       `json:"arxiv_id,omitempty"`
	Title               string       `json:"title" gorm:"size:500;not null"`
	Authors             string       `json:"authors" gorm:"type:json"`
	Abstract            string       `json:"abstract"`
	PublicationYear     uint16       `json:"publication_year"`
	Venue               string       `json:"venue" gorm:"size:500"` // Tạp chí/hội nghị
	Volume              string       `json:"volume,omitempty"`
	Issue               string       `json:"issue,omitempty"`
	FirstPage           string       `json:"first_page,omitempty"`
	LastPage            string       `json:"last_page,omitempty"`
	Publisher           string       `json:"publisher,omitempty"`
	ISSN                string       `json:"issn,omitempty"`
	Language            string       `json:"language,omitempty"`
	DOI                 string       `json:"doi" gorm:"size:255;index"`     // mã định danh vĩnh viễn
	CitationCount       uint64       `json:"citation_count"`                // Số lần trích dẫn
	IsOpenAccess        bool         `json:"is_open_access"`                // Bài có toàn văn mở hay không
	OAStatus            string       `json:"oa_status"`                     // Trạng thái OA (gold, green, hybrid, bronze, closed)
	DocumentType        string       `json:"document_type,omitempty"`
	OpenAccessURL       string       `json:"open_access_url"`               // URL bản mở trực tiếp từ OpenAlex
	DocumentURL         string       `json:"document_url" gorm:"size:2048"` // Trang gốc nhà xuất bản / DOI
	FileURL             string       `json:"file_url" gorm:"size:2048"`     // Đường dẫn file PDF hợp lệ (rỗng nếu không có)
	HasPDF              bool         `json:"has_pdf"`                       // Cờ xác nhận có URL PDF thực sự
	Projects            []ProjectTag `json:"projects,omitempty"`            // Các dự án của user đang lưu bài này
}

type WorkItem struct { // Mô tả một bài báo từ OpenAlex API
	ID              string           `json:"id"`
	DOI             string           `json:"doi"`
	Title           string           `json:"title"`
	Type            string           `json:"type"`
	Language        string           `json:"language"`
	PublicationYear int              `json:"publication_year"`
	CitedByCount    int              `json:"cited_by_count"`
	AbstractIndex   map[string][]int `json:"abstract_inverted_index"`
	Biblio          struct {
		Volume    string `json:"volume"`
		Issue     string `json:"issue"`
		FirstPage string `json:"first_page"`
		LastPage  string `json:"last_page"`
	} `json:"biblio"`
	Authorships     []struct {
		Author struct {
			DisplayName string `json:"display_name"`
			ORCID       string `json:"orcid"`
		} `json:"author"`
		Institutions []struct {
			DisplayName string `json:"display_name"`
		} `json:"institutions"`
		RawAffiliationStrings []string `json:"raw_affiliation_strings"`
	} `json:"authorships"`
	PrimaryLocation struct { // Mô tả vị trí xuất bản chính của bài báo
		LandingPageURL string `json:"landing_page_url"`
		PdfURL         string `json:"pdf_url"`
		Source         struct {
			DisplayName          string   `json:"display_name"`
			IssnL                string   `json:"issn_l"`
			Issn                 []string `json:"issn"`
			HostOrganizationName string   `json:"host_organization_name"`
		} `json:"source"`
	} `json:"primary_location"`
	BestOALocation *struct { // Bản Open Access tối ưu nhất do OpenAlex xác thực
		LandingPageURL string `json:"landing_page_url"`
		PdfURL         string `json:"pdf_url"`
	} `json:"best_oa_location"`
	OpenAccess struct {
		IsOA     bool   `json:"is_oa"`
		OAStatus string `json:"oa_status"`
		OaURL    string `json:"oa_url"`
	} `json:"open_access"`
}

type OpenAlexResponse struct {
	Meta struct {
		Count int `json:"count"`
	} `json:"meta"`
	Results []WorkItem `json:"results"`
}

/*
openalex lưu abstract theo kiểu key value để tiết kiệm dung lượng, ví dụ:
"abstract_inverted_index": {
  "Sources": [0],
  "of": [1, 7],
  "ethnic": [2],
  "inequality": [3]

  cần hàm rebuild để chuyển các từ (key) vào đúng vị trí (value) để tạo ra abstract hoàn chỉnh, ví dụ:
  "Sources of ethnic inequality"
}
*/

// Hàm chuyển abstract_inverted_index thành văn bản
func RebuildAbstract(index map[string][]int) string { // key là string, value là 1 slice of int
	if len(index) == 0 {
		return ""
	}
	maxPos := 0
	for _, positions := range index { // positions là slice of int
		for _, pos := range positions {
			if pos > maxPos {
				maxPos = pos
			}
		}
	}
	words := make([]string, maxPos+1)
	for word, positions := range index {
		for _, pos := range positions {
			if pos >= 0 && pos <= maxPos {
				words[pos] = word
			}
		}
	}
	return strings.Join(words, " ")
}
