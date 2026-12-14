# Chương 2. PHƯƠNG PHÁP THỰC HIỆN

## 2.1 CÁC HỆ THỐNG TƯƠNG TỰ

Trước khi thiết kế kiến trúc cho hệ thống **OpenResearch STU**, tác giả đã khảo sát bốn nền tảng phổ biến thường được sinh viên, nghiên cứu sinh và giảng viên sử dụng trong quy trình nghiên cứu khoa học hiện nay gồm: **Zotero**, **Overleaf**, **Google Scholar / OpenAlex** và **SciSpace**.

### 2.1.1 Zotero (`https://www.zotero.org/`)

> **[CẦN CHÈN HÌNH ẢNH - Hình 2.1]:** *Giao diện quản lý thư viện tài liệu tham khảo và trích dẫn trên phần mềm/trang web Zotero.*

Zotero là một công cụ mã nguồn mở chuyên về thu thập, lưu trữ, gắn thẻ và quản lý tài liệu tham khảo khoa học, cho phép đồng bộ siêu dữ liệu bài báo thông qua tiện ích trình duyệt và chèn trích dẫn tự động vào Microsoft Word hoặc Google Docs theo nhiều chuẩn trích dẫn quốc tế (IEEE, APA, Chicago...).

- **Ưu điểm:**
  - Khả năng thu thập thông tin thư mục (*metadata*) và lưu trữ tệp PDF nhanh chóng.
  - Hỗ trợ hàng nghìn định dạng trích dẫn chuẩn và đồng bộ nhóm tài liệu chia sẻ (*Group Library*).
  - Phần mềm nguồn mở, miễn phí ở mức dung lượng lưu trữ cơ bản.
- **Nhược điểm:**
  - Chỉ đóng vai trò là **kho quản lý tài liệu và trích dẫn**, không cung cấp trình soạn thảo bản thảo học thuật tích hợp ngay trên cùng giao diện web, không có bảng phân công công việc nghiên cứu (Kanban) theo công đoạn *Systematic Review*.
  - Không tích hợp sẵn trợ lý AI đọc hiểu ngữ nghĩa toàn văn PDF (*Vector RAG*), vẽ sơ đồ tổng hợp tri thức hay kiểm tra tương đồng nội bộ.
  - Dung lượng lưu trữ PDF đám mây miễn phí bị giới hạn (300 MB); khi mở rộng cho nhóm nghiên cứu cần trả phí hoặc tự cấu hình WebDAV.

### 2.1.2 Overleaf (`https://www.overleaf.com/`)

> **[CẦN CHÈN HÌNH ẢNH - Hình 2.2]:** *Giao diện trình soạn thảo LaTeX trực tuyến Overleaf gồm cây thư mục, mã nguồn LaTeX và khung xem trước PDF.*

Overleaf là nền tảng soạn thảo LaTeX trực tuyến phổ biến nhất hiện nay trong cộng đồng học thuật, cho phép nhiều tác giả cùng biên soạn mã nguồn `.tex`, quản lý tệp `.bib` và biên dịch trực tiếp thành tài liệu PDF đạt chuẩn xuất bản quốc tế (IEEE, Springer, Elsevier...).

- **Ưu điểm:**
  - Xuất bản tài liệu định dạng LaTeX rất chuẩn xác về công thức toán học, bố cục hai cột và danh mục tài liệu tham khảo BibTeX.
  - Hỗ trợ xem trước bản PDF song song mã nguồn và cộng tác trực tuyến theo nhóm tác giả.
- **Nhược điểm:**
  - Yêu cầu người viết (đặc biệt là sinh viên năm cuối lần đầu làm khóa luận/NCKH) phải nắm cú pháp LaTeX tương đối phức tạp; không hỗ trợ soạn thảo trực quan kiểu **WYSIWYG** thân thiện như Google Docs/TipTap.
  - Bản miễn phí giới hạn số lượng cộng tác viên và lịch sử phiên bản (*Version History*).
  - Không tích hợp khâu tìm kiếm bài báo học thuật trực tiếp, không có quản lý tiến độ công việc nhóm hay công cụ AI hỏi đáp trên kho tài liệu tham khảo.

### 2.1.3 Google Scholar / OpenAlex (`https://scholar.google.com/`, `https://openalex.org/`)

> **[CẦN CHÈN HÌNH ẢNH - Hình 2.3]:** *Giao diện tra cứu bài báo khoa học trên Google Scholar hoặc cổng dữ liệu mở OpenAlex.*

Google Scholar là công cụ tìm kiếm học thuật đại chúng lớn nhất thế giới, trong khi OpenAlex là cơ sở dữ liệu tri thức mở quy mô hàng trăm triệu công trình nghiên cứu có cung cấp API lập trình công khai, lưu trữ chỉ số trích dẫn, trạng thái truy cập mở (*Open Access*) và liên kết tới tổ chức của tác giả.

- **Ưu điểm:**
  - Độ phủ dữ liệu bài báo, kỷ yếu hội nghị, luận văn và số lượt trích dẫn cực lớn.
  - OpenAlex cung cấp API REST chuẩn hóa cho phép truy vấn có cấu trúc, lọc theo năm, tạp chí, tình trạng truy cập mở và tái tạo tóm tắt miễn phí.
- **Nhược điểm:**
  - Thuần túy là **cổng tra cứu và phát hiện tài liệu**; người dùng vẫn phải rời trang để lưu PDF, quản lý dự án, phân chia công việc hoặc soạn thảo văn bản.
  - Google Scholar không cung cấp API mở chính thức cho các ứng dụng trường học tự tích hợp.
  - Kết quả từ API mở đôi khi chứa đường dẫn trang HTML thu phí trong trường `oa_url` nên cần thuật toán sàng lọc liên kết PDF thực tế nếu muốn bóc tách toàn văn.

