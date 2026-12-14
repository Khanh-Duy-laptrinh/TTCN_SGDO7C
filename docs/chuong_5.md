# Chương 5. KẾT LUẬN

## 5.1 KẾT QUẢ ĐỐI CHIẾU VỚI MỤC TIÊU

Sau quá trình khảo sát quy trình nghiên cứu khoa học thực tiễn, phân tích thiết kế hệ thống và lập trình hiện thực hóa hoàn chỉnh cả hai phía Backend lẫn Frontend, toàn bộ các mục tiêu cốt lõi đặt ra tại Chương 1 (`MT1`–`MT8`) đã được hiện thực hóa thành sản phẩm phần mềm chạy thật với dữ liệu thực tế trên hệ quản trị cơ sở dữ liệu MySQL, Qdrant Vector DB và các dịch vụ tích hợp ngoài. Bảng 5.1 tổng hợp kết quả đối chiếu chi tiết giữa mục tiêu ban đầu và mức độ hoàn thành trên hệ thống **OpenResearch STU**.

| Mã mục tiêu | Nội dung mục tiêu đề ra | Kết quả hiện thực hóa thực tế trên hệ thống | Đánh giá |
| :--- | :--- | :--- | :---: |
| **MT1** | Kiến trúc Backend Go 3 lớp & Bảo mật tách biệt `Admin` / `Researcher` | Hoàn thiện `openresearch-backend` bằng Go `1.26.0` + Gin `v1.12.0` + GORM `v1.31.2` (`81` HTTP endpoints), chia lớp rõ ràng; xác thực Cookie JWT `HttpOnly` + `bcrypt`, tách biệt tuyệt đối cổng `/admin` ẩn danh với không gian nghiên cứu, tích hợp `SecurityHeadersMiddleware`, `RateLimitMiddleware` và lọc chống XSS/SSRF. | **Đạt** |
| **MT2** | Cơ sở dữ liệu `20` bảng MySQL & Vector DB Qdrant | Thiết kế và vận hành ổn định `20` bảng quan hệ trên MySQL `8.4.13` với ràng buộc `CHECK` chữ hoa thống nhất và bảo vệ lịch sử (`RESTRICT`/`CASCADE`/`SET NULL`), đồng bộ bộ sưu tập `openresearch_chunks` (`768` chiều Cosine) trên Qdrant. | **Đạt** |
| **MT3** | Quản lý Dự án Đa chủ nhiệm, Mời thành viên & Email SMTP | Hiện thực hóa mô hình 3 tầng (*Chủ nhiệm chính*, *Đồng chủ nhiệm*, *Thành viên*), quy trình mời mềm `INVITED → ACTIVE → LEFT` tự đồng bộ nền, chuyển quyền Chủ nhiệm chính và gửi email qua `net/smtp` (OTP quên mật khẩu, mời dự án, giao việc, nhắc hạn). | **Đạt** |
| **MT4** | Quản lý Công việc Kanban 4 cột & Systematic Review | Hoàn thiện bảng kéo-thả 4 cột gắn 9 công đoạn *Systematic Review*, ép hoàn tất `100%` *subtask* mới chuyển `REVIEW`, cô lập tầm nhìn theo `task_member`, bình luận/trả bài `REVISION_REQUEST`, tính tiến độ tự động và Worker nhắc hạn 3 cấp mỗi `6` giờ. | **Đạt** |
| **MT5** | Tìm kiếm OpenAlex Boolean & Kho PDF phân quyền 3 cấp | Tích hợp tra cứu song song OpenAlex + MySQL với Query Builder `AND/OR/NOT`, tách riêng liên kết PDF thật qua `SanitizePDFURL`, lưu hàng loạt, kéo-thả PDF từ máy (`<= 15 MB`) kèm phân quyền `PUBLIC/PROJECT/RESTRICTED` và bóc văn bản/OCR nền cho RAG. | **Đạt** |
| **MT6** | Trình soạn thảo TipTap, Tương đồng nội bộ & Xuất PDF / LaTeX | Hoàn thiện trình soạn thảo 3 cột TipTap v3.35.1 với bảng, ảnh, công thức `FormulaNode`, trích dẫn động IEEE (`2 cột`) ↔ APA 7th (`1 cột`), khóa phiên bản cũ bất biến, khóa lạc quan `409 Conflict` + `Presence Dock`, kiểm tra tương đồng `LOCAL_HYBRID_V2`, xuất PDF A4 sạch và tải gói LaTeX Overleaf (`.zip`). | **Đạt** |
| **MT7** | Trợ lý AI Hybrid RAG 7 chế độ, Mindmap & Phiếu Tóm tắt PDF | Vận hành thật 7 chế độ AI (`AUTO`, `PAPER_SUMMARY`, `CLAIM_CRITIQUE`, `PROJECT_RAG`, `MANUSCRIPT_REVIEW` kèm Scorecard + Multimodal đọc biểu đồ, `MANUSCRIPT_SUGGEST` bôi vàng `✓`/`✕`, `TASK_ADVISOR`), cộng thêm **Sơ đồ Mindmap AI** (SVG + PDF A4 ngang) và **Phiếu tóm tắt học thuật PDF** (6 mục A4 dọc). | **Đạt** |
| **MT8** | Giao diện React hoàn chỉnh & Kiểm thử biên dịch/E2E | Hoàn thiện `8` trang và `26` thành phần React JSX + CSS thuần đồng bộ kích thước trên desktop/laptop và thiết bị nhỏ; kiểm chứng biên dịch sạch Frontend (`vite build`) và Backend (`go build ./...`) cùng bộ `27` kịch bản kiểm thử chức năng thiết kế tại Chương 4 (chờ đính kèm ảnh chụp nghiệm thu trên trình duyệt khi đóng quyển). | **Đạt** |

