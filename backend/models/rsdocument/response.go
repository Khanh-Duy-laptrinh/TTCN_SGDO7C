package rsdocument

import "strings"

type EntitySearchResult struct {
	ID              uint   `json:"id" gorm:"primaryKey"`
	Title           string `json:"title" gorm:"size:500;not null"`
	Authors         string `json:"authors" gorm:"type:json"`
	PublicationYear uint16 `json:"publication_year"`
	Venue           string `json:"venue" gorm:"size:500"`         // Tạp chí/hội nghị
	DOI             string `json:"doi" gorm:"size:255;index"`     // mã định danh vĩnh viễn
	CitationCount   uint64 `json:"citation_count"`                // Số lần trích dẫn
	IsOpenAccess    bool   `json:"is_open_access"`                //Bài có toàn văn mở hay không
	OAStatus        string `json:"oa_status"`                     // Trạng thái OA (gold, green, hybrid, bronze, closed)
	OpenAccessURL   string `json:"open_access_url"`               // URL bản mở trực tiếp từ OpenAlex
	DocumentURL     string `json:"document_url" gorm:"size:2048"` //Trang gốc
	FileURL         string `json:"file_url" gorm:"size:2048"`     // Đường dẫn file pdf
}

type WorkItem struct { // Mô tả một bài báo từ OpenAlex API
	ID              string           `json:"id"`
	DOI             string           `json:"doi"`
	Title           string           `json:"title"`
	PublicationYear int              `json:"publication_year"`
	CitedByCount    int              `json:"cited_by_count"`
	AbstractIndex   map[string][]int `json:"abstract_inverted_index"`
	Authorships     []struct {
		Author struct {
			DisplayName string `json:"display_name"`
		} `json:"author"`
	} `json:"authorships"`
	PrimaryLocation struct { // Mô tả vị trí chính của bài báo
		Source struct {
			DisplayName string `json:"display_name"`
		} `json:"source"`
	} `json:"primary_location"`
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