### 2.1.4 SciSpace (`https://typeset.io/`)

> **[CẦN CHÈN HÌNH ẢNH - Hình 2.4]:** *Giao diện trợ lý AI đọc hiểu và tóm tắt bài báo khoa học trên nền tảng SciSpace.*

SciSpace (trước đây là Typeset.io) là nền tảng web ứng dụng trí tuệ nhân tạo hỗ trợ tóm tắt bài báo khoa học, giải thích công thức/bảng biểu trong PDF và trích xuất dữ liệu phục vụ viết tổng quan tài liệu (*Literature Review*).

- **Ưu điểm:**
  - Trợ lý AI trực quan giúp người nghiên cứu nhanh chóng nắm được mục tiêu, phương pháp, kết quả và hạn chế của bài báo tiếng Anh.
  - Hỗ trợ đọc hiểu trực tiếp trên tệp PDF và gợi ý bài báo liên quan.
- **Nhược điểm:**
  - Mô hình thương mại giới hạn lượt sử dụng AI miễn phí; chi phí gói trả phí cao đối với sinh viên.
  - Tập trung vào trải nghiệm đọc đơn lẻ, thiếu không gian dự án nghiên cứu đa thành viên theo mô hình trường đại học (phân quyền Chủ nhiệm – Thành viên, Kanban giao việc, phân quyền 3 cấp cho tài liệu PDF nội bộ và trình soạn thảo đa phiên bản kèm trích dẫn động).

### 2.1.5 Bảng tổng hợp so sánh với OpenResearch STU

Bảng 2.1 tổng hợp các tiêu chí cốt lõi nhằm định vị giá trị khác biệt của **OpenResearch STU** so với các nền tảng đơn lẻ nêu trên:

| Tiêu chí so sánh | Zotero | Overleaf | Google Scholar / OpenAlex | SciSpace | **OpenResearch STU** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Tìm kiếm học thuật Boolean (`AND/OR/NOT`)** | Hạn chế | Không | Có (cơ bản trên Scholar) | Có | **Có (OpenAlex + Kho nội bộ)** |
| **Lưu trữ PDF nội bộ & Phân quyền 3 cấp** | Nhóm thư viện | Không | Không | Cá nhân | **Có (`PUBLIC`/`PROJECT`/`RESTRICTED`)** |
| **Quản lý công việc Kanban & Nhắc hạn Email** | Không | Không | Không | Không | **Có (4 cột + 9 bước Systematic Review)** |
| **Soạn thảo bản thảo WYSIWYG trực quan** | Không | Chỉ mã LaTeX | Không | Có (bản trả phí) | **Có (TipTap + Bảng + Công thức)** |
| **Trích dẫn động IEEE ↔ APA 7th & Mốc phiên bản** | Plugin Word | Thủ công `.bib` | Chỉ xuất lẻ từng bài | Hạn chế | **Có (`CitationNode` + Khóa phiên bản)** |
| **Xuất cả PDF A4 lẫn gói LaTeX Overleaf (`.zip`)** | Không | Chỉ PDF/LaTeX | Không | Hạn chế | **Có (cả 2 định dạng)** |
| **Trợ lý AI RAG cô lập theo quyền dự án** | Không | Không | Không | Đọc từng PDF | **Có (7 chế độ + Qdrant + Gemini)** |
| **Mindmap tài liệu dự án & Phiếu tóm tắt PDF** | Không | Không | Không | Tóm tắt bảng lẻ | **Có (Mindmap SVG/PDF + Phiếu A4)** |
| **Kiểm tra tương đồng nội bộ & Cô lập Admin** | Không | Không | Không | Có giới hạn | **Có (`LOCAL_HYBRID_V2` + Admin ẩn danh)** |

Qua đối chiếu trên, có thể thấy mỗi công cụ hiện tại chỉ giải quyết tốt 1–2 khâu rời rạc. **OpenResearch STU** không nhằm thay thế toàn bộ công cụ chuyên sâu cấp thương mại quốc tế, mà giải quyết trực tiếp bài toán **hợp nhất trọn vẹn các bước thiết yếu trong quy trình nghiên cứu khoa học đại học vào một nền tảng thống nhất, miễn phí vận hành cho sinh viên và giảng viên**.

---

## 2.2 CÔNG NGHỆ SỬ DỤNG

Hệ thống được xây dựng theo kiến trúc **Client–Server tách biệt**, giao tiếp qua API RESTful chuẩn JSON kết hợp cơ chế xác thực Cookie bảo mật. Kiến trúc tổng thể và các công nghệ cốt lõi được minh họa tại Hình 2.5 và trình bày chi tiết dưới đây.

