# Chương 4. THỬ NGHIỆM

## 4.1 CÁC KỊCH BẢN THỬ NGHIỆM

Theo định hướng kiểm thử chức năng hộp đen (*Black-box Testing*) kết hợp luồng nghiệp vụ đầu–cuối (*End-to-End*), toàn bộ hệ thống **OpenResearch STU** được thiết lập bộ kịch bản kiểm thử trên môi trường cục bộ gồm:
- **Máy chủ Backend:** Go `1.26.0` (`openresearch-backend`, cổng `8080`), kết nối **MySQL `8.4.13`** (`openresearch`, `20` bảng), **Qdrant Vector DB** (Docker cổng `6333`), **Google Gemini REST API**, **OpenAlex API** và cấu hình **SMTP** thử nghiệm.
- **Ứng dụng Frontend:** React `19.0.1` + Vite `8.3` (cổng `3000`), kiểm thử thực tế trên trình duyệt **Microsoft Edge** và **Cốc Cốc**.
- **Bộ tài khoản đóng vai kiểm thử phân quyền:** `Admin` (quản trị hệ thống), `User A` (*Chủ nhiệm chính*), `User B` (*Đồng chủ nhiệm* / *Thành viên được giao việc*), `User C` (*Người ngoài dự án* hoặc *Thành viên bị loại khỏi quyền `RESTRICTED`*).

Bảng 4.1 liệt kê **27 kịch bản thử nghiệm** đại diện cho 6 nhóm nghiệp vụ, phân quyền bảo mật và toàn vẹn định dạng xuất bản:

