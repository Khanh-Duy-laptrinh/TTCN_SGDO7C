# Chương 3. THIẾT KẾ

## 3.1 MÔ HÌNH DỮ LIỆU

Cơ sở dữ liệu của hệ thống **OpenResearch STU** được thiết kế kết hợp giữa mô hình quan hệ truyền thống (**MySQL `8.4.13`** với cơ sở dữ liệu `openresearch` gồm **20 bảng**) và cơ sở dữ liệu vector (**Qdrant Vector DB** với bộ sưu tập `openresearch_chunks` `768` chiều, độ đo `Cosine`). Toàn bộ cấu trúc dữ liệu được tổ chức thành 4 nhóm nghiệp vụ gắn kết chặt chẽ:
1. **Nhóm Định danh & Phân quyền (`2` bảng):** `role`, `user_account`.
2. **Nhóm Dự án & Quản lý Công việc (`8` bảng):** `category`, `project`, `project_member`, `task`, `task_member`, `task_subtask`, `task_media`, `task_comment`.
3. **Nhóm Tài liệu Khoa học, Bản thảo, Trích dẫn & Tương đồng (`8` bảng):** `templates`, `research_document`, `reference_document`, `paper`, `version`, `version_citation`, `version_edit_history`, `paper_integrity_check`.
4. **Nhóm Trợ lý AI & Bộ nhớ Vector RAG (`2` bảng MySQL + `1` Collection Qdrant):** `chatsession`, `chat_message` và `openresearch_chunks`.

### 3.1.1 Mức ý niệm

Ở mức ý niệm, mô hình dữ liệu xác định các thực thể nghiệp vụ cốt lõi và mối liên kết bản chất trong quy trình nghiên cứu khoa học đại học mà không đi sâu vào kiểu dữ liệu vật lý:
- Mỗi **Người dùng (`User`)** mang một **Vai trò (`Role`)** là `Researcher` hoặc `Admin`.
- **Nghiên cứu sinh** khởi tạo hoặc tham gia nhiều **Dự án (`Project`)** thuộc một **Lĩnh vực (`Category`)**; quan hệ thành viên nắm giữ trạng thái lời mời và vai trò nội bộ (*Chủ nhiệm chính / Đồng chủ nhiệm / Thành viên*).
- Trong mỗi dự án, nhóm nghiên cứu quản lý **Công việc (`Task`)** gắn kèm **Việc nhỏ (`Subtask`)**, **Minh chứng (`Media`)**, **Bình luận (`Comment`)**; đồng thời thu thập **Tài liệu khoa học (`ResearchDocument`)** vào danh mục tham khảo của dự án, biên soạn nhiều **Bản thảo (`Paper`)** theo **Mẫu (`Template`)**, đóng gói các **Phiên bản (`Version`)**, lưu vết **Trích dẫn (`Citation`)**, **Nhật ký chỉnh sửa (`EditHistory`)** và **Báo cáo tương đồng (`IntegrityCheck`)**.
- Người dùng tương tác với **Phiên trò chuyện AI (`ChatSession`)** và lưu trữ **Tin nhắn (`ChatMessage`)** dựa trên ngữ cảnh dự án và tri thức vector hóa.

```mermaid
erDiagram
    ROLE ||--o{ USER_ACCOUNT : "cấp quyền"
    USER_ACCOUNT ||--o{ PROJECT : "làm chủ nhiệm chính"
    CATEGORY |o--o{ PROJECT : "phân loại"
    USER_ACCOUNT }o--o{ PROJECT : "tham gia qua PROJECT_MEMBER"

    PROJECT ||--o{ TASK : "bao gồm"
    TASK }o--o{ USER_ACCOUNT : "phân công qua TASK_MEMBER"
    TASK ||--o{ TASK_SUBTASK : "chia nhỏ"
    TASK ||--o{ TASK_MEDIA : "đính kèm"
    TASK ||--o{ TASK_COMMENT : "trao đổi"

    PROJECT }o--o{ RESEARCH_DOCUMENT : "tham khảo qua REFERENCE_DOCUMENT"
    PROJECT ||--o{ PAPER : "sở hữu"
    TEMPLATES |o--o{ PAPER : "định hình mẫu"
    PAPER ||--o{ VERSION : "đóng gói"
    VERSION }o--o{ RESEARCH_DOCUMENT : "trích dẫn qua VERSION_CITATION"
    VERSION ||--o{ VERSION_EDIT_HISTORY : "ghi nhật ký"
    VERSION ||--o{ PAPER_INTEGRITY_CHECK : "kiểm tra tương đồng"

    USER_ACCOUNT ||--o{ CHATSESSION : "mở phiên hỏi đáp"
    PROJECT |o--o{ CHATSESSION : "gắn ngữ cảnh dự án"
    CHATSESSION ||--o{ CHAT_MESSAGE : "lưu hội thoại"
```

*Hình 3.1: Mô hình dữ liệu mức ý niệm hệ thống OpenResearch STU.*

### 3.1.2 Mức luận lý

Ở mức luận lý, các quan hệ nhiều–nhiều được chuẩn hóa triệt để thành các bảng trung gian (`project_member`, `task_member`, `reference_document`, `version_citation`) nhằm cho phép đánh chỉ mục nhanh, đặt ràng buộc chống trùng (`UNIQUE`) và áp dụng khóa ngoại bảo vệ dữ liệu lịch sử (`ON DELETE RESTRICT` / `CASCADE` / `SET NULL`). Lưu ý rằng bảng `version_citation` cố tình không đặt ràng buộc duy nhất cặp `(version_id, research_document_id)` để một tài liệu khoa học có thể được trích dẫn nhiều lần tại các mục khác nhau trong cùng một phiên bản bản thảo.

```mermaid
erDiagram
    role ||--o{ user_account : "role_id"
    user_account ||--o{ project : "owner_id"
    category |o--o{ project : "category_id"

    project ||--o{ project_member : "project_id"
    user_account ||--o{ project_member : "user_id"

    project ||--o{ task : "project_id"
    user_account ||--o{ task : "created_by"
    task ||--o{ task_member : "task_id"
    user_account ||--o{ task_member : "user_id"
    task ||--o{ task_subtask : "task_id"
    user_account |o--o{ task_subtask : "completed_by"
    task ||--o{ task_media : "task_id"
    task ||--o{ task_comment : "task_id"
    user_account ||--o{ task_comment : "user_id"

    user_account |o--o{ templates : "created_by"
    templates |o--o{ research_document : "template_id"
    user_account |o--o{ research_document : "added_by"
    project ||--o{ reference_document : "project_id"
    research_document ||--o{ reference_document : "research_document_id"

    project ||--o{ paper : "project_id"
    user_account ||--o{ paper : "created_by"
    templates |o--o{ paper : "template_id"
    paper ||--o{ version : "paper_id"
    user_account ||--o{ version : "created_by"
    version ||--o{ version_citation : "version_id"
    research_document ||--o{ version_citation : "research_document_id"
    version ||--o{ version_edit_history : "version_id"
    user_account ||--o{ version_edit_history : "edited_by"
    paper ||--o{ paper_integrity_check : "paper_id"
    version ||--o{ paper_integrity_check : "version_id"
    user_account ||--o{ paper_integrity_check : "requested_by"

    user_account ||--o{ chatsession : "user_id"
    project |o--o{ chatsession : "project_id"
    chatsession ||--o{ chat_message : "session_id"
```

*Hình 3.2: Mô hình dữ liệu mức luận lý gồm 20 bảng quan hệ của OpenResearch STU.*

### 3.1.3 Mức vật lý

Ở mức vật lý, hệ thống triển khai trên động cơ lưu trữ **InnoDB** (`CHARSET=utf8mb4`, `COLLATE=utf8mb4_unicode_ci`) trên **MySQL `8.4.13`** để hỗ trợ đầy đủ tiếng Việt có dấu, ký hiệu toán học Unicode và giao dịch ACID; kết hợp hệ lưu trữ Vector **Qdrant** qua collection `openresearch_chunks`.

- **Chiến lược chuẩn hóa giá trị trạng thái (`CHECK` chữ hoa):** Mọi trường trạng thái/loại hình trên MySQL đều thống nhất chữ hoa toàn phần nhằm khớp chặt chẽ giữa ràng buộc CSDL, hằng số kiểm tra trong Go Backend và trạng thái trên React Frontend.
- **Chiến lược bảo toàn dữ liệu (`CASCADE` / `RESTRICT` / `SET NULL`):**
  - `ON DELETE CASCADE` áp dụng cho thành phần phụ thuộc thuần túy khi xóa cha: `project` → (`project_member`, `reference_document`), `task` → (`task_member`, `task_subtask`, `task_media`, `task_comment`), `paper`/`version` → `paper_integrity_check` / (`version_citation`, `version_edit_history`), `chatsession` → `chat_message`.
  - `ON DELETE RESTRICT` bảo vệ dữ liệu học thuật và dấu vết lịch sử khỏi bị xóa vô tình: khóa xóa `user_account` khi còn đứng tên tạo/sở hữu, khóa xóa `research_document` khi đang được dự án hoặc trích dẫn tham chiếu, khóa xóa `project`/`paper` khi đã có `task`/`paper`/`version` (thay bằng cơ chế đóng & ẩn mềm `ARCHIVED`, `LEFT`, `CANCELLED`).
  - `ON DELETE SET NULL` áp dụng cho tài nguyên cấu hình phụ (`category` bị xóa → `project.category_id = NULL`; `templates` bị xóa → `paper.template_id = NULL` và `research_document.template_id = NULL`), bảo đảm việc quản trị danh mục/mẫu của Admin không bao giờ làm mất bài viết của nghiên cứu sinh.

```mermaid
erDiagram
    user_account {
        bigint id PK
        bigint role_id FK
        varchar user_name
        varchar email UK
        varchar password_hash
        varchar status
        tinyint must_change_password
    }
    project {
        bigint id PK
        bigint owner_id FK
        bigint category_id FK
        varchar project_name
        varchar status
    }
    project_member {
        bigint id PK
        bigint project_id FK
        bigint user_id FK
        varchar status
        varchar member_role
    }
    task {
        bigint id PK
        bigint project_id FK
        bigint created_by FK
        varchar task_type
        varchar work_mode
        varchar priority
        varchar status
        datetime due_date
    }
    research_document {
        bigint id PK
        varchar source
        varchar visibility_scope
        json allowed_user_ids
        varchar doi
        varchar title
        json authors
        longtext full_text
        varchar processing_status
    }
    paper {
        bigint id PK
        bigint project_id FK
        bigint created_by FK
        bigint template_id FK
        varchar title
        varchar status
    }
    version {
        bigint id PK
        bigint paper_id FK
        bigint created_by FK
        int version_number
        json content
    }
    paper_integrity_check {
        bigint id PK
        bigint paper_id FK
        bigint version_id FK
        bigint requested_by FK
        varchar provider
        varchar scope
        char content_hash
        char corpus_hash
        varchar status
        decimal score
    }

    user_account ||--o{ project : ""
    project ||--o{ project_member : ""
    project ||--o{ task : ""
    project ||--o{ paper : ""
    paper ||--o{ version : ""
    version ||--o{ paper_integrity_check : ""
```

*Hình 3.3: Lược đồ vật lý một số thực thể trọng tâm trên MySQL 8.4.13.*

### 3.1.4 Mô tả thực thể

*(Quy ước cột trong các bảng mô tả: **K** = Khóa (`PK`: Khóa chính, `FK`: Khóa ngoại); **U** = Duy nhất (`✓`: Unique); **M** = Bắt buộc (`✓`: NOT NULL, `—`: Cho phép NULL).)*

#### 1. Bảng `role` — Vai trò hệ thống
Lưu danh mục nhóm quyền toàn hệ thống (`Researcher` và `Admin`).

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh vai trò tự tăng |
| `role_name` | `VARCHAR(50)` | — | ✓ | ✓ | Tên vai trò duy nhất (`Researcher`, `Admin`) |
| `description` | `TEXT` | — | — | — | Mô tả phạm vi quyền hạn của vai trò |