```mermaid
flowchart TB
    subgraph Client["Tầng Giao diện (Frontend - React 19 + Vite 8.3)"]
        UI["8 Trang & 26 Component JSX (Pure CSS)"]
        TT["TipTap v3.35.1 (CitationNode, FormulaNode, AiSuggestionNode)"]
        CTX["React Context API (6 Custom Hooks)"]
    end

    subgraph Server["Tầng Máy chủ Ứng dụng (Backend - Go 1.26.0 + Gin v1.12.0)"]
        MW["Middleware (Auth JWT HttpOnly, RBAC, SecurityHeaders, RateLimit)"]
        CTRL["8 Controller & Router (81 HTTP Endpoints)"]
        SVC["Service Layer (Sync/Async Workers, LaTeX Exporter, Integrity LOCAL_HYBRID_V2)"]
        REPO["Repository Layer (GORM v1.31.2 + External Clients)"]
    end

    subgraph Data["Tầng Dữ liệu & Hạ tầng Nền"]
        MYSQL[("MySQL 8.4.13 (20 bảng quan hệ)")]
        QDRANT[("Qdrant Vector DB (768 dims Cosine)")]
        DISK[("Lưu trữ PDF cục bộ (storage/pdfs/)")]
    end

    subgraph External["Dịch vụ Học thuật, AI & Email Ngoài"]
        OPENALEX["OpenAlex API (Tra cứu học thuật mở)"]
        GEMINI["Google Gemini REST API (Chat, OCR Multimodal, Embedding)"]
        SMTP["SMTP Server (OTP Quên MK & Nhắc hạn Task)"]
    end

    UI --> CTX
    TT --> UI
    CTX -->|"HTTPS/HTTP Cookie JWT"| MW
    MW --> CTRL --> SVC --> REPO
    REPO --> MYSQL
    REPO --> QDRANT
    REPO --> DISK
    REPO -->|"Timeout 15s"| OPENALEX
    REPO -->|"REST v1beta"| GEMINI
    SVC -->|"net/smtp"| SMTP
```

*Hình 2.5: Sơ đồ kiến trúc tổng thể hệ thống OpenResearch STU.*

### 2.2.1 Hệ quản trị Cơ sở dữ liệu MySQL `8.4.13`

- **Vai trò:** Là kho lưu trữ dữ liệu quan hệ chính thức (`openresearch`) cho toàn bộ hệ thống, bảo đảm tính toàn vẹn giao dịch (ACID) với **20 bảng** được liên kết chặt chẽ qua khóa chính, khóa ngoại (`CASCADE`, `RESTRICT`, `SET NULL`), chỉ mục duy nhất (`UNIQUE`) và các ràng buộc giá trị (`CHECK` chữ hoa thống nhất).
- **Lý do lựa chọn:** MySQL `8.4.13` hỗ trợ tốt kiểu dữ liệu `JSON` (lưu cấu trúc cây bản thảo TipTap ở `version.content`, danh sách tác giả chuẩn hóa ở `research_document.authors`, danh sách phân quyền `allowed_user_ids`, kết quả tương đồng `result_json` và metadata trích nguồn AI ở `chat_message.metadata`), kiểu `LONGTEXT` lưu toàn văn bài báo lên tới hàng trăm nghìn ký tự, cùng khả năng đánh chỉ mục `JOIN` tốc độ cao cho các truy vấn kiểm soát quyền `project_member` và `task_member`.

### 2.2.2 Ngôn ngữ Go (`1.26.0`), Framework Gin (`v1.12.0`) và GORM (`v1.31.2`)

- **Ngôn ngữ Go (`1.26.0`):** Là ngôn ngữ biên dịch tĩnh mạnh mẽ do Google phát triển, nổi bật với mô hình xử lý đồng thời nhẹ thông qua **Goroutine**, **Channel** và gói `golang.org/x/sync/errgroup`. Trong OpenResearch STU, đặc tính này giúp máy chủ chạy song song 5 truy vấn tại trang Tổng quan (`Dashboard`), gọi đồng thời MySQL + OpenAlex khi tìm kiếm, và vận hành hàng đợi bóc tách PDF/lập chỉ mục Vector RAG với kênh giới hạn luồng `workerSem` mà không làm nghẽn luồng phục vụ HTTP.
- **Framework Gin (`v1.12.0`):** Cung cấp bộ định tuyến tốc độ cao, cấu trúc `Middleware` gọn nhẹ phục vụ kiểm tra JWT Cookie, tách vai trò (`AdminOnly`, `ResearcherOnly`), thiết lập HTTP Security Headers và giới hạn tần suất truy cập (`RateLimitMiddleware`).
- **ORM GORM (`v1.31.2`):** Kết hợp `gorm.io/driver/mysql` (`v1.6.0`) giúp ánh xạ tường minh từng cột bảng qua thẻ `gorm:"column:..."`, quản lý Transaction an toàn khi lưu phiên bản bản thảo kèm trích dẫn hoặc chuyển giao quyền Chủ nhiệm chính, đồng thời vẫn cho phép viết truy vấn SQL thuần tối ưu cho các bài toán phức tạp (lọc phân quyền 3 cấp, đệ quy kiểm tra tương đồng).

### 2.2.3 Thư viện React (`19.0.1`), Vite (`8.3.0`), React Router (`v7.18.5`) và CSS thuần

- **React `19.0.1` (JSX thuần) và React Router `v7.18.5`:** Xây dựng giao diện ứng dụng đơn trang (SPA) phản hồi nhanh với luồng điều hướng tách biệt theo vai trò (`AdminRoute`, `ResearcherRoute`, `GuestRoute`) và chế độ tập trung (*Focus Mode*) cho màn hình soạn thảo bản thảo.
- **Vite `8.3.0`:** Công cụ đóng gói thế hệ mới giúp khởi chạy môi trường phát triển tức thì (HMR) và đóng gói tối ưu tài nguyên sản phẩm.
- **Quản lý trạng thái bằng React Context API & CSS thuần:** Thay vì phụ thuộc vào thư viện trạng thái nặng bên ngoài, toàn bộ logic dùng chung được chia theo 6 custom hooks miền nghiệp vụ trong `AppContext.jsx`, đồng bộ liên trang qua `sessionStorage` và `CustomEvent`; giao diện sử dụng CSS thuần riêng biệt cho từng trang/thành phần kết hợp thư viện biểu tượng `lucide-react` (`^0.546.0`), `Google Material Symbols Outlined` và hiệu ứng chuyển động `motion` (`^12.23.24`), bảo đảm quyền kiểm soát tuyệt đối cho quy tắc in ấn `@media print` A4.

