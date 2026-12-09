package paper

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Dữ liệu kết quả xuất gói dự án LaTeX (Overleaf-ready) & xem trước
// - Cách hoạt động :
//   1. LaTeXExportResult đóng gói mã nguồn main.tex, references.bib, tên file gợi ý,
//      số hình ảnh đã nhúng, cảnh báo tải ảnh ngoài và mảng byte nén .zip.
//   2. LaTeXPreviewResponse phục vụ endpoint ?mode=preview để người dùng xem/sao chép
//      mã nguồn LaTeX trực tiếp trong trình soạn thảo trước khi tải .zip.
// - Lưu ý          : Trường ZipBytes gắn json:"-" để tránh serialize nhầm sang JSON
// --------------------------------------------------------------------------
type LaTeXExportResult struct {
	MainTex         string   `json:"main_tex"`
	ReferencesBib   string   `json:"references_bib"`
	ArchiveFilename string   `json:"filename"`
	FiguresCount    int      `json:"figures_count"`
	Warnings        []string `json:"warnings"`
	ZipBytes        []byte   `json:"-"`
}

type LaTeXPreviewResponse struct {
	MainTex       string   `json:"main_tex"`
	ReferencesBib string   `json:"references_bib"`
	Filename      string   `json:"filename"`
	FiguresCount  int      `json:"figures_count"`
	Warnings      []string `json:"warnings"`
}
