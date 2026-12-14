TRƯỜNG ĐẠI HỌC CÔNG NGHỆ SÀI GÒN  
KHOA CÔNG NGHỆ THÔNG TIN  

---oOo---

# LUẬN VĂN TỐT NGHIỆP

**Tên đề tài:**

## XÂY DỰNG WEBSITE QUẢN LÝ BÀI BÁO KHOA HỌC CHO TRƯỜNG ĐẠI HỌC (OPENRESEARCH STU)

- **Giảng viên hướng dẫn:** ThS. NGUYỄN NGỌC LÂM
- **Sinh viên thực hiện:** NGUYỄN KHÁNH DUY
- **Mã số sinh viên:** DH52200568
- **Lớp:** D22_TH09

---

TP. HỒ CHÍ MINH – THÁNG 12 NĂM 2026

> **[CẦN CHÈN HÌNH ẢNH - Bìa 1]:** *Logo chính thức của Trường Đại học Công nghệ Sài Gòn (STU) khi xuất bản sang văn bản Word/LaTeX hoàn chỉnh.*

---

# LỜI CẢM ƠN

Lời đầu tiên, em xin gửi lời cảm ơn chân thành và sâu sắc đến quý Thầy, Cô giảng viên trong **Khoa Công nghệ Thông tin — Trường Đại học Công nghệ Sài Gòn (STU)** đã tận tâm giảng dạy, truyền đạt nền tảng kiến thức chuyên môn và kỹ năng nghiên cứu trong suốt thời gian em theo học tại trường.

Đặc biệt, em xin bày tỏ lòng biết ơn sâu sắc đến **Thầy ThS. Nguyễn Ngọc Lâm** — Giảng viên hướng dẫn trực tiếp luận văn tốt nghiệp này. Trong suốt quá trình hình thành ý tưởng, khảo sát quy trình nghiên cứu khoa học, thiết kế kiến trúc hệ thống, triển khai mã nguồn và hoàn thiện báo cáo, Thầy đã luôn tận tình định hướng, chỉ ra các vấn đề cốt lõi và giúp em tháo gỡ nhiều vướng mắc chuyên môn để đưa sản phẩm đạt được độ hoàn thiện tốt nhất.

Em cũng xin gửi lời cảm ơn tới gia đình và bạn bè đã luôn động viên, đồng hành và tạo điều kiện thuận lợi để em giữ vững tinh thần trong suốt quá trình thực hiện đề tài.

Dù đã dành nhiều tâm huyết nghiên cứu và kiểm thử, do giới hạn về thời gian và phạm vi thực hiện của một luận văn tốt nghiệp cá nhân, hệ thống và báo cáo khó tránh khỏi những thiếu sót nhất định. Em rất mong nhận được những ý kiến đóng góp quý báu từ quý Thầy, Cô trong Hội đồng bảo vệ để hoàn thiện đề tài tốt hơn trong các giai đoạn phát triển tiếp theo.

Xin kính chúc Thầy Nguyễn Ngọc Lâm cùng quý Thầy, Cô Khoa Công nghệ Thông tin luôn dồi dào sức khỏe, hạnh phúc và đạt nhiều thành công trong công tác giảng dạy, nghiên cứu khoa học.

*TP. Hồ Chí Minh, ngày ... tháng 12 năm 2026*  
**Sinh viên thực hiện**  
Nguyễn Khánh Duy

---

# TÓM TẮT LUẬN VĂN

Trong bối cảnh hoạt động nghiên cứu khoa học (NCKH) và thực hiện khóa luận tại bậc đại học ngày càng chú trọng vào chất lượng bài báo học thuật, người nghiên cứu thường xuyên đối mặt với tình trạng phân mảnh công cụ: tìm kiếm bài báo trên một cổng tra cứu, lưu tệp PDF rời rạc trên máy cá nhân, phân công công việc qua ứng dụng nhắn tin, soạn thảo bản thảo trên một trình biên tập riêng và sử dụng các công cụ AI rời rạc để tóm tắt tài liệu ngoại ngữ. Việc liên tục chuyển đổi giữa nhiều trang web làm gián đoạn mạch tư duy, dễ thất lạc trích dẫn và thiếu dấu vết cộng tác minh bạch giữa giảng viên hướng dẫn với nhóm sinh viên.

