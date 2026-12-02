package rsdocument

import (
	"encoding/json"
	"net/url"
	"strings"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa mã DOI về dạng gọn (loại bỏ tiền tố URL doi.org)
// - Cách hoạt động : Trim khoảng trắng, hạ chữ thường và bỏ prefix http(s)://doi.org/
// - Lưu ý          : Dùng thống nhất cho khử trùng lặp, truy vấn OpenAlex và lưu MySQL
// --------------------------------------------------------------------------
func NormalizeDOI(value string) string {
	clean := strings.ToLower(strings.TrimSpace(value))
	clean = strings.TrimPrefix(clean, "https://doi.org/")
	clean = strings.TrimPrefix(clean, "http://doi.org/")
	clean = strings.TrimPrefix(clean, "https://dx.doi.org/")
	clean = strings.TrimPrefix(clean, "http://dx.doi.org/")
	clean = strings.TrimPrefix(clean, "doi:")
	return strings.TrimSpace(clean)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Kiểm tra nghiêm ngặt đường dẫn có phải file PDF truy cập trực tiếp không
// - Cách hoạt động :
//   1. Bắt buộc bắt đầu bằng http://, https:// hoặc đường dẫn nội bộ /.
//   2. Từ chối DOI trần, trang landing nhà xuất bản (doi.org, openalex.org, /article/,
//      /abstract/, /document/) khi không có dấu hiệu file PDF rõ ràng.
//   3. Với URL http(s), yêu cầu có tín hiệu PDF thực thụ (.pdf, /pdf, /download,
//      type=printable, format=pdf, bitstream, viewcontent).
// - Lưu ý          : Đồng bộ 100% logic với hasValidPdfUrl phía Frontend (academic.js)
// --------------------------------------------------------------------------
func SanitizePDFURL(rawURL string) string {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return ""
	}
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "/") && !strings.HasPrefix(lower, "//") {
		if strings.HasSuffix(lower, ".html") || strings.HasSuffix(lower, ".htm") {
			return ""
		}
		return trimmed
	}
	if !strings.HasPrefix(lower, "http://") && !strings.HasPrefix(lower, "https://") {
		return ""
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Host == "" {
		return ""
	}
	host := strings.ToLower(parsed.Host)
	pathLower := strings.ToLower(parsed.Path)
	isExplicitPDF := strings.HasSuffix(pathLower, ".pdf")
	if !isExplicitPDF {
		if host == "doi.org" || host == "dx.doi.org" || host == "www.doi.org" ||
			host == "handle.handle.net" || host == "openalex.org" || host == "www.openalex.org" {
			return ""
		}
		// Chặn các trang HTML tổng quan bài báo của nhà xuất bản
		if strings.Contains(pathLower, "/abstract") ||
			strings.Contains(pathLower, "/doi/") ||
			(strings.Contains(pathLower, "/document/") && !strings.Contains(lower, "pdf")) ||
			(strings.Contains(pathLower, "/article/") && !strings.Contains(lower, "pdf") && !strings.Contains(pathLower, "/download")) {
			return ""
		}
	}

	hasPDFSignal := isExplicitPDF ||
		strings.Contains(pathLower, "/pdf") ||
		strings.Contains(lower, ".pdf?") ||
		strings.Contains(lower, ".pdf#") ||
		strings.Contains(lower, "pdf=") ||
		strings.Contains(lower, "format=pdf") ||
		strings.Contains(lower, "type=printable") ||
		strings.Contains(pathLower, "/download") ||
		strings.Contains(pathLower, "/bitstream/") ||
		strings.Contains(lower, "viewcontent")
	if !hasPDFSignal {
		return ""
	}
	return trimmed
}

// IsDirectPDFHint nhận diện URL Open Access có trỏ tới luồng tải PDF trực tiếp hay không
func IsDirectPDFHint(rawURL string) bool {
	return SanitizePDFURL(rawURL) != ""
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tách chuỗi truy vấn thành cụm từ chính xác ("...") và danh sách từ rời
// - Cách hoạt động : Trích xuất các cụm nằm trong dấu ngoặc kép giữ nguyên thứ tự từ,
//                    phần còn lại tách theo khoảng trắng thành các từ khóa độc lập
// - Lưu ý          : Dùng chung cho cả SQL LIKE lẫn hàm hậu kiểm Boolean tại Go
// --------------------------------------------------------------------------
func ExtractSearchTokens(raw string) (phrases []string, words []string) {
	text := strings.TrimSpace(raw)
	if text == "" {
		return nil, nil
	}

	var restBuilder strings.Builder
	inQuotes := false
	var phraseBuilder strings.Builder

	for _, r := range text {
		if r == '"' {
			if inQuotes {
				p := strings.ToLower(strings.Join(strings.Fields(phraseBuilder.String()), " "))
				if p != "" {
					phrases = append(phrases, p)
				}
				phraseBuilder.Reset()
				inQuotes = false
			} else {
				inQuotes = true
				restBuilder.WriteRune(' ')
			}
			continue
		}
		if inQuotes {
			phraseBuilder.WriteRune(r)
		} else {
			restBuilder.WriteRune(r)
		}
	}

	// Nếu người dùng gõ thiếu dấu đóng ngoặc kép, coi phần còn lại là từ khóa thường
	if inQuotes && phraseBuilder.Len() > 0 {
		restBuilder.WriteString(" ")
		restBuilder.WriteString(phraseBuilder.String())
	}

	for _, token := range strings.Fields(restBuilder.String()) {
		cleanToken := strings.ToLower(strings.TrimSpace(token))
		if cleanToken != "" {
			words = append(words, cleanToken)
		}
	}

	return phrases, words
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tách tên đầy đủ tác giả thành GivenName và FamilyName
// - Cách hoạt động : Tách theo khoảng trắng, lấy từ cuối cùng làm family_name và phần
//                    còn lại làm given_name; nếu chỉ có 1 từ thì family_name = từ đó
// - Lưu ý          : Hỗ trợ đồng bộ schema JSON chuẩn cho cột research_document.authors
// --------------------------------------------------------------------------
func SplitAuthorNameParts(fullName string) (givenName string, familyName string) {
	parts := strings.Fields(strings.TrimSpace(fullName))
	if len(parts) == 0 {
		return "", ""
	}
	if len(parts) == 1 {
		return "", parts[0]
	}
	return strings.Join(parts[:len(parts)-1], " "), parts[len(parts)-1]
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa mọi định dạng tác giả về mảng JSON object thống nhất
// - Cách hoạt động : Chấp nhận chuỗi JSON, chuỗi phân tách dấu phẩy/chấm phẩy hoặc slice;
//                    điền đầy đủ name, given_name, family_name, affiliation, orcid
// - Lưu ý          : Dùng chung khi lưu bài báo mới từ OpenAlex và chuẩn hóa bản ghi cũ
// --------------------------------------------------------------------------
func NormalizeAuthorsToJSON(raw interface{}) string {
	if raw == nil {
		return "[]"
	}

	var rawBytes []byte
	switch v := raw.(type) {
	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			return "[]"
		}
		if (strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]")) ||
			(strings.HasPrefix(trimmed, "{") && strings.HasSuffix(trimmed, "}")) {
			rawBytes = []byte(trimmed)
		} else {
			sep := ","
			if strings.Contains(trimmed, ";") {
				sep = ";"
			}
			parts := strings.Split(trimmed, sep)
			items := make([]WorkAuthorInfo, 0, len(parts))
			for _, part := range parts {
				clean := strings.TrimSpace(part)
				if clean == "" {
					continue
				}
				given, family := SplitAuthorNameParts(clean)
				items = append(items, WorkAuthorInfo{
					Name:       clean,
					GivenName:  given,
					FamilyName: family,
				})
			}
			encoded, err := json.Marshal(items)
			if err != nil {
				return "[]"
			}
			return string(encoded)
		}
	default:
		encoded, err := json.Marshal(v)
		if err != nil {
			return "[]"
		}
		rawBytes = encoded
	}

	// Thử giải mã dạng mảng object chuẩn trước
	var objItems []WorkAuthorInfo
	if err := json.Unmarshal(rawBytes, &objItems); err == nil && len(objItems) > 0 {
		normalized := make([]WorkAuthorInfo, 0, len(objItems))
		hasNamed := false
		for _, item := range objItems {
			name := strings.TrimSpace(item.Name)
			if name == "" {
				continue
			}
			hasNamed = true
			given := strings.TrimSpace(item.GivenName)
			family := strings.TrimSpace(item.FamilyName)
			if given == "" && family == "" {
				given, family = SplitAuthorNameParts(name)
			}
			normalized = append(normalized, WorkAuthorInfo{
				Name:        name,
				GivenName:   given,
				FamilyName:  family,
				Affiliation: strings.TrimSpace(item.Affiliation),
				ORCID:       strings.TrimSpace(item.ORCID),
			})
		}
		if hasNamed {
			encoded, _ := json.Marshal(normalized)
			return string(encoded)
		}
	}

	// Thử giải mã dạng mảng chuỗi cũ ["Author A", "Author B"]
	var strItems []string
	if err := json.Unmarshal(rawBytes, &strItems); err == nil && len(strItems) > 0 {
		normalized := make([]WorkAuthorInfo, 0, len(strItems))
		for _, s := range strItems {
			clean := strings.TrimSpace(s)
			if clean == "" {
				continue
			}
			given, family := SplitAuthorNameParts(clean)
			normalized = append(normalized, WorkAuthorInfo{
				Name:       clean,
				GivenName:  given,
				FamilyName: family,
			})
		}
		encoded, _ := json.Marshal(normalized)
		return string(encoded)
	}

	return "[]"
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuyển JSON authors chuẩn hóa sang chuỗi danh sách tác giả gọn sạch
// - Cách hoạt động : Giải mã mảng WorkAuthorInfo (hoặc mảng string legacy), nối bằng ", "
//                    và cắt gọn nếu quá dài (tối đa maxNames tác giả + "et al.")
// - Lưu ý          : Trả về "Chưa rõ tác giả" nếu chuỗi JSON trống
// --------------------------------------------------------------------------
func FormatAuthorsSummary(rawAuthorsJSON string, maxNames int) string {
	trimmed := strings.TrimSpace(rawAuthorsJSON)
	if trimmed == "" || trimmed == "[]" {
		return "Chưa rõ tác giả"
	}

	names := make([]string, 0, 6)
	var objs []WorkAuthorInfo
	if err := json.Unmarshal([]byte(trimmed), &objs); err == nil && len(objs) > 0 {
		for _, item := range objs {
			if n := strings.TrimSpace(item.Name); n != "" {
				names = append(names, n)
			}
		}
	} else {
		var strItems []string
		if err := json.Unmarshal([]byte(trimmed), &strItems); err == nil {
			for _, item := range strItems {
				if n := strings.TrimSpace(item); n != "" {
					names = append(names, n)
				}
			}
		}
	}

	if len(names) == 0 {
		return "Chưa rõ tác giả"
	}
	if maxNames > 0 && len(names) > maxNames {
		return strings.Join(names[:maxNames], ", ") + " et al."
	}
	return strings.Join(names, ", ")
}
