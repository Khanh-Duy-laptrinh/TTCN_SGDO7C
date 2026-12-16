import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../context/AppContext";
import {
  API_BASE,
  PROJECTS_PER_PAGE,
  PROJECT_LIST_SESSION_KEY,
  saveSelectedProject,
  toProject,
} from "../context/features/useProjectFeature";
import { Badge } from "../components/common/Badge";
import "../styles/pages/ProjectListPage.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đọc trạng thái danh sách dự án đã lưu trong sessionStorage
// - Cách hoạt động : Khôi phục bộ lọc, số trang, thống kê và danh sách 10 dự án
// - Lưu ý          : Trả về null nếu chưa có cache hoặc dữ liệu JSON không hợp lệ
// --------------------------------------------------------------------------
const readProjectListSession = () => {
  try {
    const raw = sessionStorage.getItem(PROJECT_LIST_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.projects)) return null;
    return parsed;
  } catch (err) {
    console.error("Lỗi khi đọc danh sách dự án từ sessionStorage:", err);
    return null;
  }
};

const buildQueryKey = (status, category, search, page) =>
  JSON.stringify({
    status: status || "ALL",
    category: category || "",
    search: search || "",
    page: page || 1,
  });

const ProjectListPage = () => {
  const {
    user: currentUser,
    setProjectModalOpen,
    openManuscriptModal,
    updateProject,
    setAiContext,
    setAiScope,
    setAiSuggestions,
    pendingInvitations = [],
    acceptProjectInvitation,
    declineProjectInvitation,
    showToast,
  } = useApp();
  const navigate = useNavigate();
  // State lưu ID lời mời đang gửi API phản hồi để khóa nút tránh bấm đúp
  const [respondingInviteId, setRespondingInviteId] = useState(null);

  // Khởi tạo state từ sessionStorage nếu người dùng vừa quay lại từ trang chi tiết
  const initialSession = useMemo(() => readProjectListSession(), []);
  const [filterStatus, setFilterStatus] = useState(
    initialSession?.filters?.status || "ALL",
  );
  const [searchTerm, setSearchTerm] = useState(
    initialSession?.filters?.search || "",
  );
  const [selectedCategory, setSelectedCategory] = useState(
    initialSession?.filters?.category || "",
  );
  const [currentPage, setCurrentPage] = useState(
    initialSession?.filters?.page || 1,
  );
  // State mảng lĩnh vực, danh sách dự án hiển thị, thống kê số lượng từng trạng thái & trạng thái tải
  const [categories, setCategories] = useState([]);
  const [projectsList, setProjectsList] = useState(
    initialSession?.projects || [],
  );
  const [stats, setStats] = useState(
    initialSession?.stats || {
      total: 0,
      active: 0,
      onHold: 0,
      completed: 0,
      archived: 0,
    },
  );
  const [filteredCount, setFilteredCount] = useState(
    initialSession?.filteredCount ?? (initialSession?.projects?.length || 0),
  );
  const [loading, setLoading] = useState(!initialSession);
  const [error, setError] = useState(null);

  // Ghi nhớ bộ lọc vừa tải để tránh gọi lại API khi khôi phục từ sessionStorage
  const lastQueryKeyRef = useRef(
    initialSession
      ? buildQueryKey(
          initialSession.filters?.status,
          initialSession.filters?.category,
          initialSession.filters?.search,
          initialSession.filters?.page,
        )
      : null,
  );

  // Hàm gọi API lấy danh sách lĩnh vực nghiên cứu dùng chung để đổ vào ô lọc
  const loadCategories = useCallback(() => {
    fetch(`${API_BASE}/api/categories`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) {
          setCategories(data.map((c) => c.name).filter(Boolean));
        }
      })
      .catch(() => {});
  }, []);
  
  // Tự động tải danh sách lĩnh vực 1 lần ngay khi trang vừa mở (mount)
  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  // Gắn ngữ cảnh trang và 3 câu hỏi gợi ý sẵn cho khung Trợ lý AI
  useEffect(() => {
    setAiContext("Danh sách Dự án nghiên cứu");
    setAiScope({
      projectId: null,
      projectCode: "",
      projectName: "",
      paperId: null,
    });
    setAiSuggestions([
      "Tôi đang có những nhiệm vụ nào sắp đến hạn trên các dự án?",
      "Làm thế nào để tổ chức tài liệu tham khảo hiệu quả theo từng dự án?",
      "Gợi ý phương pháp phản biện một nhận định khoa học",
    ]);
  }, [setAiContext, setAiScope, setAiSuggestions]);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Tải tối đa 10 dự án theo bộ lọc/trang hiện tại và lưu vào sessionStorage
  // - Cách hoạt động : Gửi query status/category/search/page/limit=10, chuẩn hóa bằng
  //                    toProject rồi đồng bộ vào state và research.projectListSession
  // - Lưu ý          : Bỏ qua lỗi AbortError khi người dùng đổi bộ lọc liên tiếp
  // --------------------------------------------------------------------------
  const loadProjects = useCallback(
    async (signal) => {
      setLoading(true);
      setError(null);
      try {
        // Ghép các bộ lọc hiện tại (trạng thái, lĩnh vực, từ khóa, số trang) vào query string
        const params = new URLSearchParams();
        if (filterStatus !== "ALL") {
          params.append("status", filterStatus);
        }
        if (selectedCategory) {
          params.append("category", selectedCategory);
        }
        if (searchTerm.trim()) {
          params.append("search", searchTerm.trim());
        }
        params.append("page", String(currentPage));
        params.append("limit", String(PROJECTS_PER_PAGE));

        const res = await fetch(
          `${API_BASE}/api/projects?${params.toString()}`,
          {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
            },
            credentials: "include",
            signal,
          },
        );
        if (!res.ok) {
          if (res.status === 401) {
            throw new Error("Chưa xác thực hoặc phiên đăng nhập đã hết hạn.");
          }
          const errJson = await res.json().catch(() => ({}));
          throw new Error(
            errJson.message || `Lỗi tải danh sách dự án (${res.status})`,
          );
        }
        // Chuẩn hóa dữ liệu dự án và tách số lượng thống kê theo từng trạng thái
        const data = await res.json();
        const mappedList = (data.projects || []).map((item) => toProject(item));
        const nextStats = {
          total:
            data.total_count !== undefined
              ? Number(data.total_count)
              : mappedList.length,
          active: Number(data.active_count) || 0,
          onHold: Number(data.on_hold_count) || 0,
          completed: Number(data.completed_count) || 0,
          archived: Number(data.archived_count) || 0,
        };
        const nextFilteredCount =
          data.filtered_count !== undefined
            ? Number(data.filtered_count)
            : mappedList.length;

        setProjectsList(mappedList);
        setStats(nextStats);
        setFilteredCount(nextFilteredCount);
        lastQueryKeyRef.current = buildQueryKey(
          filterStatus,
          selectedCategory,
          searchTerm,
          currentPage,
        );

        try {
          sessionStorage.setItem(
            PROJECT_LIST_SESSION_KEY,
            JSON.stringify({
              filters: {
                status: filterStatus,
                category: selectedCategory,
                search: searchTerm,
                page: currentPage,
              },
              projects: mappedList,
              stats: nextStats,
              filteredCount: nextFilteredCount,
            }),
          );
        } catch (storageErr) {
          console.error(
            "Lỗi khi lưu danh sách dự án vào sessionStorage:",
            storageErr,
          );
        }
      } catch (err) {
        if (err?.name === "AbortError") return;
        if (err instanceof Error) {
          setError(err.message);
        } else {
          setError("Không thể kết nối đến máy chủ.");
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [filterStatus, selectedCategory, searchTerm, currentPage],
  );

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Chống gọi lại API thừa khi Back từ Chi tiết & Chống Race Condition
  // - Cách hoạt động :
  //   1. Nếu lastQueryKeyRef trùng bộ lọc hiện tại (vừa khôi phục từ sessionStorage) -> bỏ qua API.
  //   2. Dùng AbortController: nếu user đổi bộ lọc/gõ tìm liên tục -> hủy request cũ ngay lập tức,
  //      tránh kết quả request cũ về trễ đè ngược lên kết quả mới.
  // --------------------------------------------------------------------------
  useEffect(() => {
    const queryKey = buildQueryKey(
      filterStatus,
      selectedCategory,
      searchTerm,
      currentPage,
    );
    if (lastQueryKeyRef.current === queryKey) {
      return undefined;
    }

    const controller = new AbortController();
    loadProjects(controller.signal);
    return () => controller.abort();
  }, [filterStatus, selectedCategory, searchTerm, currentPage, loadProjects]);

  // Tự động đồng bộ lại danh sách lĩnh vực & dự án khi vừa tạo mới / sửa / khôi phục
  useEffect(() => {
    const handleProjectUpdated = () => {
      loadCategories();
      loadProjects();
    };
    window.addEventListener("openresearch:project-updated", handleProjectUpdated);
    return () =>
      window.removeEventListener(
        "openresearch:project-updated",
        handleProjectUpdated,
      );
  }, [loadCategories, loadProjects]);

  // Sự kiện khôi phục dự án Đã ẩn (ARCHIVED) về lại Đang tiến hành (ACTIVE)
  const handleRestoreProject = async (proj) => {
    if (!window.confirm(`Khôi phục dự án "${proj.name}" về trạng thái Đang tiến hành?`)) {
      return;
    }
    try {
      await updateProject(proj.id, { status: "ACTIVE" });
    } catch {
      // Lỗi đã được hiển thị toast trong updateProject
    }
  };

  // Phản hồi lời mời tham gia dự án (Chấp nhận / Từ chối)
  const handleAcceptInvite = async (inv) => {
    try {
      setRespondingInviteId(inv.project_id);
      await acceptProjectInvitation(inv.project_id);
      await loadProjects();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Không thể chấp nhận lời mời.",
        "error",
      );
    } finally {
      setRespondingInviteId(null);
    }
  };

  const handleDeclineInvite = async (inv) => {
    if (
      !window.confirm(
        `Bạn có chắc chắn muốn từ chối lời mời tham gia dự án "${inv.project_name}"?`,
      )
    ) {
      return;
    }
    try {
      setRespondingInviteId(inv.project_id);
      await declineProjectInvitation(inv.project_id);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Không thể từ chối lời mời.",
        "error",
      );
    } finally {
      setRespondingInviteId(null);
    }
  };

  // Sự kiện đổi bộ lọc trạng thái / lĩnh vực / từ khóa (luôn đưa về trang 1)
  const handleStatusChange = (nextStatus) => {
    setFilterStatus(nextStatus);
    setCurrentPage(1);
  };

  const handleCategoryChange = (nextCategory) => {
    setSelectedCategory(nextCategory);
    setCurrentPage(1);
  };

  const handleSearchChange = (nextSearch) => {
    setSearchTerm(nextSearch);
    setCurrentPage(1);
  };

  // Điều hướng sang trang chi tiết kèm lưu sẵn object project vào sessionStorage và location.state
  const handleSelectProject = (proj) => {
    saveSelectedProject(proj);
    navigate(`/projects/${proj.id}`, { state: { project: proj } });
  };

  const totalPages = Math.max(1, Math.ceil(filteredCount / PROJECTS_PER_PAGE));
  const startIndex =
    filteredCount === 0 ? 0 : (currentPage - 1) * PROJECTS_PER_PAGE + 1;
  const endIndex = Math.min(currentPage * PROJECTS_PER_PAGE, filteredCount);
  return <div className="project-list-page">
      {
    /* Tiêu đề trang và nút tạo dự án mới */
  }
      <div className="project-list-header">
        <div>
          <h1 className="project-list-title">
            Dự án nghiên cứu
          </h1>
          <p className="project-list-subtitle">
            Quản lý các đề tài, nhóm nghiên cứu, tài liệu tham khảo và bản thảo khoa học.
          </p>
        </div>

        <div>
          <button
    type="button"
    onClick={() => setProjectModalOpen(true)}
    className="project-list-create-btn"
  >
            <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>add_box</span>
            <span>Tạo dự án mới</span>
          </button>
        </div>
      </div>

      {/* Danh sách lời mời tham gia dự án đang chờ phản hồi */}
      {pendingInvitations.length > 0 && (
        <section className="project-invitations-panel">
          <div className="project-invitations-header">
            <div className="project-invitations-title-wrap">
              <span className="material-symbols-outlined project-invitations-icon">
                mark_email_unread
              </span>
              <div>
                <h2 className="project-invitations-title">
                  Lời mời tham gia dự án ({pendingInvitations.length})
                </h2>
                <p className="project-invitations-subtitle">
                  Bạn cần chấp nhận lời mời để chính thức tham gia và xem tài nguyên của dự án.
                </p>
              </div>
            </div>
          </div>

          <div className="project-invitations-list">
            {pendingInvitations.map((inv) => {
              const isBusy = respondingInviteId === inv.project_id;
              return (
                <div key={inv.id || inv.project_id} className="project-invite-card">
                  <div className="project-invite-info">
                    <div className="project-invite-badges">
                      <span className="project-invite-code">{inv.project_code}</span>
                      {inv.category && (
                        <span className="project-invite-category">{inv.category}</span>
                      )}
                    </div>
                    <h3 className="project-invite-name">{inv.project_name}</h3>
                    {inv.description && (
                      <p className="project-invite-desc">{inv.description}</p>
                    )}
                    <div className="project-invite-meta">
                      <span>
                        Chủ nhiệm: <strong>{inv.owner_name}</strong> ({inv.owner_email})
                      </span>
                      {inv.invited_at && (
                        <>
                          <span>•</span>
                          <span>Mời ngày: {inv.invited_at}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="project-invite-actions">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleAcceptInvite(inv)}
                      className="project-invite-accept-btn"
                    >
                      <span className="material-symbols-outlined">check_circle</span>
                      <span>{isBusy ? "Đang xử lý..." : "Chấp nhận"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDeclineInvite(inv)}
                      className="project-invite-decline-btn"
                    >
                      <span className="material-symbols-outlined">cancel</span>
                      <span>Từ chối</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {
    /* Filter and Search Bar */
  }
      <div className="project-list-filter-bar">
        <div className="project-filter-top-row">
          {
    /* Status Tabs: bấm nút gọi handleStatusChange() -> đổi useState filterStatus -> kích hoạt useEffect gọi API & đếm số lượng từ state stats */
  }
          <div className="project-status-tabs">
            <button
              type="button"
              onClick={() => handleStatusChange("ALL")}
              className={`project-status-tab ${filterStatus === "ALL" ? "active" : ""}`}
            >
              Tất cả ({stats.total})
            </button>
            <button
              type="button"
              onClick={() => handleStatusChange("ACTIVE")}
              className={`project-status-tab ${filterStatus === "ACTIVE" ? "active" : ""}`}
            >
              Đang tiến hành ({stats.active})
            </button>
            <button
              type="button"
              onClick={() => handleStatusChange("ON_HOLD")}
              className={`project-status-tab ${filterStatus === "ON_HOLD" ? "active" : ""}`}
            >
              Tạm dừng ({stats.onHold || 0})
            </button>
            <button
              type="button"
              onClick={() => handleStatusChange("COMPLETED")}
              className={`project-status-tab ${filterStatus === "COMPLETED" ? "active" : ""}`}
            >
              Hoàn thành ({stats.completed})
            </button>
            <button
              type="button"
              onClick={() => handleStatusChange("ARCHIVED")}
              className={`project-status-tab ${filterStatus === "ARCHIVED" ? "active" : ""}`}
            >
              Đã ẩn ({stats.archived || 0})
            </button>
          </div>

          {
    /* Search Input: Controlled input từ useState searchTerm; onChange gọi handleSearchChange() -> useEffect (AbortController) tải lại danh sách */
  }
          <div className="project-search-box">
            <span className="material-symbols-outlined project-search-icon">
              search
            </span>
            <input
    type="text"
    value={searchTerm}
    onChange={(e) => handleSearchChange(e.target.value)}
    placeholder="Tìm kiếm dự án theo tên, mã..."
    aria-label="Tìm kiếm dự án"
    className="project-search-input"
  />
          </div>
        </div>

        {
    /* Category selector row */
  }
        <div className="project-category-row">
          <span className="project-category-label">
            Lĩnh vực:
          </span>
          {/* Dropdown lọc lĩnh vực: đổ danh sách từ useState categories (lấy qua loadCategories); onChange đổi selectedCategory */}
          <select
    value={selectedCategory}
    onChange={(e) => handleCategoryChange(e.target.value)}
    className="project-category-select"
  >
            <option value="">Tất cả lĩnh vực</option>
            {categories.map((cat) => <option key={cat} value={cat}>
                {cat}
              </option>)}
          </select>
        </div>
      </div>

      {
    /* Loading state: điều kiện && từ useState loading (ẩn ngay nếu đã khôi phục cache sessionStorage) */
  }
      {loading && <div style={{ padding: "3rem 0", textAlign: "center" }}>
          <span className="material-symbols-outlined dashboard-pulse" style={{ fontSize: "36px", color: "#5138D6" }}>
            progress_activity
          </span>
          <p style={{ marginTop: "0.75rem", color: "#64748b", fontSize: "0.875rem" }}>
            Đang tải danh sách dự án nghiên cứu...
          </p>
        </div>}

      {
    /* Trạng thái báo lỗi khi tải danh sách dự án (kèm nút Thử lại) */
  }
      {!loading && error && <div style={{ padding: "2rem", textAlign: "center", background: "#fef2f2", borderRadius: "12px", border: "1px solid #fee2e2" }}>
          <span className="material-symbols-outlined" style={{ fontSize: "32px", color: "#dc2626" }}>
            error
          </span>
          <p style={{ marginTop: "0.5rem", color: "#991b1b", fontSize: "0.9rem" }}>
            {error}
          </p>
          <button
    type="button"
    onClick={() => loadProjects()}
    className="project-list-create-btn"
    style={{ marginTop: "1rem", display: "inline-flex" }}
  >
            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>refresh</span>
            <span>Thử lại</span>
          </button>
        </div>}

      {
    /* Lưới hiển thị các thẻ dự án: điều kiện && từ projectsList (useState 10 item/trang), mỗi thẻ tính vai trò dựa theo currentUser (useApp) */
  }
      {!loading && !error && projectsList.length > 0 && <>
          <div className="project-grid">
            {projectsList.map((project) => {
              const isPrimaryOwner = Boolean(
                project.isPrimaryOwner ??
                  (project.ownerId &&
                    currentUser?.id &&
                    String(project.ownerId) === String(currentUser.id)),
              );
              const roleClass = isPrimaryOwner
                ? "is-owner"
                : project.isOwner
                  ? "is-co-owner"
                  : "is-member";
              const roleLabel = isPrimaryOwner
                ? "Chủ nhiệm chính"
                : project.isOwner
                  ? "Đồng chủ nhiệm"
                  : "Thành viên";
              return <div key={project.id} className="project-card">
                <div className="project-card-content">
                  <div className="project-card-header">
                    <div className="project-card-header-left">
                      <span className="project-code-badge">
                        {project.code}
                      </span>
                      <span className={`project-role-pill ${roleClass}`}>
                        {roleLabel}
                      </span>
                    </div>
                    <Badge
                      variant={
                        project.status === "COMPLETED"
                          ? "success"
                          : project.status === "ON_HOLD"
                            ? "warning"
                            : project.status === "ARCHIVED"
                              ? "neutral"
                              : "processing"
                      }
                      size="sm"
                    >
                      {project.statusLabel}
                    </Badge>
                  </div>

                  <div>
                    <span className="project-category-tag">
                      {project.category}
                    </span>
                    <h3
      onClick={() => handleSelectProject(project)}
      className="project-name"
    >
                      {project.name}
                    </h3>
                  </div>

                  <p className="project-desc">
                    {project.description || "Chưa có mô tả chi tiết cho đề tài này."}
                  </p>
                </div>

                <div className="project-card-footer">
                  {
      /* Progress */
    }
                  <div className="project-progress-wrap">
                    <div className="project-progress-label">
                      <span>Tiến độ nghiên cứu</span>
                      <span className="project-progress-value">{project.progress}%</span>
                    </div>
                    <div className="project-progress-track">
                      <div
      className="project-progress-fill"
      style={{ width: `${project.progress}%` }}
    />
                    </div>
                  </div>

                  {
      /* Stats & Actions */
    }
                  <div className="project-stats-row">
                    <span className="project-stat-item" title="Thành viên tham gia">
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px", color: "#0284c7" }}
                      >
                        group
                      </span>
                      {project.membersCount}
                    </span>
                    <span className="project-stat-item" title="Tài liệu tham khảo">
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px", color: "#5138D6" }}
                      >
                        menu_book
                      </span>
                      {project.referencesCount} tài liệu
                    </span>
                    <span className="project-stat-item" title="Bản thảo">
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px", color: "#6366f1" }}
                      >
                        edit_note
                      </span>
                      {project.manuscriptsCount}
                    </span>
                    <span className="project-stat-item" title="Công việc hoàn thành">
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px", color: "#059669" }}
                      >
                        task_alt
                      </span>
                      {project.completedTasks}/{project.totalTasks}
                    </span>
                  </div>

                  <div className="project-actions-row">
                    <button
                      type="button"
                      onClick={() => handleSelectProject(project)}
                      className="project-btn-view"
                    >
                      Xem chi tiết
                    </button>
                    {project.status === "ARCHIVED" && isPrimaryOwner ? (
                      <button
                        type="button"
                        onClick={() => handleRestoreProject(project)}
                        className="project-btn-restore"
                        title="Khôi phục dự án về Đang tiến hành"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "16px" }}
                        >
                          restore_from_trash
                        </span>
                        <span>Khôi phục</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (project.status === "ACTIVE") {
                            openManuscriptModal(project);
                          } else {
                            saveSelectedProject(project);
                            navigate(`/projects/${project.id}?tab=manuscripts`, {
                              state: { project },
                            });
                          }
                        }}
                        className="project-btn-manuscript"
                        title={
                          project.status === "ACTIVE"
                            ? "Tạo bản thảo mới cho dự án này"
                            : "Xem danh sách bản thảo của dự án"
                        }
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "18px" }}
                        >
                          draw
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </div>;
            })}
          </div>

          {totalPages > 1 && <div className="project-pagination">
              <span className="project-pagination-info">
                Hiển thị {startIndex}–{endIndex} trên {filteredCount} dự án
              </span>
              <div className="project-pagination-controls">
                <button
      type="button"
      disabled={currentPage <= 1}
      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
      className="project-page-btn"
    >
                  Trước
                </button>
                {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pageNum) => <button
      key={pageNum}
      type="button"
      onClick={() => setCurrentPage(pageNum)}
      className={`project-page-btn ${currentPage === pageNum ? "active" : ""}`}
    >
                    {pageNum}
                  </button>)}
                <button
      type="button"
      disabled={currentPage >= totalPages}
      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
      className="project-page-btn"
    >
                  Sau
                </button>
              </div>
            </div>}
        </>}

      {
    /* Empty State */
  }
      {!loading && !error && projectsList.length === 0 && <div className="project-empty-state">
          <div className="project-empty-icon">
            <span className="material-symbols-outlined" style={{ fontSize: "28px" }}>folder_off</span>
          </div>
          <h3 className="project-empty-title">Không tìm thấy dự án nghiên cứu nào</h3>
          <p className="project-empty-subtitle">
            {searchTerm || selectedCategory || filterStatus !== "ALL" ? "Thử thay đổi từ khóa tìm kiếm hoặc lọc theo lĩnh vực khác." : "Bạn chưa có dự án nghiên cứu nào. Hãy khởi tạo dự án đầu tiên của bạn!"}
          </p>
          {!searchTerm && !selectedCategory && filterStatus === "ALL" && <button
    type="button"
    onClick={() => setProjectModalOpen(true)}
    className="project-list-create-btn"
    style={{ marginTop: "1.25rem", display: "inline-flex" }}
  >
              <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>add_box</span>
              <span>Tạo dự án mới ngay</span>
            </button>}
        </div>}
    </div>;
};
export {
  ProjectListPage
};