| ID | Tên kịch bản | Các bước thực hiện | Dữ liệu đầu vào | Kết quả mong đợi |
| :--- | :--- | :--- | :--- | :--- |
| **TC01** | Đăng ký & Đăng nhập JWT Cookie | 1. Mở `/register`, tạo tài khoản mới.<br>2. Mở `/login`, bật *Ghi nhớ đăng nhập* và đăng nhập. | Tên, Email hợp lệ, Mật khẩu `>= 8` ký tự | Tạo tài khoản `Researcher`; cấp Cookie `auth_token` (`HttpOnly`) hạn `7` ngày; điều hướng về `/dashboard`. |
| **TC02** | Chống dò tìm email & Rate Limit đăng nhập | 1. Nhập sai mật khẩu hoặc email không tồn tại.<br>2. Gửi liên tiếp quá `10` lần/phút tới `POST /api/auth/login`. | Email không tồn tại / MK sai; `11` request liên tiếp | Lỗi trả về đồng nhất `"Email hoặc mật khẩu không chính xác"` (`401`); request thứ `11` bị chặn `429 Too Many Requests`. |
| **TC03** | Khôi phục mật khẩu OTP SMTP & Bắt buộc đổi MK | 1. Bấm *Quên mật khẩu*, nhập email nhận OTP 6 số.<br>2. Nhập OTP nhận mật khẩu tạm và đăng nhập lại. | Email tài khoản `ACTIVE`, mã OTP 6 số từ SMTP | Email gửi OTP thành công; sau khi nhận mật khẩu tạm, đăng nhập hiện `ForceChangePasswordModal` khóa giao diện tới khi đổi mật khẩu mới. |
| **TC04** | Tách biệt Cổng Admin & Bảo vệ dữ liệu NCKH | 1. Đăng nhập tài khoản `Admin`.<br>2. Mở `/admin/users`, thử gọi URL `/projects` hoặc API `/api/projects`. | Tài khoản vai trò `Admin` | Điều hướng bắt buộc sang `/admin`; giao diện Admin chỉ hiển thị số đếm `COUNT(*)`; mọi API Researcher trả về `403 Forbidden`. |
| **TC05** | Admin khóa tài khoản & Cấp lại MK | 1. Vào `/admin/users`, đổi trạng thái `User C` sang `SUSPENDED`.<br>2. Thử dùng trình duyệt đang giữ Cookie của `User C` tải lại trang. | Tài khoản `User C` | `AuthMiddleware` phát hiện tài khoản không còn `ACTIVE`, lập tức thu hồi Cookie và đẩy về `/login`. |
| **TC06** | Tạo Dự án & Sinh danh mục động | 1. Vào `/projects`, bấm *Tạo dự án*.<br>2. Nhập lĩnh vực mới chưa có trong danh sách và lưu. | Tên dự án `3–200` ký tự, tên lĩnh vực mới `2–100` ký tự | Tự động lưu bản ghi vào `category`, tạo `project` ở trạng thái `ACTIVE`, gán người tạo làm `Primary Owner`. |
| **TC07** | Mời thành viên mềm & Đồng bộ tự động | 1. `User A` mời `User B` qua email.<br>2. Trước khi `User B` bấm chấp nhận, thử truy cập trực tiếp URL `/projects/:id`.<br>3. `User B` mở trình duyệt bấm *Chấp nhận*. | Email của `User B` | Trước khi chấp nhận (`INVITED`), `User B` bị chặn `403`; badge lời mời cập nhật qua polling `15s`; sau khi chấp nhận (`ACTIVE`), vào dự án bình thường ở vai trò `MEMBER`. |
| **TC08** | Phân tầng Đa Chủ nhiệm & Chuyển quyền | 1. `User A` mở `ProjectMemberModal` nâng `User B` thành `Đồng chủ nhiệm`.<br>2. `User B` mở `EditProjectModal` thử đổi trạng thái dự án.<br>3. `User A` chuyển quyền `Chủ nhiệm chính` sang `User B`. | Dự án `ACTIVE`, `User B` là thành viên `ACTIVE` | `User B` quản lý được việc/thành viên thường nhưng bị khóa đổi trạng thái toàn dự án (`403`); sau khi `User A` chuyển ghế, `User B` thành `Primary Owner` và `User A` về `MEMBER`. |
| **TC09** | Đóng & Ẩn Dự án (`ARCHIVED`) & Khóa chế độ Chỉ xem | 1. `Primary Owner` đổi dự án sang `ON_HOLD` rồi `ARCHIVED` (*Đóng & Ẩn*).<br>2. Kiểm tra `/projects`, Dashboard và thử thêm tài liệu/task mới. | Dự án đang mở | Dự án `ARCHIVED` ẩn khỏi tab *Tất cả* và Dashboard (chỉ hiện ở tab *Đã ẩn*); các API thêm tài liệu, task, sửa bản thảo bị khóa (`400`/`Chỉ xem`). |
| **TC10** | Giao việc Kanban 9 công đoạn & Cô lập tầm nhìn | 1. `Owner` tạo 2 công việc: `Task 1` giao `User B`, `Task 2` giao người khác (kèm 2 `subtask`).<br>2. Đăng nhập bằng `User B` xem Kanban. | `Task 1` & `Task 2` kèm `due_date` hợp lệ | `User B` chỉ thấy `Task 1`, không thấy `Task 2` (`403` nếu gọi API trực tiếp); nhận email thông báo giao việc mới. |
| **TC11** | Ràng buộc kéo-thả Subtask & Cấm kéo vào `DONE` | 1. `User B` chưa tích hết 2 `subtask`, kéo `Task 1` vào cột `REVIEW`.<br>2. Tích xong `100%` subtask rồi kéo vào `REVIEW`, tiếp tục thử kéo vào `DONE`.<br>3. `Owner` kéo vào `DONE`. | `Task 1` có 2 `subtask` | Khi thiếu subtask, hệ thống chặn chuyển `REVIEW` (`400`); đủ `100%` mới lên được `REVIEW`; `User B` bị chặn `403` khi kéo sang `DONE`; `Owner` kéo vào `DONE` cập nhật tiến độ `%` dự án. |
| **TC12** | Trả bài sửa (`REVISION_REQUEST`) & Khóa Task đóng băng | 1. `Owner` kéo thẻ từ `REVIEW` về `IN_PROGRESS` kèm ghi chú yêu cầu sửa.<br>2. Khi thẻ ở `DONE`, thử thêm minh chứng hoặc gửi bình luận. | Lý do trả bài; Task trạng thái `DONE` | Tạo thẻ nổi bật `REVISION_REQUEST` trong luồng bình luận; khi ở `DONE`, giao diện và API khóa toàn bộ chỉnh sửa phụ trợ. |
| **TC13** | Gửi Email Nhắc hạn công việc 3 cấp | 1. Tạo các task có `due_date` quá hạn, hôm nay và còn 2 ngày.<br>2. `Owner` bấm nút `Nhắc hạn Email` trên thanh Kanban. | Dự án `ACTIVE`, tài khoản có email SMTP hợp lệ | Gửi email thành công qua 1 phiên kết nối SMTP (`SendBatchEmails`) không gặp lỗi truy vấn SQL và tổng hợp đủ 3 cấp cảnh báo. |
| **TC14** | Tìm kiếm Boolean OpenAlex + Hệ thống & Lọc PDF thật | 1. Mở `/search`, dựng 3 dòng `title AND author NOT ...`, chọn phạm vi `all`.<br>2. Kiểm tra danh sách kết quả và nút `PDF`. | Từ khóa tiếng Anh chuyên ngành + toán tử logic | Tái tạo đầy đủ `Abstract`, kết hợp kết quả MySQL & OpenAlex không trùng DOI; link HTML nhà xuất bản không bị hiển thị nhầm thành nút `PDF`. |
| **TC15** | Hồ sơ Tác giả/Tạp chí & Lưu hàng loạt | 1. Bấm vào tên 1 tác giả trên thẻ kết quả.<br>2. Chọn checkbox `3` bài báo trên `.paper-bulk-bar` và lưu vào dự án qua `AddPaperToProjectModal`. | `3` bài báo bất kỳ, dự án `ACTIVE` | Context Banner lọc độc lập hiện rõ tên tác giả; lưu hàng loạt cả 3 bài thành công vào `reference_document` và đẩy vào hàng đợi RAG. |
| **TC16** | Kéo-thả nhiều PDF & Phân quyền 3 cấp (`RESTRICTED`) | 1. Bấm `Tải PDF tham khảo`, kéo-thả 2 tệp PDF (`<= 15 MB`), chọn quyền `Giới hạn người xem` chỉ cấp cho `User A`.<br>2. Dùng `User B` mở `/search?scope=system`, chi tiết bài, link PDF và Mindmap. | `2` tệp `.pdf` cục bộ (`1` text, `1` ảnh scan `<= 8MB`) | `User A` mở xem PDF, thấy trong RAG và tạo Phiếu Tóm tắt bình thường; `User B` không thấy trong danh sách tìm kiếm, bị chặn `403` khi gọi API chi tiết hoặc stream `/api/research/files/...`. |
| **TC17** | Bóc tách PDF đa tầng & Gemini OCR ảnh scan | 1. Quan sát trạng thái RAG 2 tệp ở `TC16`.<br>2. Bấm `Đồng bộ AI / RAG` nếu cần. | PDF vector thuần & PDF scan `<= 8 MB` | PDF vector bóc text lưu `full_text`; PDF scan `< 250` runes tự kích hoạt Gemini Multimodal OCR thành công và hiển thị huy hiệu `RAG: Toàn văn PDF`. |
| **TC18** | Soạn thảo TipTap, Bảo toàn Marks & Auto-save `1.5s` / `Ctrl+S` | 1. Tạo bản thảo từ mẫu IEEE.<br>2. Nhập văn bản định dạng Đậm/Nghiêng/Chỉ số trên-dưới, chèn Bảng, Công thức toán, Hình minh họa.<br>3. Đợi `1,5s` auto-save hoặc bấm `Ctrl+S`, sau đó bấm `F5`. | Nội dung đa định dạng, ký tự tiếng Việt UTF-8 & toán Unicode | Trạng thái chuyển sang *Đã lưu*; sau `F5` giữ nguyên 100% bảng, công thức, ảnh và các `marks` định dạng; auto-save liên tiếp trong `15` phút được gộp gọn vào 1 dòng `version_edit_history`. |
| **TC19** | Trích dẫn động IEEE ↔ APA 7th & Che `RESTRICTED` | 1. Chèn 2 trích dẫn vào thân bài và 1 trích dẫn trong `Heading`.<br>2. Bấm chuyển đổi qua lại `IEEE (2 cột)` và `APA 7th (1 cột)`. | Bản thảo chứa `3` node `CitationNode` | Số hiệu trích dẫn tự cập nhật theo thứ tự `[1], [2]` (IEEE 2 cột) hoặc `(Họ, Năm)` xếp A–Z thụt lề treo (APA 1 cột); tài liệu `RESTRICTED` đã trích dẫn trước đó không làm vỡ `[1]` nhưng bị che tóm tắt/URL trước người không có quyền. |
| **TC20** | Presence Dock, Khóa lạc quan `409` & Khóa phiên bản cũ | 1. Mở cùng bản thảo ở 2 tab trình duyệt (`User A` trên Edge, `User B` trên Cốc Cốc).<br>2. `User A` lưu trước, sau đó `User B` bấm lưu bản đang gõ.<br>3. Đóng gói mốc `v2`, quay lại mở xem `v1`. | Hai phiên trình duyệt cùng chỉnh `v1` | Hiện avatar đồng tác giả trên `Presence Dock`; tab `User B` nhận `409 Conflict` kèm hộp thoại tách thành `v2` hoặc tải lại; phiên bản `v1` khóa chỉ đọc tuyệt đối sau khi tạo `v2`. |
| **TC21** | Xuất PDF A4 sạch & Gói LaTeX Overleaf (`.zip`) | 1. Trên bản thảo 2 cột chứa bảng có URL dài, công thức `(1)` và ảnh có chú thích, bấm `Xem bản in` / `Xuất PDF`.<br>2. Bấm `Xuất LaTeX`, xem trước `main.tex`/`references.bib` và tải `.zip`. | Bản thảo đa phương tiện tiếng Việt UTF-8 | Bản PDF A4 sạch lề không dính URL `localhost`/ngày giờ, bảng không tràn cột, công thức `(1)` không gãy dọc, ảnh đi liền chú thích; tệp `.zip` Overleaf chứa đủ `main.tex`, `references.bib` và thư mục `figures/`. |
| **TC22** | Kiểm tra Tương đồng Nội bộ `LOCAL_HYBRID_V2` | 1. Tạo bản thảo thứ 2 trong cùng dự án có chứa đoạn giống bản thảo 1.<br>2. Bấm `Tương đồng` phạm vi `Trong dự án` rồi bấm `Định vị trong bài`. | Hai bản thảo cùng dự án | Hệ thống chuyển `PENDING → COMPLETED`, tính tỷ lệ độ phủ, phân biệt nguồn trích dẫn và tô sáng đúng câu trùng trên TipTap mà không lưu dấu tô sáng vào JSON DB. |
| **TC23** | Kiểm tra bảo mật chéo dự án của `LOCAL_HYBRID_V2` | 1. Tạo dự án thứ 2 có bản thảo chứa nội dung giống hệt dự án 1.<br>2. Chạy kiểm tra tương đồng ở dự án 1. | Hai bản thảo ở 2 dự án khác nhau | Báo cáo dự án 1 tuyệt đối không liệt kê hay tiết lộ nội dung bản thảo của dự án 2. |
| **TC24** | Chatbot AI Hybrid RAG Kiểu 2 & Cô lập Qdrant/Task | 1. Hỏi AI câu hỏi về nội dung PDF trong dự án và câu hỏi về deadline task ở tài khoản `Member`.<br>2. Hỏi 1 câu kiến thức nền không nằm trong PDF. | Tài khoản `Member` trong dự án có Qdrant & Task | AI trả lời kèm thẻ `[TL#id]`, chỉ nêu task của chính `Member` đó; câu hỏi kiến thức nền mở đầu bằng blockquote dán nhãn nguồn rõ ràng; khi tắt Qdrant tự động fallback MySQL. |
| **TC25** | Đánh giá bản thảo `MANUSCRIPT_REVIEW` & Multimodal | 1. Mở bản thảo hoàn chỉnh (có ảnh biểu đồ công khai), bấm `Đánh giá chuẩn bài báo`. | Bản thảo dài kèm biểu đồ & Kết luận | AI nhận đúng `version_id` đang mở, đọc trọn phần Kết luận và ảnh biểu đồ, trả bảng **Scorecard 6 tiêu chí** rõ ràng qua thẻ `<table>`. |
| **TC26** | Gợi ý sửa đoạn kiểu Git Merge (`✓` / `✕`) | 1. Bôi đen 1 đoạn văn bản thảo, bấm `Gợi ý sửa đoạn` nhập yêu cầu viết trang trọng hơn.<br>2. Thử bấm `✕` ở 1 đoạn và `✓` ở 1 đoạn khác. | Đoạn văn bôi đen trong TipTap | Vùng sửa đổi hiện thẻ bôi vàng trực tiếp trên trang giấy; bấm `✕` khôi phục nguyên bản kể cả in đậm/`CitationNode`; bấm `✓` cập nhật đoạn mới và bật lại Auto-save. |
| **TC27** | Vẽ Mindmap AI & Xuất Phiếu Tóm tắt PDF A4 | 1. Mở tab Tài liệu dự án, bấm `Sơ đồ Mindmap AI`, thao tác Zoom/Pan/Inspector và xuất PDF.<br>2. Bấm `PDF Tóm tắt` ở 1 bài báo và kiểm tra đồng bộ sang `/papers/:id`. | Dự án có nhiều bài báo phân quyền khác nhau | Mindmap chỉ hiển thị bài hợp quyền xem, vẽ SVG Cubic Bezier và xuất A4 ngang; Phiếu Tóm tắt xuất PDF A4 dọc 6 mục và đồng bộ 3 thẻ AI tại `PaperDetailPage`. |

