# Kế hoạch Sửa lỗi Tìm kiếm OpenAlex, Mở Hồ sơ Tác giả/Tạp chí (Phương án B) & Đồng bộ Thuộc tính FE/BE

> **Trạng thái:** `[x] ĐÃ HOÀN THÀNH` & đã kiểm chứng (`go build ./...`, `go test ./...`, Live OpenAlex + MySQL E2E, `npm run build`).
> **Cập nhật ngày:** `2026-12-01`

**Mục tiêu:** Khắc phục triệt để các lỗi sai tên trường OpenAlex API (`HTTP 400`), lỗi ngược thứ tự tham số & sai tên thuộc tính khi Lưu bài báo vào Dự án, triển khai **Phương án B** (bấm tên tác giả/tạp chí trên thẻ bài báo sẽ mở hồ sơ độc lập bằng cách xóa các điều kiện Query Builder cũ), và vá toàn bộ các điểm lệch thuộc tính ở Backend và Frontend thuộc luồng tìm kiếm & các phân hệ mở rộng (Dashboard, Dự án, Tài liệu tham khảo).

**Kiến trúc & Ràng buộc Cố định:**
- **Backend:** Go + Gin + GORM + MySQL 8.4 (`models/` -> `repo/` -> `services/` -> `controllers/` -> `routes/router.go`).
- **Frontend:** React 19 JSX thuần + Context Features (`src/context/features/`) + CSS thuần (không TypeScript, không Tailwind CSS, không cài package mới).
- **Quy chuẩn Comment & Kiểm thử:** Mọi hàm/cơ chế mới viết comment Tiếng Việt chuẩn `[CƠ CHẾ]`; chạy build/test thật sau khi sửa xong và xóa sạch mọi file test tạm thời trước khi kết thúc.

## Các Rủi ro & Edge Case Cần Bao phủ (Review Focus)
1. **Tên tác giả có dấu tiếng Việt, nhiều khoảng trắng hoặc trùng với tên phòng lab trong `affiliation`:** Hàm hậu kiểm Go phải chỉ đối chiếu tên tác giả (không khớp nhầm sang tên tổ chức) và chuẩn hóa khoảng trắng.
2. **Tên Tạp chí/Hội nghị không có mã Source ID trên OpenAlex `/sources`:** Nếu `/sources?search=...` không trả về ID (`S...`), Backend không được phát sinh lỗi `400`, mà fallback sang từ khóa `search=` kết hợp hậu kiểm `matchesRefineFilters` theo `doc.Venue`.
3. **OpenAlex trả lỗi HTTP 4xx/5xx hoặc timeout khi đang ở Tab `all`:** Không nuốt lỗi im lặng; vẫn giữ kết quả nội bộ từ MySQL nhưng trả về `external_warning` để UI hiển thị cảnh báo rõ ràng cho người dùng.
4. **Bài báo OpenAlex lần đầu được bấm `+ Lưu` trong `AddPaperToProjectModal`:** Phải truyền đúng chữ ký `addPaperToProject(paperForProject, projectId)`, cập nhật đúng `referencesCount` (`+1`/`-1`), và phát sự kiện `openresearch:reference-updated` kèm `docId`.
5. **Tài liệu trên Dashboard có `publication_year = 0` hoặc `citation_count > 0`:** Không hiển thị `(0)` cạnh tên tác giả và không làm mất `citation_count` / `oa_status` khi mở chi tiết bài báo.

---

### Task 1: Sửa truy vấn OpenAlex (`raw_author_name.search`, `/sources` -> `primary_location.source.id`), nhánh `OR`, `YearTo` MySQL & Cảnh báo lỗi

**Files:**
- Modify: `backend/models/rsdocument/response.go` (`SearchDocumentsResponse`)
- Modify: `backend/repo/rsdocument/repo.go` (`FetchFromOpenAlex`, thêm `resolveOpenAlexSourceIDs`, sửa `FindByKey`)
- Modify: `backend/services/rsdocument/service.go` (`extractAuthorNamesOnly`, `matchRule`, `matchesRefineFilters`, `SearchDocuments`)

