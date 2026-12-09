import { useState, useEffect, useCallback, useMemo } from "react";
import { useParams, useLocation, useNavigate, Link } from "react-router-dom";
import { useApp } from "../context/AppContext";
import {
  API_BASE,
  clearProjectListSession,
  readCachedProject,
  saveSelectedProject,
  syncProjectToSession,
  toProject,
} from "../context/features/useProjectFeature";
import {
  formatAcademicCitation,
  hasValidPdfUrl,
  normalizeDocumentRecord,
} from "../utils/academic";
import { PAPER_STATUS_OPTIONS } from "../context/features/useManuscriptFeature";
import { Badge } from "../components/common/Badge";
import { EditProjectModal } from "../components/modals/EditProjectModal";
import { ProjectMemberModal } from "../components/modals/ProjectMemberModal";
import { ProjectTaskKanban } from "../components/projects/ProjectTaskKanban";
import "../styles/pages/ProjectDetailPage.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lấy dữ liệu dự án ưu tiên từ Router State hoặc sessionStorage
// - Cách hoạt động : Kiểm tra location.state.project khớp với ID/Code trên URL trước,
//                    nếu không có mới tìm trong sessionStorage qua readCachedProject
// - Lưu ý          : Trả về null nếu người dùng mở thẳng URL trên tab mới
// --------------------------------------------------------------------------
const resolveCachedProject = (locationStateProject, routeId) => {
  if (
    locationStateProject &&
    routeId &&
    (String(locationStateProject.id) === String(routeId) ||
      String(locationStateProject.code) === String(routeId))
  ) {
    return locationStateProject;
  }
  return readCachedProject(routeId);
};