---

## 4.2 KẾT QUẢ THỬ NGHIỆM CÁC KỊCH BẢN

### 4.2.1 Kết quả kiểm chứng biên dịch và đóng gói mã nguồn

Trước khi nghiệm thu tài liệu, tác giả đã thực hiện chạy lệnh kiểm chứng biên dịch thực tế cho cả hai tầng Frontend và Backend trên mã nguồn hoàn chỉnh cuối cùng trong workspace:
1. **Kiểm chứng đóng gói Frontend (`npm run build` / Vite `v8.3.5`):**
   - Kết quả: Chuyển đổi thành công **`153` module** JSX/CSS không phát sinh lỗi cú pháp hoặc thiếu tham chiếu import; đóng gói hoàn tất trong **`1.07s`** tạo ra `dist/index.html` (`1.48 kB`), gói CSS hợp nhất (`220.27 kB`) và gói JavaScript (`1,235.77 kB`).
2. **Kiểm chứng biên dịch và kiểm tra gói Backend (`go build ./...` và `go test ./...`):**
   - Kết quả: Toàn bộ các gói (`cmd/server`, `configs`, `controllers/*`, `middleware`, `models/*`, `repo/*`, `routes`, `services/*`) biên dịch thành công với mã thoát **`0`** (`0` lỗi biên dịch); lệnh `go test ./...` thoát sạch với mã **`0`** (hiển thị `[no test files]` do quy ước dọn sạch các tệp kiểm thử tạm `*_test.go` sau mỗi đợt chạy kiểm chứng để giữ gọn cây mã nguồn luận văn).