#### 2. Bảng `user_account` — Tài khoản người dùng
Lưu thông tin xác thực, hồ sơ cơ bản, trạng thái khóa/mở và thông số khôi phục mật khẩu OTP.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh người dùng tự tăng |
| `role_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `role.id` phân biệt `Researcher` và `Admin` |
| `user_name` | `VARCHAR(100)` | — | — | ✓ | Họ và tên hiển thị của người dùng |
| `email` | `VARCHAR(255)` | — | ✓ | ✓ | Email đăng nhập duy nhất toàn hệ thống |
| `password_hash` | `VARCHAR(255)` | — | — | ✓ | Chuỗi mật khẩu đã băm bằng thuật toán `bcrypt` |
| `avatar_url` | `VARCHAR(255)` | — | — | — | Đường dẫn ảnh đại diện cá nhân |
| `status` | `VARCHAR(30)` | — | — | ✓ | `ACTIVE`, `DISABLED`, `SUSPENDED` (`chk_user_account_status`) |
| `must_change_password` | `TINYINT(1)` | — | — | ✓ | Cờ bắt buộc đổi mật khẩu ở lần đăng nhập kế tiếp (`0` / `1`) |
| `reset_otp_hash` | `VARCHAR(255)` | — | — | — | Mã OTP 6 số đã băm `bcrypt` cho luồng Quên mật khẩu |
| `reset_otp_expires_at` | `DATETIME` | — | — | — | Thời điểm hết hạn mã OTP (TTL `10` phút) |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm tạo tài khoản |

#### 3. Bảng `category` — Lĩnh vực nghiên cứu
Phân loại đề tài nghiên cứu theo chuyên ngành; hỗ trợ Admin quản trị và Researcher tạo động khi lập dự án.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh lĩnh vực tự tăng |
| `category_name` | `VARCHAR(100)` | — | ✓ | ✓ | Tên lĩnh vực duy nhất (độ dài `2–100` ký tự) |
| `description` | `TEXT` | — | — | — | Mô tả chi tiết lĩnh vực nghiên cứu |
| `url` | `VARCHAR(255)` | — | — | — | Đường dẫn tham khảo bổ sung của lĩnh vực |

#### 4. Bảng `project` — Dự án nghiên cứu
Quản lý thông tin tổng quan, người giữ vai trò Chủ nhiệm chính và trạng thái vòng đời của một đề tài NCKH.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh dự án tự tăng (hiển thị dạng `PRJ-xxx`) |
| `owner_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `user_account.id` (Chủ nhiệm chính — *Primary Owner*) |
| `category_id` | `BIGINT` | FK | — | — | Tham chiếu `category.id` (`ON DELETE SET NULL`) |
| `project_name` | `VARCHAR(255)` | — | — | ✓ | Tên đề tài nghiên cứu (`3–200` ký tự Unicode) |
| `description` | `TEXT` | — | — | — | Mô tả mục tiêu, tóm tắt nội dung nghiên cứu |
| `status` | `VARCHAR(30)` | — | — | ✓ | `ACTIVE`, `ON_HOLD`, `COMPLETED`, `ARCHIVED` (`chk_project_status`) |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm khởi tạo dự án |
| `updated_at` | `DATETIME` | — | — | ✓ | Thời điểm cập nhật gần nhất |

#### 5. Bảng `project_member` — Thành viên, Lời mời & Vai trò Đa Chủ nhiệm
Bảng trung gian nối `project` và `user_account`, lưu trạng thái lời mời, vai trò điều hành và thời điểm rời nhóm.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh bản ghi thành viên tự tăng |
| `project_id` | `BIGINT` | FK | UQ | ✓ | Tham chiếu `project.id` (cặp `UNIQUE(project_id, user_id)`) |
| `user_id` | `BIGINT` | FK | UQ | ✓ | Tham chiếu `user_account.id` |
| `status` | `VARCHAR(30)` | — | — | ✓ | `INVITED`, `ACTIVE`, `LEFT` (`chk_project_member_status`) |
| `member_role` | `VARCHAR(20)` | — | — | ✓ | `OWNER` (Chủ nhiệm chính/Đồng chủ nhiệm), `MEMBER` (`chk_project_member_role`) |
| `joined_at` | `DATETIME` | — | — | ✓ | Thời điểm gửi lời mời hoặc chấp nhận tham gia |
| `leave_at` | `DATETIME` | — | — | — | Thời điểm rời, từ chối hoặc bị gỡ khỏi dự án |

#### 6. Bảng `task` — Công việc nghiên cứu (Kanban)
Quản lý các đầu việc của dự án theo 9 công đoạn *Systematic Review*, chế độ cá nhân/nhóm và 4 mức ưu tiên.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh công việc tự tăng |
| `project_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `project.id` |
| `created_by` | `BIGINT` | FK | — | ✓ | Tham chiếu `user_account.id` (Chủ nhiệm tạo việc) |
| `title` | `VARCHAR(255)` | — | — | ✓ | Tiêu đề công việc (`3–255` ký tự Unicode) |
| `description` | `TEXT` | — | — | — | Mô tả chi tiết yêu cầu công việc |
| `task_type` | `VARCHAR(50)` | — | — | ✓ | `RESEARCH_PLANNING`, `LITERATURE_SEARCH`, `REFERENCE_MANAGEMENT`, `SCREENING`, `DATA_EXTRACTION`, `QUALITY_ASSESSMENT`, `DATA_SYNTHESIS`, `WRITING_REPORTING`, `OTHER` |
| `work_mode` | `VARCHAR(20)` | — | — | ✓ | `INDIVIDUAL` (1 người) hoặc `GROUP` (`>= 2` người) |
| `max_assignees` | `INT UNSIGNED` | — | — | ✓ | Số người tối đa thực hiện (khớp chế độ `work_mode`) |
| `priority` | `VARCHAR(20)` | — | — | ✓ | `LOW`, `MEDIUM`, `HIGH`, `URGENT` |
| `status` | `VARCHAR(30)` | — | — | ✓ | `TODO`, `IN_PROGRESS`, `REVIEW`, `DONE`, `CANCELLED` |
| `due_date` | `DATETIME` | — | — | — | Hạn chót hoàn thành công việc |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm giao việc |
| `updated_at` | `DATETIME` | — | — | ✓ | Thời điểm cập nhật trạng thái gần nhất |

#### 7. Bảng `task_member` — Phân công người thực hiện công việc
Xác định danh sách thành viên được giao từng `task` phục vụ tính tiến độ và cô lập tầm nhìn.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh phân công tự tăng |
| `task_id` | `BIGINT` | FK | UQ | ✓ | Tham chiếu `task.id` (cặp `UNIQUE(task_id, user_id)`) |
| `user_id` | `BIGINT` | FK | UQ | ✓ | Tham chiếu `user_account.id` |
| `assigned_at` | `DATETIME` | — | — | ✓ | Thời điểm phân công người thực hiện |

#### 8. Bảng `task_subtask` — Công việc nhỏ (Checklist)
Chia nhỏ công việc thành các bước kiểm tra cụ thể; thành viên phải xong 100% mới kéo được sang `REVIEW`.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh việc nhỏ tự tăng |
| `task_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `task.id` (`ON DELETE CASCADE`) |
| `title` | `VARCHAR(255)` | — | — | ✓ | Nội dung bước nhỏ cần thực hiện |
| `is_completed` | `TINYINT(1)` | — | — | ✓ | Trạng thái hoàn thành (`0`: chưa xong, `1`: đã xong) |
| `completed_by` | `BIGINT` | FK | — | — | Tham chiếu `user_account.id` (`ON DELETE SET NULL`) |
| `completed_at` | `DATETIME` | — | — | — | Thời điểm tích hoàn thành |
| `sort_order` | `INT UNSIGNED` | — | — | ✓ | Thứ tự sắp xếp trên danh sách checklist |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm tạo việc nhỏ |
| `updated_at` | `DATETIME` | — | — | ✓ | Thời điểm cập nhật gần nhất |

#### 9. Bảng `task_media` — Minh chứng công việc
Lưu đường dẫn tài liệu hoặc tệp minh chứng kết quả bàn giao cho một công việc.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh minh chứng tự tăng |
| `task_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `task.id` (`ON DELETE CASCADE`) |
| `file_name` | `VARCHAR(255)` | — | — | ✓ | Tên hiển thị của minh chứng |
| `file_url` | `VARCHAR(2048)` | — | — | ✓ | Đường dẫn minh chứng hợp lệ (`http://`, `https://` hoặc `/`) |
| `media_type` | `VARCHAR(100)` | — | — | ✓ | Phân loại tài nguyên đính kèm (`document`, `link`...) |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm đính kèm |

#### 10. Bảng `task_comment` — Trao đổi, Yêu cầu sửa & Nhật ký công việc
Lưu dòng thời gian trao đổi trong từng công việc gồm bình luận thành viên, yêu cầu sửa từ Chủ nhiệm và log hệ thống.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh bình luận tự tăng |
| `task_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `task.id` (`ON DELETE CASCADE`) |
| `user_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `user_account.id` (`ON DELETE RESTRICT`) |
| `comment_type` | `VARCHAR(30)` | — | — | ✓ | `USER`, `SYSTEM`, `REVISION_REQUEST` (`chk_task_comment_type`) |
| `content` | `TEXT` | — | — | ✓ | Nội dung trao đổi hoặc nhật ký hoạt động |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm gửi |
| `updated_at` | `DATETIME` | — | — | ✓ | Thời điểm chỉnh sửa |

#### 11. Bảng `templates` — Kho mẫu cấu trúc bài báo khoa học
Lưu cấu hình mẫu chuẩn (IEEE 2 cột, APA 7th 1 cột, IMRaD...) do Admin quản trị.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh mẫu bài báo tự tăng |
| `created_by` | `BIGINT` | FK | — | — | Tham chiếu `user_account.id` (`NULL` với mẫu mặc định) |
| `template_name` | `VARCHAR(150)` | — | — | ✓ | Tên mẫu cấu trúc hiển thị khi khởi tạo bản thảo |
| `description` | `TEXT` | — | — | — | Mô tả mục đích và phạm vi áp dụng của mẫu |
| `template_config` | `JSON` | — | — | — | Lưu JSON `layout`, `citation_style`, `tagline` và mảng đề mục `sections` |

#### 12. Bảng `research_document` — Kho tài liệu khoa học (35 cột)
Lưu siêu dữ liệu xuất bản, phân quyền 3 cấp, đường dẫn PDF thực, toàn văn bóc tách và trạng thái lập chỉ mục RAG cho mọi bài báo từ OpenAlex hoặc PDF tải lên.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh tài liệu khoa học tự tăng (`TL#id`) |
| `template_id` | `BIGINT` | FK | — | — | Tham chiếu tùy chọn `templates.id` (`ON DELETE SET NULL`) |
| `added_by` | `BIGINT` | FK | — | — | Tham chiếu `user_account.id` của người lưu/tải lên đầu tiên |
| `source` | `VARCHAR(100)` | — | — | — | Nguồn nhập liệu (`openalex`, `upload`...) |
| `visibility_scope` | `VARCHAR(20)` | — | — | ✓ | Phân quyền 3 cấp: `PUBLIC`, `PROJECT`, `RESTRICTED` |
| `allowed_user_ids` | `JSON` | — | — | — | Mảng ID thành viên được cấp quyền xem khi ở chế độ `RESTRICTED` |
| `openalex_id` | `VARCHAR(255)` | — | — | — | Mã định danh trên OpenAlex (hỗ trợ chống trùng) |
| `semantic_scholar_id` | `VARCHAR(255)` | — | — | — | Cột dự phòng lưu mã Semantic Scholar cho mở rộng tương lai |
| `arxiv_id` | `VARCHAR(255)` | — | — | — | Cột dự phòng lưu mã arXiv cho mở rộng tương lai |
| `title` | `VARCHAR(500)` | — | — | ✓ | Nhan đề đầy đủ của bài báo khoa học |
| `authors` | `JSON` | — | — | — | Mảng tác giả chuẩn hóa `[{name, given_name, family_name, affiliation, orcid}]` |
| `abstract` | `TEXT` | — | — | — | Tóm tắt bài báo (tái tạo từ chỉ mục đảo ngược OpenAlex hoặc trích xuất PDF) |
| `publication_year` | `SMALLINT` | — | — | — | Năm xuất bản ấn phẩm |
| `venue` | `VARCHAR(500)` | — | — | — | Tên tạp chí hoặc kỷ yếu hội nghị công bố |
| `citation_count` | `BIGINT` | — | — | ✓ | Tổng số lượt trích dẫn ghi nhận |
| `is_open_access` | `TINYINT(1)` | — | — | ✓ | Cờ tài liệu truy cập mở (`0` / `1`) |
| `oa_status` | `VARCHAR(30)` | — | — | — | Hạng truy cập mở (`gold`, `green`, `hybrid`, `bronze`, `diamond`, `closed`) |
| `open_access_url` | `VARCHAR(2048)` | — | — | — | Liên kết trang mở gốc của nhà xuất bản |
| `doi` | `VARCHAR(255)` | — | — | — | Mã định danh số tài liệu (*Digital Object Identifier*) |
| `document_url` | `VARCHAR(2048)` | — | — | — | Liên kết trang gốc bài báo |
| `file_url` | `VARCHAR(2048)` | — | — | — | Liên kết PDF tải trực tiếp qua `SanitizePDFURL` hoặc `/api/research/files/:filename` |
| `full_text` | `LONGTEXT` | — | — | — | Toàn văn bóc tách từ PDF vector hoặc Gemini OCR (tối đa `150.000` runes) |
| `processing_status` | `VARCHAR(30)` | — | — | ✓ | Trạng thái lập chỉ mục RAG: `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED` |
| `processing_error` | `TEXT` | — | — | — | Thông báo lỗi hoặc ghi chú fallback về `Abstract` |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm lưu vào hệ thống |
| `updated_at` | `DATETIME` | — | — | ✓ | Thời điểm cập nhật bản ghi gần nhất |
| `metadata_updated_at` | `DATETIME` | — | — | — | Lần đồng bộ thông tin xuất bản gần nhất từ OpenAlex |
| `document_type` | `VARCHAR(50)` | — | — | — | Loại hình ấn phẩm (`article`, `proceedings-article`, `book-chapter`...) |
| `volume` | `VARCHAR(50)` | — | — | — | Tập xuất bản (*Volume*) phục vụ trích dẫn IEEE / APA / BibTeX |
| `issue` | `VARCHAR(50)` | — | — | — | Số phát hành (*Issue/Number*) |
| `first_page` | `VARCHAR(50)` | — | — | — | Trang bắt đầu bài báo |
| `last_page` | `VARCHAR(50)` | — | — | — | Trang kết thúc bài báo |
| `publisher` | `VARCHAR(255)` | — | — | — | Đơn vị / Nhà xuất bản |
| `issn` | `VARCHAR(50)` | — | — | — | Mã số chuẩn xuất bản quốc tế cho tạp chí (*ISSN*) |
| `language` | `VARCHAR(20)` | — | — | — | Mã ngôn ngữ bài báo (`en`, `vi`...) |

