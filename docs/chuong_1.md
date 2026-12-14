# Chương 1. GIỚI THIỆU

## 1.1 ĐẶT VẤN ĐỀ, MỤC TIÊU LUẬN VĂN

### 1.1.1 Đặt vấn đề

Trong quá trình tìm hiểu cách thức mà các nghiên cứu sinh và sinh viên thực hiện một đề tài nghiên cứu khoa học (NCKH) hoàn chỉnh — từ khâu hình thành ý tưởng, tìm kiếm tổng quan tài liệu, sàng lọc và đọc hiểu bài báo, phân chia công việc cho nhóm cộng tác đến giai đoạn viết bản thảo và định dạng xuất bản — có thể nhận thấy một thực trạng phổ biến là **quy trình làm việc đang bị phân mảnh nghiêm trọng qua quá nhiều công cụ rời rạc**. Người nghiên cứu buộc phải chuyển đổi liên tục giữa nhiều trang web và phần mềm không liên thông với nhau: tra cứu bài báo trên Google Scholar hoặc trang nhà xuất bản, tải thủ công từng tệp PDF về thư mục cá nhân, dùng phần mềm khác để lưu trữ trích dẫn, trao đổi tiến độ nhóm và giao việc qua các ứng dụng nhắn tin thông thường, viết bản thảo trên Microsoft Word hoặc Overleaf, rồi lại sao chép từng đoạn tài liệu tiếng Anh sang các công cụ trí tuệ nhân tạo bên ngoài để tóm tắt hoặc giải thích thuật ngữ.

Sự rời rạc này dẫn đến nhiều hệ lụy trực tiếp trong thực tế học thuật tại trường đại học:
1. **Đứt gãy mạch làm việc và thất lạc ngữ cảnh:** Người dùng liên tục phải chuyển tab trình duyệt, sao chép dữ liệu qua lại giữa kho tài liệu, bảng công việc và trình soạn thảo, làm giảm khả năng tập trung và dễ nhầm lẫn phiên bản tài liệu tham khảo giữa các thành viên trong cùng nhóm nghiên cứu.
2. **Quản lý tiến độ và trách nhiệm thiếu minh bạch:** Việc giao việc thông qua tin nhắn rời rạc khiến giảng viên hướng dẫn (Chủ nhiệm) khó theo dõi tiến độ từng công đoạn nghiên cứu (*Systematic Review*), khó gắn kết hạn chót với tài liệu cần đọc và không lưu lại được dấu vết bình luận phản biện có hệ thống.
3. **Rủi ro sai sót trích dẫn và xung đột bản thảo khi viết nhóm:** Khi nhiều người cùng chỉnh sửa bản thảo theo cách gửi tệp qua lại, nhóm dễ ghi đè công sức của nhau hoặc mất dấu phiên bản cũ; đồng thời việc đánh số lại hàng loạt trích dẫn `[1], [2]` hay sắp xếp danh mục chuẩn APA 7th theo bảng chữ cái bằng tay rất dễ sai lệch khi thêm bớt tài liệu.
4. **Rào cản đọc hiểu khối lượng lớn tài liệu chuyên ngành và bảo mật dữ liệu:** Tài liệu khoa học phần lớn viết bằng tiếng Anh với thuật ngữ chuyên sâu, trong khi các chatbot AI công cộng thông thường không gắn kết với kho tài liệu riêng của dự án, dễ trả lời suy diễn thiếu căn cứ hoặc tiềm ẩn nguy cơ rò rỉ dữ liệu nghiên cứu nội bộ nếu không có cơ chế phân quyền chặt chẽ.

Xuất phát từ thực tế đó, đề tài được thực hiện với mong muốn **hỗ trợ các nghiên cứu sinh, sinh viên và giảng viên thực hiện trọn vẹn quy trình nghiên cứu khoa học trên một website thống nhất**, nơi tích hợp tương đối đầy đủ các thành phần cốt lõi cần thiết cho một đề tài từ lúc khởi tạo đến khi hoàn thiện bản thảo xuất bản.

### 1.1.2 Mục tiêu luận văn