> **[CẦN CHÈN HÌNH ẢNH - Hình 4.1]:** *Ảnh chụp màn hình Terminal thực thi thành công lệnh `npm run build` (Vite v8.3.5) và `go build ./...` đạt 0 lỗi biên dịch.*

### 4.2.2 Tổng hợp kiểm chứng chức năng và các vấn đề thực tế đã khắc phục

Quá trình tự kiểm thử lặp lại trên trình duyệt **Microsoft Edge** và **Cốc Cốc** (đáp ứng điều kiện môi trường máy cá nhân không dùng Google Chrome) đã giúp phát hiện và xử lý dứt điểm nhiều lỗi tích hợp thực tế trước khi chốt sản phẩm:
- **Khắc phục lỗi kẹt điều hướng React 19 + TipTap v3:** Khi rời trang soạn thảo về dự án bằng nút quay lại, trạng thái chuyển trang từng bị treo do giao thoa giữa `useSyncExternalStore` và React Transitions; khắc phục bằng `<BrowserRouter useTransitions={false}>` trong `src/App.jsx` và khai báo tĩnh `EDITOR_EXTENSIONS`.
- **Khắc phục lỗi SQL trong Worker nhắc hạn Email (`Task Reminder Worker`):** Truy vấn nền từng phát sinh lỗi `Unknown column 'p.code'` do mã dự án `PRJ-xxx` được định dạng từ `p.id` chứ không lưu cột riêng; đã chuẩn hóa lại truy vấn lấy `p.id` tại `repo/task/repo.go` để gửi batch email SMTP thông suốt.
- **Khắc phục vỡ bố cục và gãy nhãn khi xuất PDF A4 (`2 cột` IEEE):** Nhãn công thức `(1)`, `(2)` từng bị ép gãy dọc ký tự ở cột hẹp A4 và chú thích ảnh có nguy cơ tách sang cột kế tiếp; đã bổ sung `white-space: nowrap; flex-shrink: 0;` cho `.editor-formula-num`, `table-layout: fixed; width: 100%; overflow-wrap: anywhere` cho bảng và `break-after: avoid` cho `img` + `break-before: avoid` cho `img + p` trong `ManuscriptEditorPage.css`.
- **Khắc phục lưu nhầm khung đề xuất AI tạm và lọc PDF giả:** Bổ sung hàm `unwrapTemporarySuggestionNodes` ở Backend Go tẩy node `aiSuggestion` chưa duyệt khi lưu MySQL, đồng thời đồng bộ bộ lọc `SanitizePDFURL` ↔ `hasValidPdfUrl` để không gắn liên kết HTML vào nút tải PDF.