#### 13. Bảng `reference_document` — Danh mục tài liệu tham khảo của dự án
Liên kết nhiều–nhiều giữa `project` và `research_document`, phục vụ xác thực trích dẫn và cô lập RAG.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh liên kết tham khảo tự tăng |
| `project_id` | `BIGINT` | FK | UQ | ✓ | Tham chiếu `project.id` (cặp `UNIQUE(project_id, research_document_id)`) |
| `research_document_id` | `BIGINT` | FK | UQ | ✓ | Tham chiếu `research_document.id` |
| `added_at` | `DATETIME` | — | — | ✓ | Thời điểm đưa tài liệu vào dự án |

#### 14. Bảng `paper` — Bản thảo bài báo khoa học
Lưu thông tin đầu mục và trạng thái của từng bài viết được nhóm soạn thảo trong dự án.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh bản thảo tự tăng |
| `project_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `project.id` |
| `created_by` | `BIGINT` | FK | — | ✓ | Tham chiếu `user_account.id` (người tạo có quyền đóng/ẩn bản thảo) |
| `template_id` | `BIGINT` | FK | — | — | Tham chiếu `templates.id` (`ON DELETE SET NULL`) |
| `title` | `VARCHAR(500)` | — | — | ✓ | Tiêu đề bản thảo đang biên soạn |
| `status` | `VARCHAR(30)` | — | — | ✓ | `DRAFT`, `IN_PROGRESS`, `REVIEW`, `COMPLETED`, `ARCHIVED` |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm khởi tạo bản thảo |
| `updated_at` | `DATETIME` | — | — | ✓ | Thời điểm cập nhật bản thảo |

#### 15. Bảng `version` — Phiên bản nội dung bản thảo
Lưu ảnh chụp cây JSON TipTap cho từng mốc phiên bản bất biến (`v1`, `v2`, `v3`...).

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh phiên bản tự tăng |
| `paper_id` | `BIGINT` | FK | UQ | ✓ | Tham chiếu `paper.id` (cặp `UNIQUE(paper_id, version_number)`) |
| `created_by` | `BIGINT` | FK | — | ✓ | Tham chiếu `user_account.id` (tác giả đóng gói mốc phiên bản) |
| `version_number` | `INT UNSIGNED` | — | UQ | ✓ | Số thứ tự phiên bản (`> 0`); bản nhỏ hơn bản mới nhất bị khóa chỉ đọc |
| `content` | `JSON` | — | — | ✓ | Cây JSON TipTap kèm `layout`, `citation_style`, `metadata` và `word_count` |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm tạo mốc phiên bản |

#### 16. Bảng `version_citation` — Trích dẫn gắn trong từng phiên bản
Lưu danh sách tài liệu tham khảo xuất hiện trong một phiên bản bản thảo để thống kê độ phủ và bảo vệ toàn vẹn tham chiếu SQL.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh trích dẫn phiên bản tự tăng |
| `version_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `version.id` (`ON DELETE CASCADE`) |
| `research_document_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `research_document.id` (`ON DELETE RESTRICT`) |
| `citation_key` | `VARCHAR(100)` | — | — | ✓ | Khóa trích dẫn phát sinh theo thứ tự xuất hiện (`ref-<docID>-#<order>`) |
| `location` | `VARCHAR(255)` | — | — | — | Tên đề mục (`Heading`) nơi đặt trích dẫn |

#### 17. Bảng `version_edit_history` — Nhật ký chỉnh sửa phiên bản
Lưu lịch sử thay đổi theo từng người sửa (tự động gộp auto-save trong cửa sổ `15` phút).

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh nhật ký tự tăng |
| `version_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `version.id` (`ON DELETE CASCADE`) |
| `edited_by` | `BIGINT` | FK | — | ✓ | Tham chiếu `user_account.id` |
| `change_summary` | `TEXT` | — | — | — | Mô tả tóm tắt thao tác lưu / chỉnh sửa |
| `edited_at` | `DATETIME` | — | — | ✓ | Thời điểm cập nhật hoặc gộp mốc sửa đổi |

#### 18. Bảng `paper_integrity_check` — Báo cáo kiểm tra tương đồng nội bộ
Lưu lịch sử chạy kiểm tra tương đồng `LOCAL_HYBRID_V2` theo chữ ký nội dung (`content_hash`) và chữ ký kho nguồn (`corpus_hash`).

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT UNSIGNED` | PK | ✓ | ✓ | Mã định danh lượt kiểm tra tự tăng |
| `paper_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `paper.id` (`ON DELETE CASCADE`) |
| `version_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `version.id` (`ON DELETE CASCADE`) |
| `requested_by` | `BIGINT` | FK | — | ✓ | Tham chiếu `user_account.id` (`ON DELETE RESTRICT`) |
| `provider` | `VARCHAR(40)` | — | — | ✓ | Bộ máy kiểm tra mặc định `LOCAL_HYBRID_V2` |
| `scope` | `VARCHAR(30)` | — | — | ✓ | Phạm vi quét: `PROJECT` hoặc `PROJECT_AND_SYSTEM` |
| `content_hash` | `CHAR(64)` | — | — | ✓ | Mã băm SHA-256 văn bản chuẩn hóa của bản thảo |
| `corpus_hash` | `CHAR(64)` | — | — | ✓ | Mã băm SHA-256 vân tay danh sách nguồn đối chiếu |
| `status` | `VARCHAR(20)` | — | — | ✓ | `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED` |
| `score` | `DECIMAL(5,2)` | — | — | ✓ | Tỷ lệ độ phủ tương đồng toàn bài (`0.00` – `100.00`) |
| `word_count` | `INT UNSIGNED` | — | — | ✓ | Tổng số từ của bản thảo được đưa vào đối chiếu |
| `candidates_count` | `INT UNSIGNED` | — | — | ✓ | Số nguồn ứng viên đã quét |
| `result_json` | `JSON` | — | — | — | Danh sách nguồn khớp (`score`, `jaccard_score`, `is_cited`, `matches[]`) |
| `error_text` | `VARCHAR(500)` | — | — | — | Lý do lỗi chi tiết nếu tác vụ chuyển sang `FAILED` |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm tạo yêu cầu kiểm tra |
| `started_at` | `DATETIME` | — | — | — | Thời điểm worker bắt đầu thực thi |
| `completed_at` | `DATETIME` | — | — | — | Thời điểm hoàn tất xử lý |
| `updated_at` | `DATETIME` | — | — | ✓ | Mốc cập nhật cuối (dùng thu hồi job treo `> 60s`) |