Mục tiêu tổng quát của luận văn là phân tích, thiết kế và xây dựng hoàn chỉnh hệ thống web **OpenResearch STU** phục vụ quản lý bài báo và quy trình nghiên cứu khoa học cấp trường đại học, với các mục tiêu cụ thể như sau:
- **Xây dựng không gian làm việc theo Dự án nghiên cứu có phân tầng quyền hạn rõ ràng:** Hỗ trợ cơ chế Chủ nhiệm chính (*Primary Owner*), Đồng chủ nhiệm (*Co-Owner*) và Thành viên (*Member*), quy trình mời thành viên xác nhận an toàn qua lời mời nội bộ và tách biệt tuyệt đối dữ liệu nghiên cứu cá nhân với Cổng Quản trị hệ thống (*Admin*).
- **Tích hợp trung tâm Tìm kiếm Học thuật và Kho học liệu dùng chung:** Kết nối API học thuật mở **OpenAlex** kết hợp kho cơ sở dữ liệu hệ thống, cung cấp bộ dựng truy vấn toán tử logic (`AND`, `OR`, `NOT`), cho phép tải lên tài liệu PDF trực tiếp với **phân quyền 3 cấp** (`PUBLIC`, `PROJECT`, `RESTRICTED`) và tự động bóc tách văn bản làm tri thức nền.
- **Số hóa quản trị tiến độ nhóm theo chuẩn Systematic Review:** Thiết kế bảng Kanban 4 cột gắn với 9 công đoạn nghiên cứu, công việc nhỏ (*subtask*), minh chứng, thảo luận, cảnh báo hạn chót 3 cấp và tự động gửi email nhắc hạn qua giao thức SMTP.
- **Phát triển trình soạn thảo bản thảo học thuật đa định dạng:** Cho phép soạn thảo trực quan WYSIWYG (văn bản, bảng biểu, hình ảnh, công thức toán học), chèn trích dẫn động tự động chuyển đổi giữa chuẩn **IEEE (2 cột)** và **APA 7th (1 cột)**, lưu mốc phiên bản bất biến, chống ghi đè đồng thời, kiểm tra tương đồng nội bộ và xuất ra cả **PDF A4 sạch** lẫn gói **LaTeX Overleaf (`.zip`)**.
- **Tích hợp Trợ lý AI học thuật dựa trên Hybrid RAG:** Kết hợp cơ sở dữ liệu Vector **Qdrant** và **Google Gemini API** để hỗ trợ tóm tắt, phản biện, hỏi đáp theo đúng quyền tài liệu dự án, chấm điểm bản thảo theo bảng Scorecard, gợi ý chỉnh sửa từng đoạn trực tiếp trên trình soạn thảo, vẽ **Sơ đồ tư duy (Mindmap AI)** và xuất **Phiếu tóm tắt học thuật PDF**.

---

## 1.2 NHỮNG THÁCH THỨC CẦN GIẢI QUYẾT

Để đưa các mục tiêu trên vào một sản phẩm phần mềm chạy thật hoàn chỉnh ở quy mô luận văn tốt nghiệp cá nhân, hệ thống phải giải quyết đồng thời cả hai nhóm thách thức về nghiệp vụ lẫn kỹ thuật.

### 1.2.1 Thách thức nghiệp vụ

1. **Cô lập tuyệt đối dữ liệu nghiên cứu riêng tư trước mọi vai trò không hợp lệ (kể cả Quản trị viên):** Khác với các hệ thống quản trị thông thường nơi Admin có thể xem mọi dữ liệu, trong nghiên cứu học thuật, nội dung bản thảo chưa công bố, tài liệu nội bộ và lịch sử trao đổi AI là tài sản trí tuệ của nhóm tác giả. Hệ thống phải bảo đảm Quản trị viên chỉ quản lý tài khoản, mẫu bài báo và lĩnh vực trên số liệu thống kê ẩn danh (`COUNT(*)`), tuyệt đối không xem được nội dung dự án hay bản thảo của người nghiên cứu.
2. **Quản trị cộng tác nhóm linh hoạt nhưng chặt chẽ:** Một đề tài thực tế cần cơ chế phân quyền rành mạch giữa **Chủ nhiệm chính** (người nắm quyền chuyển nhượng chủ nhiệm, tạm dừng/đóng ẩn dự án, bổ nhiệm Đồng chủ nhiệm), **Đồng chủ nhiệm** (điều hành hằng ngày, giao việc, nghiệm thu `DONE`) và **Thành viên** (chỉ thấy và thực hiện các công việc được giao, bắt buộc hoàn tất 100% việc nhỏ trước khi gửi duyệt `REVIEW`). Khi thành viên rời nhóm, hệ thống phải thu hồi phân công dang dở mà không làm mất lịch sử đóng góp đã hoàn tất.
3. **Bảo vệ toàn vẹn trích dẫn và tài liệu giới hạn quyền xem trong bản thảo chung:** Khi một tài liệu tải lên bị đặt ở chế độ `RESTRICTED` (chỉ một số thành viên được xem) nhưng trước đó đã được chèn trích dẫn `[1]` vào bản thảo chung của nhóm, hệ thống phải xử lý khéo léo để vừa không làm gãy thứ tự đánh số và biên dịch LaTeX của bản thảo, vừa không để lộ nội dung tóm tắt hoặc tệp PDF gốc của tài liệu đó cho người không được cấp quyền.
4. **Tính minh bạch của kiểm tra tương đồng nội bộ:** Hệ thống không có API đối chiếu Internet thương mại (như Turnitin) nên phải thiết kế giải pháp kiểm tra tương đồng trong phạm vi nội bộ dự án và kho học liệu hệ thống, đồng thời truyền đạt rõ ràng trên giao diện để người nghiên cứu hiểu đúng đây là tỷ lệ trùng lặp tham khảo nhằm hỗ trợ rà soát trích dẫn chứ không phải kết luận đạo văn học thuật.