const ProjectDetailPage = () => {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const {
    user: currentUser,
    openManuscriptModal,
    fetchProjectPapers,
    updatePaperMeta,
    archivePaper,
    removePaperFromProject,
    setAiOpen,
    setAiContext,
    setAiScope,
    setAiSuggestions,
    sendAiMessage,
    syncProjectRag,
    showToast,
  } = useApp();

  const initialProject = resolveCachedProject(location.state?.project, id);
  const initialTabParam = new URLSearchParams(location.search).get("tab");

  const [activeTab, setActiveTab] = useState(
    initialTabParam === "tasks" || initialTabParam === "manuscripts"
      ? initialTabParam
      : "references",
  );
  const [project, setProject] = useState(initialProject);
  const [loading, setLoading] = useState(!initialProject);
  const [error, setError] = useState(null);
  const [isEditModalOpen, setEditModalOpen] = useState(false);
  const [isMemberModalOpen, setMemberModalOpen] = useState(false);
  const [dbReferences, setDbReferences] = useState([]);
  const [refsLoaded, setRefsLoaded] = useState(false);
  const [projectPapersList, setProjectPapersList] = useState([]);
  const [loadingPapersList, setLoadingPapersList] = useState(true);
  const [showArchivedPapers, setShowArchivedPapers] = useState(false);
  const [taskRefreshKey, setTaskRefreshKey] = useState(0);
  const [refSearchTerm, setRefSearchTerm] = useState("");
  const [syncingRag, setSyncingRag] = useState(false);
  const [syncingDocId, setSyncingDocId] = useState(null);

  const isPrimaryOwner = Boolean(
    project?.isPrimaryOwner ??
      (project?.ownerId &&
        currentUser?.id &&
        String(project.ownerId) === String(currentUser.id)),
  );

  const fetchProjectReferences = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetch(`${API_BASE}/api/projects/${id}/references`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json();
        const docs = (data.references || []).map((ref) => {
          const d = ref.document || {};
          return normalizeDocumentRecord({
            ...d,
            in_system: true,
            reference_id: ref.reference_id,
          });
        });
        setDbReferences(docs);
        setRefsLoaded(true);
      }
    } catch (err) {
      console.error("Lỗi khi tải references:", err);
    }
  }, [id]);

  // Làm mới thông tin chi tiết dự án từ GET /api/projects/:id (hỗ trợ silent=true khi đã có cache)
  const fetchProjectDetail = useCallback(async ({ silent = false } = {}) => {
    if (!id) return;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await fetch(`${API_BASE}/api/projects/${id}`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
      });
      if (!res.ok) {
        if (silent) return;
        if (res.status === 404) {
          throw new Error("Không tìm thấy thông tin dự án nghiên cứu.");
        }
        if (res.status === 403) {
          throw new Error(
            "Bạn không có quyền truy cập vào đề tài nghiên cứu này.",
          );
        }
        const errJson = await res.json().catch(() => ({}));
        throw new Error(
          errJson.message || `Lỗi tải thông tin dự án (${res.status})`,
        );
      }
      const p = await res.json();
      const proj = toProject(p);
      setProject(proj);
      saveSelectedProject(proj);
      if (!silent) {
        fetchProjectReferences();
      }
    } catch (err) {
      if (!silent) {
        if (err instanceof Error) {
          setError(err.message);
        } else {
          setError("Không thể tải thông tin dự án.");
        }
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [id, fetchProjectReferences]);

  useEffect(() => {
    const tabParam = new URLSearchParams(location.search).get("tab");
    if (tabParam === "tasks" || tabParam === "manuscripts" || tabParam === "references") {
      setActiveTab(tabParam);
    }
  }, [location.search]);

  useEffect(() => {
    const cached = resolveCachedProject(location.state?.project, id);
    if (cached) {
      setProject(cached);
      saveSelectedProject(cached);
      setLoading(false);
      setError(null);
      fetchProjectReferences();
      fetchProjectDetail({ silent: true });
      return;
    }

    fetchProjectDetail();
  }, [id, location.state?.project, fetchProjectDetail, fetchProjectReferences]);

  useEffect(() => {
    if (project) {
      setAiContext(`Dự án: ${project.code} - ${project.name}`);
      setAiScope({
        projectId: Number(project.id),
        projectCode: project.code || `PRJ-${project.id}`,
        projectName: project.name || "",
        paperId: null,
      });
      setAiSuggestions([
        `Tổng hợp điểm chung và khác biệt của các tài liệu trong dự án ${project.code}`,
        "Kiểm tra công việc nào của tôi đang gấp và gợi ý tài liệu đọc phù hợp",
        "Tôi có nhận định nghiên cứu này, hãy phản biện bằng tài liệu trong dự án",
      ]);
    }
  }, [project?.id, project?.code, project?.name, setAiContext, setAiScope, setAiSuggestions]);

  // Đồng bộ toàn bộ tài liệu dự án lên Qdrant Vector DB phục vụ AI RAG
  const handleSyncProjectRag = async () => {
    if (!project?.id || syncingRag) return;
    setSyncingRag(true);
    try {
      await syncProjectRag(project.id);
      await fetchProjectReferences();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Không thể đồng bộ AI RAG",
        "error",
      );
    } finally {
      setSyncingRag(false);
    }
  };

  // Đồng bộ hoặc thử tải lại PDF cho một bài báo tham khảo cụ thể
  const handleSyncSingleDocRag = async (docId) => {
    if (!project?.id || !docId || syncingRag || syncingDocId !== null) return;
    setSyncingDocId(docId);
    try {
      await syncProjectRag(project.id, docId);
      await fetchProjectReferences();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Không thể đồng bộ tài liệu vào AI RAG",
        "error",
      );
    } finally {
      setSyncingDocId(null);
    }
  };

  const handleProjectUpdated = useCallback((updated) => {
    setProject(updated);
    syncProjectToSession(updated);
  }, []);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Xóa mềm dự án bằng cách chuyển trạng thái sang ARCHIVED (Đã ẩn) qua API DELETE
  // - Cách hoạt động : Hỏi xác nhận, gọi DELETE /api/projects/:id rồi cập nhật state + cache
  // - Lưu ý          : Chỉ Chủ nhiệm chính hiện tại mới được phép đóng & ẩn dự án
  // --------------------------------------------------------------------------
  const handleArchiveProject = useCallback(async () => {
    if (!project || !isPrimaryOwner || project.status === "ARCHIVED") return;
    const confirmed = window.confirm(
      `Bạn có chắc chắn muốn đóng & ẩn dự án "${project.name}" khỏi danh sách chính không?\n(Dữ liệu vẫn được bảo toàn; bạn có thể vào tab "Đã ẩn" để khôi phục bất cứ lúc nào.)`,
    );
    if (!confirmed) return;

    try {
      const res = await fetch(`${API_BASE}/api/projects/${project.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể đóng & ẩn dự án.");
      }
      if (data.project) {
        const updated = toProject(data.project);
        setProject(updated);
        syncProjectToSession(updated);
      }
      clearProjectListSession();
      window.dispatchEvent(new CustomEvent("openresearch:project-updated"));
      showToast(data.message || "Đã đóng & ẩn dự án.", "info");
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Lỗi khi đóng & ẩn dự án.",
        "error",
      );
    }
  }, [project, isPrimaryOwner, showToast]);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Chuyển nhanh trạng thái Tạm dừng (ON_HOLD) / Kích hoạt lại (ACTIVE)
  // - Cách hoạt động : Chỉ Chủ nhiệm chính thực hiện; gọi PUT /api/projects/:id cập nhật status
  // - Lưu ý          : Khi dự án sang ON_HOLD sẽ khóa toàn bộ thao tác Kanban sang Chỉ xem
  // --------------------------------------------------------------------------
  const handleToggleHoldProject = useCallback(async () => {
    if (!project || !isPrimaryOwner) return;
    if (project.status !== "ACTIVE" && project.status !== "ON_HOLD") return;

    const nextStatus = project.status === "ACTIVE" ? "ON_HOLD" : "ACTIVE";
    const confirmText =
      nextStatus === "ON_HOLD"
        ? `Bạn có chắc chắn muốn Tạm dừng dự án "${project.name}"? Bảng công việc sẽ chuyển sang chế độ Chỉ xem.`
        : `Bạn muốn kích hoạt lại dự án "${project.name}" sang trạng thái Đang tiến hành?`;
    if (!window.confirm(confirmText)) return;

    try {
      const res = await fetch(`${API_BASE}/api/projects/${project.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể đổi trạng thái dự án.");
      }
      const updated = toProject(data);
      setProject(updated);
      syncProjectToSession(updated);
      clearProjectListSession();
      window.dispatchEvent(new CustomEvent("openresearch:project-updated"));
      showToast(
        nextStatus === "ON_HOLD"
          ? "Đã tạm dừng dự án — bảng công việc chuyển sang Chỉ xem."
          : "Đã kích hoạt lại dự án sang Đang tiến hành!",
        nextStatus === "ON_HOLD" ? "info" : "success",
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Lỗi khi cập nhật trạng thái dự án.",
        "error",
      );
    }
  }, [project, isPrimaryOwner, showToast]);

  const handleMemberCountChanged = useCallback((newCount) => {
    setProject((prev) => {
      if (!prev || prev.membersCount === newCount) return prev;
      const next = { ...prev, membersCount: newCount };
      syncProjectToSession(next);
      return next;
    });
    // Làm mới bảng công việc vì khi thành viên rời dự án sẽ tự động gỡ các task chưa kết toán
    setTaskRefreshKey((prev) => prev + 1);
  }, []);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Đồng bộ tiến độ % và số lượng task hoàn thành lên thẻ Hero và sessionStorage
  // - Cách hoạt động : Nhận thống kê mới từ bảng Kanban sau mỗi thao tác task và cập nhật project
  // - Lưu ý          : Chỉ cập nhật khi giá trị thực sự đổi để tránh re-render vòng lặp
  // --------------------------------------------------------------------------
  const handleTaskProgressSync = useCallback((summary) => {
    setProject((prev) => {
      if (!prev) return prev;
      if (
        prev.progress === summary.progress &&
        prev.totalTasks === summary.totalTasks &&
        prev.completedTasks === summary.doneTasks
      ) {
        return prev;
      }
      const next = {
        ...prev,
        progress: summary.progress,
        totalTasks: summary.totalTasks,
        completedTasks: summary.doneTasks,
      };
      syncProjectToSession(next);
      return next;
    });
  }, []);

  const loadProjectManuscripts = useCallback(async () => {
    if (!id) return;
    setLoadingPapersList(true);
    try {
      const list = await fetchProjectPapers(id, showArchivedPapers);
      setProjectPapersList(list);
    } catch (err) {
      console.error("Lỗi khi tải danh sách bản thảo:", err);
    } finally {
      setLoadingPapersList(false);
    }
  }, [id, showArchivedPapers, fetchProjectPapers]);

  useEffect(() => {
    loadProjectManuscripts();
  }, [loadProjectManuscripts]);

  useEffect(() => {
    const onPaperUpdated = (ev) => {
      if (!ev?.detail?.projectId || String(ev.detail.projectId) === String(id)) {
        loadProjectManuscripts();
      }
    };
    window.addEventListener("openresearch:paper-updated", onPaperUpdated);
    return () => window.removeEventListener("openresearch:paper-updated", onPaperUpdated);
  }, [id, loadProjectManuscripts]);

  // Đặt useMemo ở cấp cao nhất trước mọi câu lệnh return sớm để tuân thủ Rules of Hooks
  const projectPapers = useMemo(() => {
    if (!project) return [];
    return dbReferences;
  }, [project, dbReferences]);

  // Lọc nhanh danh sách tài liệu tham khảo ngay trong tab Dự án theo tiêu đề, tác giả, tạp chí, DOI, năm
  const filteredProjectPapers = useMemo(() => {
    const q = refSearchTerm.trim().toLowerCase();
    if (!q) return projectPapers;
    return projectPapers.filter((p) => {
      const authorStr = Array.isArray(p.authors)
        ? p.authors
            .map((a) => (typeof a === "string" ? a : a?.name || ""))
            .join(" ")
        : String(p.authors || "");
      return (
        String(p.title || "")
          .toLowerCase()
          .includes(q) ||
        authorStr.toLowerCase().includes(q) ||
        String(p.venue || "")
          .toLowerCase()
          .includes(q) ||
        String(p.doi || "")
          .toLowerCase()
          .includes(q) ||
        String(p.year || "").includes(q)
      );
    });
  }, [projectPapers, refSearchTerm]);

  const handleCopyReferenceCitation = (paperItem, style) => {
    const text = formatAcademicCitation(paperItem, style);
    navigator.clipboard.writeText(text);
    const label = style === "APA" ? "APA 7th" : style;
    showToast(`Đã sao chép trích dẫn chuẩn ${label}!`, "success");
  };

  const handleExportProjectBibtex = () => {
    if (filteredProjectPapers.length === 0) return;
    const bundle = filteredProjectPapers
      .map((p) => formatAcademicCitation(p, "BIBTEX"))
      .join("\n\n");
    navigator.clipboard.writeText(bundle);
    showToast(
      `Đã sao chép ${filteredProjectPapers.length} trích dẫn BibTeX của dự án!`,
      "success",
    );
  };

  if (loading) {
    return (
      <div style={{ padding: "4rem 2rem", textAlign: "center" }}>
        <span
          className="material-symbols-outlined dashboard-pulse"
          style={{ fontSize: "36px", color: "#5138D6" }}
        >
          progress_activity
        </span>
        <p
          style={{
            marginTop: "0.75rem",
            color: "#64748b",
            fontSize: "0.875rem",
          }}
        >
          Đang tải thông tin chi tiết dự án nghiên cứu...
        </p>
      </div>
    );
  }
  if (error || !project) {
    return (
      <div
        style={{
          padding: "3rem 2rem",
          maxWidth: "600px",
          margin: "3rem auto",
          textAlign: "center",
          background: "#fff",
          borderRadius: "16px",
          border: "1px solid #fee2e2",
        }}
      >
        <span
          className="material-symbols-outlined"
          style={{ fontSize: "40px", color: "#dc2626" }}
        >
          folder_off
        </span>
        <h2
          style={{
            fontSize: "1.25rem",
            fontWeight: 600,
            color: "#1f2937",
            marginTop: "0.75rem",
          }}
        >
          {error || "Không tìm thấy thông tin dự án nghiên cứu."}
        </h2>
        <div
          style={{
            marginTop: "1.5rem",
            display: "flex",
            gap: "1rem",
            justifyContent: "center",
          }}
        >
          <button
            type="button"
            onClick={fetchProjectDetail}
            className="project-btn-primary"
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "16px" }}
            >
              refresh
            </span>
            <span>Thử lại</span>
          </button>
          <button
            type="button"
            onClick={() => navigate("/projects")}
            className="project-btn-secondary"
          >
            Quay lại danh sách dự án
          </button>
        </div>
      </div>
    );
  }

  const handleViewPaper = (p) => {
    try {
      sessionStorage.setItem("research.selectedPaper", JSON.stringify(p));
    } catch (err) {
      console.error("Lỗi khi lưu selectedPaper:", err);
    }
    navigate(`/papers/${encodeURIComponent(p.id)}`, {
      state: { paper: p },
    });
  };

  const projectManuscripts = projectPapersList;
  return (
    <div className="project-detail-page">
      {/* Breadcrumb Navigation */}
      <nav aria-label="Breadcrumb" className="project-breadcrumb">
        <Link to="/dashboard" className="project-breadcrumb-link">
          <span
            className="material-symbols-outlined"
            style={{ fontSize: "16px" }}
          >
            home
          </span>
          <span>Trang chủ</span>
        </Link>
        <span className="project-breadcrumb-separator">/</span>
        <Link to="/projects" className="project-breadcrumb-link">
          Dự án nghiên cứu
        </Link>
        <span className="project-breadcrumb-separator">/</span>
        <span className="project-breadcrumb-current">{project.name}</span>
      </nav>

      {/* Project Hero Card */}
      <div className="project-hero-card">
        <div className="project-hero-content">
          <div className="project-hero-meta">
            <span className="project-hero-code">{project.code}</span>
            <span
              className={`project-hero-role-pill ${isPrimaryOwner ? "is-primary" : project.isOwner ? "is-co-owner" : "is-member"}`}
            >
              {isPrimaryOwner
                ? "Chủ nhiệm chính"
                : project.isOwner
                  ? "Đồng chủ nhiệm"
                  : "Thành viên"}
            </span>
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
            >
              {project.statusLabel}
            </Badge>
            <span className="project-hero-dot">•</span>
            <span className="project-hero-meta-text">
              Lĩnh vực: {project.category}
            </span>
            <span className="project-hero-dot">•</span>
            <span className="project-hero-meta-text">
              Cập nhật: {project.updatedAt || "Vừa xong"}
            </span>
          </div>

          <h1 className="project-hero-title">{project.name}</h1>

          <p className="project-hero-desc">
            {project.description || "Chưa có mô tả chi tiết cho đề tài này."}
          </p>

          <div className="project-hero-progress">
            <div className="project-hero-progress-head">
              <span>Tiến độ hoàn thành công việc</span>
              <strong>
                {project.progress || 0}% ({project.completedTasks || 0}/
                {project.totalTasks || 0} việc đã nghiệm thu)
              </strong>
            </div>
            <div className="project-hero-progress-track">
              <div
                className="project-hero-progress-fill"
                style={{ width: `${project.progress || 0}%` }}
              />
            </div>
          </div>
        </div>

        {/* Progress & Metadata Bar */}
        <div className="project-hero-footer">
          <div className="project-hero-stats">
            <button
              type="button"
              onClick={() => setMemberModalOpen(true)}
              className="project-hero-stat-btn"
              title="Bấm để xem danh sách thành viên tham gia"
            >
              <span className="project-hero-stat-label">Thành viên tham gia</span>
              <span className="project-hero-stat-value">
                {project.membersCount} thành viên
              </span>
            </button>
            <div className="project-hero-stat-item">
              <span className="project-hero-stat-label">
                Tài liệu tham khảo
              </span>
              <span className="project-hero-stat-value">
                {refsLoaded ? projectPapers.length : (project.referencesCount || projectPapers.length)} bài báo liên
                kết
              </span>
            </div>
            <div className="project-hero-stat-item">
              <span className="project-hero-stat-label">Bản thảo khoa học</span>
              <span className="project-hero-stat-value">
                {loadingPapersList ? (project.manuscriptsCount || 0) : projectPapersList.filter((m) => m.status !== "ARCHIVED").length} bản thảo
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("tasks")}
              className="project-hero-stat-btn"
              title="Mở bảng Kanban công việc"
            >
              <span className="project-hero-stat-label">Công việc</span>
              <span className="project-hero-stat-value">
                {project.completedTasks || 0}/{project.totalTasks || 0} hoàn thành
              </span>
            </button>
          </div>

          {/* Action Toolbar */}
          <div className="project-hero-actions">
            <button
              type="button"
              onClick={() => navigate("/search")}
              className="project-btn-primary"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "16px" }}
              >
                search
              </span>
              <span>Tìm thêm tài liệu</span>
            </button>
            {project.status === "ACTIVE" && (
              <button
                type="button"
                onClick={() => openManuscriptModal(project)}
                className="project-btn-secondary"
              >
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "16px" }}
                >
                  draw
                </span>
                <span>Viết bản thảo mới</span>
              </button>
            )}
            {project.isOwner && (
              <>
                <button
                  type="button"
                  onClick={() => setEditModalOpen(true)}
                  className="project-btn-secondary"
                  title="Chỉnh sửa thông tin đề tài"
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px" }}
                  >
                    edit_square
                  </span>
                  <span>Chỉnh sửa</span>
                </button>
                {isPrimaryOwner && (project.status === "ACTIVE" || project.status === "ON_HOLD") && (
                  <button
                    type="button"
                    onClick={handleToggleHoldProject}
                    className="project-btn-secondary"
                    title={
                      project.status === "ACTIVE"
                        ? "Tạm dừng dự án (khóa chỉnh sửa bảng công việc)"
                        : "Kích hoạt lại dự án về Đang tiến hành"
                    }
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      {project.status === "ACTIVE"
                        ? "pause_circle"
                        : "play_circle"}
                    </span>
                    <span>
                      {project.status === "ACTIVE" ? "Tạm dừng" : "Mở lại"}
                    </span>
                  </button>
                )}
                {isPrimaryOwner && project.status !== "ARCHIVED" && (
                  <button
                    type="button"
                    onClick={handleArchiveProject}
                    className="project-btn-secondary"
                    title="Xóa mềm: đóng & ẩn dự án khỏi danh sách chính (vẫn có thể khôi phục tại tab Đã ẩn)"
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      visibility_off
                    </span>
                    <span>Đóng &amp; Ẩn</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => setMemberModalOpen(true)}
              className="project-btn-secondary"
              title="Xem hoặc quản lý thành viên nhóm nghiên cứu"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "16px" }}
              >
                group
              </span>
              <span>{project.isOwner ? "Quản lý thành viên" : "Thành viên"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Tabs Navigation  */}
      <div className="project-tabs-container">
        <div className="project-tab-nav">
          <button
            type="button"
            onClick={() => setActiveTab("references")}
            className={`project-tab-btn ${activeTab === "references" ? "active" : ""}`}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              menu_book
            </span>
            <span>
              Tài liệu tham khảo (
              {refsLoaded ? projectPapers.length : (project.referencesCount || projectPapers.length)})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("manuscripts")}
            className={`project-tab-btn ${activeTab === "manuscripts" ? "active" : ""}`}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              edit_note
            </span>
            <span>
              Bản thảo &amp; Bài viết (
              {loadingPapersList ? (project.manuscriptsCount || 0) : projectPapersList.filter((m) => m.status !== "ARCHIVED").length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("tasks")}
            className={`project-tab-btn ${activeTab === "tasks" ? "active" : ""}`}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              view_kanban
            </span>
            <span>
              Công việc &amp; Tiến độ ({project.totalTasks || 0})
            </span>
          </button>
        </div>

        {/* Tab 1: References */}
        {activeTab === "references" && (
          <div className="project-tab-pane">
            <div className="project-tab-pane-header">
              <span className="project-pane-title">
                Danh mục bài báo đã liên kết vào dự án
              </span>
              <div className="project-ref-toolbar">
                {projectPapers.length > 0 && (
                  <div className="project-ref-search-wrap">
                    <span className="material-symbols-outlined project-ref-search-icon">
                      search
                    </span>
                    <input
                      type="text"
                      value={refSearchTerm}
                      onChange={(e) => setRefSearchTerm(e.target.value)}
                      placeholder="Lọc nhanh bài báo, tác giả, DOI..."
                      className="project-ref-search-input"
                    />
                    {refSearchTerm && (
                      <button
                        type="button"
                        onClick={() => setRefSearchTerm("")}
                        className="project-ref-search-clear"
                        aria-label="Xóa từ khóa lọc"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "15px" }}
                        >
                          close
                        </span>
                      </button>
                    )}
                  </div>
                )}
                {filteredProjectPapers.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportProjectBibtex}
                    className="project-btn-bibtex"
                    title="Sao chép toàn bộ BibTeX của các tài liệu đang hiển thị"
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "15px" }}
                    >
                      code
                    </span>
                    <span>Xuất BibTeX ({filteredProjectPapers.length})</span>
                  </button>
                )}
                {projectPapers.length > 0 && (
                  <button
                    type="button"
                    disabled={syncingRag}
                    onClick={handleSyncProjectRag}
                    className="project-btn-ai"
                    title="Bóc tách PDF Open Access và đồng bộ vào Qdrant Vector DB cho Trợ lý AI"
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "15px" }}
                    >
                      {syncingRag ? "progress_activity" : "neurology"}
                    </span>
                    <span>{syncingRag ? "Đang đồng bộ AI..." : "Đồng bộ AI / RAG"}</span>
                  </button>
                )}
                {project.status === "ACTIVE" ? (
                  <button
                    type="button"
                    onClick={() => navigate("/search")}
                    className="project-pane-add-btn"
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      add
                    </span>
                    <span>Thêm tài liệu từ kho lưu trữ</span>
                  </button>
                ) : (
                  <span
                    className="project-pane-readonly-note"
                    style={{
                      fontSize: "0.85rem",
                      color: "#64748b",
                      fontWeight: 500,
                    }}
                  >
                    Chế độ chỉ xem (dự án không hoạt động)
                  </span>
                )}
              </div>
            </div>

            <div className="project-references-list">
              {filteredProjectPapers.map((paper) => (
                <div key={paper.id} className="project-reference-item">
                  <div className="project-reference-info">
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "0.5rem",
                      }}
                    >
                      {paper.openAccess && (
                        <Badge variant="open-access">Open Access</Badge>
                      )}
                      <span
                        className={`project-rag-badge ${
                          paper.processingStatus === "COMPLETED"
                            ? paper.hasFullText
                              ? "ready"
                              : "abstract-only"
                            : paper.processingStatus === "FAILED"
                              ? "failed"
                              : "pending"
                        }`}
                        title={
                          paper.processingError ||
                          (paper.processingStatus === "COMPLETED"
                            ? paper.hasFullText
                              ? "Đã bóc tách toàn văn PDF và nạp vào Vector DB Qdrant"
                              : "Đã nạp Tóm tắt (Abstract) vào Vector DB Qdrant"
                            : "Bấm 'Đồng bộ AI / RAG' để nạp vào bộ nhớ AI")
                        }
                      >
                        {paper.processingStatus === "COMPLETED"
                          ? paper.hasFullText
                            ? "RAG: Toàn văn PDF"
                            : "RAG: Chỉ Abstract"
                          : paper.processingStatus === "PROCESSING"
                            ? "Đang nạp RAG"
                            : paper.processingStatus === "FAILED"
                              ? "RAG: Lỗi"
                              : "Chưa nạp RAG"}
                      </span>
                      {Number(paper.citationCount) > 0 && (
                        <span
                          style={{
                            fontSize: "11px",
                            fontWeight: 600,
                            color: "#b45309",
                            background: "#fffbeb",
                            border: "1px solid #fde68a",
                            padding: "1px 6px",
                            borderRadius: "9999px",
                          }}
                        >
                          Trích dẫn: {paper.citationCount}
                        </span>
                      )}
                      {paper.doi && (
                        <span
                          style={{
                            fontSize: "11px",
                            fontFamily: "monospace",
                            color: "#94a3b8",
                          }}
                        >
                          {paper.doi}
                        </span>
                      )}
                      {paper.venue && (
                        <>
                          <span style={{ color: "#cbd5e1" }}>•</span>
                          <span style={{ fontSize: "11px", color: "#64748b" }}>
                            {paper.venue}
                          </span>
                        </>
                      )}
                    </div>
                    <h4
                      onClick={() => handleViewPaper(paper)}
                      className="project-reference-title"
                      style={{ cursor: "pointer" }}
                    >
                      {paper.title}
                    </h4>
                    <p className="project-reference-authors">
                      {Array.isArray(paper.authors)
                        ? paper.authors
                            .map((a) => (typeof a === "string" ? a : a.name))
                            .join(", ")
                        : paper.authors}{" "}
                      {paper.year ? `(${paper.year})` : ""}
                    </p>
                  </div>

                  <div className="project-reference-actions">
                    <button
                      type="button"
                      onClick={() => handleCopyReferenceCitation(paper, "IEEE")}
                      className="project-btn-cite"
                      title="Sao chép trích dẫn chuẩn IEEE"
                    >
                      IEEE
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyReferenceCitation(paper, "APA")}
                      className="project-btn-cite"
                      title="Sao chép trích dẫn chuẩn APA 7th"
                    >
                      APA
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAiOpen(true);
                        sendAiMessage(
                          `Tóm tắt các phát hiện và đóng góp cốt lõi của bài báo "${paper.title}" trong ngữ cảnh dự án "${project.name}"`,
                          {
                            mode: "PAPER_SUMMARY",
                            projectId: Number(project.id),
                            docId: paper.researchDocumentId || Number(paper.id),
                          },
                        );
                      }}
                      className="project-btn-ai"
                      title="Tóm tắt bài báo bằng Trợ lý AI"
                    >
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px" }}
                      >
                        auto_awesome
                      </span>
                      <span>Tóm tắt AI</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleViewPaper(paper)}
                      className="project-btn-secondary"
                    >
                      Xem chi tiết
                    </button>
                    {(paper.processingStatus !== "COMPLETED" ||
                      (hasValidPdfUrl(paper.pdfUrl) && !paper.hasFullText)) &&
                      Boolean(paper.researchDocumentId) && (
                        <button
                          type="button"
                          disabled={syncingRag || syncingDocId !== null}
                          onClick={() =>
                            handleSyncSingleDocRag(paper.researchDocumentId)
                          }
                          className="project-btn-secondary"
                          style={{ padding: "0.375rem" }}
                          title={
                            paper.processingStatus === "COMPLETED" &&
                            !paper.hasFullText
                              ? "Thử bóc tách lại toàn văn PDF cho AI RAG"
                              : "Nạp tài liệu này vào bộ nhớ AI / RAG"
                          }
                        >
                          <span
                            className="material-symbols-outlined"
                            style={{ fontSize: "16px", color: "#5138d6" }}
                          >
                            {syncingDocId === paper.researchDocumentId
                              ? "hourglass_top"
                              : "sync"}
                          </span>
                        </button>
                      )}
                    {hasValidPdfUrl(paper.pdfUrl) && (
                      <a
                        href={paper.pdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="project-btn-secondary"
                        style={{ padding: "0.375rem" }}
                        title="Mở PDF toàn văn"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "16px", color: "#dc2626" }}
                        >
                          picture_as_pdf
                        </span>
                      </a>
                    )}
                    {project.status === "ACTIVE" && Boolean(paper.researchDocumentId) && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (
                            !window.confirm(
                              `Gỡ tài liệu "${paper.title}" khỏi dự án này?`,
                            )
                          ) {
                            return;
                          }
                          const ok = await removePaperFromProject(
                            project.id,
                            paper.researchDocumentId,
                          );
                          if (ok) {
                            setDbReferences((prev) =>
                              prev.filter(
                                (item) =>
                                  item.researchDocumentId !==
                                  paper.researchDocumentId,
                              ),
                            );
                            setProject((prev) => {
                              if (!prev) return prev;
                              const next = {
                                ...prev,
                                referencesCount: Math.max(
                                  0,
                                  (prev.referencesCount || 0) - 1,
                                ),
                              };
                              syncProjectToSession(next);
                              return next;
                            });
                          }
                        }}
                        className="project-btn-secondary"
                        style={{
                          padding: "0.375rem",
                          color: "#dc2626",
                          borderColor: "#fecaca",
                        }}
                        title="Gỡ tài liệu khỏi dự án"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "16px" }}
                        >
                          link_off
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {filteredProjectPapers.length === 0 && (
                <div className="project-pane-empty">
                  {projectPapers.length === 0
                    ? "Chưa có tài liệu nào được liên kết vào dự án này."
                    : "Không tìm thấy tài liệu nào khớp với từ khóa lọc."}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 2: Manuscripts */}
        {activeTab === "manuscripts" && (
          <div className="project-tab-pane">
            <div className="project-tab-pane-header">
              <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
                <span className="project-pane-title">
                  Bản thảo khoa học của dự án
                </span>
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    fontSize: "0.75rem",
                    color: "#64748b",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={showArchivedPapers}
                    onChange={(e) => setShowArchivedPapers(e.target.checked)}
                  />
                  <span>Hiện bản thảo đã ẩn</span>
                </label>
              </div>
              {project.status === "ACTIVE" ? (
                <button
                  type="button"
                  onClick={() => openManuscriptModal(project)}
                  className="project-pane-add-btn"
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px" }}
                  >
                    add
                  </span>
                  <span>Tạo bản thảo mới</span>
                </button>
              ) : (
                <span style={{ fontSize: "0.75rem", color: "#b45309", fontWeight: 500 }}>
                  Dự án không ACTIVE — đang ở chế độ Chỉ xem &amp; Xuất PDF
                </span>
              )}
            </div>

            {loadingPapersList ? (
              <div className="project-pane-empty">Đang tải danh sách bản thảo...</div>
            ) : (
              <div className="project-manuscripts-grid">
                {projectManuscripts.map((ms) => {
                  const statusMeta = PAPER_STATUS_OPTIONS.find(
                    (opt) => opt.value === ms.status,
                  ) || PAPER_STATUS_OPTIONS[0];
                  const editorUrl = `/projects/${project.id}/manuscripts/${ms.id}`;
                  return (
                    <div key={ms.id} className="project-manuscript-card">
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "0.5rem",
                          flexWrap: "wrap",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                          <span className="project-manuscript-tag">
                            {ms.template_name || "Soạn thảo tự do"}
                          </span>
                          <Badge variant={statusMeta.badgeVariant} size="sm">
                            {ms.status_label || statusMeta.label}
                          </Badge>
                        </div>
                        <span className="project-manuscript-status">
                          <span
                            className="material-symbols-outlined"
                            style={{ fontSize: "14px" }}
                          >
                            history_toggle_off
                          </span>
                          v{ms.latest_version_number || 1} • {ms.citation_style || "IEEE"}
                        </span>
                      </div>

                      <h4
                        onClick={() => navigate(editorUrl)}
                        className="project-manuscript-title"
                      >
                        {ms.title}
                      </h4>

                      <div style={{ fontSize: "11px", color: "#64748b" }}>
                        Khởi tạo bởi: <strong>{ms.created_by_name}</strong> • Cập nhật: {ms.updated_at}
                      </div>

                      <div className="project-manuscript-footer">
                        <span>
                          {ms.word_count || 0} từ • {ms.citations_count || 0} trích dẫn
                        </span>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                          {project.status === "ACTIVE" &&
                            ms.can_delete &&
                            ms.status !== "ARCHIVED" && (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (
                                    !window.confirm(
                                      `Đóng & ẩn bản thảo "${ms.title}"? (Bạn có thể tích "Hiện bản thảo đã ẩn" để khôi phục bất cứ lúc nào.)`,
                                    )
                                  ) {
                                    return;
                                  }
                                  try {
                                    await archivePaper(project.id, ms.id);
                                    loadProjectManuscripts();
                                  } catch (err) {
                                    showToast(err.message || "Lỗi khi đóng & ẩn bản thảo", "error");
                                  }
                                }}
                                className="project-btn-secondary"
                                style={{ padding: "0.25rem 0.5rem", color: "#dc2626", borderColor: "#fecaca" }}
                                title="Đóng & ẩn bản thảo (xóa mềm)"
                              >
                                Đóng &amp; Ẩn
                              </button>
                            )}
                          {project.status === "ACTIVE" &&
                            ms.can_delete &&
                            ms.status === "ARCHIVED" && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await updatePaperMeta(
                                      project.id,
                                      ms.id,
                                      { status: "DRAFT" },
                                      { deltaManuscriptCount: 1 },
                                    );
                                    showToast("Đã khôi phục bản thảo!", "success");
                                    loadProjectManuscripts();
                                  } catch (err) {
                                    showToast(err.message || "Lỗi khi khôi phục bản thảo", "error");
                                  }
                                }}
                                className="project-btn-secondary"
                                style={{ padding: "0.25rem 0.5rem", color: "#059669", borderColor: "#a7f3d0" }}
                              >
                                Khôi phục
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => navigate(editorUrl)}
                            className="project-btn-editor"
                          >
                            {project.status === "ACTIVE" && ms.status !== "ARCHIVED"
                              ? "Mở trình soạn thảo"
                              : "Xem & Xuất PDF"}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {projectManuscripts.length === 0 && (
                  <div className="project-pane-empty">
                    Chưa có bản thảo nào trong dự án này. Hãy bấm &ldquo;Tạo bản thảo mới&rdquo; để bắt đầu viết bài báo khoa học!
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Project Tasks Kanban */}
        {activeTab === "tasks" && (
          <ProjectTaskKanban
            project={project}
            refreshSignal={taskRefreshKey}
            onProgressSync={handleTaskProgressSync}
          />
        )}
      </div>

      {/* Modal Chỉnh sửa đề tài (chỉ dành cho Chủ nhiệm đề tài) */}
      {project && project.isOwner && (
        <EditProjectModal
          isOpen={isEditModalOpen}
          onClose={() => setEditModalOpen(false)}
          project={project}
          onProjectUpdated={handleProjectUpdated}
        />
      )}

      {/* Modal Quản lý thành viên */}
      {project && (
        <ProjectMemberModal
          isOpen={isMemberModalOpen}
          onClose={() => setMemberModalOpen(false)}
          project={project}
          onMemberCountChanged={handleMemberCountChanged}
        />
      )}
    </div>
  );
};
export { ProjectDetailPage };

// 💡 [IDEA - 23/11]: Bibtex cần phải thêm vào nếu muốn trích dẫn Còn AIsummary sẽ tìm hiểu thêm
// - Chi tiết : Bibtex để định dạng trích dẫn dùng để trích dẫn và copy
// - Tác động : trang paper cần nó