#### 19. Bảng `chatsession` — Phiên trò chuyện Trợ lý AI
Quản lý các cuộc hội thoại AI riêng tư của từng người dùng theo ngữ cảnh Tổng quan hoặc theo từng Dự án.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh phiên chat tự tăng |
| `user_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `user_account.id` (chỉ chủ sở hữu được xem/xóa) |
| `project_id` | `BIGINT` | FK | — | — | Tham chiếu `project.id` (`NULL` nếu mở từ trang Tổng quan) |
| `title` | `VARCHAR(255)` | — | — | ✓ | Tiêu đề tóm tắt phiên chat |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm khởi tạo phiên |
| `updated_at` | `DATETIME` | — | — | ✓ | Thời điểm tương tác gần nhất |

#### 20. Bảng `chat_message` — Tin nhắn & Dấu vết trích nguồn AI
Lưu nội dung câu hỏi/phản hồi cùng metadata JSON phục vụ hiển thị thẻ nguồn `[TL#id]` và thẻ gợi ý sửa bài `MANUSCRIPT_SUGGEST`.

| Thuộc tính | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | ✓ | ✓ | Mã định danh tin nhắn tự tăng |
| `session_id` | `BIGINT` | FK | — | ✓ | Tham chiếu `chatsession.id` (`ON DELETE CASCADE`) |
| `sender_type` | `VARCHAR(20)` | — | — | ✓ | `USER` (người dùng) hoặc `ASSISTANT` (Trợ lý AI) |
| `content` | `LONGTEXT` | — | — | ✓ | Nội dung câu hỏi hoặc câu trả lời Markdown |
| `metadata` | `JSON` | — | — | — | Lưu `mode`, `model`, `used_rag`, mảng `sources` và `suggestions` |
| `created_at` | `DATETIME` | — | — | ✓ | Thời điểm lưu tin nhắn |

#### 21. Bộ sưu tập Vector `openresearch_chunks` (Qdrant Vector DB — Ngoài MySQL)
Bên cạnh 20 bảng quan hệ MySQL, hệ thống sử dụng bộ sưu tập `openresearch_chunks` trên Qdrant để lưu các đoạn văn nhúng vector `768` chiều phục vụ tìm kiếm ngữ nghĩa Hybrid RAG:

| Thuộc tính / Payload | Kiểu | K | U | M | Diễn giải |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `point_id` | `UINT64` | PK | ✓ | ✓ | Định danh tất định theo công thức `research_document_id * 100000 + chunk_index` |
| `vector` | `FLOAT[768]` | — | — | ✓ | Vector embedding `768` chiều đo theo độ tương đồng **Cosine** |
| `research_document_id` | `INTEGER` | Index | — | ✓ | Payload Index bắt buộc để Pre-filter cô lập tuyệt đối theo dự án & quyền xem |
| `source_level` | `KEYWORD` | — | — | ✓ | Mức độ tri thức: `FULL_TEXT` (toàn văn PDF) hoặc `ABSTRACT_ONLY` |
| `title`, `authors_label`, `venue`, `doi` | `TEXT / KEYWORD` | — | — | ✓ | Siêu dữ liệu bài báo hiển thị trực tiếp lên thẻ trích nguồn `[TL#id]` |
| `publication_year`, `chunk_index` | `INTEGER` | — | — | ✓ | Năm xuất bản và chỉ số thứ tự đoạn cắt (`Chunk #0` luôn là Abstract) |
| `text` | `TEXT` | — | — | ✓ | Văn bản gốc của đoạn trượt (`~1.000` runes, gối đầu `180` runes) |

---

## 3.2 MÔ HÌNH XỬ LÝ

### 3.2.1 Use case chi tiết

#### Use Case UC01: Đăng nhập, Khôi phục mật khẩu OTP qua SMTP & Bắt buộc đổi mật khẩu

| Thành phần | Nội dung chi tiết |
| :--- | :--- |
| **Tên Use case** | Đăng nhập, Khôi phục mật khẩu OTP SMTP & Bắt buộc đổi mật khẩu |
| **Actor** | Nghiên cứu sinh (`Researcher`), Quản trị viên (`Admin`), Máy chủ Email SMTP |
| **Mô tả** | Xác thực người dùng qua JWT Cookie `HttpOnly`, hỗ trợ quên mật khẩu bằng mã OTP 6 số gửi qua Email SMTP và khóa giao diện buộc đổi mật khẩu tạm ở lần đăng nhập kế tiếp. |
| **Pre-conditions** | Tài khoản tồn tại trong `user_account` ở trạng thái `ACTIVE`; cấu hình `SECRET_KEY` và thông số SMTP hợp lệ (cho luồng quên mật khẩu). |
| **Post-conditions** | Trình duyệt nhận Cookie `auth_token` (`24h` hoặc `7d`), người dùng được điều hướng đúng cổng `/dashboard` hoặc `/admin`; nếu đặt lại mật khẩu, cờ `must_change_password` chuyển từ `1` về `0` sau khi đổi. |
| **Luồng sự kiện chính** | 1. Người dùng truy cập `/login`, nhập email, mật khẩu và tùy chọn *Ghi nhớ đăng nhập*.<br>2. `UserController.Login` giới hạn tần suất (`10/phút`), kiểm tra băm `bcrypt` và trạng thái `ACTIVE`.<br>3. Server cấp Cookie JWT `auth_token` (`HttpOnly`, `SameSiteLax`) và trả đối tượng `user`.<br>4. Nếu `must_change_password = true`, `ForceChangePasswordModal` tự động mở khóa cứng mọi thao tác cho tới khi người dùng gọi `PUT /api/auth/password` đặt mật khẩu mới.<br>5. `App.jsx` căn cứ vai trò tự động đẩy về `/dashboard` (`Researcher`) hoặc `/admin` (`Admin`). |
| **Luồng sự kiện phụ** | **Quên mật khẩu qua OTP:**<br>1. Người dùng nhập email tại modal Quên mật khẩu (`POST /api/auth/forgot-password`, `5/phút`, cooldown `60s`).<br>2. Server băm OTP 6 số bằng `bcrypt` (hiệu lực `10` phút) và gửi qua `net/smtp` với thông điệp trung lập.<br>3. Người dùng nhập OTP (`POST /api/auth/reset-password-otp`), server xác minh (tối đa `5` lần sai), gửi email chứa mật khẩu tạm trước rồi mới ghi `password_hash` và bật `must_change_password = 1`. |
| **Ngoại lệ** | - Sai email hoặc mật khẩu: cùng trả `"Email hoặc mật khẩu không chính xác"` (`401`) để chống dò tìm tài khoản.<br>- Tài khoản `SUSPENDED`/`DISABLED`: từ chối đăng nhập (`403`) và xóa Cookie ở mọi request sau.<br>- Chưa cấu hình SMTP khi dùng OTP: trả mã `503`. |

#### Use Case UC02: Quản lý Dự án, Mời thành viên mềm & Phân quyền Đa Chủ nhiệm

| Thành phần | Nội dung chi tiết |
| :--- | :--- |
| **Tên Use case** | Quản lý Dự án, Mời thành viên mềm & Phân quyền Đa Chủ nhiệm |
| **Actor** | Chủ nhiệm chính (`Primary Owner`), Đồng chủ nhiệm (`Co-Owner`), Thành viên (`Researcher`) |
| **Mô tả** | Tạo dự án nghiên cứu, gửi lời mời thành viên qua email, phản hồi lời mời không cần tải lại trang, bổ nhiệm Đồng chủ nhiệm và chuyển nhượng quyền Chủ nhiệm chính. |
| **Pre-conditions** | Người thực hiện đã đăng nhập vai trò `Researcher`; các thao tác ghi yêu cầu dự án đang ở trạng thái `ACTIVE`. |
| **Post-conditions** | Dự án được lưu trong `project`; quan hệ `project_member` cập nhật đồng bộ `INVITED → ACTIVE → LEFT`; nếu thành viên rời nhóm, các phân công việc chưa kết toán tự động gỡ an toàn. |
| **Luồng sự kiện chính** | 1. Chủ nhiệm tạo dự án (`POST /api/projects`), chọn lĩnh vực sẵn hoặc nhập lĩnh vực mới (`FindOrCreateByName`).<br>2. Chủ nhiệm mở `ProjectMemberModal`, nhập email người nhận (`POST /api/projects/:id/members`).<br>3. Hệ thống kiểm tra người mời là `Owner`, dự án `ACTIVE`, người nhận là `Researcher` đang `ACTIVE` → tạo hoặc tái sử dụng dòng `LEFT` thành `INVITED` với `member_role = MEMBER` (kèm gửi email thông báo mời).<br>4. Người được mời nhận thông báo qua đồng bộ nền (`focus`/`polling 15s`), bấm *Chấp nhận* (`POST /api/projects/:id/invitation/accept`) để chuyển sang `ACTIVE`. |
| **Luồng sự kiện phụ** | - **Bổ nhiệm/Miễn nhiệm Đồng chủ nhiệm:** Duy nhất Chủ nhiệm chính gọi `PATCH .../members/:userId/role` (`OWNER ↔ MEMBER`).<br>- **Chuyển quyền Chủ nhiệm chính:** Duy nhất Chủ nhiệm chính gửi `new_owner_id` qua `PUT /api/projects/:id`; Transaction chuyển `project.owner_id` cho chủ mới và đưa chủ cũ về `MEMBER`.<br>- **Đóng & Ẩn / Khôi phục dự án:** Duy nhất Chủ nhiệm chính chuyển `project.status` sang `ON_HOLD`, `COMPLETED`, hoặc `ARCHIVED` (*Đã ẩn*). |
| **Ngoại lệ** | - Mời người đang `INVITED`/`ACTIVE`: báo lỗi trùng lặp (`409 Conflict`).<br>- Đồng chủ nhiệm cố đổi trạng thái dự án, đóng ẩn dự án hoặc xóa Đồng chủ nhiệm khác: bị chặn `403`. |

#### Use Case UC03: Tìm kiếm Học thuật Boolean (`AND/OR/NOT`) & Lưu tài liệu 2 chiều

| Thành phần | Nội dung chi tiết |
| :--- | :--- |
| **Tên Use case** | Tìm kiếm Học thuật Boolean (`AND/OR/NOT`) & Lưu tài liệu 2 chiều |
| **Actor** | Nghiên cứu sinh (`Researcher`), OpenAlex API |
| **Mô tả** | Tra cứu bài báo song song trên OpenAlex và kho hệ thống với bộ dựng truy vấn toán tử logic, lọc tinh chỉnh, xem hồ sơ tác giả/tạp chí độc lập và lưu đơn lẻ hoặc hàng loạt vào dự án. |
| **Pre-conditions** | Người dùng đăng nhập `Researcher`; dự án đích ở trạng thái `ACTIVE` nếu thực hiện lưu hoặc gỡ tài liệu. |
| **Post-conditions** | Danh sách kết quả đã khử trùng, tái tạo đầy đủ `abstract`, lọc liên kết PDF hợp lệ; tài liệu được lưu vào `research_document` và liên kết `reference_document` (hoặc gỡ khỏi dự án). |
| **Luồng sự kiện chính** | 1. Người dùng mở `/search`, chọn phạm vi (`all`, `system`, hoặc `project`) và nhập tới 6 dòng điều kiện kết hợp `AND`/`OR`/`NOT` theo từng trường (`title`, `author`, `abstract`, `venue`, `doi`, `all`).<br>2. `RSDocumentService` mở đồng thời 2 goroutine truy vấn MySQL và OpenAlex API (timeout `15s`), chuyển `venue` sang `source.id`, khôi phục tóm tắt `RebuildAbstract` và hậu kiểm `matchesBooleanRules`.<br>3. Kết quả hiển thị kèm bảng lọc `Refine Results` bên phải (Open Access, Có PDF, Năm, Số trích dẫn, Dynamic Facets).<br>4. Người dùng chọn 1 bài hoặc đánh dấu nhiều bài trên `.paper-bulk-bar`, mở `AddPaperToProjectModal` đánh dấu lưu/gỡ vào các dự án `ACTIVE`. |
| **Luồng sự kiện phụ** | - **Xem Hồ sơ Tác giả / Tạp chí:** Bấm trực tiếp vào tên tác giả hoặc tạp chí trên thẻ để mở chế độ lọc độc lập kèm Context Banner.<br>- **Cảnh báo nguồn ngoài:** Nếu OpenAlex gặp lỗi mạng trong chế độ `all`, hệ thống vẫn trả về kết quả từ MySQL kèm `external_warning`. |
| **Ngoại lệ** | - Lưu/gỡ vào dự án đang `ON_HOLD`/`COMPLETED`/`ARCHIVED`: trả mã `400 ErrProjectNotActive` và vô hiệu hóa nút trên UI.<br>- Truy cập tài liệu `RESTRICTED` của dự án khác: bị chặn `403`. |

#### Use Case UC04: Tải lên nhiều PDF, Thiết lập Phân quyền 3 cấp & Lập chỉ mục RAG

| Thành phần | Nội dung chi tiết |
| :--- | :--- |
| **Tên Use case** | Tải lên nhiều PDF, Thiết lập Phân quyền 3 cấp & Lập chỉ mục RAG |
| **Actor** | Thành viên dự án `ACTIVE`, Worker Bóc tách PDF & Qdrant/Gemini |
| **Mô tả** | Kéo-thả một hoặc nhiều tệp PDF từ máy tính vào tab tài liệu của dự án, thiết lập phạm vi hiển thị 3 cấp (`PROJECT` / `RESTRICTED` / `PUBLIC`) và tự động bóc văn bản/OCR đưa vào bộ nhớ vector Qdrant. |
| **Pre-conditions** | Người dùng là thành viên `ACTIVE` của dự án đang `ACTIVE`; tệp tải lên có định dạng `.pdf` hợp lệ (`%PDF-`) và dung lượng `<= 15 MB`. |
| **Post-conditions** | Tệp lưu an toàn tại `backend/storage/pdfs/<sha256>.pdf`; bản ghi `research_document` lưu phạm vi `visibility_scope` & `allowed_user_ids`; hàng đợi nền đẩy vector `768` chiều lên Qdrant. |
| **Luồng sự kiện chính** | 1. Tại tab Tài liệu tham khảo dự án, người dùng bấm `Tải PDF tham khảo` và kéo-thả nhiều tệp PDF.<br>2. Chọn quyền mặc định ngay trên modal (`Nội bộ dự án`, `Giới hạn người xem` với checklist từng thành viên, hoặc `Công khai`).<br>3. `POST .../references/upload-pdf` kiểm tra chữ ký `%PDF-`, băm SHA-256 lưu đĩa, trích xuất nhanh 2 trang đầu tìm DOI để làm giàu metadata qua OpenAlex (hoặc tự lấy tên tệp sạch).<br>4. Trả về `201 Created` và đẩy `docID` vào hàng đợi `workerSem` (`2` luồng song song): đọc `ledongthuc/pdf` (hoặc **Gemini Multimodal OCR** nếu ảnh scan `<= 8 MB`), chia đoạn `~1.000` runes, gọi `gemini-embedding-001` đẩy vào Qdrant. |
| **Luồng sự kiện phụ** | - **Đổi phân quyền sau khi tải lên:** Người tải lên (`added_by`) hoặc Chủ nhiệm chính bấm nút `Phân quyền` (`PUT .../references/:docId/visibility`) để cập nhật phạm vi hoặc danh sách thành viên được xem.<br>- **Đồng bộ lại RAG thủ công:** Bấm `Đồng bộ AI / RAG` tổng hoặc cho riêng 1 bài đang ở trạng thái chỉ có `Abstract`. |
| **Ngoại lệ** | - Tệp không phải PDF hoặc vượt `15 MB`: trả `400 Bad Request`.<br>- Thành viên không thuộc danh sách `RESTRICTED` gọi xem chi tiết hoặc stream `/api/research/files/:filename`: chặn `403`. |

#### Use Case UC05: Giao việc Kanban 4 cột, Subtask & Gửi Email nhắc hạn SMTP

| Thành phần | Nội dung chi tiết |
| :--- | :--- |
| **Tên Use case** | Giao việc Kanban 4 cột, Subtask & Gửi Email nhắc hạn SMTP |
| **Actor** | Chủ nhiệm (`Primary Owner` / `Co-Owner`), Thành viên được giao (`Assignee`), Máy chủ Email SMTP |
| **Mô tả** | Giao công việc theo 9 công đoạn *Systematic Review*, theo dõi checklists, trao đổi/trả bài, kéo-thả trạng thái Kanban và nhắc hạn chót tự động qua email. |
| **Pre-conditions** | Dự án đang `ACTIVE`; người giao việc là `Owner` của dự án; mọi người nhận việc đều là thành viên `ACTIVE`. |
| **Post-conditions** | Công việc cập nhật trạng thái trong `task`, tiến độ tổng của dự án được tính lại chính xác theo tỷ lệ `DONE / tổng task chưa hủy`. |
| **Luồng sự kiện chính** | 1. Chủ nhiệm tạo công việc (`POST .../tasks`), chọn `>= 1` người (`1` → `INDIVIDUAL`, `>= 2` → `GROUP`), mức ưu tiên, loại công đoạn, hạn chót và các *subtask*; hệ thống gửi email thông báo giao việc theo lô.<br>2. Thành viên chỉ nhìn thấy các công việc được giao cho mình, mở chi tiết tích hoàn thành các `subtask`, đính kèm minh chứng (`task_media`), trao đổi ở `task_comment` và kéo thẻ qua `TODO ↔ IN_PROGRESS ↔ REVIEW`.<br>3. Chủ nhiệm kiểm tra kết quả: kéo sang `DONE` (tự động hoàn tất 100% subtask và ghi log `SYSTEM`) hoặc kéo trả về `IN_PROGRESS` kèm lý do `REVISION_REQUEST`.<br>4. Chủ nhiệm bấm `Nhắc hạn Email` hoặc Worker nền mỗi `6h` gửi email cảnh báo hạn 3 cấp (`Quá hạn`, `Hạn hôm nay`, `Sắp đến hạn`). |
| **Luồng sự kiện phụ** | - **Hủy mềm & Khôi phục:** Chủ nhiệm có thể hủy mềm sang `CANCELLED` hoặc khôi phục lại về `TODO`. |
| **Ngoại lệ** | - Thành viên còn subtask chưa tích mà kéo sang `REVIEW`: chặn `400 Bad Request`.<br>- Thành viên kéo thẻ vào hoặc ra khỏi cột `DONE`, hoặc xem task của đồng đội: chặn `403 Forbidden`.<br>- Task đã `DONE`/`CANCELLED`: khóa toàn bộ thao tác sửa/thêm minh chứng/bình luận. |

#### Use Case UC06: Soạn thảo Bản thảo TipTap, Trích dẫn động & Xuất PDF / LaTeX Overleaf

| Thành phần | Nội dung chi tiết |
| :--- | :--- |
| **Tên Use case** | Soạn thảo Bản thảo TipTap, Trích dẫn động & Xuất PDF / LaTeX Overleaf |
| **Actor** | Thành viên dự án `ACTIVE` |
| **Mô tả** | Biên soạn bài báo trên giao diện tập trung, chèn trích dẫn tự đánh số, kiểm soát ghi đè đồng thời qua khóa lạc quan + `Presence Dock`, đóng gói phiên bản bất biến và xuất PDF A4 hoặc dự án LaTeX `.zip`. |
| **Pre-conditions** | Thành viên đang ở trong dự án; các thao tác lưu/sửa yêu cầu dự án `ACTIVE` và bản thảo không ở trạng thái `ARCHIVED`. |
| **Post-conditions** | Cây JSON được chuẩn hóa bảo toàn định dạng `marks`, đồng bộ bảng `version_citation`, gộp nhật ký sửa `15` phút hoặc sinh tệp xuất bản PDF/LaTeX hoàn chỉnh. |
| **Luồng sự kiện chính** | 1. Tác giả tạo bản thảo từ mẫu (`templates`) hoặc trống (`POST .../papers`), tự sinh phiên bản `v1` và mở `/projects/:projectId/manuscripts/:paperId`.<br>2. Trên thanh trên cùng hiển thị danh sách người cùng mở bài (*Floating Avatar Presence Dock*), công tắc chọn `IEEE (2 cột)` ↔ `APA 7th (1 cột)`.<br>3. Khi soạn thảo bảng số liệu, hình ảnh, công thức toán (`FormulaNode`) và chèn `CitationNode`, bộ đếm `dirtySeq` tự lưu sau `1,5s` (hoặc nhấn `Ctrl+S`) kèm mã khóa lạc quan `base_revision`.<br>4. Backend duyệt cây JSON, xác minh `strict = true` mọi `docId` phải thuộc dự án, cập nhật `version_citation` và gộp `version_edit_history`.<br>5. Tác giả bấm *Xem bản in* / *Xuất PDF* (in A4 sạch) hoặc bấm *Xuất LaTeX* xem trước `main.tex` / `references.bib` và tải gói `.zip` Overleaf. |
| **Luồng sự kiện phụ** | - **Đóng gói & Khôi phục phiên bản:** Bấm `Lưu mốc v(N+1)` để đóng băng phiên bản cũ bất biến; khi xem lại bản cũ, bấm *Khôi phục thành phiên bản mới* (`strict = false` tự lọc trích dẫn tài liệu đã bị gỡ).<br>- **Xử lý xung đột `409 Conflict`:** Nếu đồng tác giả vừa lưu bản mới hơn trong lúc ta đang sửa, modal cho phép tách sang phiên bản mới `v(N+1)` để không mất chữ. |
| **Ngoại lệ** | - Mở bản thảo ở dự án không `ACTIVE` hoặc bản thảo `ARCHIVED`, hoặc xem phiên bản cũ: khóa trình soạn thảo sang Chỉ xem (vẫn cho phép xuất PDF và xuất LaTeX). |

#### Use Case UC07: Kiểm tra Tương đồng Nội bộ (`LOCAL_HYBRID_V2`)

| Thành phần | Nội dung chi tiết |
| :--- | :--- |
| **Tên Use case** | Kiểm tra Tương đồng Nội bộ (`LOCAL_HYBRID_V2`) |
| **Actor** | Thành viên dự án `ACTIVE` |
| **Mô tả** | Đánh giá tỷ lệ trùng lặp câu chữ của phiên bản bản thảo hiện tại so với các bản thảo khác cùng dự án và tài liệu tham khảo nội bộ/hệ thống theo cơ chế bất đồng bộ. |
| **Pre-conditions** | Bản thảo đang mở có nội dung văn bản và không còn đề xuất AI bôi vàng chưa duyệt (`pendingAiCount == 0`). |
| **Post-conditions** | Tạo hoặc tái sử dụng bản ghi `paper_integrity_check`, cập nhật độ phủ tổng thể và danh sách nguồn trùng kèm trích đoạn định vị trong trình soạn thảo. |
| **Luồng sự kiện chính** | 1. Người dùng chọn phạm vi (`Trong dự án` hoặc `+ Kho học liệu hệ thống`) và bấm *Tương đồng*.<br>2. Frontend tự lưu phần thay đổi đang chờ rồi gọi `POST .../integrity-checks`.<br>3. Backend tính mã băm SHA-256 của văn bản (`content_hash`) và kho nguồn (`corpus_hash`); nếu trùng kết quả cũ hoàn tất, trả lại ngay không cần quét lại; nếu mới, tạo bản ghi `PENDING` và đẩy goroutine chạy nền (`timeout 30s`).<br>4. Engine chia từ UTF-8 giữ dấu tiếng Việt, lập `5-word shingle`, tính độ phủ toàn bài (`overall_score`), `containment`/`jaccard` từng nguồn và đối chiếu `CitationNode` gắn cờ `Đã trích dẫn`.<br>5. Frontend polling mỗi `700ms` cập nhật kết quả; người dùng bấm *Định vị trong bài* để cuộn tới đoạn văn và tô sáng tạm qua `IntegrityHighlightExtension`. |
| **Luồng sự kiện phụ** | - **Che tài liệu hạn chế:** Nếu báo cáo lịch sử chứa tài liệu sau này bị đổi sang `RESTRICTED` không cấp quyền cho người xem, Backend tự động che tên và trích đoạn nguồn đó. |
| **Ngoại lệ** | - Quá thời gian xử lý hoặc lỗi nền: cập nhật trạng thái `FAILED` kèm `error_text` rõ ràng (không hiển thị nhầm là `0%` sạch), tự thu hồi job treo `PROCESSING > 60s`. |

#### Use Case UC08: Hỏi đáp AI Hybrid RAG, Sơ đồ Mindmap AI & Xuất Phiếu Tóm tắt PDF

| Thành phần | Nội dung chi tiết |
| :--- | :--- |
| **Tên Use case** | Hỏi đáp AI Hybrid RAG, Sơ đồ Mindmap AI & Xuất Phiếu Tóm tắt PDF |
| **Actor** | Nghiên cứu sinh (`Researcher`), Qdrant Vector DB, Google Gemini API |
| **Mô tả** | Khai thác trợ lý AI 7 chế độ gắn ngữ cảnh dự án/bản thảo, chấm điểm Scorecard, gợi ý chỉnh sửa đoạn trực tiếp trên TipTap, tạo Mindmap tổng hợp tài liệu dự án và xuất Phiếu tóm tắt 6 mục PDF. |
| **Pre-conditions** | Tài khoản `Researcher` hợp lệ; cấu hình `GEMINI_API_KEY` tại Backend; Qdrant bật (nếu tắt tự lùi về MySQL fallback cho chat). |
| **Post-conditions** | Hội thoại lưu vào `chatsession`/`chat_message`; hoặc sinh dữ liệu cây JSON Mindmap (SVG + PDF A4 ngang) / Phiếu tóm tắt 6 mục (PDF A4 dọc). |
| **Luồng sự kiện chính** | 1. **Trò chuyện & Gợi ý trên bài:** Người dùng mở khung Chat hoặc bôi đen đoạn văn bấm *Gợi ý sửa đoạn* / *Đánh giá chuẩn bài báo* (`POST /api/ai/chat`, giới hạn `20/phút`).<br>2. Backend kiểm tra quyền thành viên/sở hữu session, lấy `allowedDocIDs` theo phân quyền 3 cấp, truy vấn Cosine `0.34`/`0.20` trên Qdrant và gọi Gemini với `System Instruction` Hybrid RAG Kiểu 2.<br>3. Với `MANUSCRIPT_REVIEW`, AI trả bảng Scorecard 6 tiêu chí (kèm phân tích tối đa `3` biểu đồ trong bài); với `MANUSCRIPT_SUGGEST`, Frontend hiển thị khối bôi vàng `AiSuggestionNode` để bấm `✓`/`✕` duyệt từng đoạn.<br>4. **Mindmap & Phiếu PDF:** Bấm *Sơ đồ Mindmap AI* (`POST .../references/mindmap`) để vẽ cây 3 tầng có hậu kiểm 100% `doc_id` từ MySQL; bấm *PDF Tóm tắt* (`POST /api/ai/paper-summary-brief`) để tạo phiếu 6 mục ưu tiên toàn văn PDF và xuất bản in A4 sạch. |
| **Luồng sự kiện phụ** | - Nếu thiếu dữ liệu nội bộ, câu hỏi kiến thức phổ thông được trả lời kèm blockquote dán nhãn nguồn rõ ràng.<br>- Khi vừa tạo Phiếu Tóm tắt trên trang Chi tiết bài báo, 3 thẻ tóm tắt tự đồng bộ cập nhật tức thì qua sự kiện trình duyệt. |
| **Ngoại lệ** | - Chưa có `GEMINI_API_KEY` hoặc gọi `sync-rag` khi Qdrant tắt: trả mã `503 Service Unavailable`.<br>- Cố mở hoặc xóa phiên chat AI của người khác: bị chặn `403`. |

#### Use Case UC09: Quản trị Tài khoản, Kho mẫu & Danh mục ẩn danh (`/admin`)

| Thành phần | Nội dung chi tiết |
| :--- | :--- |
| **Tên Use case** | Quản trị Tài khoản, Kho mẫu & Danh mục ẩn danh (`/admin`) |
| **Actor** | Quản trị viên (`Admin`), Máy chủ Email SMTP |
| **Mô tả** | Giám sát chỉ số tổng hợp ẩn danh, khóa/mở khóa tài khoản, cấp lại mật khẩu tự gửi SMTP và quản lý CRUD mẫu cấu trúc bài báo cùng danh mục lĩnh vực. |
| **Pre-conditions** | Tài khoản đăng nhập có vai trò `Admin` hợp lệ qua `AdminOnly` middleware. |
| **Post-conditions** | Trạng thái người dùng, mẫu hoặc danh mục được cập nhật nhất quán mà không làm mất bản thảo hay dự án đang tham chiếu. |
| **Luồng sự kiện chính** | 1. Admin truy cập `/admin`, xem thống kê tổng quan dạng số đếm `COUNT(*)` (`GET /api/admin/overview`).<br>2. Tại phân hệ Tài khoản, Admin lọc người dùng theo trạng thái/tìm kiếm, đổi `ACTIVE`/`SUSPENDED`/`DISABLED` (`PATCH .../status`) hoặc cấp lại mật khẩu tự sinh (`POST .../reset-password`) tự gửi qua SMTP.<br>3. Tại Kho mẫu và Danh mục, Admin sử dụng trình tạo đề mục trực quan để thêm/sửa/xóa `templates` và `category`. |
| **Luồng sự kiện phụ** | - Nếu chưa cấu hình SMTP hoặc gửi email lỗi, giao diện Admin hiển thị mật khẩu tạm một lần duy nhất để Admin bàn giao trực tiếp. |
| **Ngoại lệ** | - Admin tự khóa chính mình, khóa Admin hoạt động cuối cùng hoặc đặt lại mật khẩu Admin khác: bị chặn `400`/`403`.<br>- Admin cố truy cập bất kỳ endpoint `/api/projects*`, `/api/papers*`, `/api/ai*`: bị chặn tuyệt đối `403`. |

---

### 3.2.2 Sơ đồ tuần tự chi tiết

Các sơ đồ tuần tự dưới đây mô tả luồng trao đổi thông điệp thực tế giữa Giao diện React, Middleware bảo mật, tầng Service/Repository trong Go Backend và các hệ thống dữ liệu cho 8 nghiệp vụ trọng tâm.

#### 1. Đăng nhập, Khôi phục OTP SMTP & Bắt buộc Đổi mật khẩu

```mermaid
sequenceDiagram
    participant U as Trình duyệt React
    participant MW as AuthMiddleware
    participant US as UserService
    participant Mail as Mailer SMTP
    participant DB as MySQL

    U->>US: POST /api/auth/login (email, password, remember_me)
    US->>DB: Tìm user_account theo email
    US->>US: So khớp bcrypt + Kiểm tra status ACTIVE
    US-->>U: Set Cookie auth_token (HttpOnly, 24h/7d) + user (must_change_password)
    alt must_change_password = true
        U->>U: Mở ForceChangePasswordModal khóa giao diện
        U->>US: PUT /api/auth/password (cập nhật MK mới, xóa cờ = 0)
    end
    opt Quên mật khẩu qua OTP Email
        U->>US: POST /api/auth/forgot-password (email)
        US->>Mail: Gửi OTP 6 số (bcrypt, TTL 10p, cooldown 60s)
        U->>US: POST /api/auth/reset-password-otp (email, otp)
        US->>Mail: Gửi email mật khẩu tạm thành công
        US->>DB: Ghi password_hash mới & bật must_change_password = 1
    end
    U->>MW: Điều hướng /admin hoặc /dashboard + GET /api/auth/me
    MW->>DB: Xác thực HMAC & trạng thái ACTIVE theo role
    MW-->>U: ResearcherRoute hoặc AdminRoute mở đúng cổng
```

*Hình 3.4: Sơ đồ tuần tự luồng Đăng nhập, Khôi phục OTP SMTP và Bắt buộc đổi mật khẩu.*

#### 2. Mời Thành viên mềm, Bổ nhiệm Đồng chủ nhiệm & Chuyển quyền Chủ nhiệm chính

```mermaid
sequenceDiagram
    participant P as Chủ nhiệm chính (Primary Owner)
    participant O as Chủ nhiệm / Đồng chủ nhiệm
    participant PS as ProjectService
    participant DB as MySQL
    participant M as Người được mời

    O->>PS: POST /api/projects/:id/members (email)
    PS->>DB: Kiểm tra Owner, dự án ACTIVE, target ACTIVE & khác Admin
    PS->>DB: Tạo mới hoặc tái sử dụng LEFT -> INVITED (member_role = MEMBER)
    M->>PS: GET /api/projects/invitations (polling 15s / focus)
    M->>PS: POST /api/projects/:id/invitation/accept
    PS->>DB: Cập nhật INVITED -> ACTIVE, leave_at = NULL
    P->>PS: PATCH /api/projects/:id/members/:userId/role (OWNER | MEMBER)
    PS->>DB: Kiểm tra Primary Owner & dự án ACTIVE -> Cập nhật member_role
    opt Chuyển quyền Chủ nhiệm chính
        P->>PS: PUT /api/projects/:id (new_owner_id)
        PS->>DB: Transaction đổi project.owner_id & hạ chủ cũ về MEMBER
    end
```

*Hình 3.5: Sơ đồ tuần tự luồng Mời thành viên mềm, Bổ nhiệm Đồng chủ nhiệm và Chuyển Chủ nhiệm chính.*

#### 3. Tìm kiếm Học thuật Song song (`AND/OR/NOT`) & Khử trùng Nguồn

```mermaid
sequenceDiagram
    participant U as Nghiên cứu sinh
    participant RS as RSDocumentService
    participant DB as MySQL
    participant OA as OpenAlex API

    U->>RS: GET /api/research (scope, rules JSON, refine filters)
    par Truy vấn song song 2 nguồn
        RS->>DB: FindByKey (cây điều kiện AND/OR/NOT tham số ?)
        RS->>OA: FetchFromOpenAlex (khi scope = all, timeout 15s)
    end
    RS->>RS: RebuildAbstract + SanitizePDFURL + Khử trùng DOI/Title
    RS-->>U: Trả Results + SearchFacets + ExternalWarning (nếu OpenAlex lỗi)
```

*Hình 3.6: Sơ đồ tuần tự luồng Tìm kiếm song song MySQL và OpenAlex API.*

#### 4. Lưu / Kéo-thả PDF Phân quyền 3 cấp & Hàng đợi Lập chỉ mục RAG

```mermaid
sequenceDiagram
    participant U as Thành viên ACTIVE
    participant RS as RSDocumentService
    participant Disk as Storage PDFs
    participant DB as MySQL
    participant Q as Worker Nền (Sem=2)
    participant QD as Qdrant + Gemini

    U->>RS: POST /api/projects/:id/references/upload-pdf (files[], visibility_scope, allowed_user_ids)
    RS->>DB: Kiểm tra Thành viên ACTIVE & Project ACTIVE
    RS->>Disk: Kiểm tra %PDF- & Lưu <sha256>.pdf (<= 15MB/tệp)
    RS->>DB: Lưu research_document (3 cấp ACL) + reference_document
    RS-->>U: Trả 201 Created ngay (không chờ nhúng vector)
    RS--)Q: EnqueueDocumentIndex(docID)
    Q->>QD: Bóc text PDF (hoặc Gemini OCR <= 8MB) -> Chunk -> Embed 768 dims -> Upsert Qdrant
    Q->>DB: Cập nhật processing_status & full_text
```

*Hình 3.7: Sơ đồ tuần tự luồng Tải lên PDF 3 cấp và Hàng đợi lập chỉ mục Vector RAG.*

#### 5. Giao việc, Kéo-thả Kanban 4 cột & Nhắc hạn Email SMTP

```mermaid
sequenceDiagram
    participant O as Chủ nhiệm (Owner)
    participant M as Thành viên (Assignee)
    participant TS as TaskService
    participant DB as MySQL
    participant Mail as Mailer SMTP

    O->>TS: POST /api/projects/:id/tasks (assignees >= 1, subtasks, due_date)
    TS->>DB: Tạo task (INDIVIDUAL/GROUP) + task_member + task_subtask
    TS--)Mail: SendBatchEmails thông báo giao việc
    M->>TS: PATCH .../subtasks/:subtaskId/toggle (hoàn thành 100%)
    M->>TS: PUT .../status (TODO -> IN_PROGRESS -> REVIEW)
    TS->>DB: Kiểm tra xong 100% subtask -> Cập nhật + Ghi SYSTEM log
    O->>TS: PUT .../status (REVIEW -> DONE hoặc trả về IN_PROGRESS + revision_note)
    TS->>DB: Tự hoàn tất 100% subtask (nếu DONE) & Cập nhật task_comment
    opt Nhắc hạn thủ công hoặc Worker 6h
        TS->>DB: Lọc task chưa xong sắp/quá hạn tại dự án ACTIVE
        TS->>Mail: SendBatchEmails cảnh báo 3 cấp
    end
```

*Hình 3.8: Sơ đồ tuần tự luồng Giao việc Kanban 4 cột và Nhắc hạn Email SMTP.*

#### 6. Soạn thảo Bản thảo TipTap, Khóa lạc quan `409`, Trích dẫn & Xuất PDF/LaTeX

```mermaid
sequenceDiagram
    participant U as Thành viên ACTIVE
    participant ED as TipTap Editor (React)
    participant PS as PaperService
    participant DB as MySQL
    participant EX as LaTeX Exporter

    U->>PS: POST /api/projects/:id/papers (template_id hoặc tự do)
    PS->>DB: Tạo paper + version v1
    U->>ED: Gửi Presence (online) + Soạn thảo + Chèn CitationNode (docId)
    U->>PS: PUT .../versions/:v1 (Auto-save 1.5s / Ctrl+S kèm base_revision)
    alt base_revision khớp DB
        PS->>DB: Tháo node tạm -> Parse Marks -> Strict check docId -> Lưu + Gộp history 15p
        PS-->>ED: Trả về revision_token mới
    else base_revision lỗi thời (đồng đội vừa lưu)
        PS-->>ED: Trả 409 Conflict -> Mở Modal Tách mốc v(N+1) hoặc Tải lại
    end
    opt Xuất LaTeX Overleaf (.zip)
        U->>EX: GET .../export-latex (format, layout)
        EX->>EX: Biên dịch TipTap AST -> main.tex + references.bib + Tải ảnh chống SSRF
        EX-->>U: Trả tệp .zip Overleaf hoàn chỉnh
    end
```

*Hình 3.9: Sơ đồ tuần tự Soạn thảo TipTap, Khóa lạc quan, Đồng bộ trích dẫn và Xuất LaTeX.*

#### 7. Kiểm tra Tương đồng Nội bộ Bất đồng bộ (`LOCAL_HYBRID_V2`)

```mermaid
sequenceDiagram
    participant U as Thành viên ACTIVE
    participant ED as ManuscriptEditorPage
    participant PS as PaperService
    participant DB as MySQL
    participant BG as Worker Integrity (30s)

    U->>ED: Chọn phạm vi (PROJECT | PROJECT_AND_SYSTEM) & bấm Tương đồng
    ED->>PS: Lưu phần thay đổi đang chờ (nếu dirty) -> POST .../integrity-checks
    PS->>DB: Tính content_hash & corpus_hash -> Kiểm tra cache hoàn tất
    alt Chưa có kết quả trùng khớp
        PS->>DB: Tạo bản ghi paper_integrity_check (PENDING)
        PS-->>ED: Trả trạng thái PENDING
        PS--)BG: Khởi chạy goroutine (PROCESSING)
        BG->>DB: Nạp ứng viên (tối đa 100 paper nội bộ + 200 ref ACL + 300 public)
        BG->>BG: Chia từ UTF-8 -> 5-word shingle -> Overall & Source Containment + Excerpts
        BG->>DB: Lưu COMPLETED + result_json (hoặc FAILED nếu lỗi)
        loop Polling 700ms
            ED->>PS: GET .../integrity-checks/:checkId
            PS-->>ED: Trả kết quả COMPLETED -> Bấm Định vị tô sáng bằng Decoration.inline
        end
    end
```

*Hình 3.10: Sơ đồ tuần tự Kiểm tra tương đồng nội bộ bất đồng bộ `LOCAL_HYBRID_V2`.*

#### 8. Trợ lý AI Hybrid RAG, Gợi ý Sửa đoạn, Mindmap & Phiếu Tóm tắt PDF

```mermaid
sequenceDiagram
    participant U as Nghiên cứu sinh
    participant AS as AIService
    participant DB as MySQL
    participant QD as Qdrant Vector DB
    participant GM as Google Gemini API

    U->>AS: POST /api/ai/chat (session_id, project_id, paper_id, mode, message)
    AS->>DB: Kiểm tra sở hữu session + Thành viên dự án ACTIVE + GetAuthorizedManuscriptContext
    AS->>DB: Lấy allowedDocIDs (lọc 3 cấp visibility_scope) & Task theo RBAC
    AS->>QD: SearchByDocumentIDs (Pre-filter cứng allowedDocIDs, fallback MySQL nếu tắt)
    AS->>GM: System Prompt Hybrid Kiểu 2 + Ngữ cảnh (+ tối đa 3 ảnh biểu đồ nếu REVIEW)
    GM-->>AS: Phản hồi (Model chính -> Fallback model phụ)
    opt mode == MANUSCRIPT_SUGGEST
        AS->>AS: Tách openresearch-edits JSON vào metadata.suggestions
    end
    AS->>DB: Lưu chat_message (USER & ASSISTANT)
    AS-->>U: Hiển thị Markdown + Thẻ nguồn [TL#id] (+ Khối bôi vàng ✓/✕ trên TipTap)
```

*Hình 3.11: Sơ đồ tuần tự Trợ lý AI Hybrid RAG Kiểu 2 và Gợi ý sửa đoạn trực tiếp.*

---

### 3.2.3 Sơ đồ hoạt động và Vòng đời Trạng thái

Hình 3.12 và Hình 3.13 minh họa chuyển đổi trạng thái hợp lệ được khóa chặt bằng ràng buộc `CHECK` của MySQL và quy tắc tầng Service đối với 4 thực thể trọng tâm (`project`, `project_member`, `task`, `paper`).

```mermaid
stateDiagram-v2
    state "Vòng đời Dự án (project.status)" as P {
        state "ACTIVE" as P_ACTIVE
        state "ON_HOLD" as P_ON_HOLD
        state "COMPLETED" as P_COMPLETED
        state "ARCHIVED" as P_ARCHIVED
        [*] --> P_ACTIVE: Tạo dự án mới
        P_ACTIVE --> P_ON_HOLD: Chủ nhiệm chính tạm dừng
        P_ON_HOLD --> P_ACTIVE: Chủ nhiệm chính mở lại
        P_ACTIVE --> P_COMPLETED: Chủ nhiệm chính kết thúc
        P_COMPLETED --> P_ACTIVE: Chủ nhiệm chính mở lại
        P_ACTIVE --> P_ARCHIVED: Chủ nhiệm chính đóng & ẩn
        P_ON_HOLD --> P_ARCHIVED: Chủ nhiệm chính đóng & ẩn
        P_COMPLETED --> P_ARCHIVED: Chủ nhiệm chính đóng & ẩn
        P_ARCHIVED --> P_ACTIVE: Chủ nhiệm chính khôi phục
    }

    state "Vòng đời Thành viên (project_member.status)" as PM {
        state "INVITED" as PM_INVITED
        state "ACTIVE" as PM_ACTIVE
        state "LEFT" as PM_LEFT
        [*] --> PM_INVITED: Chủ nhiệm gửi lời mời
        PM_INVITED --> PM_ACTIVE: Chấp nhận lời mời
        PM_INVITED --> PM_LEFT: Từ chối hoặc Thu hồi
        PM_ACTIVE --> PM_LEFT: Tự rời hoặc Bị xóa
        PM_LEFT --> PM_INVITED: Được mời lại (reset MEMBER)
    }
```

*Hình 3.12: Sơ đồ chuyển đổi trạng thái Dự án và Thành viên.*

```mermaid
stateDiagram-v2
    state "Vòng đời Công việc Kanban (task.status)" as T {
        state "TODO" as T_TODO
        state "IN_PROGRESS" as T_IN_PROGRESS
        state "REVIEW" as T_REVIEW
        state "DONE" as T_DONE
        state "CANCELLED" as T_CANCELLED
        [*] --> T_TODO: Chủ nhiệm tạo việc
        T_TODO --> T_IN_PROGRESS: Chủ nhiệm hoặc Assignee kéo
        T_IN_PROGRESS --> T_TODO: Chủ nhiệm hoặc Assignee kéo
        T_IN_PROGRESS --> T_REVIEW: Assignee (đủ 100% Subtask) hoặc Chủ nhiệm
        T_REVIEW --> T_IN_PROGRESS: Chủ nhiệm trả bài (REVISION_REQUEST) hoặc Assignee rút về
        T_TODO --> T_DONE: Duy nhất Chủ nhiệm
        T_IN_PROGRESS --> T_DONE: Duy nhất Chủ nhiệm
        T_REVIEW --> T_DONE: Duy nhất Chủ nhiệm (tự xong 100% Subtask)
        T_DONE --> T_IN_PROGRESS: Duy nhất Chủ nhiệm mở lại
        T_TODO --> T_CANCELLED: Duy nhất Chủ nhiệm hủy mềm
        T_CANCELLED --> T_TODO: Duy nhất Chủ nhiệm khôi phục
    }

    state "Vòng đời Bản thảo (paper.status)" as PP {
        state "DRAFT" as PP_DRAFT
        state "IN_PROGRESS" as PP_IN_PROGRESS
        state "REVIEW" as PP_REVIEW
        state "COMPLETED" as PP_COMPLETED
        state "ARCHIVED" as PP_ARCHIVED
        [*] --> PP_DRAFT: Khởi tạo bản thảo (sinh v1)
        PP_DRAFT --> PP_IN_PROGRESS: Chuyển trạng thái đang viết
        PP_IN_PROGRESS --> PP_REVIEW: Chuyển chờ duyệt nội bộ
        PP_REVIEW --> PP_COMPLETED: Hoàn tất bản thảo
        PP_DRAFT --> PP_ARCHIVED: Chủ nhiệm hoặc Người tạo đóng & ẩn
        PP_ARCHIVED --> PP_DRAFT: Chủ nhiệm hoặc Người tạo khôi phục
    }
```

*Hình 3.13: Sơ đồ chuyển đổi trạng thái Công việc Kanban và Bản thảo.*

Quy trình hoạt động bóc tách văn bản PDF đa tầng phục vụ lập chỉ mục Qdrant Vector DB được minh họa chi tiết qua sơ đồ hoạt động tại Hình 3.14:

```mermaid
flowchart TD
    START(["Nhận DocID từ hàng đợi EnqueueDocumentIndex"]) --> LOCK["Kiểm tra inFlightDocs & xin slot workerSem (tối đa 2)"]
    LOCK --> SRC{"Xác định nguồn PDF?"}
    SRC -->|"PDF tải lên nội bộ"| DISK["Đọc tệp backend/storage/pdfs/[sha256].pdf"]
    SRC -->|"Open Access URL"| NET["Kiểm tra DNS chống SSRF (<= 5 Redirect, Timeout 30s)"]
    NET -->|"Kiểm tra %PDF- hợp lệ"| PARSE
    NET -->|"Lỗi / Không hợp lệ"| FB_ABS
    DISK --> PARSE["Bóc văn bản bằng github.com/ledongthuc/pdf (<= 80 trang)"]
    PARSE --> LEN{"Độ dài >= 250 runes?"}
    LEN -->|"Có (PDF Vector)"| SAVE_FT["Lưu full_text (tối đa 150.000 runes) -> FULL_TEXT"]
    LEN -->|"Không (PDF Scan) & <= 8MB"| OCR["Gọi Gemini Multimodal OCR đọc nội dung"]
    LEN -->|"Không & > 8MB"| FB_ABS["Fallback về Metadata + Abstract -> ABSTRACT_ONLY"]
    OCR -->|"Thành công >= 250 runes"| SAVE_FT
    OCR -->|"Thất bại"| FB_ABS
    SAVE_FT --> CHUNK["Sliding Window Chunking (~1.000 runes, gối đầu 180 runes)"]
    FB_ABS --> CHUNK0["Tạo Chunk #0 (Metadata + Abstract)"]
    CHUNK --> EMBED["Batch Embed 768 chiều (gemini-embedding-001)"]
    CHUNK0 --> EMBED
    EMBED --> QDRANT["Upsert Qdrant (point_id = docID*100000 + index)"]
    QDRANT --> DONE(["Cập nhật processing_status = COMPLETED & Giải phóng workerSem"])
```

*Hình 3.14: Sơ đồ hoạt động bóc tách PDF đa tầng (Vector thuần + Gemini OCR) và lập chỉ mục Qdrant.*

---

## 3.3 THIẾT KẾ GIAO DIỆN

Toàn bộ giao diện người dùng được xây dựng bằng **React JSX** kết hợp **CSS thuần** phân tách theo từng trang và thành phần, đảm bảo bố cục nhất quán với biến `box-sizing: border-box` chống tràn ngang, hỗ trợ responsive cho cả màn hình laptop (`<= 1420px`) lẫn màn hình nhỏ (`<= 960px`), đồng thời tách biệt hoàn toàn không gian làm việc của **Nghiên cứu sinh (`/dashboard`, `/projects`, `/search`, ...)** khỏi **Cổng Quản trị (`/admin`)**.

### 3.3.1 Giao diện Nghiên cứu sinh (`Researcher`)

#### 1. Giao diện Đăng nhập, Đăng ký, Quên mật khẩu OTP & Bắt buộc Đổi mật khẩu
- **Thành phần chính:** `LoginPage.jsx`, `ForceChangePasswordModal.jsx`.
- **Thiết kế:** Giao diện chia bố cục đăng nhập/đăng ký trực quan với thanh đo độ mạnh mật khẩu 3 cấp, tùy chọn *Ghi nhớ đăng nhập* (`7 ngày`), modal **Quên mật khẩu 2 bước** (gửi email nhập OTP 6 số và nhận mật khẩu tạm qua SMTP), cùng hộp thoại `ForceChangePasswordModal` tự động khóa toàn màn hình khi tài khoản mang cờ `must_change_password = true` cho tới khi đặt mật khẩu mới.

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.15]:** *Giao diện đăng nhập `/login` và hộp thoại Quên mật khẩu 2 bước qua OTP Email SMTP / Đổi mật khẩu bắt buộc (`ForceChangePasswordModal`).*