### 1.2.2 Thách thức kỹ thuật

1. **Chuẩn hóa dữ liệu học thuật và lọc liên kết PDF thực từ nguồn ngoài:** API OpenAlex trả về tóm tắt ở dạng chỉ mục từ đảo ngược (*Inverted Index*) và nhiều trường hợp gắn trang HTML thu phí của nhà xuất bản vào trường truy cập mở. Hệ thống cần giải thuật tái tạo chuẩn xác đoạn tóm tắt và bộ lọc hai lớp (Backend lẫn Frontend) để phân tách rõ đường dẫn tải tệp `.pdf` hợp lệ khỏi trang web gốc, tránh hỏng tiến trình bóc tách dữ liệu nền.
2. **Xử lý bất đồng bộ bóc tách PDF đa tầng (Vector thuần & OCR ảnh scan) mà không làm treo máy chủ:** Tệp PDF có dung lượng lớn (tối đa 15 MB khi tải lên, lên tới 20 MB khi tải Open Access) và nhiều bài báo cũ ở dạng ảnh scan không có lớp text. Backend cần cơ chế hàng đợi giới hạn luồng xử lý song song, phân tầng đọc văn bản thuần trước rồi mới lùi sang nhận dạng quang học bằng Gemini Multimodal, hoặc lùi an toàn về Abstract nếu tệp vượt ngưỡng hay bị lỗi mạng.
3. **Cô lập tri thức Vector RAG đa dự án và chống rò rỉ dữ liệu:** Thay vì tạo nhiều collection riêng lẻ tốn tài nguyên trên Qdrant, hệ thống lưu chung một collection nhưng phải bảo đảm mọi truy vấn tìm kiếm ngữ nghĩa đều kèm bộ lọc cứng theo danh sách ID tài liệu mà chính người dùng hiện tại có quyền xem tại MySQL; đồng thời thiết kế chế độ dự phòng thông minh về tìm kiếm từ khóa MySQL khi dịch vụ Vector DB chưa được khởi chạy.
4. **Bảo toàn định dạng bản thảo giữa trình soạn thảo TipTap (AST JSON), bản in PDF A4 và mã nguồn LaTeX:** Trình soạn thảo web dùng cây JSON ProseMirror để hỗ trợ bảng biểu, hình ảnh, công thức toán và thẻ trích dẫn động. Thách thức đặt ra là làm sao lưu giữ trọn vẹn định dạng chữ (`marks`) qua cơ chế auto-save + khóa lạc quan (`409 Conflict`), chuyển đổi chuẩn xác cấu trúc 1 cột / 2 cột khi in PDF A4 đa trang mà không bị cắt ngang bảng hay gãy dọc nhãn công thức `(1)`, `(2)`, cũng như biên dịch sang mã nguồn LaTeX có hỗ trợ tiếng Việt UTF-8 (`pdflatex`/`XeLaTeX`) và đóng gói hình ảnh an toàn (chống lỗ hổng SSRF).

---

## 1.3 NỘI DUNG, PHẠM VI THỰC HIỆN

### 1.3.1 Nội dung thực hiện