### 2.2.4 Trình soạn thảo TipTap (`v3.35.1`) trên nền ProseMirror

- **Vai trò:** Là hạt nhân của phân hệ soạn thảo bản thảo khoa học (`@tiptap/react ^3.35.1`, `@tiptap/core`, `@tiptap/starter-kit`, `@tiptap/extension-table`, `text-align`, `highlight`, `subscript`, `superscript`, `image`).
- **Mở rộng chuyên biệt:** Hệ thống định nghĩa thêm 3 Node tùy biến nguyên tử (*atom*) và 1 Plugin trang trí gồm: `CitationNode` (trích dẫn động chỉ lưu `docId`), `FormulaNode` (công thức toán học đánh số tự động `(1)`, `(2)`), `AiSuggestionNode` (khối gợi ý sửa câu chữ bôi vàng có nút duyệt `✓`/`✕`), cùng `IntegrityHighlightExtension` dùng `Decoration.inline` để tô sáng đoạn văn trùng lặp mà không làm bẩn dữ liệu JSON lưu trữ.

### 2.2.5 Cơ sở dữ liệu Vector Qdrant và Google Gemini API

- **Qdrant Vector DB:** Chạy dưới dạng container Docker (`docker-compose.yml`), quản lý collection `openresearch_chunks` có **768 chiều** với độ đo **Cosine** và đánh chỉ mục *Payload Index* trên trường `research_document_id`. Qdrant giúp truy xuất ngữ nghĩa tốc độ cao đồng thời cô lập cứng phạm vi tài liệu theo từng dự án và từng người dùng.
- **Google Gemini REST API (`v1beta`):** Được Backend Go gọi trực tiếp qua HTTP chuẩn (`net/http`, không dùng SDK phụ thuộc ngoài trình duyệt để giữ bí mật `GEMINI_API_KEY`):
  - Mô hình **`gemini-embedding-001`** (`768` chiều, tách `RETRIEVAL_DOCUMENT` và `RETRIEVAL_QUERY`) để nhúng vector đoạn văn.
  - Mô hình **`gemini-3.5-flash-lite`** kèm cơ chế tự động chuyển sang **`gemini-3-flash-preview`** khi quá tải, phục vụ hỏi đáp 7 chế độ AI, đánh giá bản thảo đa phương thức (*Multimodal* đọc cả biểu đồ ảnh), nhận dạng OCR cho PDF dạng ảnh scan (`<= 8 MB`), vẽ cây Mindmap và tạo Phiếu tóm tắt 6 mục.

### 2.2.6 API Học thuật OpenAlex và Các thư viện Go tích hợp

- **OpenAlex API:** Nguồn dữ liệu học thuật mở toàn cầu, cho phép tìm kiếm bài báo với bộ lọc năm, tác giả, tạp chí, tình trạng Open Access, số lượt trích dẫn và lấy đầy đủ thông tin thư mục 8 trường xuất bản (`volume`, `issue`, `first_page`, `last_page`, `publisher`, `issn`, `language`, `document_type`).
- **Thư viện Go chuyên dụng và thư viện chuẩn:**
  - `github.com/ledongthuc/pdf`: Thư viện Go thuần đọc và trích xuất văn bản từng trang tệp PDF (tối đa 80 trang / 150.000 ký tự Unicode) mà không cần cài thêm phần mềm ngoài như Python hay Poppler.
  - `golang-jwt/jwt/v5` (`v5.3.1`) và `golang.org/x/crypto` (`bcrypt`): Ký xác thực Cookie phiên làm việc và băm an toàn mật khẩu cùng mã OTP.
  - Thư viện chuẩn Go `net/smtp` (gửi email OTP và thông báo nhắc hạn công việc theo lô tái sử dụng kết nối SMTP) và `archive/zip` (đóng gói hoàn chỉnh dự án LaTeX Overleaf gồm `main.tex`, `references.bib`, thư mục `figures/`).

---

## 2.3 PHÂN TÍCH YÊU CẦU

### 2.3.1 Mô tả nghiệp vụ

Hệ thống **OpenResearch STU** phục vụ hai nhóm đối tượng người dùng tách biệt hoàn toàn về không gian làm việc và dữ liệu:
1. **Nghiên cứu sinh / Sinh viên và Giảng viên (`Researcher`):** Toàn bộ người dùng nghiên cứu trong trường đăng ký với vai trò `Researcher`. Khi tham gia vào từng **Dự án nghiên cứu**, hệ thống phân tầng quyền theo 3 cấp linh hoạt:
   - **Chủ nhiệm chính (*Primary Owner*):** Người sở hữu đề tài; có toàn quyền điều hành dự án và nắm độc quyền chuyển giao quyền Chủ nhiệm chính, tạm dừng/hoàn thành/đóng & ẩn dự án, bổ nhiệm hoặc miễn nhiệm Đồng chủ nhiệm.
   - **Đồng chủ nhiệm (*Co-Owner*):** Được Chủ nhiệm chính bổ nhiệm; hỗ trợ mời/thu hồi lời mời thành viên, tạo và nghiệm thu công việc (`DONE`), đóng/ẩn bản thảo.
   - **Thành viên (*Member*):** Người được mời tham gia dự án ở trạng thái `ACTIVE`; được tra cứu, lưu tài liệu tham khảo (theo phân quyền), thực hiện công việc được giao trên bảng Kanban, cùng soạn thảo bản thảo và sử dụng Trợ lý AI trong phạm vi dự án.