---

## 5.2 CÁC VẤN ĐỀ CÒN TỒN ĐỘNG

Mặc dù các phân hệ cốt lõi đã hoàn chỉnh và vận hành thông suốt ở quy mô luận văn tốt nghiệp đại học, qua quá trình tự rà soát và đánh giá kiến trúc thực tế, hệ thống vẫn còn một số hạn chế cần được nhìn nhận khách quan:

### 5.2.1 Tính năng chưa hoàn thiện

1. **Chưa hỗ trợ đồng soạn thảo thời gian thực theo từng phím gõ (Real-time Collaboration):** Hiện tại nhóm tác giả cộng tác an toàn thông qua hiển thị thành viên đang mở bài (*Floating Avatar Presence Dock*), tự động lưu `1,5` giây, khóa lạc quan `base_revision` (`409 Conflict`) và tách mốc phiên bản bất biến, nhưng chưa cho phép nhiều người cùng gõ đồng thời và nhìn thấy con trỏ chuột di chuyển tức thời trên cùng một đoạn văn bản như Google Docs.
2. **Kiểm tra tương đồng mới giới hạn ở phạm vi nội bộ:** Bộ máy `LOCAL_HYBRID_V2` hoạt động ổn định với thuật toán *5-word shingling* trên tối đa `100` bản thảo cùng dự án, `200` tài liệu tham khảo dự án và `300` tài liệu công khai trong kho hệ thống, nhưng chưa kết nối dịch vụ đối chiếu toàn văn ngoài mạng Internet hoặc phát hiện biến thể diễn đạt lại (*paraphrasing*) bằng mô hình ngữ nghĩa sâu.
3. **Nguồn tra cứu trực tuyến mới kết nối chính thức với OpenAlex:** Hai cột `semantic_scholar_id` và `arxiv_id` đã được thiết kế sẵn trong bảng `research_document` của MySQL để chuẩn bị hạ tầng dữ liệu, nhưng luồng gọi API trực tiếp tới Semantic Scholar và arXiv chưa được kích hoạt ở phiên bản hiện tại.

### 5.2.2 Vấn đề kỹ thuật

1. **Lưu trữ tệp PDF tải lên trên ổ đĩa cục bộ của máy chủ:** Để phù hợp mô hình triển khai gọn nhẹ tại trường đại học, các tệp PDF tải lên (`<= 15 MB`) đang lưu tại thư mục `backend/storage/pdfs/` trên đĩa cục bộ thay vì hệ thống lưu trữ đối tượng phân tán (*Object Storage*). Điều này gây hạn chế nếu cần nhân bản nhiều máy chủ Backend chạy song song (*Horizontal Scaling*).
2. **Giới hạn dung lượng nhận dạng OCR ảnh scan (`<= 8 MB`):** Các tệp PDF vector thuần có thể bóc tách lên tới `20 MB` (`80` trang) bằng `ledongthuc/pdf`, nhưng những tệp PDF dạng ảnh scan nặng trên `8 MB` khi gửi qua Gemini Multimodal OCR sẽ chủ động lùi về chỉ mục `Abstract` để tránh vượt giới hạn tải và thời gian chờ HTTP.
3. **Chưa duy trì bộ kiểm thử đơn vị (`*_test.go`) thường trực trong mã nguồn:** Theo quy ước giữ sạch mã nguồn của dự án sau kiểm chứng, quá trình nghiệm thu hiện dựa trên biên dịch tĩnh (`go build ./...`, `vite build`) kết hợp kiểm thử chức năng đầu–cuối trên trình duyệt thay vì bộ kiểm thử tự động chạy lặp lại trên hệ thống CI/CD.