Luận văn tập trung thiết kế và hiện thực hóa trọn vẹn kiến trúc 3 lớp phía máy chủ (**Go / Gin / GORM / MySQL**) kết hợp ứng dụng đơn trang phía máy khách (**React / Vite / CSS thuần**) và hạ tầng AI (**Qdrant / Google Gemini**), bao gồm 8 nội dung trọng tâm đã chạy thật hoàn chỉnh:
1. **Xác thực, Bảo mật tài khoản và Cổng Quản trị tách biệt:** Đăng ký, đăng nhập bằng JWT Cookie (`HttpOnly`), tự khôi phục mật khẩu bằng mã OTP 6 số qua Email SMTP, bắt buộc đổi mật khẩu tạm ở lần đầu đăng nhập, quản lý hồ sơ cá nhân; Cổng Quản trị (`/admin`) tách biệt hoàn toàn để quản lý người dùng, kho mẫu bài báo và danh mục lĩnh vực trên số liệu ẩn danh.
2. **Quản lý Dự án nghiên cứu & Đội ngũ cộng tác:** Tạo/chỉnh sửa dự án theo lĩnh vực (hỗ trợ tạo danh mục động), mời thành viên qua lời mời mềm (tự động đồng bộ), mô hình Đa chủ nhiệm phân tầng (Chủ nhiệm chính, Đồng chủ nhiệm, Thành viên) và chuyển giao quyền Chủ nhiệm chính.
3. **Quản lý Công việc nhóm theo Kanban & Systematic Review:** Phân công công việc cho 1 đến nhiều thành viên gắn 9 công đoạn *Systematic Review*, công việc nhỏ (*subtask*), đính kèm minh chứng, trao đổi/trả bài phản biện, kéo-thả 4 cột, tính tiến độ phần trăm tự động và gửi email nhắc hạn chót 3 cấp (theo thao tác hoặc tiến trình nền định kỳ).
4. **Trung tâm Tìm kiếm Học thuật & Kho tài liệu phân quyền 3 cấp:** Tra cứu song song OpenAlex API và kho hệ thống bằng bộ dựng truy vấn toán tử `AND / OR / NOT` kèm bộ lọc tinh chỉnh bên phải; hồ sơ tác giả/tạp chí độc lập; lưu/gỡ bài báo hàng loạt vào dự án; kéo-thả tải lên nhiều tệp PDF từ máy (`<= 15 MB`) kèm phân quyền `PUBLIC / PROJECT / RESTRICTED` và tự động lập chỉ mục Vector RAG.
5. **Trình soạn thảo Bản thảo TipTap WYSIWYG & Cộng tác an toàn:** Chọn tạo bản thảo từ mẫu có sẵn hoặc soạn tự do; hỗ trợ tiêu đề, bảng số liệu, hình ảnh, công thức toán học; trích dẫn động chuyển đổi tức thì giữa IEEE (2 cột) và APA 7th (1 cột); auto-save 1,5 giây kết hợp phím tắt `Ctrl+S`, gộp nhật ký chỉnh sửa 15 phút, khóa phiên bản lịch sử bất biến, chống ghi đè bằng khóa lạc quan (`base_revision` — `409 Conflict`) và thanh hiện diện đồng tác giả (*Floating Avatar Presence Dock*).
6. **Kiểm tra Tương đồng Nội bộ & Xuất bản đa định dạng:** Kiểm tra trùng lặp nội bộ (`LOCAL_HYBRID_V2`) dùng *5-word shingling* theo tiến trình bất đồng bộ và tô sáng đoạn tương đồng trực tiếp trong trình soạn thảo; xuất bản in **PDF A4** sạch và xem trước / tải gói dự án **LaTeX Overleaf (`.zip`)** gồm `main.tex`, `references.bib` và thư mục `figures/`.
7. **Trợ lý AI Học thuật Hybrid RAG & Công cụ tri thức:** Hỗ trợ 7 chế độ trò chuyện chuyên biệt (Tóm tắt bài báo, Phản biện nhận định, Hỏi đáp tài liệu dự án, Đánh giá bản thảo theo bảng Scorecard kèm đọc biểu đồ Multimodal, Gợi ý chỉnh sửa từng đoạn hiển thị bôi vàng duyệt `✓`/`✕` trên bản thảo, Cố vấn hạn chót công việc, Tự động định tuyến), **Vẽ Sơ đồ tư duy (Mindmap AI)** tổng hợp tài liệu dự án dưới dạng SVG tương tác + PDF A4 ngang, và **Xuất Phiếu tóm tắt học thuật PDF (A4)** 6 mục cho từng bài báo.

### 1.3.2 Phạm vi thực hiện

