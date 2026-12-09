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
	"strings"
	"time"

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
// [CƠ CHẾ]: Tải và bóc tách văn bản thuần từ file PDF Open Access bên ngoài
// - Cách hoạt động :
//   1. Kiểm tra URL + DNS chống SSRF (cả ở request đầu và các bước Redirect).
//   2. Tải tối đa 20MB với Timeout 20s, kiểm tra chữ ký đầu file "%PDF-".
//   3. Dùng thư viện Go thuần ledongthuc/pdf bóc tách từng trang (có recover() chống crash).
// - Lưu ý          : Trả về lỗi rõ ràng để Service kích hoạt fallback sang Abstract
// --------------------------------------------------------------------------
func ExtractPDFText(ctx context.Context, rawURL string) (text string, err error) {
	cleanURL := strings.TrimSpace(rawURL)
	if err := validatePublicHTTPURL(ctx, cleanURL); err != nil {
		return "", err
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
		return "", err
	}
	req.Header.Set("User-Agent", "OpenResearch/1.0 (Academic Literature Indexing)")
	req.Header.Set("Accept", "application/pdf,application/octet-stream,*/*;q=0.8")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")

	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("không thể tải file PDF: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("máy chủ tài liệu từ chối tải PDF (HTTP %d)", resp.StatusCode)
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxPDFDownloadBytes))
	if err != nil {
		return "", fmt.Errorf("lỗi đọc dữ liệu PDF: %w", err)
	}
	if !bytes.HasPrefix(data, []byte("%PDF-")) {
		return "", errors.New("tệp phản hồi không phải định dạng PDF hợp lệ (nhà xuất bản trả trang HTML)")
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
	if totalPages > maxPDFPagesToRead {
		totalPages = maxPDFPagesToRead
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
	if len([]rune(result)) < 250 {
		return "", errors.New("tệp PDF chỉ chứa ảnh scan hoặc có quá ít văn bản có thể đọc")
	}

	runes := []rune(result)
	if len(runes) > maxPDFRunesToKeep {
		result = string(runes[:maxPDFRunesToKeep])
	}
	return result, nil
}

// cleanExtractedText gộp khoảng trắng thừa và giữ lại phân đoạn rõ ràng sau khi đọc PDF
func cleanExtractedText(raw string) string {
	lines := strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n")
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
