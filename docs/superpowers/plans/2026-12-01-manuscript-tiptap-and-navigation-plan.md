# Kế hoạch Tối ưu Điều hướng Bản thảo & Xây dựng Trình soạn thảo TipTap + Trích dẫn Đa chuẩn

> **Ngày lập:** `2026-12-01`
> **Trạng thái:** [x] Đã hoàn thành (Đã triển khai trọn vẹn Phương án 1 điều hướng dự án + TipTap v3.35.1 + SQL-1 thêm 8 cột xuất bản vào `research_document` + đồng bộ `.agents/rules/`).

## Mục tiêu Tổng thể
1. **Nhiệm vụ lớn 1 — Tối ưu điều hướng & đồng nhất giao diện:**
   - Gỡ mục `"Trình soạn thảo"` (`/editor`) khỏi `Sidebar.jsx`; route `/editor` cũ redirect về `/projects`.
   - Gom quản lý bản thảo vào Tab `Bản thảo & Bài viết` trong từng Dự án (`ProjectDetailPage.jsx`), mở trình soạn thảo chuyên biệt tại `/projects/:projectId/manuscripts/:paperId` ở chế độ tập trung (ẩn Sidebar/Header chính để ưu tiên không gian 3 cột).
   - Đồng bộ nút tạo bản thảo từ `DashboardPage.jsx`, `ProjectListPage.jsx`, `ManuscriptModal.jsx` (chọn mẫu từ `templates` hoặc viết tự do) và đếm `manuscripts_count` loại trừ bản thảo `ARCHIVED`.
2. **Nhiệm vụ lớn 2 — SQL-1 + Backend Bản thảo thật + Trình soạn thảo TipTap & Xuất PDF:**
   - Thêm 8 cột xuất bản (`document_type`, `volume`, `issue`, `first_page`, `last_page`, `publisher`, `issn`, `language`) vào `research_document`, đồng bộ OpenAlex `biblio` / `source` / `type` / `language` từ Backend tới Frontend.
   - Xây dựng API Go Clean Architecture cho 5 bảng (`templates`, `paper`, `version`, `version_citation`, `version_edit_history`), tích hợp seed 4 mẫu chuẩn và khóa chỉ xem khi dự án không `ACTIVE`.
   - Cài đặt bộ `@tiptap/react` (`v3.35.1`) tương thích React 19, xây dựng `CitationNode` & `FormulaNode`, thanh công cụ định dạng kiểu Word/Google Docs, mục lục tự động, đồng bộ trích dẫn & danh mục `References` (`IEEE` đánh số theo thứ tự xuất hiện ↔ `APA 7th` xếp A–Z), quản lý phiên bản/lịch sử chỉnh sửa, Trợ lý AI theo đoạn văn và Xuất PDF WYSIWYG (`@media print`, hỗ trợ bố cục 1 cột và 2 cột IEEE).
   - Viết đầy đủ comment Tiếng Việt chuẩn `[CƠ CHẾ]` và comment giải thích *tại sao* cho từng cơ chế TipTap / Transaction để hỗ trợ bảo vệ luận văn.
   - Đồng bộ toàn bộ thay đổi vào `.agents/rules/` sau khi kiểm chứng hoàn tất.
