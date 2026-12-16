package ai

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"openresearch-backend/configs"
	"os"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/ledongthuc/pdf"
)

const (
	maxPDFDownloadBytes = 20 << 20 // Giới hạn tải PDF tối đa 20MB để tránh tràn RAM server
	maxPDFPagesToRead   = 80       // Đọc tối đa 80 trang đầu (đủ cho mọi bài báo khoa học)
	maxPDFRunesToKeep   = 150000   // Giữ tối đa 150.000 ký tự lưu vào full_text
)

// validatePublicHTTPURL kiểm tra URL hợp lệ và chặn dải IP nội bộ/loopback (chống SSRF)
func validatePublicHTTPURL(ctx context.Context, rawURL string) error {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return errors.New("đường dẫn PDF không đúng định dạng URL")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return errors.New("chỉ hỗ trợ tải PDF qua giao thức http hoặc https")
	}
	host := parsed.Hostname()
	if host == "" {
		return errors.New("đường dẫn PDF thiếu tên miền")
	}
	if strings.EqualFold(host, "localhost") || strings.HasSuffix(strings.ToLower(host), ".local") {
		return errors.New("từ chối truy cập địa chỉ nội bộ")
	}

	ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil || len(ips) == 0 {
		return fmt.Errorf("không thể phân giải tên miền nguồn PDF (%s)", host)
	}
	for _, addr := range ips {
		ip := addr.IP
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
			ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
			return fmt.Errorf("bảo mật SSRF: chặn tải tài nguyên từ IP nội bộ (%s)", ip.String())
		}
	}
	return nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Nạp byte tệp PDF từ đĩa cục bộ (upload) hoặc URL Open Access công khai
// - Cách hoạt động : Nếu URL dạng nội bộ (/api/research/files/<sha256>.pdf), đọc
//                    trực tiếp trên đĩa; ngược lại kiểm tra SSRF rồi tải qua HTTP.
// - Lưu ý          : Kiểm tra giới hạn maxBytes và chữ ký "%PDF-" ở 5 byte đầu
// --------------------------------------------------------------------------
func LoadPDFBytes(ctx context.Context, rawURL string, maxBytes int64) ([]byte, error) {
	if maxBytes <= 0 {
		maxBytes = maxPDFDownloadBytes
	}
	cleanURL := strings.TrimSpace(rawURL)
	if cleanURL == "" {
		return nil, errors.New("thiếu đường dẫn tệp PDF")
	}

	if localPath, ok := configs.ResolveLocalPDFPath(cleanURL); ok {
		info, statErr := os.Stat(localPath)
		if statErr != nil {
			return nil, fmt.Errorf("không thể đọc tệp PDF cục bộ: %w", statErr)
		}
		if info.Size() > maxBytes {
			return nil, fmt.Errorf("tệp PDF vượt quá giới hạn xử lý (%d MB)", maxBytes/(1<<20))
		}
		data, readErr := os.ReadFile(localPath)
		if readErr != nil {
			return nil, fmt.Errorf("lỗi đọc tệp PDF cục bộ: %w", readErr)
		}
		if !bytes.HasPrefix(data, []byte("%PDF-")) {
			return nil, errors.New("tệp PDF cục bộ không hợp lệ")
		}
		return data, nil
	}

	if err := validatePublicHTTPURL(ctx, cleanURL); err != nil {
		return nil, err
	}

	client := &http.Client{
		Timeout: 30 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("quá nhiều lần chuyển hướng khi tải PDF")
			}
			return validatePublicHTTPURL(req.Context(), req.URL.String())
		},
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cleanURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "OpenResearch/1.0 (Academic Literature Indexing)")
	req.Header.Set("Accept", "application/pdf,application/octet-stream,*/*;q=0.8")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("không thể tải file PDF: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("máy chủ tài liệu từ chối tải PDF (HTTP %d)", resp.StatusCode)
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes))
	if err != nil {
		return nil, fmt.Errorf("lỗi đọc dữ liệu PDF: %w", err)
	}
	if !bytes.HasPrefix(data, []byte("%PDF-")) {
		return nil, errors.New("tệp phản hồi không phải định dạng PDF hợp lệ (nhà xuất bản trả trang HTML)")
	}
	return data, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tải ảnh biểu đồ/hình minh họa công khai cho Gemini Multimodal Review