- **Phạm vi đối tượng sử dụng:** Hệ thống được thiết kế phục vụ cho môi trường **một trường đại học** (sinh viên, học viên cao học/nghiên cứu sinh và giảng viên ở vai trò `Researcher`, cùng bộ phận vận hành ở vai trò `Admin`).
- **Phạm vi tích hợp nguồn học thuật và AI:** Hệ thống sử dụng nguồn tra cứu trực tuyến miễn phí từ **OpenAlex API** kết hợp kho dữ liệu nội bộ trong MySQL; các mã định danh như Semantic Scholar hay arXiv được chuẩn bị sẵn cột lưu trữ để phục vụ mở rộng về sau nhưng chưa gọi API trực tiếp ở phiên bản này.
- **Giới hạn kỹ thuật tối ưu cho quy mô luận văn cá nhân:**
  - Tệp PDF tải lên trực tiếp từ máy giới hạn tối đa `15 MB/tệp` và lưu trữ cục bộ an toàn trên máy chủ thay cho dịch vụ Object Storage ngoài (S3/MinIO); chức năng nhận dạng OCR cho PDF ảnh scan bằng Gemini Multimodal áp dụng cho tệp `<= 8 MB`.
  - Cơ chế cộng tác đa người dùng tập trung vào bảo vệ chống ghi đè bằng khóa lạc quan (`409 Conflict`), khóa lịch sử phiên bản và hiển thị người đang mở bài (*Presence Dock*), chưa triển khai đồng soạn thảo từng ký tự theo thời gian thực qua WebSocket (Yjs/CRDT).
  - Chức năng kiểm tra tương đồng vận hành hoàn toàn nội bộ trong phạm vi dự án và kho tài liệu công khai của hệ thống, không thực hiện thu thập dữ liệu toàn mạng Internet.
  - Hệ thống không xây dựng phân hệ quản lý tạp chí hay quy trình phản biện xuất bản của tòa soạn (*Journal Management*).

---

## 1.4 KẾT QUẢ CẦN ĐẠT

Các kết quả đầu ra cần hoàn thiện và kiểm chứng thực tế của đề tài được tổng hợp qua Bảng 1.1 dưới đây:

| Mã mục tiêu | Nhóm đầu ra | Tiêu chí cần đạt và kiểm chứng |
| :--- | :--- | :--- |
| **MT1** | Kiến trúc Backend & Bảo mật | API Backend viết bằng Go (`Gin + GORM`) theo mô hình 3 lớp sạch (`models` → `repo` → `services` → `controllers`), tách biệt hoàn toàn quyền `Admin` vs `Researcher`, xác thực Cookie JWT `HttpOnly`, Rate Limit, tiêu đề bảo mật HTTP và chống SSRF/XSS. |
| **MT2** | Cơ sở dữ liệu 20 bảng & Vector DB | Thiết kế và vận hành ổn định 20 bảng quan hệ trên MySQL 8.4.13 đảm bảo toàn vẹn khóa ngoại/ràng buộc `CHECK` chữ hoa, kết hợp đồng bộ collection `openresearch_chunks` (768 chiều) trên Qdrant Vector DB. |
| **MT3** | Quản lý Dự án, Thành viên & Email SMTP | Hoàn thiện vòng đời dự án Đa chủ nhiệm phân tầng, mời thành viên mềm, khôi phục mật khẩu OTP qua Email SMTP và gửi email giao việc / nhắc hạn chót tự động. |
| **MT4** | Quản lý Công việc Kanban 4 cột | Hỗ trợ giao việc cá nhân/nhóm theo 9 công đoạn *Systematic Review*, việc nhỏ, minh chứng, bình luận, cô lập tầm nhìn theo người được giao và tự tính tiến độ dự án chính xác. |
| **MT5** | Tìm kiếm Học thuật & Kho PDF 3 cấp | Kết nối OpenAlex + kho hệ thống với Query Builder `AND/OR/NOT`, lọc PDF thực chính xác, cho phép kéo-thả PDF từ máy kèm phân quyền `PUBLIC/PROJECT/RESTRICTED` và bóc tách văn bản/OCR cho RAG. |
| **MT6** | Trình soạn thảo Bản thảo & Xuất đa định dạng | Hoàn thiện trình soạn thảo TipTap WYSIWYG hỗ trợ trích dẫn động IEEE/APA 7th, bảng, công thức, đóng gói phiên bản bất biến, kiểm tra tương đồng nội bộ `LOCAL_HYBRID_V2`, xuất PDF A4 sạch và tải gói LaTeX Overleaf (`.zip`). |
| **MT7** | Trợ lý AI Hybrid RAG & Công cụ tri thức | Vận hành thật 7 chế độ AI trên ngữ cảnh được phân quyền (bao gồm Scorecard đánh giá bản thảo & gợi ý sửa đoạn trên TipTap), vẽ Mindmap SVG tài liệu dự án và xuất Phiếu tóm tắt học thuật PDF. |
| **MT8** | Giao diện React & Kiểm thử End-to-End | Giao diện React JSX + CSS thuần đồng bộ trên màn hình máy tính và thiết bị nhỏ, biên dịch sạch Frontend/Backend và kiểm thử thông suốt toàn bộ các kịch bản nghiệp vụ chính trên trình duyệt thực tế. |