#### 2. Giao diện Bảng điều khiển Tổng quan (`DashboardPage.jsx`)
- **Thành phần chính:** `DashboardPage.jsx`, `Sidebar.jsx`, `UserProfileModal.jsx`.
- **Thiết kế:** Hiển thị 4 thẻ chỉ số KPI tổng quan, danh sách lời mời tham gia dự án tự đồng bộ nền, lưới dự án gần đây, danh sách 3 tài liệu mới kèm tác giả đã chuẩn hóa, bảng công việc cá nhân hiển thị cột **Mức độ ưu tiên** và **Cảnh báo hạn chót 3 cấp**, nút mở nhanh *Cố vấn AI (Deadline & Tài liệu)* và chân Sidebar nhấp mở hồ sơ cá nhân (`UserProfileModal`).

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.16]:** *Giao diện trang Tổng quan (`DashboardPage`) hiển thị thẻ KPI, hộp lời mời chờ phản hồi, dự án gần đây và bảng công việc kèm cảnh báo hạn 3 cấp.*

#### 3. Giao diện Danh sách Dự án & Khởi tạo / Chỉnh sửa Dự án
- **Thành phần chính:** `ProjectListPage.jsx`, `ProjectModal.jsx`, `EditProjectModal.jsx`, `CategorySelectorField.jsx`.
- **Thiết kế:** Tổ chức bộ lọc theo trạng thái (`Tất cả`, `Đang chạy`, `Tạm dừng`, `Hoàn thành`, `Đã ẩn`), tìm kiếm theo tên/mã dự án (`PRJ-xxx`), lọc theo lĩnh vực, thanh phân trang và hộp thoại tạo/sửa dự án cho phép chọn danh mục có sẵn hoặc nhập danh mục mới ngay tại chỗ (`CategorySelectorField`); khóa tùy chọn đổi trạng thái và chuyển Chủ nhiệm chính đối với Đồng chủ nhiệm.

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.17]:** *Giao diện Danh sách Dự án nghiên cứu (`/projects`) với các thẻ trạng thái, thanh lọc và hộp thoại Tạo dự án mới.*