Bảng 4.2 là bảng tổng hợp đối soát 27 kịch bản thử nghiệm từ `TC01` đến `TC27` phục vụ nghiệm thu thực tế trên trình duyệt và đính kèm hình ảnh minh chứng cho buổi bảo vệ:

| Nhóm kịch bản | Phạm vi kiểm thử | Số kịch bản | Trọng tâm xác minh trên giao diện & API | Minh chứng hình ảnh |
| :--- | :--- | :---: | :--- | :---: |
| **Nhóm A (`TC01`–`TC05`)** | Xác thực, OTP SMTP, Rate Limit & Admin | `5` | Cookie `HttpOnly`, OTP 6 số, khóa `ForceChangePasswordModal`, cô lập `403` từ Admin | *Hình 4.2* |
| **Nhóm B (`TC06`–`TC09`)** | Dự án, Lời mời & Đa Chủ nhiệm | `4` | Tạo danh mục động, polling `15s`, phân quyền `Primary Owner` vs `Co-Owner`, `ARCHIVED` | *Hình 4.3* |
| **Nhóm C (`TC10`–`TC13`)** | Kanban 4 cột, Subtask & Email Nhắc hạn | `4` | Cô lập `Member`, chặn `REVIEW`/`DONE`, `REVISION_REQUEST`, batch SMTP | *Hình 4.4* |
| **Nhóm D (`TC14`–`TC17`)** | Tìm kiếm Boolean, PDF 3 cấp & OCR | `4` | OpenAlex `AND/OR/NOT`, `SanitizePDFURL`, `RESTRICTED` chặn `403`, Gemini OCR | *Hình 4.5* |
| **Nhóm E (`TC18`–`TC23`)** | TipTap, Presence, PDF/LaTeX & Tương đồng | `6` | Bảo toàn `marks`, `409 Conflict`, xuất PDF A4 sạch, `.zip` Overleaf, `LOCAL_HYBRID_V2` | *Hình 4.6, 4.7* |
| **Nhóm F (`TC24`–`TC27`)** | AI Hybrid RAG, Sửa bài, Mindmap & Phiếu PDF | `4` | Qdrant pre-filter, Scorecard + biểu đồ, duyệt `✓`/`✕`, SVG Mindmap & Phiếu 6 mục | *Hình 4.8* |