Đề tài **"Xây dựng Website Quản lý Bài báo Khoa học cho Trường Đại học (OpenResearch STU)"** được thực hiện nhằm giải quyết bài toán trên bằng một nền tảng web hợp nhất, hỗ trợ tương đối trọn vẹn vòng đời nghiên cứu khoa học trong phạm vi trường đại học: từ quản lý đề tài đa chủ nhiệm phân tầng, phân công công việc theo bảng Kanban 4 cột gắn 9 công đoạn *Systematic Review*, tìm kiếm tài liệu học thuật qua OpenAlex API với bộ dựng truy vấn toán tử logic (`AND`, `OR`, `NOT`), tải lên và phân quyền tài liệu PDF 3 cấp, đến trình soạn thảo bản thảo WYSIWYG TipTap hỗ trợ trích dẫn động chuẩn IEEE/APA 7th, kiểm tra tương đồng nội bộ, xuất bản in PDF A4 / gói dự án LaTeX Overleaf (`.zip`) và Trợ lý AI sử dụng kiến trúc Hybrid RAG (Qdrant Vector DB + Google Gemini API) kèm vẽ Sơ đồ tư duy (Mindmap) và xuất Phiếu tóm tắt PDF.

---

# MỤC LỤC TỔNG QUÁT

- **Phần mở đầu** ([phan_mo_dau.md](file:///d:/website_quan_li_bai_bao_khoa_hoc/docs/phan_mo_dau.md)): Trang bìa, Lời cảm ơn, Tóm tắt luận văn, Danh mục từ viết tắt, Danh mục bảng biểu & hình ảnh
- **[Chương 1. GIỚI THIỆU](file:///d:/website_quan_li_bai_bao_khoa_hoc/docs/chuong_1.md)**
  - `1.1` Đặt vấn đề, mục tiêu luận văn (`1.1.1`, `1.1.2`)
  - `1.2` Những thách thức cần giải quyết (`1.2.1`, `1.2.2`)
  - `1.3` Nội dung, phạm vi thực hiện (`1.3.1`, `1.3.2`)
  - `1.4` Kết quả cần đạt
- **[Chương 2. PHƯƠNG PHÁP THỰC HIỆN](file:///d:/website_quan_li_bai_bao_khoa_hoc/docs/chuong_2.md)**
  - `2.1` Các hệ thống tương tự (`2.1.1` Zotero, `2.1.2` Overleaf, `2.1.3` Google Scholar / OpenAlex, `2.1.4` SciSpace, `2.1.5` Bảng tổng hợp so sánh)
  - `2.2` Công nghệ sử dụng (`2.2.1`–`2.2.6`)
  - `2.3` Phân tích yêu cầu (`2.3.1`–`2.3.4`)
- **[Chương 3. THIẾT KẾ](file:///d:/website_quan_li_bai_bao_khoa_hoc/docs/chuong_3.md)**
  - `3.1` Mô hình dữ liệu (`3.1.1` Mức ý niệm, `3.1.2` Mức luận lý, `3.1.3` Mức vật lý, `3.1.4` Mô tả thực thể — 20 bảng MySQL + Qdrant Collection)
  - `3.2` Mô hình xử lý (`3.2.1` Use Case chi tiết, `3.2.2` Sơ đồ tuần tự chi tiết, `3.2.3` Sơ đồ hoạt động & Vòng đời trạng thái)
  - `3.3` Thiết kế giao diện (`3.3.1` Giao diện Nghiên cứu sinh, `3.3.2` Giao diện Quản trị viên)
- **[Chương 4. THỬ NGHIỆM](file:///d:/website_quan_li_bai_bao_khoa_hoc/docs/chuong_4.md)**
  - `4.1` Các kịch bản thử nghiệm
  - `4.2` Kết quả thử nghiệm các kịch bản
- **[Chương 5. KẾT LUẬN](file:///d:/website_quan_li_bai_bao_khoa_hoc/docs/chuong_5.md)**
  - `5.1` Kết quả đối chiếu với mục tiêu
  - `5.2` Các vấn đề còn tồn động (`5.2.1`–`5.2.3`)
  - `5.3` Mở rộng (`5.3.1` Ngắn hạn, `5.3.2` Trung hạn, `5.3.3` Dài hạn)
- **[TÀI LIỆU THAM KHẢO](file:///d:/website_quan_li_bai_bao_khoa_hoc/docs/tai_lieu_tham_khao.md)**

---

# DANH MỤC TỪ VIẾT TẮT

| Từ viết tắt | Nguyên văn Tiếng Anh / Tiếng Việt | Giải thích |
| :--- | :--- | :--- |
| **STU** | *Saigon Technology University* | Trường Đại học Công nghệ Sài Gòn |
| **NCKH** | Nghiên cứu khoa học | Hoạt động nghiên cứu học thuật trong trường đại học |
| **APA 7th** | *American Psychological Association (7th ed.)* | Chuẩn trình bày & trích dẫn khoa học tác giả–năm |
| **IEEE** | *Institute of Electrical and Electronics Engineers* | Chuẩn trình bày 2 cột & trích dẫn đánh số `[1]` |
| **IMRaD** | *Introduction, Methods, Results, and Discussion* | Cấu trúc bài báo khoa học tiêu chuẩn quốc tế |
| **RAG** | *Retrieval-Augmented Generation* | Kỹ thuật truy xuất ngữ nghĩa kết hợp sinh phản hồi AI |
| **LLM** | *Large Language Model* | Mô hình ngôn ngữ lớn (Google Gemini) |
| **OCR** | *Optical Character Recognition* | Nhận dạng ký tự quang học trên tài liệu PDF dạng ảnh scan |
| **API / REST** | *Application Programming Interface / Representational State Transfer* | Giao diện lập trình ứng dụng trao đổi dữ liệu qua HTTP/JSON |
| **AST** | *Abstract Syntax Tree* | Cây cú pháp trừu tượng (cấu trúc JSON của TipTap ProseMirror) |
| **JWT** | *JSON Web Token* | Chuỗi mã thông báo xác thực phiên làm việc |
| **RBAC / ACL** | *Role-Based Access Control / Access Control List* | Kiểm soát truy cập theo vai trò và danh sách quyền |
| **DOI / ISSN** | *Digital Object Identifier / International Standard Serial Number* | Mã định danh tài liệu số và mã chuẩn xuất bản tạp chí |
| **OA** | *Open Access* | Tài liệu khoa học truy cập mở |
| **OTP / SMTP** | *One-Time Password / Simple Mail Transfer Protocol* | Mật khẩu dùng một lần và giao thức gửi thư điện tử |
| **SSRF / XSS** | *Server-Side Request Forgery / Cross-Site Scripting* | Các lỗ hổng bảo mật web cần phòng chống |
| **UI / UX** | *User Interface / User Experience* | Giao diện người dùng và trải nghiệm người dùng |
| **WYSIWYG** | *What You See Is What You Get* | Trình soạn thảo hiển thị trực quan đúng như bản xuất ra |

---

# DANH MỤC SƠ ĐỒ VÀ HÌNH ẢNH MINH HỌA

- **Chương 2:**
  - *Hình 2.1 – Hình 2.4:* Ảnh minh họa các hệ thống tương tự (Zotero, Overleaf, Google Scholar, SciSpace) *(chèn ảnh thực tế)*
  - *Hình 2.5:* Sơ đồ kiến trúc tổng thể hệ thống OpenResearch STU (`Mermaid`)
  - *Hình 2.6:* Sơ đồ phân rã chức năng hệ thống (`Mermaid`)
  - *Hình 2.7:* Sơ đồ Use Case tổng quát (`Mermaid`)
- **Chương 3:**
  - *Hình 3.1 – Hình 3.3:* Mô hình dữ liệu mức ý niệm, mức luận lý và mức vật lý (`Mermaid`)
  - *Hình 3.4 – Hình 3.11:* Sơ đồ tuần tự chi tiết cho 8 quy trình nghiệp vụ lõi (`Mermaid`)
  - *Hình 3.12 – Hình 3.14:* Sơ đồ hoạt động và vòng đời trạng thái (`Mermaid`)
  - *Hình 3.15 – Hình 3.29:* Ảnh chụp giao diện thiết kế hoàn thiện cho vai trò Nghiên cứu sinh và Quản trị viên *(chèn ảnh thực tế từ hệ thống chạy thật)*
- **Chương 4:**
  - *Hình 4.1 – Hình 4.8:* Ảnh chụp kết quả kiểm thử biên dịch, tìm kiếm, Kanban, soạn thảo, xuất PDF/LaTeX, AI RAG/Mindmap và phân quyền bảo mật *(chèn ảnh thực tế)*