#### 4. Giao diện Chi tiết Dự án — Tài liệu Tham khảo, Kéo-thả PDF & Phân quyền 3 cấp
- **Thành phần chính:** `ProjectDetailPage.jsx`, `DocumentVisibilityModal.jsx`.
- **Thiết kế:** Phần đầu trang (*Hero Card*) hiển thị mã dự án, trạng thái, **Số lượng thành viên** và **Tiến độ dự án (%)**; các nút quản lý (*Thành viên*, *Chỉnh sửa*, *Tải PDF tham khảo*, *Đóng & Ẩn* dành riêng cho Chủ nhiệm chính). Bên dưới tab *Tài liệu tham khảo* hỗ trợ kéo-thả nhiều tệp PDF từ máy (`<= 15 MB/tệp`) kèm chọn phạm vi hiển thị **3 cấp (`Nội bộ dự án`, `Giới hạn người xem`, `Công khai`)**, thanh tìm lọc cục bộ, huy hiệu trạng thái **`RAG: Toàn văn PDF`** / **`RAG: Chỉ Abstract`**, nút *Đồng bộ AI / RAG*, *Phân quyền*, *PDF Tóm tắt*, *Xuất BibTeX*, sao chép nhanh IEEE/APA và nút mở **Sơ đồ Mindmap AI**.

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.18]:** *Giao diện Chi tiết Dự án tại tab Tài liệu tham khảo và hộp thoại kéo-thả tải lên nhiều PDF kèm bộ chọn Phân quyền 3 cấp (`DocumentVisibilityModal`).*