2. **Quản trị viên Hệ thống (`Admin`):** Vận hành tại cổng `/admin` độc lập; chịu trách nhiệm kiểm soát trạng thái tài khoản (`ACTIVE`/`SUSPENDED`/`DISABLED`), hỗ trợ cấp lại mật khẩu, quản trị kho **Mẫu cấu trúc bài báo (`templates`)** và **Danh mục lĩnh vực (`category`)**. Theo nguyên tắc bảo vệ quyền riêng tư học thuật, Quản trị viên chỉ được xem số liệu đếm tổng hợp ẩn danh (`COUNT(*)`), **tuyệt đối bị chặn** không được đọc danh sách dự án, bản thảo, tài liệu nội bộ hay hội thoại AI của người nghiên cứu.

### 2.3.2 Các quy trình, nghiệp vụ

Hệ thống hiện thực hóa 8 quy trình nghiệp vụ cốt lõi liên kết khép kín như sau:

1. **Quy trình Xác thực, Khôi phục mật khẩu OTP SMTP & Bắt buộc đổi mật khẩu:**
   - Người dùng đăng ký tài khoản `Researcher` mới hoặc đăng nhập bằng email và mật khẩu (tùy chọn *Ghi nhớ đăng nhập* 7 ngày hoặc 24 giờ). Máy chủ băm kiểm tra bằng `bcrypt`, trả thông báo lỗi thống nhất chống dò tìm email và cấp Cookie JWT `HttpOnly`.
   - Khi quên mật khẩu, người dùng gửi yêu cầu OTP (`cooldown` 60 giây) để máy chủ gửi mã 6 số qua SMTP (hiệu lực 10 phút, tối đa 5 lần nhập sai), sau đó cấp mật khẩu tạm qua email và bật cờ `must_change_password = 1`.
   - Cả khi người dùng tự khôi phục hoặc được Admin cấp lại mật khẩu tạm, ở lần đăng nhập kế tiếp giao diện tự động khóa bằng hộp thoại bắt buộc đặt lại mật khẩu mới trước khi truy cập hệ thống.

2. **Quy trình Quản lý Dự án, Mời thành viên mềm & Đa chủ nhiệm:**
   - Chủ nhiệm tạo dự án theo lĩnh vực có sẵn hoặc nhập lĩnh vực mới (tự động lưu vào bảng `category`).
   - Chủ nhiệm hoặc Đồng chủ nhiệm gửi lời mời qua email tới tài khoản `Researcher` hợp lệ khi dự án đang ở trạng thái `ACTIVE`. Người được mời nhận thông báo tự động (đồng bộ theo chu kỳ 15 giây hoặc khi quay lại tab) với trạng thái `INVITED` và bị cô lập quyền vào dự án cho tới khi bấm *Chấp nhận* (`ACTIVE`) hoặc *Từ chối* (`LEFT`).
   - Chủ nhiệm chính có thể nâng thành viên `ACTIVE` lên làm Đồng chủ nhiệm hoặc chuyển giao vai trò Chủ nhiệm chính cho thành viên khác. Khi thành viên rời nhóm (`LEFT`), quyền `member_role` tự động đặt lại về `MEMBER` và các công việc chưa kết toán tự động được thu hồi phân công.

3. **Quy trình Tìm kiếm Học thuật, Tải lên PDF 3 cấp & Lập chỉ mục RAG nền:**
   - Tại trang Tìm kiếm (`/search`), người dùng chọn 1 trong 3 phạm vi (*Toàn cầu OpenAlex + Hệ thống*, *Kho Hệ thống*, *Tài liệu thuộc Dự án*), dựng điều kiện tìm kiếm toán tử logic `AND / OR / NOT` (tối đa 6 dòng) và lọc tinh chỉnh bên phải (*Open Access, Có PDF, Năm, Trích dẫn tối thiểu, Dynamic Facets*). Máy chủ chạy song song truy vấn MySQL và OpenAlex API, khử trùng theo DOI/Nhan đề và lọc liên kết PDF thực tế.
   - Người dùng có thể lưu hàng loạt bài báo từ kết quả tìm kiếm vào nhiều dự án, hoặc vào thẳng dự án kéo-thả nhiều tệp PDF từ máy (tối đa `15 MB/tệp`) kèm lựa chọn **Phân quyền 3 cấp**: `PUBLIC` (Kho toàn hệ thống), `PROJECT` (Nội bộ dự án — mặc định) hoặc `RESTRICTED` (Chỉ định cụ thể thành viên được xem cùng người tải lên và Chủ nhiệm chính).
   - Ngay khi tài liệu được lưu vào dự án `ACTIVE`, hàng đợi nền (giới hạn tối đa 2 luồng xử lý song song) tự động đọc nội dung PDF bằng `ledongthuc/pdf` — nếu là PDF ảnh scan (`< 250` ký tự và `<= 8 MB`) sẽ chuyển sang **Gemini Multimodal OCR**, hoặc lùi về `Abstract` — sau đó chia đoạn và nhúng vector 768 chiều lên Qdrant.

