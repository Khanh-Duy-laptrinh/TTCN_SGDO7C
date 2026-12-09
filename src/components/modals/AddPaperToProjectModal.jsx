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

// Chuẩn hóa khóa duy nhất cho 1 bài báo (phục vụ theo dõi lưu hàng loạt)
const getTargetPaperKey = (paper) => {
  if (!paper) return "";
  return String(
    paper.id ||
      paper.researchDocumentId ||
      paper.openalexId ||
      paper.doi ||
      paper.title ||
      "",
  ).trim();
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal Checklist 2 chiều & Lưu hàng loạt — Lưu / Gỡ bài báo khỏi Dự án
// - Cách hoạt động :
//   1. Nếu nhận 1 bài báo: hiển thị Checklist 2 chiều "+ Lưu" / "Gỡ bỏ" theo từng dự án.
//   2. Nếu nhận mảng >= 2 bài báo: hiển thị chế độ lưu hàng loạt vào 1 dự án đích
//      (tự động bỏ qua bài đã tồn tại trong dự án đó và báo tổng kết cuối lượt).
// - Lưu ý          : Đồng bộ trực tiếp với API thật qua usePaperFeature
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
    showToast,
  } = useApp();

  const targetPapers = useMemo(() => {
    if (Array.isArray(paperForProject)) {
      return paperForProject.filter(Boolean);
    }
    return paperForProject ? [paperForProject] : [];
  }, [paperForProject]);

  const isBatchMode = targetPapers.length > 1;
  const singlePaper = targetPapers.length === 1 ? targetPapers[0] : null;

  const [projectSearch, setProjectSearch] = useState("");
  const [modalProjects, setModalProjects] = useState([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [linkedIds, setLinkedIds] = useState(() => new Set());
  const [batchLinkedByProject, setBatchLinkedByProject] = useState({});
  const [batchProgress, setBatchProgress] = useState(null);
  const [currentDocId, setCurrentDocId] = useState(0);
  const [busyProjectId, setBusyProjectId] = useState(null);

  // Khởi tạo trạng thái danh sách dự án & các liên kết đã có khi mở modal
  useEffect(() => {
    if (!addPaperModalOpen || targetPapers.length === 0) return;

    let cancelled = false;
    setProjectSearch("");
    setBusyProjectId(null);
    setBatchProgress(null);

    if (isBatchMode) {
      const nextMap = {};
      targetPapers.forEach((paper) => {
        const key = getTargetPaperKey(paper);
        if (!key) return;
        (Array.isArray(paper.projects) ? paper.projects : []).forEach((proj) => {
          const pid = Number(proj?.project_id ?? proj?.id ?? 0);
          if (Number.isFinite(pid) && pid > 0) {
            if (!nextMap[pid]) nextMap[pid] = new Set();
            nextMap[pid].add(key);
          }
        });
      });
      setBatchLinkedByProject(nextMap);
      setLinkedIds(new Set());
      setCurrentDocId(0);
    } else if (singlePaper) {
      const initialLinked = new Set(
        (Array.isArray(singlePaper.projects) ? singlePaper.projects : [])
          .map((p) => Number(p?.project_id ?? p?.id ?? 0))
          .filter((id) => Number.isFinite(id) && id > 0),
      );
      setLinkedIds(initialLinked);
      setBatchLinkedByProject({});
      setCurrentDocId(resolveNumericDocId(singlePaper));
    }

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

      const initialDocId = singlePaper ? resolveNumericDocId(singlePaper) : 0;
      if (!isBatchMode && initialDocId > 0) {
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
  }, [addPaperModalOpen, targetPapers, isBatchMode, singlePaper]);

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

  if (!addPaperModalOpen || targetPapers.length === 0) return null;

  const isBusyAny = busyProjectId !== null || batchProgress !== null;

  const handleSaveToProject = async (project) => {
    const projectId = Number(project?.id || 0);
    if (!projectId || isBusyAny || !singlePaper) return;

    setBusyProjectId(projectId);
    // Tham số đúng của addPaperToProject trong usePaperFeature là (paperOrId, projectId)
    const saved = await addPaperToProject(singlePaper, projectId);
    if (saved) {
      const wasLinked = linkedIds.has(projectId);
      setLinkedIds((prev) => {
        const next = new Set(prev);
        next.add(projectId);
        return next;
      });
      if (!wasLinked && !saved.__alreadyExists) {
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

  // Lưu hàng loạt tất cả bài báo đang chọn (chưa có sẵn) vào 1 dự án đích
  const handleBatchSaveToProject = async (project) => {
    const projectId = Number(project?.id || 0);
    if (!projectId || isBusyAny || !isBatchMode) return;

    const existingSet = batchLinkedByProject[projectId] || new Set();
    const missingPapers = targetPapers.filter(
      (p) => !existingSet.has(getTargetPaperKey(p)),
    );
    if (missingPapers.length === 0) {
      showToast?.("Tất cả bài báo đã chọn đều đã có trong dự án này.", "info");
      return;
    }

    setBusyProjectId(projectId);
    setBatchProgress({
      projectId,
      current: 0,
      total: missingPapers.length,
    });

    let addedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const newlyLinkedKeys = [];

    for (let i = 0; i < missingPapers.length; i += 1) {
      const paperItem = missingPapers[i];
      const saved = await addPaperToProject(paperItem, projectId, {
        silentToast: true,
      });
      setBatchProgress({
        projectId,
        current: i + 1,
        total: missingPapers.length,
      });

      if (saved) {
        newlyLinkedKeys.push(getTargetPaperKey(paperItem));
        if (saved.__alreadyExists) {
          skippedCount += 1;
        } else {
          addedCount += 1;
        }
      } else {
        failedCount += 1;
      }
    }

    if (newlyLinkedKeys.length > 0) {
      setBatchLinkedByProject((prev) => {
        const nextSet = new Set(prev[projectId] || []);
        newlyLinkedKeys.forEach((k) => {
          if (k) nextSet.add(k);
        });
        return { ...prev, [projectId]: nextSet };
      });
    }

    if (addedCount > 0) {
      setModalProjects((prev) =>
        prev.map((p) => {
          if (Number(p.id) !== projectId) return p;
          const currentCount = Number(
            p.referencesCount ?? p.references_count ?? 0,
          );
          return {
            ...p,
            referencesCount: currentCount + addedCount,
            references_count: currentCount + addedCount,
          };
        }),
      );
    }

    const projectCode =
      project.code || project.project_code || `PRJ-${projectId}`;
    if (failedCount === 0) {
      if (addedCount > 0) {
        const extraNote =
          skippedCount > 0 ? ` (${skippedCount} bài đã có sẵn).` : "!";
        showToast?.(
          `Đã lưu thêm ${addedCount} bài báo vào dự án ${projectCode}${extraNote}`,
          "success",
        );
      } else {
        showToast?.(
          `Cả ${skippedCount} bài báo đều đã tồn tại sẵn trong dự án ${projectCode}.`,
          "info",
        );
      }
    } else {
      showToast?.(
        `Đã lưu ${addedCount} bài vào ${projectCode}, ${failedCount} bài không thể lưu.`,
        addedCount > 0 ? "info" : "error",
      );
    }

    setBatchProgress(null);
    setBusyProjectId(null);
  };

  const handleRemoveFromProject = async (project) => {
    const projectId = Number(project?.id || 0);
    if (!projectId || !currentDocId || isBusyAny) return;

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
    if (isBusyAny) return;
    closeAddPaperModal();
    setProjectModalOpen(true);
  };

  const paperYear = singlePaper?.publication_year || singlePaper?.year;
  const paperVenue = singlePaper?.venue || "";

  return (
    <div
      className="modal-overlay"
      onClick={() => {
        if (!isBusyAny) closeAddPaperModal();
      }}
    >
      <div
        className="modal-card modal-card-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Modal */}
        <div className="modal-header">
          <div className="modal-header-copy">
            <div className="modal-header-icon">
              <span className="material-symbols-outlined modal-header-icon-symbol">
                {isBatchMode ? "library_add" : "folder_special"}
              </span>
            </div>
            <div className="modal-title-wrap">
              <h3 className="modal-title">
                {isBatchMode
                  ? `Lưu hàng loạt (${targetPapers.length} bài báo)`
                  : "Quản lý lưu vào Dự án"}
              </h3>
              <p className="modal-subtitle">
                {isBatchMode
                  ? "Chọn dự án nghiên cứu đang hoạt động để thêm cùng lúc toàn bộ bài đã chọn"
                  : "Chọn hoặc gỡ bài báo khỏi các dự án nghiên cứu của bạn"}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isBusyAny}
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
          {/* Thẻ tóm tắt bài báo hoặc danh sách bài báo đang thao tác */}
          {isBatchMode ? (
            <div className="add-paper-target-card">
              <div className="add-paper-batch-head">
                <span className="add-paper-batch-pill">
                  {targetPapers.length} bài báo đã chọn
                </span>
                <span className="add-paper-target-meta">
                  Bài nào đã có sẵn trong dự án sẽ tự động được bỏ qua
                </span>
              </div>
              <ul className="add-paper-batch-preview">
                {targetPapers.slice(0, 4).map((item, idx) => (
                  <li key={getTargetPaperKey(item) || idx}>{item.title}</li>
                ))}
                {targetPapers.length > 4 && (
                  <li className="more-items">
                    + {targetPapers.length - 4} bài báo khác...
                  </li>
                )}
              </ul>
            </div>
          ) : (
            <div className="add-paper-target-card">
              <h4 className="add-paper-target-title">{singlePaper.title}</h4>
              <div className="add-paper-target-meta">
                {[paperVenue, paperYear].filter(Boolean).join(" • ") ||
                  "Tài liệu học thuật"}
              </div>
            </div>
          )}

          <div className="add-paper-summary-bar">
            {isBatchMode ? (
              <span>
                {batchProgress
                  ? `Đang lưu ${batchProgress.current}/${batchProgress.total} bài báo...`
                  : `Có ${availableProjects.length} dự án trong danh sách của bạn`}
              </span>
            ) : (
              <span>
                Đang lưu tại <strong>{linkedIds.size}</strong> /{" "}
                {availableProjects.length} dự án khả dụng
              </span>
            )}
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

          {/* Danh sách dự án dạng Checklist 2 chiều hoặc Đích lưu hàng loạt */}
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

                // Tính số bài đã lưu / còn thiếu riêng cho chế độ hàng loạt vs chế độ 1 bài
                const batchLinkedSet = batchLinkedByProject[projectId];
                const batchLinkedCount = batchLinkedSet ? batchLinkedSet.size : 0;
                const batchMissingCount = Math.max(
                  0,
                  targetPapers.length - batchLinkedCount,
                );
                const isLinked = isBatchMode
                  ? batchMissingCount === 0
                  : linkedIds.has(projectId);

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
                        {isBatchMode ? (
                          batchMissingCount === 0 ? (
                            <span className="add-paper-linked-pill">
                              <span
                                className="material-symbols-outlined"
                                style={{ fontSize: "14px" }}
                              >
                                check_circle
                              </span>
                              Đã có đủ {targetPapers.length} bài
                            </span>
                          ) : batchLinkedCount > 0 ? (
                            <span className="add-paper-partial-pill">
                              Đã có {batchLinkedCount}/{targetPapers.length} bài
                            </span>
                          ) : null
                        ) : (
                          isLinked && (
                            <span className="add-paper-linked-pill">
                              <span
                                className="material-symbols-outlined"
                                style={{ fontSize: "14px" }}
                              >
                                check_circle
                              </span>
                              Đã lưu trong dự án
                            </span>
                          )
                        )}
                      </div>
                    </div>

                    <div className="add-paper-row-actions">
                      {isBatchMode ? (
                        isLinked ? (
                          <span className="add-paper-done-badge">
                            <span
                              className="material-symbols-outlined"
                              style={{ fontSize: "15px" }}
                            >
                              done_all
                            </span>
                            Đã lưu đủ
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusyAny || !isProjectActive}
                            onClick={() => handleBatchSaveToProject(project)}
                            className="add-paper-btn-save"
                            title={
                              !isProjectActive
                                ? `Dự án ${statusBadgeLabel.toLowerCase()} — không thể lưu thêm`
                                : `Lưu ${batchMissingCount} bài báo vào dự án này`
                            }
                          >
                            <span
                              className="material-symbols-outlined"
                              style={{ fontSize: "15px" }}
                            >
                              {isBusy ? "hourglass_top" : "library_add"}
                            </span>
                            <span>
                              {isBusy && batchProgress
                                ? `${batchProgress.current}/${batchProgress.total}...`
                                : `+ Lưu ${batchMissingCount} bài`}
                            </span>
                          </button>
                        )
                      ) : isLinked ? (
                        <button
                          type="button"
                          disabled={
                            isBusyAny || !currentDocId || !isProjectActive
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
                          disabled={isBusyAny || !isProjectActive}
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
              disabled={isBusyAny}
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
              disabled={isBusyAny}
              onClick={closeAddPaperModal}
              className="add-paper-done-btn"
            >
              <span>{isBusyAny ? "Đang lưu..." : "Hoàn tất"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