### 5.2.3 Vấn đề nghiệp vụ

1. **Cấu hình triển khai môi trường Production công cộng ngoài trường học:** Trên môi trường mạng nội bộ phát triển, các biến cấu hình như `COOKIE_SECURE`, `GIN_MODE=release`, tên miền HTTPS chính thức, cơ chế sao lưu định kỳ đồng thời MySQL và thư mục `.qdrant_storage` chưa được đóng gói thành quy trình vận hành tự động hoàn chỉnh.
2. **Thiếu liên kết định danh học thuật bên ngoài và quy trình xuất bản tạp chí:** Người dùng hiện đăng ký bằng tài khoản nội bộ độc lập (chưa hỗ trợ đăng nhập một lần Google Workspace trường học hay đồng bộ hồ sơ tác giả ORCID); đồng thời hệ thống chỉ phục vụ giai đoạn chuẩn bị và hoàn thiện bản thảo, chưa mở rộng sang quy trình nộp bài phản biện tòa soạn (*Journal Peer Review*).

---

## 5.3 MỞ RỘNG

Dựa trên nền tảng mã nguồn sạch và cấu trúc cơ sở dữ liệu đã chuẩn bị sẵn, hệ thống có thể được phát triển mở rộng theo lộ trình 3 giai đoạn rõ ràng sau:

### 5.3.1 Ngắn hạn

- **Xây dựng bộ kiểm thử tự động chuẩn hóa và tích hợp CI/CD:** Bổ sung bộ Unit Test và Integration Test bằng thư viện `testing` của Go cho các tầng xử lý phân quyền (`RBAC`), kiểm tra tương đồng, xuất LaTeX và trình duyệt tự động Playwright, chạy kiểm tra tự động trước mỗi lần đóng gói mã nguồn.
- **Đóng gói hạ tầng triển khai Production bằng Docker Compose & Nginx HTTPS:** Thiết lập cấu hình đồng bộ cho `Go Backend` (`GIN_MODE=release`, `COOKIE_SECURE=true`), `React Static Build`, `MySQL 8.4`, `Qdrant` và `Nginx Reverse Proxy` kèm chứng chỉ SSL/TLS cùng kịch bản sao lưu định kỳ tự động cơ sở dữ liệu và thư mục `storage/pdfs/`.

### 5.3.2 Trung hạn

- **Kích hoạt tìm kiếm học thuật đa nguồn (Semantic Scholar & arXiv API):** Hiện thực hóa bộ kết nối API tới **Semantic Scholar** và **arXiv** tận dụng trực tiếp các cột `semantic_scholar_id` và `arxiv_id` đã có trong bảng `research_document`, mở rộng độ phủ tài liệu đặc biệt cho lĩnh vực Khoa học Máy tính, Trí tuệ Nhân tạo và Kỹ thuật.
- **Nâng cấp kiểm tra tương đồng kết hợp Vector ngữ nghĩa (Semantic Similarity):** Kết hợp thuật toán đối chiếu cụm từ *5-word shingle* hiện tại với truy vấn Vector Qdrant để phát hiện thêm các trường hợp diễn đạt lại ý (*paraphrase*) trong kho tài liệu học thuật, đồng thời tách lọc thông minh phần mục lục tài liệu tham khảo cuối bài.

### 5.3.3 Dài hạn

- **Đồng soạn thảo thời gian thực trên nền WebSocket (Yjs / Hocuspocus):** Nâng cấp trình soạn thảo TipTap hiện tại bằng việc bổ sung máy chủ đồng bộ trạng thái **Yjs / Hocuspocus** dựa trên thuật toán CRDT, cho phép nhiều thành viên cùng gõ văn bản, thấy vị trí con trỏ theo thời gian thực và vẫn tự động kết xuất các mốc phiên bản bất biến vào MySQL.
- **Chuyển dịch lưu trữ phân tán Object Storage (`MinIO / S3`) và định danh SSO/ORCID:** Tách toàn bộ kho tệp PDF và hình ảnh minh họa sang hệ thống lưu trữ đối tượng tương thích chuẩn S3 để sẵn sàng mở rộng quy mô toàn trường đại học, kết hợp đăng nhập một lần (SSO) qua tài khoản email sinh viên/giảng viên STU và liên kết đồng bộ công bố khoa học qua mã định danh tác giả **ORCID**.