4. **Quy trình Giao việc, Kéo-thả Kanban 4 cột & Nhắc hạn Email SMTP:**
   - Duy nhất Chủ nhiệm (`Primary Owner` hoặc `Co-Owner`) được tạo công việc (`task`), gán cho `1` người (`INDIVIDUAL`) hoặc từ `2` người trở lên (`GROUP`), chọn 1 trong 9 công đoạn *Systematic Review*, đặt mức ưu tiên, hạn chót (*due date*) và danh sách công việc nhỏ (*subtask*).
   - Hệ thống **cô lập tầm nhìn**: thành viên thường chỉ nhìn thấy và thao tác trên công việc mình được giao; không có cơ chế tự nhận việc.
   - Thành viên tích hoàn thành từng việc nhỏ, đính kèm minh chứng, trao đổi trong khung bình luận và kéo thả công việc trong 3 cột `TODO ↔ IN_PROGRESS ↔ REVIEW` (bắt buộc hoàn thành 100% việc nhỏ mới được chuyển sang `REVIEW`; bị cấm kéo vào/ra cột `DONE`). Chủ nhiệm kiểm tra và kéo sang `DONE` (hoặc trả lại `IN_PROGRESS` kèm thẻ *Yêu cầu chỉnh sửa*). Tiến độ tổng của dự án tự động tính bằng tỷ lệ công việc `DONE` trên tổng số việc chưa hủy.
   - Khi giao việc mới hoặc khi Chủ nhiệm bấm nút *Nhắc hạn Email* (cùng tiến trình nền chạy định kỳ mỗi 6 giờ), hệ thống gửi thông báo cảnh báo hạn 3 cấp (`Quá hạn`, `Hạn hôm nay`, `Còn 1–2 ngày`) qua Email SMTP.

5. **Quy trình Soạn thảo Bản thảo TipTap, Trích dẫn động & Xuất đa định dạng:**
   - Trong dự án đang `ACTIVE`, thành viên tạo bản thảo mới từ kho mẫu hoặc trang trống, khởi tạo tự động phiên bản `v1`. Trình soạn thảo mở ở chế độ tập trung 3 cột (*Mục lục trái | Trang giấy A4 giữa | Tài liệu, Phiên bản & Tương đồng phải*).
   - Tác giả sử dụng công cụ định dạng văn bản, chèn bảng số liệu, hình ảnh, công thức toán học và nút *Chèn trích dẫn* (`CitationNode`). Chỉ cần chuyển đổi giữa `IEEE` (`2 cột`, `[1]`) và `APA 7th` (`1 cột`, `(Họ, Năm)` xếp A–Z thụt lề treo), toàn bộ bài viết và danh mục *References* tự động cập nhật đồng bộ.
   - Nội dung tự động lưu nháp sau `1,5` giây (hoặc nhấn `Ctrl+S`), gom nhật ký chỉnh sửa gộp trong cửa sổ `15` phút, áp dụng **Khóa lạc quan (`base_revision` — trả `409 Conflict`)** chống đồng tác giả ghi đè công sức của nhau và hiển thị thanh hiện diện **Floating Avatar Presence Dock**. Các phiên bản cũ được khóa bất biến (`v1..v(N-1)`); muốn quay lại bản cũ phải tạo phiên bản mới sao chép từ bản lịch sử đó.
   - Khi hoàn thành, người dùng có thể bấm **Xem bản in A4** / **Xuất PDF** (khử hoàn toàn URL/ngày giờ trình duyệt bằng `@page { margin: 0mm }`) hoặc bấm **Xuất LaTeX** để xem trước mã nguồn `main.tex`, `references.bib` và tải trọn gói dự án `.zip` biên dịch ngay trên Overleaf.

6. **Quy trình Kiểm tra Tương đồng Nội bộ (`LOCAL_HYBRID_V2`):**
   - Trong giao diện soạn thảo, tác giả bấm nút *Tương đồng* (topbar hoặc tab bên phải), chọn phạm vi *Trong dự án* hoặc *+ Kho học liệu hệ thống*.
   - Tiến trình nền bất đồng bộ tại Backend bóc văn bản thuần từ cây JSON TipTap, đối chiếu với tối đa 100 bản thảo khác trong **cùng dự án** (tuyệt đối không rò rỉ sang dự án khác), 200 tài liệu tham khảo dự án (theo đúng quyền xem) và tối đa 300 tài liệu `PUBLIC` nếu mở rộng, tính toán độ phủ trùng lặp bằng giải thuật **5-word shingling** giữ dấu tiếng Việt và gắn cờ nguồn *Đã trích dẫn* / *Chưa trích dẫn*.
   - Giao diện cập nhật kết quả theo cơ chế polling, hiển thị tỷ lệ độ phủ 3 mức và cho phép bấm *Định vị trong bài* để tô sáng đoạn tương ứng trực tiếp trên trang giấy mà không biến đổi nội dung JSON đã lưu.

7. **Quy trình Trợ lý AI Học thuật Hybrid RAG, Mindmap & Phiếu Tóm tắt PDF:**
   - Người nghiên cứu trò chuyện với Trợ lý AI theo 7 chế độ (`AUTO`, `PAPER_SUMMARY`, `CLAIM_CRITIQUE`, `PROJECT_RAG`, `MANUSCRIPT_REVIEW`, `MANUSCRIPT_SUGGEST`, `TASK_ADVISOR`). Hệ thống áp dụng **Hybrid RAG Kiểu 2**: cô lập cứng dữ liệu nội bộ (Task, Bản thảo, Qdrant theo danh sách tài liệu hợp lệ) và ưu tiên trích dẫn nguồn `[TL#id]`, đồng thời hỗ trợ giải đáp kiến thức nền kèm nhãn nguồn rõ ràng; riêng chế độ *Đánh giá bản thảo* trả về bảng Scorecard 6 tiêu chí (kèm đọc ảnh biểu đồ trong bài), còn chế độ *Gợi ý sửa đoạn* hiển thị thẻ chỉnh sửa bôi vàng trực tiếp trên TipTap để người viết chọn `✓` (chấp nhận) hoặc `✕` (khôi phục đoạn gốc).
   - Ngoài khung chat, người nghiên cứu có thể bấm **Sơ đồ Mindmap AI** để Gemini phân cụm toàn bộ tài liệu khả dụng của dự án thành cây tri thức 3 tầng (*SVG tương tác + xuất PDF A4 ngang*), hoặc bấm **PDF Tóm tắt** trên từng bài báo để tạo Phiếu tóm tắt 6 mục và lưu ra tệp PDF A4 dọc.

