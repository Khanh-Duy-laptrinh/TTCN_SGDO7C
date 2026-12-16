import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { API_BASE } from "../context/features/useProjectFeature";
import { normalizeDocumentRecord } from "../utils/academic";
import { StatCard } from "../components/common/StatCard";
import { Badge } from "../components/common/Badge";
import "../styles/pages/DashboardPage.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa bài báo từ API Dashboard sang cấu trúc dùng chung của Frontend
// - Cách hoạt động : Đi qua normalizeDocumentRecord để giữ nguyên citationCount, oaStatus,
//                    openalexId và tách bạch pdfUrl hợp lệ vs documentUrl
// - Lưu ý          : Dùng chung khi mở chi tiết bài báo hoặc mở modal quản lý lưu dự án
// --------------------------------------------------------------------------
const toDashboardPaper = (doc) =>
  normalizeDocumentRecord({
    ...doc,
    in_system: true,
    is_open_access: Boolean(doc.open_access),
  });

const DashboardPage = () => {
  const {
    user,
    setProjectModalOpen,
    openManuscriptModal,
    openAddPaperModal,
    setAiOpen,
    setAiContext,
    setAiScope,
    setAiSuggestions,
    sendAiMessage,
    pendingInvitations = [],
    acceptProjectInvitation,
    declineProjectInvitation,
    showToast,
  } = useApp();
  const navigate = useNavigate();
  // State lưu dữ liệu tải về từ API /api/dashboard và trạng thái đang xử lý nút lời mời
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [respondingInviteId, setRespondingInviteId] = useState(null);

  // Gọi GET /api/dashboard (Backend dùng errgroup chạy song song 5 truy vấn)
  const fetchDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/dashboard`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
      });
      if (!res.ok) {
        if (res.status === 401) {
          throw new Error(
            "Chưa đăng nhập hoặc phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.",
          );
        }
        const errJson = await res.json().catch(() => ({}));
        throw new Error(
          errJson.message || `Lỗi tải dữ liệu dashboard (Mã lỗi ${res.status})`,
        );
      }
      const data = await res.json();
      setDashboardData(data);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Không thể kết nối đến máy chủ.");
      }
    } finally {
      setLoading(false);
    }
  };
  // Tự gọi tải dữ liệu mỗi lần mở hoặc quay lại trang Dashboard
  useEffect(() => {
    fetchDashboard();
  }, []);

  // chỉ chạy 1 lần mỗi khi mở dashboard
  useEffect(() => {
    setAiContext("Bảng điều khiển tổng quan (Dashboard)");
    setAiScope({
      projectId: null,
      projectCode: "",
      projectName: "",
      paperId: null,
    });
    setAiSuggestions([
      "Tôi đang có những nhiệm vụ nào gấp hoặc sắp đến hạn?",
      "Với các công việc hiện tại tôi nên ưu tiên đọc tài liệu nào?",
      "Đánh giá giúp tôi một nhận định nghiên cứu khoa học",
    ]);
  }, [setAiContext, setAiScope, setAiSuggestions]);
  if (loading) {
    return (
      <div
        className="dashboard-page"
        style={{ padding: "4rem 2rem", textAlign: "center" }}
      >
        <div
          style={{
            display: "inline-flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "1rem",
          }}
        >
          <span
            className="material-symbols-outlined dashboard-pulse"
            style={{ fontSize: "48px", color: "#5138D6" }}
          >
            progress_activity
          </span>
          <h2
            style={{ fontSize: "1.25rem", color: "#4b5563", fontWeight: 500 }}
          >
            Đang tải dữ liệu không gian nghiên cứu...
          </h2>
          <p style={{ color: "#9ca3af", fontSize: "0.875rem" }}>
            Vui lòng chờ trong khi hệ thống đồng bộ hóa dữ liệu.
          </p>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="dashboard-page" style={{ padding: "2rem" }}>
        <div
          style={{
            maxWidth: "600px",
            margin: "3rem auto",
            padding: "2.5rem 2rem",
            background: "#ffffff",
            borderRadius: "16px",
            boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.05)",
            border: "1px solid #fee2e2",
            textAlign: "center",
          }}
        >
          <div
            style={{
              width: "64px",
              height: "64px",
              borderRadius: "50%",
              background: "#fee2e2",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              marginBottom: "1rem",
            }}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "32px", color: "#dc2626" }}
            >
              error
            </span>
          </div>
          <h2
            style={{
              fontSize: "1.25rem",
              fontWeight: 600,
              color: "#1f2937",
              marginBottom: "0.5rem",
            }}
          >
            Không thể tải dữ liệu Bảng điều khiển
          </h2>
          <p
            style={{
              color: "#6b7280",
              fontSize: "0.95rem",
              marginBottom: "2rem",
            }}
          >
            {error}
          </p>
          <div
            style={{ display: "flex", gap: "1rem", justifyContent: "center" }}
          >
            <button
              type="button"
              onClick={fetchDashboard}
              className="dashboard-action dashboard-action-primary"
            >
              <span className="material-symbols-outlined">refresh</span>
              <span>Thử lại</span>
            </button>
            <button
              type="button"
              onClick={() => navigate("/login")}
              className="dashboard-action dashboard-action-secondary"
            >
              <span className="material-symbols-outlined">login</span>
              <span>Đăng nhập lại</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
  const summary = dashboardData?.summary || {
    total_projects: 0,
    total_references: 0,
    total_manuscripts: 0,
    active_tasks: 0,
  };
  const projects = dashboardData?.projects || [];
  const documents = dashboardData?.documents || [];
  const tasks = dashboardData?.tasks || [];
  const displayName = dashboardData?.user?.name || user?.name || "Nhà nghiên cứu";

  // xem chi tiết của 1 bài báo 
  const handleViewPaper = (doc) => {
    const paper = toDashboardPaper(doc);
    try {
      sessionStorage.setItem("research.selectedPaper", JSON.stringify(paper));
    } catch (err) {
      console.error("Lỗi khi lưu selectedPaper:", err);
    }
    navigate(`/papers/${encodeURIComponent(paper.id)}`, {
      state: { paper },
    });
  };
  return (
    <div className="dashboard-page">
      {/* Top Banner / Hero */}
      <div className="dashboard-hero">
        <div>
          <h1 className="dashboard-title">Xin chào, {displayName}!</h1>
          <p className="dashboard-subtitle">
            Chào mừng bạn quay lại không gian nghiên cứu học thuật OpenResearch.
          </p>
        </div>

        {/* Các nút thao tác nhanh: onClick gọi setProjectModalOpen/openManuscriptModal (useApp Context) hoặc navigate chuyển trang */}
        <div className="dashboard-actions">
          <button
            type="button"
            onClick={() => setProjectModalOpen(true)}
            className="dashboard-action dashboard-action-primary"
          >
            <span className="material-symbols-outlined dashboard-icon dashboard-icon-action">
              add_box
            </span>
            <span>Tạo dự án mới</span>
          </button>
          <button
            type="button"
            onClick={() => openManuscriptModal(null)}
            className="dashboard-action dashboard-action-secondary"
          >
            <span className="material-symbols-outlined dashboard-icon dashboard-icon-primary">
              draw
            </span>
            <span>Viết bản thảo mới</span>
          </button>
          <button
            type="button"
            onClick={() => navigate("/search")}
            className="dashboard-action dashboard-action-secondary"
          >
            <span className="material-symbols-outlined dashboard-icon dashboard-icon-muted">
              search
            </span>
            <span>Tìm kiếm bài báo</span>
          </button>
        </div>
      </div>

       {/* các mục show số lượng trên dashboard của từng thuộc tính (dữ liệu summary đọc từ state dashboardData) */}
      <div className="dashboard-kpi-grid">
        <StatCard
          title="Tổng số dự án"
          value={summary.total_projects}
          subtitle="Dự án nghiên cứu đang quản lý"
          icon="folder_open"
          iconColor="#5138D6"
          iconBg="rgba(81, 56, 214, 0.10)"
          onClick={() => navigate("/projects")}
        />
        <StatCard
          title="Tài liệu tham khảo"
          value={summary.total_references}
          subtitle="Đã đánh chỉ mục &amp; liên kết"
          icon="menu_book"
          iconColor="#059669"
          iconBg="#ecfdf5"
          onClick={() => navigate("/search?scope=project")}
        />
        <StatCard
          title="Bản thảo đang viết"
          value={summary.total_manuscripts}
          subtitle="Bài báo khoa học &amp; Working Paper"
          icon="edit_note"
          iconColor="#4f46e5"
          iconBg="#eef2ff"
          onClick={() => navigate("/projects")}
        />
        <StatCard
          title="Công việc đang mở"
          value={summary.active_tasks}
          subtitle="Công việc dự án cần thực hiện"
          icon="progress_activity"
          iconColor="#5138D6"
          iconBg="rgba(81, 56, 214, 0.10)"
          onClick={() =>
            document
              .getElementById("dashboard-recent-tasks")
              ?.scrollIntoView({ behavior: "smooth", block: "start" })
          }
          badge={
            summary.active_tasks > 0 ? (
              <span className="dashboard-pulse" />
            ) : undefined
          }
        />
      </div>

      {/* Lời mời tham gia dự án đang chờ phản hồi (render có điều kiện && từ pendingInvitations trong useApp Context, polling 15s) */}
      {pendingInvitations.length > 0 && (
        <section className="dashboard-invite-banner">
          <div className="dashboard-invite-header">
            <div className="dashboard-invite-title-row">
              <span className="material-symbols-outlined dashboard-invite-icon">
                mark_email_unread
              </span>
              <div>
                <h2 className="dashboard-invite-title">
                  Bạn có {pendingInvitations.length} lời mời tham gia dự án
                </h2>
                <p className="dashboard-invite-sub">
                  Chấp nhận lời mời để bắt đầu cộng tác hoặc từ chối nếu không phù hợp.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate("/projects")}
              className="dashboard-link"
            >
              <span>Xem ở Dự án</span>
              <span className="material-symbols-outlined dashboard-icon-small">
                arrow_forward
              </span>
            </button>
          </div>
          <div className="dashboard-invite-list">
            {pendingInvitations.map((inv) => {
              const isBusy = respondingInviteId === inv.project_id;
              return (
                <div key={inv.id || inv.project_id} className="dashboard-invite-row">
                  <div className="dashboard-invite-info">
                    <span className="dashboard-invite-code">{inv.project_code}</span>
                    <span className="dashboard-invite-name">{inv.project_name}</span>
                    <span className="dashboard-invite-owner">
                      • Chủ nhiệm: {inv.owner_name}
                    </span>
                  </div>
                  <div className="dashboard-invite-actions">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        try {
                          setRespondingInviteId(inv.project_id);
                          await acceptProjectInvitation(inv.project_id);
                          await fetchDashboard();
                        } catch (err) {
                          showToast(
                            err instanceof Error ? err.message : "Không thể chấp nhận lời mời.",
                            "error",
                          );
                        } finally {
                          setRespondingInviteId(null);
                        }
                      }}
                      className="dashboard-invite-accept"
                    >
                      {isBusy ? "Đang xử lý..." : "Chấp nhận"}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        if (
                          !window.confirm(
                            `Bạn có chắc muốn từ chối lời mời vào dự án "${inv.project_name}"?`,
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
                      }}
                      className="dashboard-invite-decline"
                    >
                      Từ chối
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Khối 1: Danh sách tối đa 4 dự án nghiên cứu gần đây (bấm để vào chi tiết) */}
      <section className="dashboard-section">
        <div className="dashboard-section-header">
          <div className="dashboard-section-title">
            <span className="material-symbols-outlined dashboard-section-icon">
              folder
            </span>
            <h2 className="dashboard-section-heading">
              Dự án nghiên cứu gần đây
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate("/projects")}
            className="dashboard-link"
          >
            <span>Xem tất cả dự án</span>
            <span className="material-symbols-outlined dashboard-icon dashboard-icon-link">
              arrow_forward
            </span>
          </button>
        </div>

        {/* Khối 1: Toán tử 3 ngôi ? : kiểm tra mảng projects (useState dashboardData) để hiện khung rỗng hoặc 4 thẻ dự án */}
        {projects.length === 0 ? (
          <div
            style={{
              padding: "3rem 1.5rem",
              textAlign: "center",
              background: "#ffffff",
              borderRadius: "12px",
              border: "1px dashed #e5e7eb",
            }}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "40px", color: "#9ca3af" }}
            >
              folder_off
            </span>
            <p
              style={{
                marginTop: "0.5rem",
                color: "#6b7280",
                fontSize: "0.95rem",
              }}
            >
              Chưa có dự án nghiên cứu nào. Hãy khởi tạo dự án đầu tiên của bạn!
            </p>
            <button
              type="button"
              onClick={() => setProjectModalOpen(true)}
              className="dashboard-action dashboard-action-primary"
              style={{ marginTop: "1rem" }}
            >
              <span className="material-symbols-outlined">add</span>
              <span>Tạo dự án mới</span>
            </button>
          </div>
        ) : (
          <div className="dashboard-project-grid">
            {projects.slice(0, 4).map((project) => (
              <div key={project.id} className="dashboard-project-card">
                <div className="dashboard-project-content">
                  <div className="dashboard-project-header">
                    <span className="dashboard-project-code">
                      {project.code}
                    </span>
                    <Badge
                      variant={
                        String(project.status || "").toUpperCase() ===
                        "COMPLETED"
                          ? "success"
                          : String(project.status || "").toUpperCase() ===
                              "ON_HOLD"
                            ? "warning"
                            : "processing"
                      }
                      size="sm"
                    >
                      {project.status_label || "Đang tiến hành"}
                    </Badge>
                  </div>
                  <h3
                    onClick={() => navigate(`/projects/${project.id}`)}
                    className="dashboard-project-name"
                  >
                    {project.name}
                  </h3>
                  <p className="dashboard-project-description">
                    {project.description ||
                      "Chưa có mô tả chi tiết cho dự án này."}
                  </p>
                </div>

                <div className="dashboard-project-footer">
                  {/* Progress bar */}
                  <div className="dashboard-progress-group">
                    <div className="dashboard-progress-label">
                      <span>Tiến độ hoàn thành</span>
                      <span className="dashboard-progress-value">
                        {project.progress}%
                      </span>
                    </div>
                    <div className="dashboard-progress-track">
                      <div
                        className="dashboard-progress-bar"
                        style={{ width: `${project.progress}%` }}
                      />
                    </div>
                  </div>

                  <div className="dashboard-project-meta">
                    <div className="dashboard-project-stats">
                      <span className="dashboard-project-stat">
                        <span className="material-symbols-outlined dashboard-icon dashboard-icon-small">
                          menu_book
                        </span>
                        {project.references_count} tài liệu
                      </span>
                      <span className="dashboard-project-stat">
                        <span className="material-symbols-outlined dashboard-icon dashboard-icon-small">
                          edit_note
                        </span>
                        {project.manuscripts_count} bản thảo
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/projects/${project.id}`)}
                      className="dashboard-link dashboard-detail-link"
                    >
                      Chi tiết
                      <span className="material-symbols-outlined dashboard-icon dashboard-icon-small">
                        chevron_right
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Khối 2: Tài liệu khoa học tiêu biểu gần đây (tối đa 3 bài, hỗ trợ lưu nhanh & xem chi tiết) */}
      <section className="dashboard-section">
        <div className="dashboard-section-header">
          <div className="dashboard-section-title">
            <span className="material-symbols-outlined dashboard-section-icon">
              menu_book
            </span>
            <h2 className="dashboard-section-heading">
              Tài liệu khoa học tiêu biểu
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate("/search?scope=project")}
            className="dashboard-link"
          >
            <span>Xem kho tài liệu dự án</span>
            <span className="material-symbols-outlined dashboard-icon dashboard-icon-link">
              arrow_forward
            </span>
          </button>
        </div>

        {documents.length === 0 ? (
          <div
            style={{
              padding: "3rem 1.5rem",
              textAlign: "center",
              background: "#ffffff",
              borderRadius: "12px",
              border: "1px dashed #e5e7eb",
            }}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "40px", color: "#9ca3af" }}
            >
              menu_book
            </span>
            <p
              style={{
                marginTop: "0.5rem",
                color: "#6b7280",
                fontSize: "0.95rem",
              }}
            >
              Chưa có tài liệu khoa học nào trong dự án của bạn.
            </p>
            <button
              type="button"
              onClick={() => navigate("/search")}
              className="dashboard-action dashboard-action-secondary"
              style={{ marginTop: "1rem" }}
            >
              <span className="material-symbols-outlined">search</span>
              <span>Tìm kiếm bài báo khoa học</span>
            </button>
          </div>
        ) : (
          <div className="dashboard-paper-list">
            {/* Lặp .slice(0, 3).map(...) trên mảng documents từ API Dashboard để hiển thị 3 bài báo gần nhất */}
            {documents.slice(0, 3).map((doc) => (
              <div key={doc.id} className="dashboard-paper-row">
                <div className="dashboard-paper-content">
                  <div className="dashboard-paper-meta">
                    {doc.open_access && (
                      <Badge variant="open-access">Open Access</Badge>
                    )}
                    {doc.doi && (
                      <>
                        <span className="dashboard-paper-doi">{doc.doi}</span>
                        <span className="dashboard-paper-divider">•</span>
                      </>
                    )}
                    <span className="dashboard-paper-venue">
                      {doc.venue || "OpenResearch"}
                    </span>
                  </div>
                  <h4
                    onClick={() => handleViewPaper(doc)}
                    className="dashboard-paper-title"
                  >
                    {doc.title}
                  </h4>
                  <p className="dashboard-paper-authors">
                    {doc.authors}
                    {doc.year ? ` (${doc.year})` : ""}
                  </p>
                </div>

                <div className="dashboard-paper-actions">
                  {/* Nút Thêm vào dự án (gọi openAddPaperModal từ useApp) & Xem chi tiết (gọi handleViewPaper lưu sessionStorage) */}
                  <button
                    type="button"
                    onClick={() => openAddPaperModal(toDashboardPaper(doc))}
                    className="dashboard-paper-action dashboard-paper-action-primary"
                  >
                    <span className="material-symbols-outlined dashboard-icon dashboard-icon-link">
                      folder_special
                    </span>
                    <span>Thêm vào dự án</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleViewPaper(doc)}
                    className="dashboard-paper-action dashboard-paper-action-secondary"
                  >
                    Xem chi tiết
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Khối 3: Công việc dự án gần đây (Member chỉ thấy việc được giao; kèm nút Cố vấn AI) */}
      <section id="dashboard-recent-tasks" className="dashboard-section">
        <div className="dashboard-section-header">
          <div className="dashboard-section-title">
            <span className="material-symbols-outlined dashboard-section-icon">
              task_alt
            </span>
            <h2 className="dashboard-section-heading">
              Công việc dự án gần đây
            </h2>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.875rem", flexWrap: "wrap" }}>
            {/* Nút Cố vấn Deadline AI: onClick gọi setAiOpen(true) & sendAiMessage (useApp) ở chế độ TASK_ADVISOR */}
            <button
              type="button"
              onClick={() => {
                setAiOpen(true);
                sendAiMessage(
                  "Hãy rà soát giúp tôi những nhiệm vụ hợp lệ nào đang quá hạn hoặc sắp đến hạn, nên ưu tiên việc nào trước và gợi ý tài liệu tham khảo phù hợp.",
                  { mode: "TASK_ADVISOR", projectId: null },
                );
              }}
              className="dashboard-link"
              title="Nhờ AI kiểm tra nhiệm vụ gấp và gợi ý tài liệu"
            >
              <span className="material-symbols-outlined dashboard-icon dashboard-icon-primary">
                auto_awesome
              </span>
              <span>Cố vấn AI (Deadline &amp; Tài liệu)</span>
            </button>
            <button
              type="button"
              onClick={() => navigate("/projects")}
              className="dashboard-link"
            >
              <span>Xem theo dự án</span>
              <span className="material-symbols-outlined dashboard-icon dashboard-icon-primary">
                arrow_forward
              </span>
            </button>
          </div>
        </div>

        {tasks.length === 0 ? (
          <div
            style={{
              padding: "3rem 1.5rem",
              textAlign: "center",
              background: "#ffffff",
              borderRadius: "12px",
              border: "1px dashed #e5e7eb",
            }}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "40px", color: "#9ca3af" }}
            >
              task_alt
            </span>
            <p
              style={{
                marginTop: "0.5rem",
                color: "#6b7280",
                fontSize: "0.95rem",
              }}
            >
              Hiện chưa có công việc dự án nào cần xử lý.
            </p>
          </div>
        ) : (
          <div className="dashboard-task-panel">
            <div className="dashboard-table-scroll">
              <table className="dashboard-task-table">
                <thead className="dashboard-task-head">
                  <tr>
                    <th className="dashboard-task-cell dashboard-task-cell-wide">
                      TÊN TÁC VỤ
                    </th>
                    <th className="dashboard-task-cell">DỰ ÁN LIÊN QUAN</th>
                    <th className="dashboard-task-cell">ƯU TIÊN</th>
                    <th className="dashboard-task-cell">HẠN CHÓT</th>
                    <th className="dashboard-task-cell">TRẠNG THÁI</th>
                    <th className="dashboard-task-cell dashboard-task-cell-action">
                      HÀNH ĐỘNG
                    </th>
                  </tr>
                </thead>
                <tbody className="dashboard-task-body">
                  {/* Lặp tối đa 3 công việc gần nhất; Member chỉ nhận các task được giao từ Backend */}
                  {tasks.slice(0, 3).map((task) => {
                    const taskStatus = String(task.status || "TODO").toUpperCase();
                    const taskPriority = String(
                      task.priority || "MEDIUM",
                    ).toUpperCase();
                    const deadlineStatus = String(
                      task.deadline_status || "NORMAL",
                    ).toUpperCase();
                    const formattedDueDate = task.due_date
                      ? task.due_date.split("-").reverse().join("/")
                      : "-";
                    return (
                      <tr key={task.id} className="dashboard-task-row">
                        <td className="dashboard-task-cell dashboard-task-cell-wide">
                          <div className="dashboard-task-name">{task.name}</div>
                          <div className="dashboard-task-type">
                            {task.type_label}
                          </div>
                        </td>
                        <td className="dashboard-task-cell dashboard-task-project">
                          {task.related_project || "-"}
                        </td>
                        <td className="dashboard-task-cell">
                          <span
                            className={`dashboard-priority-pill priority-${taskPriority}`}
                          >
                            {task.priority_label || "Trung bình"}
                          </span>
                        </td>
                        <td className="dashboard-task-cell dashboard-task-time">
                          <div className="dashboard-deadline-cell">
                            <span>{formattedDueDate}</span>
                            {deadlineStatus !== "NORMAL" &&
                              task.deadline_label && (
                                <span
                                  className={`dashboard-deadline-badge deadline-${deadlineStatus}`}
                                >
                                  {task.deadline_label}
                                </span>
                              )}
                          </div>
                        </td>
                        <td className="dashboard-task-cell">
                          <Badge
                            variant={
                              taskStatus === "DONE" ||
                              taskStatus === "COMPLETED"
                                ? "success"
                                : taskStatus === "IN_PROGRESS" ||
                                    taskStatus === "REVIEW" ||
                                    taskStatus === "PROCESSING"
                                  ? "processing"
                                  : taskStatus === "CANCELLED" ||
                                      taskStatus === "FAILED"
                                    ? "error"
                                    : "warning"
                            }
                            pulse={
                              taskStatus === "IN_PROGRESS" ||
                              taskStatus === "PROCESSING"
                            }
                          >
                            {task.status_label}
                          </Badge>
                        </td>
                        <td className="dashboard-task-cell dashboard-task-cell-action">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                task.project_id
                                  ? `/projects/${task.project_id}?tab=tasks`
                                  : "/projects",
                              )
                            }
                            className="dashboard-task-action"
                          >
                            <span className="material-symbols-outlined dashboard-icon dashboard-icon-small">
                              visibility
                            </span>
                            <span>Xem dự án</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
export { DashboardPage };