// - Cách hoạt động : Kiểm tra SSRF, tải tối đa maxBytes (mặc định 4MB), xác thực
//                    chữ ký nhị phân qua http.DetectContentType (png/jpeg/webp)
// - Lưu ý          : Bỏ qua ảnh nội bộ/lỗi để không làm gián đoạn câu trả lời AI
// --------------------------------------------------------------------------
func FetchSafeChartImage(ctx context.Context, imageURL string, maxBytes int64) (string, []byte, error) {
	if maxBytes <= 0 {
		maxBytes = 4 << 20
	}
	cleanURL := strings.TrimSpace(imageURL)
	if err := validatePublicHTTPURL(ctx, cleanURL); err != nil {
		return "", nil, err
	}
	client := &http.Client{
		Timeout: 6 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("quá nhiều chuyển hướng ảnh")
			}
			return validatePublicHTTPURL(req.Context(), req.URL.String())
		},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cleanURL, nil)
	if err != nil {
		return "", nil, err
	}
	req.Header.Set("User-Agent", "OpenResearch/1.0 (Chart Review)")
	resp, err := client.Do(req)
	if err != nil {
		return "", nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return "", nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return "", nil, err
	}
	if int64(len(data)) > maxBytes {
		return "", nil, errors.New("ảnh biểu đồ vượt quá 4MB")
	}
	mimeType := http.DetectContentType(data)
	switch mimeType {
	case "image/png", "image/jpeg", "image/webp":
		return mimeType, data, nil
	default:
		return "", nil, fmt.Errorf("định dạng ảnh không hỗ trợ (%s)", mimeType)
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Trích xuất văn bản thuần tối đa maxPages trang đầu PDF bằng ledongthuc/pdf
// - Cách hoạt động : Mở tệp PDF trong bộ nhớ, bọc recover() chống panic cấu trúc
//                    xref lỗi, ghép text từng trang qua cleanExtractedText.
// - Lưu ý          : Dùng chung cho bóc toàn văn RAG (>= 250 runes) và nhận diện
//                    metadata DOI/Tiêu đề khi người dùng kéo thả tệp PDF từ máy.
// --------------------------------------------------------------------------
func extractPDFPagesText(data []byte, maxPages int) (text string, err error) {
	if !bytes.HasPrefix(data, []byte("%PDF-")) {
		return "", errors.New("tệp không phải định dạng PDF hợp lệ")
	}

	// Bọc recover() đề phòng tệp PDF bên ngoài bị lỗi cấu trúc xref gây panic trong parser
	defer func() {
		if r := recover(); r != nil {
			text = ""
			err = fmt.Errorf("lỗi phân tích cấu trúc PDF: %v", r)
		}
	}()

	reader, err := pdf.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", fmt.Errorf("không thể mở cấu trúc PDF: %w", err)
	}

	totalPages := reader.NumPage()
	if maxPages <= 0 || maxPages > maxPDFPagesToRead {
		maxPages = maxPDFPagesToRead
	}
	if totalPages > maxPages {
		totalPages = maxPages
	}

	var sb strings.Builder
	runeCount := 0
	for pageNum := 1; pageNum <= totalPages; pageNum++ {
		p := reader.Page(pageNum)
		if p.V.IsNull() {
			continue
		}
		pageText, pageErr := p.GetPlainText(nil)
		if pageErr != nil {
			continue
		}
		normalized := cleanExtractedText(pageText)
		if normalized == "" {
			continue
		}
		if sb.Len() > 0 {
			sb.WriteString("\n\n")
		}
		sb.WriteString(normalized)
		runeCount += len([]rune(normalized))
		if runeCount >= maxPDFRunesToKeep {
			break
		}
	}

	result := strings.TrimSpace(sb.String())
	runes := []rune(result)
	if len(runes) > maxPDFRunesToKeep {
		result = string(runes[:maxPDFRunesToKeep])
	}
	return result, nil
}

// ExtractPDFPageRangeText bóc văn bản thuần từ tối đa maxPages trang đầu PDF (không áp ngưỡng >= 250 runes)
func ExtractPDFPageRangeText(data []byte, maxPages int) (string, error) {
	if maxPages <= 0 {
		maxPages = 2
	}
	return extractPDFPagesText(data, maxPages)
}

// ExtractPDFTextFromBytes bóc tách văn bản thuần từ dữ liệu nhị phân PDF bằng ledongthuc/pdf
func ExtractPDFTextFromBytes(data []byte) (string, error) {
	result, err := extractPDFPagesText(data, maxPDFPagesToRead)
	if err != nil {
		return "", err
	}
	if len([]rune(result)) < 250 {
		return "", errors.New("tệp PDF chỉ chứa ảnh scan hoặc có quá ít văn bản có thể đọc")
	}
	return result, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tải và bóc tách văn bản thuần từ file PDF Open Access hoặc nội bộ
// - Cách hoạt động : Nạp byte từ đĩa hoặc HTTP (SSRF check) rồi gọi ExtractPDFTextFromBytes
// - Lưu ý          : Trả về lỗi rõ ràng để Service kích hoạt fallback OCR hoặc Abstract
// --------------------------------------------------------------------------
func ExtractPDFText(ctx context.Context, rawURL string) (string, error) {
	data, err := LoadPDFBytes(ctx, rawURL, maxPDFDownloadBytes)
	if err != nil {
		return "", err
	}
	return ExtractPDFTextFromBytes(data)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Loại bỏ ký tự lỗi font CMap (\uFFFD) và ký tự điều khiển sau khi bóc PDF
// - Cách hoạt động : Lọc bỏ utf8.RuneError và control chars (trừ \n, \r, \t) trước khi
//                    gom khoảng trắng từng dòng hoặc kiểm tra metadata để tránh dấu 
// - Lưu ý          : Được dùng chung bởi AI PDF extractor và service bóc metadata Upload PDF
// --------------------------------------------------------------------------
func SanitizeExtractedPDFText(raw string) string {
	var b strings.Builder
	b.Grow(len(raw))
	for _, r := range raw {
		if r == utf8.RuneError {
			continue
		}
		if unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t' {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

// cleanExtractedText lọc ký tự lỗi font, gộp khoảng trắng thừa và giữ phân đoạn rõ ràng sau khi đọc PDF
func cleanExtractedText(raw string) string {
	sanitized := SanitizeExtractedPDFText(raw)
	lines := strings.Split(strings.ReplaceAll(sanitized, "\r\n", "\n"), "\n")
	cleaned := make([]string, 0, len(lines))
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) == 0 {
			continue
		}
		cleaned = append(cleaned, strings.Join(fields, " "))
	}
	return strings.Join(cleaned, "\n")
}