8. **Quy trình Quản trị Hệ thống của Quản trị viên (`/admin`):**
   - Quản trị viên đăng nhập vào cổng `/admin`, theo dõi thẻ thống kê ẩn danh toàn hệ thống, lọc và khóa/mở khóa tài khoản người dùng, cấp lại mật khẩu tạm tự gửi email SMTP, cũng như thêm/sửa/xóa các mẫu cấu trúc bài báo (`templates`) và danh mục lĩnh vực (`category`) mà không làm mất bản thảo hoặc dự án đang sử dụng mẫu/danh mục bị xóa (`ON DELETE SET NULL`).

### 2.3.3 Sơ đồ chức năng

Sơ đồ phân rã chức năng tổng thể của hệ thống OpenResearch STU được biểu diễn trong Hình 2.6 dưới đây:

```mermaid
flowchart LR
    ROOT["Hệ thống OpenResearch STU"]

    ROOT --> M1["1. Xác thực & Hồ sơ"]
    ROOT --> M2["2. Tổng quan & Dự án"]
    ROOT --> M3["3. Tìm kiếm & Học liệu"]
    ROOT --> M4["4. Công việc Kanban"]
    ROOT --> M5["5. Soạn thảo & Xuất bản"]
    ROOT --> M6["6. Trợ lý AI & Tri thức"]
    ROOT --> M7["7. Quản trị Admin"]

    M1 --> M1a["Đăng ký / Đăng nhập JWT"]
    M1 --> M1b["Quên MK OTP SMTP & Đổi MK bắt buộc"]
    M1 --> M1c["Cập nhật Hồ sơ & Avatar"]

    M2 --> M2a["Dashboard KPI & Thống kê"]
    M2 --> M2b["CRUD Dự án & Chuyển trạng thái"]
    M2 --> M2c["Mời thành viên & Đa chủ nhiệm"]

    M3 --> M3a["Tìm kiếm OpenAlex & Kho hệ thống"]
    M3 --> M3b["Query Builder AND/OR/NOT & Refine"]
    M3 --> M3c["Lưu hàng loạt & Upload PDF 3 cấp"]

    M4 --> M4a["Giao việc 9 bước Systematic Review"]
    M4 --> M4b["Kéo-thả 4 cột & Việc nhỏ Subtask"]
    M4 --> M4c["Minh chứng, Bình luận & Email nhắc hạn"]

    M5 --> M5a["Soạn thảo TipTap & Presence Dock"]
    M5 --> M5b["Trích dẫn động IEEE / APA 7th"]
    M5 --> M5c["Phiên bản bất biến & Kiểm tra tương đồng"]
    M5 --> M5d["Xuất PDF A4 & Gói LaTeX Overleaf"]

    M6 --> M6a["Đồng bộ & Bóc tách PDF/OCR vào Qdrant"]
    M6 --> M6b["Chat AI 7 chế độ Hybrid RAG"]
    M6 --> M6c["Scorecard bản thảo & Gợi ý sửa bôi vàng"]
    M6 --> M6d["Mindmap AI SVG & Phiếu tóm tắt PDF"]

    M7 --> M7a["Thống kê tổng quan ẩn danh"]
    M7 --> M7b["Quản lý Tài khoản & Cấp lại MK"]
    M7 --> M7c["CRUD Kho mẫu bài báo & Lĩnh vực"]
```

*Hình 2.6: Sơ đồ phân rã chức năng hệ thống OpenResearch STU.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 2.6b (tùy chọn)]:** *Ảnh chụp sơ đồ chức năng vẽ lại bằng draw.io nếu cần bổ sung định dạng hình ảnh theo quy chuẩn trình bày Word của Khoa.*

### 2.3.4 Sơ đồ Use Case tổng quát

Hệ thống xác định hai tác nhân người dùng trực tiếp là **Nghiên cứu sinh (`Researcher`)** — được chuyên biệt hóa quyền trong ngữ cảnh dự án thành **Thành viên**, **Đồng chủ nhiệm** và **Chủ nhiệm chính** — cùng **Quản trị viên (`Admin`)**, phối hợp với ba hệ thống dịch vụ bên ngoài (**OpenAlex API**, **Google Gemini API / Qdrant**, **Máy chủ Email SMTP**). Sơ đồ Use Case tổng quát được thể hiện tại Hình 2.7:

```mermaid
flowchart LR
    R["Actor: Nghiên cứu sinh (Researcher)"]
    O["Actor: Chủ nhiệm dự án (Primary / Co-Owner)"]
    A["Actor: Quản trị viên (Admin)"]

    EXT_OA(["OpenAlex API"])
    EXT_AI(["Gemini API & Qdrant"])
    EXT_SMTP(["Máy chủ Email SMTP"])

    O -->|"Kế thừa quyền Researcher"| R

    subgraph SYS["Hệ thống OpenResearch STU"]
        UC1(("UC01: Đăng nhập, OTP & Hồ sơ"))
        UC2(("UC02: Xem Dashboard & Phản hồi lời mời"))
        UC3(("UC03: Tìm kiếm học thuật & Lưu tài liệu"))
        UC4(("UC04: Tải lên PDF & Phân quyền 3 cấp"))
        UC5(("UC05: Quản lý Dự án, Thành viên & Đa chủ nhiệm"))
        UC6(("UC06: Giao việc Kanban & Nhắc hạn Email"))
        UC7(("UC07: Thực hiện việc, Subtask & Kéo-thả 3 cột"))
        UC8(("UC08: Soạn thảo bản thảo, Trích dẫn & Xuất PDF/LaTeX"))
        UC9(("UC09: Kiểm tra tương đồng nội bộ"))
        UC10(("UC10: Hỏi đáp AI RAG, Mindmap & Phiếu tóm tắt PDF"))
        UC11(("UC11: Quản lý Tài khoản, Mẫu & Lĩnh vực ẩn danh"))
    end

    R --- UC1
    R --- UC2
    R --- UC3
    R --- UC4
    R --- UC7
    R --- UC8
    R --- UC9
    R --- UC10

    O --- UC5
    O --- UC6

    A --- UC1
    A --- UC11

    UC1 -.-> EXT_SMTP
    UC6 -.-> EXT_SMTP
    UC5 -.-> EXT_SMTP
    UC3 -.-> EXT_OA
    UC4 -.-> EXT_AI
    UC10 -.-> EXT_AI
```

*Hình 2.7: Sơ đồ Use Case tổng quát hệ thống OpenResearch STU.*

#### 2.3.4.1 Actor Nghiên cứu sinh (`Researcher`)
- **Mô tả Actor:** Là người dùng nghiên cứu cốt lõi trên nền tảng (bao gồm sinh viên, học viên cao học/nghiên cứu sinh và giảng viên). Khi tạo mới hoặc tham gia một dự án cụ thể, cùng một tài khoản `Researcher` có thể đảm nhiệm vai trò **Chủ nhiệm chính**, **Đồng chủ nhiệm** hoặc **Thành viên**.
- **Phạm vi tương tác chính:**
  - *Xác thực & Tài khoản:* Đăng ký, đăng nhập, khôi phục mật khẩu bằng OTP qua email, đổi mật khẩu bắt buộc lần đầu và cập nhật hồ sơ cá nhân.
  - *Quản lý Dự án & Cộng tác (khi là Chủ nhiệm):* Khởi tạo đề tài, chỉnh sửa thông tin, mời thành viên bằng email, thu hồi lời mời, giao việc trên Kanban 4 cột, nghiệm thu `DONE`, gửi email nhắc hạn; riêng **Chủ nhiệm chính** giữ quyền chuyển trạng thái dự án (`ON_HOLD`, `COMPLETED`, `ARCHIVED`), bổ nhiệm/miễn nhiệm Đồng chủ nhiệm và chuyển quyền Chủ nhiệm chính.
  - *Thực hiện nghiên cứu (khi là Thành viên `ACTIVE`):* Tiếp nhận/từ chối lời mời tham gia dự án, cập nhật tiến độ công việc được giao, tích *subtask*, đính kèm minh chứng và trao đổi phản biện.
  - *Quản lý Học liệu:* Tra cứu bài báo trên OpenAlex và kho hệ thống với toán tử logic, lọc theo hồ sơ tác giả/tạp chí, lưu bài vào dự án, kéo-thả PDF từ máy kèm thiết lập phân quyền 3 cấp và đồng bộ chỉ mục Vector RAG.
  - *Biên soạn & Xuất bản:* Khởi tạo bản thảo từ mẫu, soạn thảo TipTap WYSIWYG, chèn trích dẫn động IEEE/APA 7th, kiểm tra tương đồng nội bộ, đóng gói phiên bản lịch sử, xem bản in A4, xuất PDF và xuất gói LaTeX Overleaf (`.zip`).
  - *Khai thác Trợ lý AI:* Tạo phiên trò chuyện theo dự án hoặc tổng quan, tóm tắt bài báo, phản biện nhận định, hỏi đáp tài liệu dự án, chấm chuẩn bản thảo (Scorecard), duyệt gợi ý sửa đoạn trên trình soạn thảo, vẽ Mindmap AI và xuất Phiếu tóm tắt PDF.

#### 2.3.4.2 Actor Quản trị viên (`Admin`)
- **Mô tả Actor:** Là người chịu trách nhiệm quản trị kỹ thuật và cấu hình nền tảng cho nhà trường, vận hành ở không gian `/admin` tách biệt tuyệt đối khỏi dữ liệu nghiên cứu cá nhân của người dùng.
- **Phạm vi tương tác chính:**
  - *Xem tổng quan ẩn danh:* Quan sát số lượng thống kê tổng hợp toàn hệ thống (số tài khoản, dự án, tài liệu, bản thảo, mẫu, danh mục) phục vụ báo cáo vận hành.
  - *Quản lý người dùng:* Tìm kiếm, lọc tài khoản, thay đổi trạng thái hoạt động (`ACTIVE` / `SUSPENDED` / `DISABLED`) và cấp lại mật khẩu tạm thời (tự gửi qua Email SMTP hoặc hiển thị bàn giao khi chưa cấu hình SMTP).
  - *Quản lý tài nguyên mẫu:* Tạo, chỉnh sửa và xóa an toàn kho mẫu cấu trúc bài báo (`templates`) và danh mục lĩnh vực nghiên cứu (`category`).