**Chi tiết sửa đổi:**
- [ ] **Step 1: Bổ sung trường cảnh báo nguồn ngoài trong `SearchDocumentsResponse`**
  - Thêm `ExternalWarning string \`json:"external_warning,omitempty"\`` vào `SearchDocumentsResponse` trong `backend/models/rsdocument/response.go`.
- [ ] **Step 2: Sửa cú pháp lọc Tác giả & Tạp chí/Hội nghị trên OpenAlex trong `backend/repo/rsdocument/repo.go`**
  - Đổi `"authorships.author.display_name.search:"` → **`"raw_author_name.search:"`** tại dòng `165` (`field == "author"`) và dòng `202` (`filter.AuthorName`).
  - Viết helper `resolveOpenAlexSourceIDs(ctx context.Context, venueName string) ([]string, error)` gọi `GET https://api.openalex.org/sources?search=<venue>&per-page=5&select=id` (kèm `mailto` nếu có, rút gọn `https://openalex.org/S...` thành `S...`).
  - Thay `"primary_location.source.display_name.search:"` tại dòng `167` và dòng `205`:
    - Nếu `resolveOpenAlexSourceIDs` trả về danh sách ID, gắn `"primary_location.source.id:" + strings.Join(ids, "|")` vào `filterParts`.
    - Nếu rỗng hoặc không tra được source ID, đưa cụm tên venue vào biểu thức `search=` (hoặc `default.search:`) thay vì gửi field sai gây `400`.
  - Ở nhánh `hasOrRule`: nếu mọi điều kiện dương tính (`AND`/`OR`) đều chọn `field == "author"` (và không có `NOT`), dùng `filter=raw_author_name.search:A|B`; nếu cùng chọn `doi`, dùng `doi:A|B`; tránh dồn `author` vào `search=` vốn chỉ tìm trên `fulltext`.
  - Trong `FindByKey` (MySQL, dòng `441-443`): khi `filter.YearTo > 0`, đổi thành `Where("rd.publication_year > 0 AND rd.publication_year <= ?", filter.YearTo)` để khớp với logic `service.go`.
- [ ] **Step 3: Tách lọc tên tác giả khỏi tổ chức & trả cảnh báo khi OpenAlex lỗi trong `backend/services/rsdocument/service.go`**
  - Bổ sung `extractAuthorNamesOnly(raw string) string` chỉ trích xuất `a.Name` (không trộn `a.Affiliation`) cho `field == "author"` trong `matchRule` và `filter.AuthorName` trong `matchesRefineFilters`, đồng thời chuẩn hóa khoảng trắng (`strings.Fields`).
  - Trong `SearchDocuments`: nếu `scope == "all" && externalResult.err != nil`, ghi log server và gán `externalWarning = "Không thể kết nối đầy đủ tới OpenAlex tại thời điểm này; đang hiển thị dữ liệu trong hệ thống."` vào response thay vì bỏ qua im lặng.
- [ ] **Step 4: Chạy unit/integration test kiểm chứng Backend OpenAlex & MySQL**
  - Xác nhận: (1) tìm theo `author_name="Xiangyu Zhang"` trả kết quả từ OpenAlex (`200 OK`, > 0 bài); (2) tìm theo `venue="Journal of Vietnamese Environment"` phân giải được `primary_location.source.id` (`200 OK`); (3) `YearTo` loại đúng bản ghi `publication_year = 0`.

---

### Task 2: Triển khai Phương án B (Mở Hồ sơ Tác giả / Tạp chí độc lập) & Banner ngữ cảnh tại `PaperSearchPage.jsx`

**Files:**
- Modify: `src/pages/PaperSearchPage.jsx`
- Modify: `src/styles/pages/PaperSearchPage.css`

**Interfaces:**
- Gọi `GET /api/research` và đọc `data.external_warning`.

