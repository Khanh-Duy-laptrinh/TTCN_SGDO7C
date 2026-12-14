package configs

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const (
	// MaxPDFUploadBytes giới hạn dung lượng tệp PDF tải lên tối đa 15MB
	MaxPDFUploadBytes int64 = 15 * 1024 * 1024
	// LocalPDFRoutePrefix là tiền tố URL nội bộ trỏ tới endpoint phục vụ PDF đã kiểm soát quyền
	LocalPDFRoutePrefix = "/api/research/files/"
)

var (
	reStrictPDFFilename = regexp.MustCompile(`^[a-f0-9]{64}\.pdf$`)
	ErrInvalidPDFFile   = errors.New("tệp tải lên không phải PDF hợp lệ (thiếu chữ ký %PDF- hoặc rỗng)")
	ErrPDFTooLarge      = errors.New("dung lượng tệp PDF vượt quá giới hạn 15MB")
)

func getPDFStorageDir() string {
	if custom := strings.TrimSpace(os.Getenv("OPENRESEARCH_PDF_STORAGE_DIR")); custom != "" {
		return custom
	}
	return filepath.Join("storage", "pdfs")
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lưu tệp PDF nội bộ theo nội dung SHA-256 chống trùng & Path Traversal
// - Cách hoạt động :
//   1. Kiểm tra giới hạn 15MB và magic bytes "%PDF-" ở đầu tệp.
//   2. Băm SHA-256 nội dung để sinh tên tệp cố định <64-hex>.pdf.
//   3. Tạo thư mục storage/pdfs nếu chưa có và ghi tệp nếu chưa tồn tại.
// - Lưu ý          : Trả về (filename, "/api/research/files/<filename>", nil)
// --------------------------------------------------------------------------
func SaveUploadedPDFBytes(raw []byte) (string, string, error) {
	if int64(len(raw)) > MaxPDFUploadBytes {
		return "", "", ErrPDFTooLarge
	}
	if len(raw) < 5 || !bytes.HasPrefix(raw, []byte("%PDF-")) {
		return "", "", ErrInvalidPDFFile
	}

	dir := getPDFStorageDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", "", err
	}

	sum := sha256.Sum256(raw)
	filename := hex.EncodeToString(sum[:]) + ".pdf"
	targetPath := filepath.Join(dir, filename)

	if _, err := os.Stat(targetPath); errors.Is(err, os.ErrNotExist) {
		if writeErr := os.WriteFile(targetPath, raw, 0o644); writeErr != nil {
			return "", "", writeErr
		}
	}
	return filename, LocalPDFRoutePrefix + filename, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Phân giải an toàn đường dẫn tệp PDF nội bộ từ URL hoặc tên tệp
// - Cách hoạt động : Chỉ chấp nhận đúng định dạng 64 ký tự hex + ".pdf", loại bỏ
//                    mọi ký tự "../" hoặc tên file lạ, xác minh file tồn tại trên đĩa
// - Lưu ý          : Dùng cho cả HTTP stream lẫn bộ bóc PDF Qdrant đọc trực tiếp
// --------------------------------------------------------------------------
func ResolveLocalPDFPath(filenameOrURL string) (string, bool) {
	clean := strings.TrimSpace(filenameOrURL)
	if clean == "" {
		return "", false
	}
	clean = strings.TrimPrefix(clean, LocalPDFRoutePrefix)
	if !reStrictPDFFilename.MatchString(clean) {
		return "", false
	}

	dir := getPDFStorageDir()
	fullPath := filepath.Clean(filepath.Join(dir, clean))
	rel, err := filepath.Rel(filepath.Clean(dir), fullPath)
	if err != nil || strings.HasPrefix(rel, "..") || rel != clean {
		return "", false
	}

	info, err := os.Stat(fullPath)
	if err != nil || info.IsDir() {
		return "", false
	}
	return fullPath, true
}