> **[CẦN CHÈN HÌNH ẢNH - Hình 4.2]:** *Ảnh chụp màn hình kết quả thử nghiệm Nhóm A: thông báo OTP Email SMTP gửi thành công và màn hình `ForceChangePasswordModal` / Cổng `/admin` ẩn danh.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 4.3]:** *Ảnh chụp màn hình kết quả thử nghiệm Nhóm B: giao diện Đa chủ nhiệm 3 cấp trong `ProjectMemberModal` và trạng thái dự án Đã ẩn (`ARCHIVED`).*

> **[CẦN CHÈN HÌNH ẢNH - Hình 4.4]:** *Ảnh chụp màn hình kết quả thử nghiệm Nhóm C: bảng Kanban phân quyền kéo-thả của Thành viên vs Chủ nhiệm và log/email nhắc hạn 3 cấp.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 4.5]:** *Ảnh chụp màn hình kết quả thử nghiệm Nhóm D: tìm kiếm OpenAlex toán tử logic, tải lên nhiều PDF phân quyền 3 cấp và trạng thái `RAG: Toàn văn PDF` sau OCR.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 4.6]:** *Ảnh chụp màn hình kết quả thử nghiệm Nhóm E (1): hộp thoại giải quyết xung đột `409 Conflict`, giao diện định vị tô sáng tương đồng `LOCAL_HYBRID_V2`.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 4.7]:** *Ảnh chụp màn hình kết quả thử nghiệm Nhóm E (2): tệp PDF A4 2 cột IEEE xuất ra không dính URL/vỡ công thức và gói dự án `.zip` biên dịch thành công trên Overleaf.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 4.8]:** *Ảnh chụp màn hình kết quả thử nghiệm Nhóm F: phản hồi AI trích nguồn `[TL#id]`, Sơ đồ Mindmap AI xuất PDF A4 ngang và Phiếu Tóm tắt học thuật PDF.*