**Chi tiết sửa đổi:**
- [ ] **Step 1: Thêm handler mở hồ sơ Tác giả / Tạp chí độc lập (Phương án B)**
  - Viết `handleOpenAuthorProfile(authorName)` và `handleOpenVenueProfile(venueName)`:
    - Xóa toàn bộ dòng điều kiện Query Builder về `[createRuleRow("all", "AND", "")]`.
    - Reset các bộ lọc refine cũ về `{ ...EMPTY_REFINE, project_id: scope === "project" ? filters.project_id : "", page_size: filters.page_size }`, tắt `showDateRow`, và gán duy nhất `author_name: authorName` (hoặc `venue: venueName`).
    - Thực thi `executeSearch(scope, resetRules, nextFilters)` và cuộn lên đầu trang (`window.scrollTo({ top: 0, behavior: "smooth" })`).
  - Gắn `handleOpenAuthorProfile(a.name)` vào nút tác giả trên thẻ bài báo và `handleOpenVenueProfile(paper.venue)` vào nút tạp chí/hội nghị trên thẻ bài báo (còn nút Facet ở cột phải giữ nguyên `handleApplyImmediateFilter` để thu hẹp tiếp tập kết quả hiện tại).
- [ ] **Step 2: Hiển thị Banner Ngữ cảnh Hồ sơ & Cảnh báo nguồn ngoài**
  - Lưu `externalWarning` từ phản hồi `GET /api/research` (kèm xóa khi tìm mới) và hiển thị hộp cảnh báo nhẹ phía trên danh sách kết quả khi `externalWarning !== ""`.
  - Khi `filters.author_name` hoặc `filters.venue` đang có giá trị (hoặc vừa mở hồ sơ tác giả/tạp chí), hiển thị thanh **Context Banner** rõ ràng phía trên kết quả với nút tắt nhanh (`Xem lại tất cả`).
- [ ] **Step 3: Bổ sung CSS cho `.paper-profile-banner` và `.paper-external-warning` trong `PaperSearchPage.css`**

---

### Task 3: Sửa lỗi sai tham số & sai thuộc tính Project tại `AddPaperToProjectModal.jsx` và `usePaperFeature.jsx`

**Files:**
- Modify: `src/components/modals/AddPaperToProjectModal.jsx`
- Modify: `src/context/features/usePaperFeature.jsx`

**Interfaces:**
- `addPaperToProject(paperOrId, projectId)` -> trả về `savedData` (`ReferenceDocumentResponse` có `research_document_id`) hoặc `null`.
- `removePaperFromProject(projectId, docId)` -> trả về `boolean`.
- `toProject(rawProject)` từ `useProjectFeature.jsx`.

**Chi tiết sửa đổi:**
- [ ] **Step 1: Khắc phục ngược tham số & lệch tên thuộc tính trong `AddPaperToProjectModal.jsx`**
  - Import `toProject` từ `../../context/features/useProjectFeature`.
  - Khi fetch `GET ${API_BASE}/api/projects?limit=50`, map qua `(data.projects || []).map((item) => toProject(item))` để chuẩn hóa đồng nhất `id`, `code`, `name`, `category`, `status`, `referencesCount`.
  - Sửa lời gọi trong `handleSaveToProject`: đổi `addPaperToProject(projectId, paperForProject)` → **`addPaperToProject(paperForProject, projectId)`**.
  - Đổi toàn bộ `project.project_name`, `project.project_code`, `project.papersCount`, `project.papers_count` sang **`project.name`**, **`project.code`**, **`project.referencesCount`** (kể cả khi tăng/giảm `+1`/`-1` trong `setModalProjects`).
- [ ] **Step 2: Sửa `usePaperFeature.jsx` bỏ mock data mặc định & đồng bộ `docId`**
  - Đổi `useState(initialPapers)` → `useState([])` (gỡ phụ thuộc `initialPapers` mock khỏi state runtime).
  - Bổ sung `docId: Number(savedData?.research_document_id || 0)` vào `CustomEvent("openresearch:reference-updated", { detail: ... })` ở `addPaperToProject` để đồng nhất với nhánh `removed`.

