import { useEffect, useMemo, useState } from "react";
import { useApp } from "../../context/AppContext";
import { API_BASE, toProject } from "../../context/features/useProjectFeature";
import "./Modal.css";
import "./AddPaperToProjectModal.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa ID tài liệu khoa học trong DB từ đối tượng bài báo
// - Cách hoạt động : Ưu tiên researchDocumentId (nếu có); chỉ lấy id khi bài đã nằm trong hệ thống
// - Lưu ý          : Trả về 0 nếu là bài báo OpenAlex chưa từng lưu vào DB
// --------------------------------------------------------------------------
const resolveNumericDocId = (paper) => {
  if (!paper) return 0;
  const rawDocId = Number(paper.researchDocumentId || 0);
  if (Number.isFinite(rawDocId) && rawDocId > 0) return rawDocId;
  if (paper.inSystem) {
    const fallbackId = Number(paper.id || 0);
    if (Number.isFinite(fallbackId) && fallbackId > 0) return fallbackId;
  }
  return 0;
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal Checklist 2 chiều — Lưu hoặc Gỡ bài báo khỏi nhiều Dự án
// - Cách hoạt động : Tải danh sách dự án hoạt động và đồng bộ trạng thái đã lưu của bài báo
//                    qua GET /api/research/:id (nếu bài đã tồn tại trong DB). Mỗi dòng hiển thị
//                    nút "+ Lưu" hoặc "Gỡ bỏ" độc lập, giữ nguyên modal để thao tác hàng loạt.
// - Lưu ý          : Không tự đóng modal sau mỗi thao tác; đồng bộ trực tiếp qua usePaperFeature
// --------------------------------------------------------------------------
export const AddPaperToProjectModal = () => {
  const {
    addPaperModalOpen,
    closeAddPaperModal,
    paperForProject,
    projects,
    fetchProjects,
    addPaperToProject,
    removePaperFromProject,
    setProjectModalOpen,
  } = useApp();

  const [projectSearch, setProjectSearch] = useState("");
  const [modalProjects, setModalProjects] = useState([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [linkedIds, setLinkedIds] = useState(() => new Set());
  const [currentDocId, setCurrentDocId] = useState(0);
  const [busyProjectId, setBusyProjectId] = useState(null);

  // Khởi tạo trạng thái danh sách dự án & danh sách project_id đã liên kết khi mở modal
  useEffect(() => {
    if (!addPaperModalOpen || !paperForProject) return;

    let cancelled = false;
    setProjectSearch("");
    setBusyProjectId(null);

    const initialLinked = new Set(
      (Array.isArray(paperForProject.projects) ? paperForProject.projects : [])
        .map((p) => Number(p?.project_id ?? p?.id ?? 0))
        .filter((id) => Number.isFinite(id) && id > 0),
    );
    setLinkedIds(initialLinked);

    const initialDocId = resolveNumericDocId(paperForProject);
    setCurrentDocId(initialDocId);

    const loadModalContext = async () => {
      setLoadingProjects(true);
      try {
        const res = await fetch(`${API_BASE}/api/projects?limit=50`, {
          credentials: "include",
        });
        if (!cancelled && res.ok) {
          const data = await res.json();
          const list = Array.isArray(data?.projects)
            ? data.projects.map((item) => toProject(item))
            : [];
          setModalProjects(
            list.filter((p) => String(p.status || "").toUpperCase() !== "ARCHIVED"),
          );
        } else if (!cancelled) {
          setModalProjects(
            (projects || []).filter(
              (p) => String(p.status || "").toUpperCase() !== "ARCHIVED",
            ),
          );
        }
      } catch (err) {
        console.error("Lỗi khi tải danh sách dự án cho modal lưu bài báo:", err);
        if (!cancelled) {
          setModalProjects(
            (projects || []).filter(
              (p) => String(p.status || "").toUpperCase() !== "ARCHIVED",
            ),
          );
        }
      } finally {
        if (!cancelled) setLoadingProjects(false);
      }

      if (initialDocId > 0) {
        try {
          const detailRes = await fetch(
            `${API_BASE}/api/research/${initialDocId}`,
            { credentials: "include" },
          );
          if (!cancelled && detailRes.ok) {
            const detailData = await detailRes.json();
            const serverProjects = Array.isArray(detailData?.projects)
              ? detailData.projects
              : [];
            setLinkedIds(
              new Set(
                serverProjects
                  .map((p) => Number(p?.project_id ?? p?.id ?? 0))
                  .filter((id) => Number.isFinite(id) && id > 0),
              ),
            );
            const verifiedDocId = Number(detailData?.id || initialDocId);
            if (verifiedDocId > 0) setCurrentDocId(verifiedDocId);
          }
        } catch (err) {
          console.error("Không thể đồng bộ liên kết dự án của tài liệu:", err);
        }
      }
    };

    if (!projects || projects.length === 0) {
      fetchProjects?.();
    }
    loadModalContext();

    return () => {
      cancelled = true;
    };
  }, [addPaperModalOpen, paperForProject]);

  // Dự phòng cập nhật nếu context projects vừa thêm dự án mới trong lúc mở modal
  const availableProjects = useMemo(() => {
    const source = modalProjects.length > 0 ? modalProjects : projects || [];
    return source.filter(
      (p) => String(p.status || "").toUpperCase() !== "ARCHIVED",
    );
  }, [modalProjects, projects]);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    if (!q) return availableProjects;
    return availableProjects.filter((p) => {
      const name = String(p.name || p.project_name || "").toLowerCase();
      const code = String(p.code || p.project_code || "").toLowerCase();
      const category = String(p.category || "").toLowerCase();
      return name.includes(q) || code.includes(q) || category.includes(q);
    });
  }, [availableProjects, projectSearch]);

  if (!addPaperModalOpen || !paperForProject) return null;

  const handleSaveToProject = async (project) => {
    const projectId = Number(project?.id || 0);
    if (!projectId || busyProjectId !== null) return;

    setBusyProjectId(projectId);
    // Tham số đúng của addPaperToProject trong usePaperFeature là (paperOrId, projectId)
    const saved = await addPaperToProject(paperForProject, projectId);
    if (saved) {
      const wasLinked = linkedIds.has(projectId);
      setLinkedIds((prev) => {
        const next = new Set(prev);
        next.add(projectId);
        return next;
      });
      if (!wasLinked) {
        setModalProjects((prev) =>
          prev.map((p) => {
            if (Number(p.id) !== projectId) return p;
            const currentCount = Number(
              p.referencesCount ?? p.references_count ?? 0,
            );
            return {
              ...p,
              referencesCount: currentCount + 1,
              references_count: currentCount + 1,
            };
          }),
        );
      }
      const resolvedId = Number(
        saved.research_document_id ||
          saved.researchDocumentId ||
          saved.document?.id ||
          currentDocId ||
          0,
      );
      if (Number.isFinite(resolvedId) && resolvedId > 0) {
        setCurrentDocId(resolvedId);
      }
    }
    setBusyProjectId(null);
  };

  const handleRemoveFromProject = async (project) => {
    const projectId = Number(project?.id || 0);
    if (!projectId || !currentDocId || busyProjectId !== null) return;

    setBusyProjectId(projectId);
    const ok = await removePaperFromProject(projectId, currentDocId);
    if (ok) {
      setLinkedIds((prev) => {
        const next = new Set(prev);
        next.delete(projectId);
        return next;
      });
      setModalProjects((prev) =>
        prev.map((p) => {
          if (Number(p.id) !== projectId) return p;
          const nextCount = Math.max(
            0,
            Number(p.referencesCount ?? p.references_count ?? 0) - 1,
          );
          return {
            ...p,
            referencesCount: nextCount,
            references_count: nextCount,
          };
        }),
      );
    }
    setBusyProjectId(null);
  };

  const handleCreateNewProject = () => {
    closeAddPaperModal();
    setProjectModalOpen(true);
  };

  const paperYear = paperForProject.publication_year || paperForProject.year;
  const paperVenue = paperForProject.venue || "";

  return (
    <div className="modal-overlay" onClick={closeAddPaperModal}>
      <div
        className="modal-card modal-card-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Modal */}
        <div className="modal-header">
          <div className="modal-header-copy">
            <div className="modal-header-icon">
              <span className="material-symbols-outlined modal-header-icon-symbol">
                folder_special
              </span>
            </div>
            <div className="modal-title-wrap">
              <h3 className="modal-title">Quản lý lưu vào Dự án</h3>
              <p className="modal-subtitle">
                Chọn hoặc gỡ bài báo khỏi các dự án nghiên cứu của bạn
              </p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={closeAddPaperModal}
            aria-label="Đóng cửa sổ"
          >
            <span className="material-symbols-outlined modal-close-symbol">
              close
            </span>
          </button>
        </div>

        {/* Nội dung chính */}
        <div className="modal-body add-paper-modal-body">
          {/* Thẻ tóm tắt bài báo đang thao tác */}
          <div className="add-paper-target-card">
            <h4 className="add-paper-target-title">{paperForProject.title}</h4>
            <div className="add-paper-target-meta">
              {[paperVenue, paperYear].filter(Boolean).join(" • ") ||
                "Tài liệu học thuật"}
            </div>
          </div>

          <div className="add-paper-summary-bar">
            <span>
              Đang lưu tại <strong>{linkedIds.size}</strong> /{" "}
              {availableProjects.length} dự án khả dụng
            </span>
            {loadingProjects && <span>Đang đồng bộ danh sách...</span>}
          </div>

          {/* Ô tìm nhanh dự án khi người dùng tham gia nhiều hơn 5 dự án */}
          {availableProjects.length > 5 && (
            <div className="add-paper-search-wrap">
              <span className="material-symbols-outlined add-paper-search-icon">
                search
              </span>
              <input
                type="text"
                value={projectSearch}
                onChange={(e) => setProjectSearch(e.target.value)}
                placeholder="Tìm nhanh theo tên hoặc mã dự án..."
                className="add-paper-search-input"
              />
              {projectSearch && (
                <button
                  type="button"
                  onClick={() => setProjectSearch("")}
                  className="add-paper-search-clear"
                  aria-label="Xóa từ khóa tìm dự án"
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px" }}
                  >
                    close
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Danh sách dự án dạng Checklist 2 chiều */}
          <div className="add-paper-checklist">
            {filteredProjects.length === 0 ? (
              <div className="add-paper-empty-state">
                {availableProjects.length === 0
                  ? "Bạn chưa tham gia dự án nghiên cứu hoạt động nào."
                  : "Không tìm thấy dự án nào khớp từ khóa lọc."}
              </div>
            ) : (
              filteredProjects.map((project) => {
                const projectId = Number(project.id);
                const isLinked = linkedIds.has(projectId);
                const isBusy = busyProjectId === projectId;
                const projectStatus = String(
                  project.status || "ACTIVE",
                ).toUpperCase();
                const isProjectActive = projectStatus === "ACTIVE";
                const statusBadgeLabel =
                  project.statusLabel ||
                  (projectStatus === "ON_HOLD"
                    ? "Đang tạm dừng"
                    : projectStatus === "COMPLETED"
                      ? "Đã hoàn thành"
                      : "Không hoạt động");
                const projectName =
                  project.name || project.project_name || "Dự án không tên";
                const projectCode =
                  project.code || project.project_code || `PRJ-${projectId}`;
                const paperCount = Number(
                  project.referencesCount ?? project.references_count ?? 0,
                );

                return (
                  <div
                    key={projectId}
                    className={`add-paper-project-row ${isLinked ? "is-linked" : ""}`}
                  >
                    <div className="add-paper-project-info">
                      <div className="add-paper-project-top">
                        <span className="add-paper-project-name">
                          {projectName}
                        </span>
                        <span className="add-paper-project-code">
                          {projectCode}
                        </span>
                      </div>
                      <div className="add-paper-project-sub">
                        <span>{paperCount} tài liệu</span>
                        {!isProjectActive && (
                          <span className="add-paper-lock-pill">
                            <span
                              className="material-symbols-outlined"
                              style={{ fontSize: "13px" }}
                            >
                              lock
                            </span>
                            {statusBadgeLabel}
                          </span>
                        )}
                        {isLinked && (
                          <span className="add-paper-linked-pill">
                            <span
                              className="material-symbols-outlined"
                              style={{ fontSize: "14px" }}
                            >
                              check_circle
                            </span>
                            Đã lưu trong dự án
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="add-paper-row-actions">
                      {isLinked ? (
                        <button
                          type="button"
                          disabled={
                            busyProjectId !== null ||
                            !currentDocId ||
                            !isProjectActive
                          }
                          onClick={() => handleRemoveFromProject(project)}
                          className="add-paper-btn-remove"
                          title={
                            !isProjectActive
                              ? `Dự án ${statusBadgeLabel.toLowerCase()} — chế độ chỉ xem`
                              : "Gỡ tài liệu khỏi dự án này"
                          }
                        >
                          <span
                            className="material-symbols-outlined"
                            style={{ fontSize: "15px" }}
                          >
                            {isBusy ? "hourglass_top" : "bookmark_remove"}
                          </span>
                          <span>{isBusy ? "Đang gỡ..." : "Gỡ bỏ"}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyProjectId !== null || !isProjectActive}
                          onClick={() => handleSaveToProject(project)}
                          className="add-paper-btn-save"
                          title={
                            !isProjectActive
                              ? `Dự án ${statusBadgeLabel.toLowerCase()} — không thể lưu thêm`
                              : "Lưu tài liệu vào dự án này"
                          }
                        >
                          <span
                            className="material-symbols-outlined"
                            style={{ fontSize: "15px" }}
                          >
                            {isBusy ? "hourglass_top" : "bookmark_add"}
                          </span>
                          <span>{isBusy ? "Đang lưu..." : "+ Lưu"}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer: Tạo dự án mới hoặc Hoàn tất */}
          <div className="add-paper-footer">
            <button
              type="button"
              onClick={handleCreateNewProject}
              className="add-paper-create-btn"
            >
              <span className="material-symbols-outlined add-paper-create-icon">
                create_new_folder
              </span>
              <span>Tạo dự án mới</span>
            </button>
            <button
              type="button"
              onClick={closeAddPaperModal}
              className="add-paper-done-btn"
            >
              <span>Hoàn tất</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