#### 5. Giao diện Sơ đồ Mindmap AI & Phiếu Tóm tắt Học thuật PDF
- **Thành phần chính:** `ProjectReferenceMindmapModal.jsx`, `PaperSummaryPdfModal.jsx`.
- **Thiết kế:**
  - *Sơ đồ Mindmap AI:* Vẽ cây tri thức 3 tầng bằng SVG thuần với các đường cong *Cubic Bezier*, hỗ trợ phóng to/thu nhỏ, kéo di chuyển (*Pan*), thu gọn/mở rộng từng nhánh, bảng *Inspector* bên cạnh đọc tóm tắt từng nút tài liệu và nút xuất ảnh `.svg` hoặc xuất PDF khổ **A4 ngang** thông qua *React Portal*.
  - *Phiếu Tóm tắt Học thuật PDF:* Hiển thị phiếu tóm tắt chuẩn 6 mục (*Thông điệp chính, Vấn đề nghiên cứu, Phương pháp, Kết quả nổi bật, Hạn chế, Giá trị ứng dụng*) kèm trích dẫn IEEE/APA, sao chép Markdown và xuất PDF khổ **A4 dọc** sạch lề để lưu đọc ngoại tuyến.

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.19]:** *Giao diện Sơ đồ Mindmap AI tổng hợp kho tài liệu tham khảo của dự án ở chế độ tương tác SVG.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.20]:** *Giao diện xem trước Phiếu Tóm tắt Học thuật 6 mục (`PaperSummaryPdfModal`) sẵn sàng xuất file PDF A4.*