---

### Task 4: Đồng bộ thuộc tính Dashboard, Dự án & Cache giữa Chi tiết và Danh sách

**Files:**
- Modify: `backend/models/dashboard/response.go` (`PaperItem`)
- Modify: `backend/repo/dashboard/repo.go` (`paperRow`, `GetRecentPapers`, `GetRecentProjects`)
- Modify: `src/pages/DashboardPage.jsx` (`toDashboardPaper`, hiển thị năm xuất bản)
- Modify: `src/context/features/useProjectFeature.jsx` (bỏ `initialProjects` mock mặc định)
- Modify: `src/pages/ProjectDetailPage.jsx` (`projectPapers`, `handleArchiveProject`, `handleToggleHoldProject`)

**Chi tiết sửa đổi:**
- [ ] **Step 1: Bổ sung `citation_count`, `oa_status`, `openalex_id`, `source` vào Dashboard Paper & loại `ARCHIVED` khỏi Recent Projects**
  - Trong `backend/models/dashboard/response.go` và `backend/repo/dashboard/repo.go`: thêm `rd.citation_count`, `rd.oa_status`, `rd.openalex_id`, `rd.source` vào `PaperItem`, `paperRow`, `GetRecentPapers`.
  - Trong `GetRecentProjects`: thêm `AND UPPER(p.status) <> 'ARCHIVED'` để đồng bộ quy tắc ẩn dự án lưu trữ với `ProjectListPage`.
- [ ] **Step 2: Đồng bộ `DashboardPage.jsx`, `useProjectFeature.jsx`, và `ProjectDetailPage.jsx`**
  - Trong `DashboardPage.jsx`: dùng `normalizeDocumentRecord` từ `src/utils/academic.js` trong `toDashboardPaper` để giữ nguyên `citationCount`, `oaStatus`, `openalexId`; sửa `{doc.authors} ({doc.year})` thành `{doc.authors}{doc.year ? \` (\${doc.year})\` : ""}`.
  - Trong `useProjectFeature.jsx`: đổi `useState(initialProjects)` → `useState([])` để tránh nhấp nháy danh sách dự án mock trước khi API phản hồi.
  - Trong `ProjectDetailPage.jsx`: trong `projectPapers`, không trộn danh sách mock `papers` từ `mockData.js` nếu `papers` rỗng/chưa có từ DB; trong `handleArchiveProject` và `handleToggleHoldProject`, gọi thêm `clearProjectListSession()` và phát `window.dispatchEvent(new CustomEvent("openresearch:project-updated"))` để đồng bộ với `ProjectListPage`.

---

### Task 5: Kiểm chứng Build, Chạy Test Thực tế (DB + OpenAlex) & Cập nhật `.agents`

**Files:**
- Modify: `.agents/rules/02-architecture-and-stack.md` (ghi nhận hoàn tất sau khi chạy pass hết)

**Chi tiết kiểm chứng:**
- [ ] **Step 1:** Viết test kiểm chứng tạm thời cho `backend/repo/rsdocument` & `backend/services/rsdocument` & `backend/repo/dashboard`, chạy thử truy vấn OpenAlex thật (`Xiangyu Zhang`, `Journal of Vietnamese Environment`, nhánh `OR`), kiểm tra MySQL `FindByKey` & `GetRecentPapers` / `GetRecentProjects`, sau đó **xóa sạch file test tạm**.
- [ ] **Step 2:** Chạy `go -C backend build ./...` và `go -C backend test ./...` (0 lỗi, không còn `*_test.go`).
- [ ] **Step 3:** Chạy `npm run build` (`vite build` 0 lỗi).
- [ ] **Step 4:** Cập nhật `.agents/rules/02-architecture-and-stack.md`.
