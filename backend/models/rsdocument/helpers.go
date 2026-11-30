package rsdocument

import (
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
//   2. Từ chối tuyệt đối DOI trần hoặc trang landing nhà xuất bản tại doi.org / openalex.org
//      (trừ trường hợp đường dẫn kết thúc rõ ràng bằng .pdf).
// - Lưu ý          : Ngăn hiện tượng bài báo đóng phí hoặc chỉ có DOI bị hiển thị nút PDF sai
// --------------------------------------------------------------------------
func SanitizePDFURL(rawURL string) string {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return ""
	}
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "/") && !strings.HasPrefix(lower, "//") {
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
	}
	return trimmed
}

// IsDirectPDFHint nhận diện URL Open Access có trỏ tới luồng tải PDF trực tiếp hay không
func IsDirectPDFHint(rawURL string) bool {
	clean := SanitizePDFURL(rawURL)
	if clean == "" {
		return false
	}
	lower := strings.ToLower(clean)
	parsed, err := url.Parse(clean)
	if err == nil {
		pathLower := strings.ToLower(parsed.Path)
		if strings.HasSuffix(pathLower, ".pdf") {
			return true
		}
	}
	return strings.Contains(lower, "arxiv.org/pdf/") ||
		strings.Contains(lower, "/pdf/") ||
		strings.Contains(lower, ".pdf?") ||
		strings.Contains(lower, "type=printable")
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