#### 6. Giao diện Quản lý Thành viên Đa Chủ nhiệm Phân tầng
- **Thành phần chính:** `ProjectMemberModal.jsx`, `src/utils/memberColors.js`.
- **Thiết kế:** Hiển thị danh sách thành viên `ACTIVE` gắn **màu định danh nhất quán** (10 màu tuyển chọn cố định + thuật toán Góc Vàng HSL từ thành viên thứ 11) và phân biệt trùng tên theo tiền tố email, kèm huy hiệu 3 cấp (**Chủ nhiệm chính**, **Đồng chủ nhiệm**, **Thành viên**); cho phép Chủ nhiệm chính bấm nút *Bổ nhiệm Đồng CN* / *Hạ về Thành viên*, và Chủ nhiệm quản lý khu vực *Lời mời đang chờ phản hồi* với nút *Thu hồi*.

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.21]:** *Hộp thoại Quản lý Thành viên Dự án (`ProjectMemberModal`) hiển thị phân cấp 3 vai trò, màu định danh và danh sách lời mời đang chờ.*

#### 7. Giao diện Bảng Kanban 4 cột & Quản lý Công việc Systematic Review
- **Thành phần chính:** `ProjectTaskKanban.jsx`, `ProjectTaskModal.jsx`.
- **Thiết kế:** Trên cùng là thanh tải công việc theo màu từng thành viên, bộ lọc theo công đoạn *Systematic Review*, mức độ ưu tiên, nút bật nhanh *Quá hạn toàn dự án* và nút *Nhắc hạn Email* cho Chủ nhiệm. Bảng Kanban gồm 4 cột kéo-thả trực tiếp (`Chờ làm` | `Đang thực hiện` | `Chờ duyệt` | `Hoàn thành`); nhấp vào tiêu đề thẻ để mở `ProjectTaskModal` xem công việc nhỏ (*subtasks*), minh chứng (*task_media*) và luồng thảo luận/trả bài (*task_comment*).

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.22]:** *Giao diện Bảng Kanban 4 cột (`ProjectTaskKanban`) và hộp thoại chi tiết công việc (`ProjectTaskModal`) hiển thị Subtasks, Minh chứng và Bình luận.*

#### 8. Giao diện Trung tâm Tìm kiếm Học thuật & Trang Chi tiết Bài báo
- **Thành phần chính:** `PaperSearchPage.jsx`, `AddPaperToProjectModal.jsx`, `PaperDetailPage.jsx`.
- **Thiết kế:**
  - *Trang Tìm kiếm (`/search`):* 3 thẻ phạm vi nguồn (*Tra cứu Toàn cầu OpenAlex + Hệ thống*, *Kho Hệ thống*, *Tài liệu Dự án*), bộ dựng truy vấn logic lên tới 6 dòng toán tử `AND / OR / NOT` kèm thanh **Live Boolean Formula Preview**, bố cục 2 cột với **khung lọc tinh chỉnh `Refine Results` đặt ở BÊN PHẢI**, thanh chọn hàng loạt nổi `.paper-bulk-bar` lưu nhiều bài vào nhiều dự án qua Modal Checklist 2 chiều (`AddPaperToProjectModal`), và biểu ngữ *Context Banner* khi mở Hồ sơ Tác giả/Tạp chí độc lập.
  - *Trang Chi tiết Bài báo (`/papers/:id`):* Hiển thị đầy đủ metadata xuất bản 8 trường, hộp trích dẫn sao chép nhanh 3 chuẩn (IEEE, APA 7th, BibTeX), nút *PDF* (chỉ hiện khi đạt chuẩn `hasValidPdfUrl`), khối CTA tóm tắt AI 3 thẻ đồng bộ với `PaperSummaryPdfModal` và màn hình khóa `403` khi thiếu quyền tài liệu `RESTRICTED`.

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.23]:** *Giao diện Trung tâm Tìm kiếm Học thuật (`/search`) với Query Builder toán tử logic `AND/OR/NOT`, thanh chọn hàng loạt và cột lọc Refine Results bên phải.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.24]:** *Giao diện Trang Chi tiết Bài báo (`PaperDetailPage`) với hộp trích dẫn IEEE/APA 7th/BibTeX và khối Tóm tắt AI.*

#### 9. Giao diện Trình soạn thảo Bản thảo TipTap, Presence Dock, Kiểm tra Tương đồng & Xuất PDF / LaTeX
- **Thành phần chính:** `ManuscriptEditorPage.jsx`, `EditorToolbar.jsx`, `ManuscriptBibliography.jsx`, `CitationModal.jsx`, `AiSuggestionNode.jsx`, `FormulaNode.jsx`, `CitationNode.jsx`.
- **Thiết kế:**
  - *Không gian Tập trung 3 cột:* Thanh trên cùng gọn gàng chứa nút quay về dự án, chọn phiên bản (`v1`, `v2`...), chỉ báo lưu nháp `Ctrl+S` (không có nút `Lưu` rời thừa), công tắc `IEEE` ↔ `APA 7th`, `1 cột` ↔ `2 cột`, `Lưu mốc v(N+1)`, `Tương đồng`, `Xem bản in`, `Xuất LaTeX` và `Xuất PDF`. Bao quanh trang giấy A4 giữa là **Floating Avatar Presence Dock** hiển thị các đồng tác giả đang mở bài (gắn màu định danh, vai trò, phiên bản đang mở và nút đổi góc neo).
  - *Cột phải & Các công cụ học thuật:* Tab **Tài liệu** (chỉ liệt kê tài liệu hợp lệ theo quyền 3 cấp), tab **Phiên bản** (lịch sử sửa gộp 15 phút & khôi phục bản cũ), tab **Tương đồng** (tỷ lệ độ phủ, lọc nguồn, nút *Định vị trong bài* tô sáng đoạn trùng bằng `Decoration.inline`); đồng thời tích hợp khối **Gợi ý sửa đoạn** bôi vàng có nút duyệt `✓`/`✕` ngay trên trang giấy và Modal xem trước `main.tex` / `references.bib` trước khi tải gói `.zip` Overleaf.

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.25]:** *Giao diện Trình soạn thảo Bản thảo TipTap (`ManuscriptEditorPage`) chế độ 2 cột IEEE kèm Mục lục trái, Presence Dock, Công thức toán học, Bảng số liệu và Danh mục trích dẫn tự động.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.26]:** *Giao diện Tab Kiểm tra Tương đồng Nội bộ (`LOCAL_HYBRID_V2`) đang định vị tô sáng đoạn văn trùng trên bản thảo và thẻ Gợi ý sửa đoạn bôi vàng `✓`/`✕` của AI.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.27]:** *Giao diện Chế độ Xem bản in A4 sạch lề chuẩn bị Xuất PDF và Modal Xem trước mã nguồn `main.tex` / `references.bib` trước khi tải gói LaTeX Overleaf (`.zip`).*

#### 10. Giao diện Trợ lý AI Nghiên cứu (`AIResearchAssistant.jsx`)
- **Thiết kế:** Nút mở nhanh cố định ở góc dưới bên phải dẫn vào ngăn kéo hội thoại phân tách phiên chat theo ngữ cảnh (*Tổng quan* vs *Từng dự án*), thanh chọn nhanh 6 chế độ chuyên biệt (`Đánh giá bài báo`, `Gợi ý sửa bài`, `Hỏi đáp dự án`, `Phản biện`, `Cố vấn Deadline`, `Tự động`), hiển thị bảng Scorecard 6 tiêu chí an toàn XSS bằng thẻ `<table>` React thuần và các thẻ trích nguồn `[TL#id]` nhấp chuyển thẳng tới chi tiết bài báo.

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.28]:** *Giao diện Trợ lý AI Nghiên cứu (`AIResearchAssistant`) đang trả về bảng Scorecard đánh giá bản thảo và thẻ nguồn tài liệu `[TL#id]`.*

---

### 3.3.2 Giao diện Quản trị viên (`Admin`)

- **Thành phần chính:** `AdminLayout.jsx`, `AdminPortalPage.jsx`, `ForceChangePasswordModal.jsx`.
- **Thiết kế:** Cổng quản trị sử dụng thanh điều hướng riêng biệt trên tông giao diện chuyên trách cho `/admin` gồm 4 phân hệ rõ ràng:
  1. **Tổng quan hệ thống (`/admin`):** Thẻ thống kê số lượng ẩn danh (Tài khoản, Dự án, Tài liệu, Bản thảo, Mẫu bài báo, Danh mục lĩnh vực) đi kèm biểu ngữ cam kết bảo vệ quyền riêng tư dữ liệu NCKH.
  2. **Quản lý Tài khoản (`/admin/users`):** Tìm kiếm, lọc theo vai trò/trạng thái, hiển thị tình trạng kết nối `SMTP Email`, huy hiệu `Chờ đổi MK`, thao tác khóa/mở khóa (`ACTIVE`/`SUSPENDED`/`DISABLED`) và cấp lại mật khẩu tự sinh gửi email tự động.
  3. **Quản lý Kho mẫu bài báo (`/admin/templates`):** Trình biên tập đề mục trực quan giúp Admin cấu hình `layout` (`1 cột`/`2 cột`), chuẩn trích dẫn (`IEEE`/`APA`) và danh sách mục bài báo mà không phải viết JSON thủ công.
  4. **Quản lý Danh mục lĩnh vực (`/admin/categories`):** Thêm, sửa, xóa an toàn lĩnh vực nghiên cứu và thống kê số lượng dự án đang dùng.

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.29]:** *Giao diện Cổng Quản trị Hệ thống (`/admin` và `/admin/users`) hiển thị số liệu tổng quan ẩn danh, trạng thái SMTP và quản lý tài khoản.*

> **[CẦN CHÈN HÌNH ẢNH - Hình 3.30]:** *Giao diện Quản lý Kho mẫu cấu trúc bài báo (`/admin/templates`) và Danh mục lĩnh vực (`/admin/categories`) trên Cổng Admin.*
