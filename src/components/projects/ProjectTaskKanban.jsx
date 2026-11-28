import { useState, useEffect, useCallback, useMemo } from "react";
import { useApp } from "../../context/AppContext";
import { API_BASE } from "../../context/features/useProjectFeature";
import {
  ProjectTaskModal,
  TASK_TYPE_OPTIONS,
} from "../modals/ProjectTaskModal";
import "./ProjectTaskKanban.css";

const KANBAN_COLUMNS = [
  { key: "TODO", label: "Chờ thực hiện", dotClass: "kanban-dot-todo" },
  {
    key: "IN_PROGRESS",
    label: "Đang thực hiện",
    dotClass: "kanban-dot-in_progress",
  },
  { key: "REVIEW", label: "Chờ nghiệm thu", dotClass: "kanban-dot-review" },
  { key: "DONE", label: "Đã hoàn thành", dotClass: "kanban-dot-done" },
];

const formatDateShort = (dateStr) => {
  if (!dateStr) return "Chưa đặt";
  const parts = String(dateStr).split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bảng Kanban 4 cột quản lý công việc thành viên trong dự án
// - Cách hoạt động : Tải danh sách task từ GET /api/projects/:id/tasks, phân nhóm theo
//                    4 trạng thái (TODO/IN_PROGRESS/REVIEW/DONE) và hiển thị thao tác
//                    theo đúng vai trò (Owner/Assignee/Thành viên) và trạng thái dự án
// - Lưu ý          : Tự động đồng bộ ngược tiến độ % lên Hero Card sau mỗi thay đổi
// --------------------------------------------------------------------------
export const ProjectTaskKanban = ({
  project,
  refreshSignal = 0,
  onProgressSync,
}) => {
  const { showToast } = useApp();
  const isOwner = Boolean(project?.isOwner);
  const isProjectActive = project?.status === "ACTIVE";

  const [tasks, setTasks] = useState([]);
  const [summary, setSummary] = useState({
    totalTasks: project?.totalTasks || 0,
    doneTasks: project?.completedTasks || 0,
    overdueTasks: 0,
    cancelledTasks: 0,
    progress: project?.progress || 0,
  });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);
  const [busyTaskId, setBusyTaskId] = useState(null);

  // Bộ lọc hiển thị trên bảng Kanban
  const [searchKeyword, setSearchKeyword] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [scopeFilter, setScopeFilter] = useState("ALL");
  const [showCancelled, setShowCancelled] = useState(false);

  // State điều khiển Modal Tạo / Sửa / Chi tiết Minh chứng
  const [modalState, setModalState] = useState({
    isOpen: false,
    mode: "create",
    task: null,
  });

  const fetchTasks = useCallback(
    async ({ silent = false } = {}) => {
      if (!project?.id) return;
      if (!silent) {
        setLoading(true);
        setErrorMsg(null);
      }
      try {
        const params = new URLSearchParams({
          include_cancelled: showCancelled ? "true" : "false",
        });
        const res = await fetch(
          `${API_BASE}/api/projects/${project.id}/tasks?${params.toString()}`,
          {
            method: "GET",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            data.message || "Không thể tải danh sách công việc của dự án.",
          );
        }

        const nextTasks = Array.isArray(data.tasks) ? data.tasks : [];
        const nextSummary = {
          totalTasks: Number(data.total_tasks) || 0,
          doneTasks: Number(data.done_tasks) || 0,
          overdueTasks: Number(data.overdue_tasks) || 0,
          cancelledTasks: Number(data.cancelled_tasks) || 0,
          progress: Number(data.progress) || 0,
        };

        setTasks(nextTasks);
        setSummary(nextSummary);
        if (onProgressSync) {
          onProgressSync(nextSummary);
        }
      } catch (err) {
        if (!silent) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Lỗi tải danh sách công việc.",
          );
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [project?.id, showCancelled, onProgressSync],
  );

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks, refreshSignal]);

  const handleClaimTask = async (task) => {
    if (!isProjectActive || busyTaskId) return;
    try {
      setBusyTaskId(task.id);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/claim`,
        {
          method: "POST",
          credentials: "include",
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể nhận công việc.");
      }
      showToast(
        `Bạn đã nhận việc "${data.title}" — chuyển sang Đang thực hiện.`,
        "success",
      );
      setModalState((prev) =>
        prev.isOpen && prev.task?.id === data.id
          ? { ...prev, task: data }
          : prev,
      );
      await fetchTasks({ silent: true });
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Không thể nhận việc.",
        "error",
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleStatusChange = async (task, nextStatus) => {
    if (!isProjectActive || busyTaskId) return;
    if (nextStatus === "CANCELLED") {
      const confirmed = window.confirm(
        `Bạn có chắc chắn muốn hủy công việc "${task.title}" không? Công việc đã hủy sẽ không tính vào mẫu số tiến độ dự án.`,
      );
      if (!confirmed) return;
    }

    try {
      setBusyTaskId(task.id);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/status`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể cập nhật trạng thái.");
      }

      const toastMsgMap = {
        IN_PROGRESS:
          task.status === "REVIEW"
            ? "Đã trả công việc về trạng thái Đang thực hiện để chỉnh sửa."
            : "Công việc đã chuyển sang Đang thực hiện.",
        REVIEW: "Đã nộp công việc chờ Chủ nhiệm đề tài nghiệm thu!",
        DONE: "Đã duyệt hoàn thành và kết toán công việc!",
        CANCELLED: "Đã hủy công việc.",
        TODO: "Đã mở lại công việc về trạng thái Chờ thực hiện.",
      };
      showToast(
        toastMsgMap[nextStatus] || "Đã cập nhật trạng thái công việc.",
        nextStatus === "CANCELLED" ? "info" : "success",
      );

      setModalState((prev) =>
        prev.isOpen && prev.task?.id === data.id
          ? { ...prev, task: data }
          : prev,
      );
      await fetchTasks({ silent: true });
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Lỗi khi chuyển trạng thái.",
        "error",
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleTaskSavedFromModal = async (savedTask) => {
    setModalState((prev) =>
      prev.isOpen && prev.mode === "detail" && prev.task?.id === savedTask.id
        ? { ...prev, task: savedTask }
        : prev,
    );
    await fetchTasks({ silent: true });
  };

  const filteredTasks = useMemo(() => {
    const keyword = searchKeyword.trim().toLowerCase();
    return tasks.filter((t) => {
      if (typeFilter !== "ALL" && t.task_type !== typeFilter) return false;

      if (scopeFilter === "MINE" && !t.is_assignee) return false;
      if (scopeFilter === "OPEN" && !t.can_claim) return false;
      if (scopeFilter === "INDIVIDUAL" && t.work_mode !== "INDIVIDUAL") {
        return false;
      }
      if (scopeFilter === "GROUP" && t.work_mode !== "GROUP") return false;

      if (keyword) {
        const hay = `${t.title} ${t.description || ""}`.toLowerCase();
        if (!hay.includes(keyword)) return false;
      }
      return true;
    });
  }, [tasks, searchKeyword, typeFilter, scopeFilter]);

  const cancelledTasksList = useMemo(
    () => filteredTasks.filter((t) => t.status === "CANCELLED"),
    [filteredTasks],
  );

  return (
    <div className="project-tab-pane">
      <div className="kanban-wrapper">
        {!isProjectActive && (
          <div className="kanban-readonly-banner">
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              lock
            </span>
            <span>
              Dự án hiện không ở trạng thái Đang tiến hành (ACTIVE). Bảng công
              việc đang ở chế độ Chỉ xem — không thể tạo mới, nhận việc hoặc
              chuyển trạng thái.
            </span>
          </div>
        )}

        {/* Thanh công cụ lọc và nút tạo task (chỉ Owner khi dự án ACTIVE) */}
        <div className="kanban-toolbar">
          <div className="kanban-filters">
            <input
              type="text"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder="Tìm tên hoặc mô tả công việc..."
              className="kanban-search-input"
            />
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="kanban-select"
              aria-label="Lọc theo loại công việc"
            >
              <option value="ALL">Tất cả loại việc</option>
              {TASK_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value)}
              className="kanban-select"
              aria-label="Lọc theo hình thức phân công"
            >
              <option value="ALL">Mọi công việc</option>
              <option value="MINE">Việc của tôi</option>
              <option value="OPEN">Task mở còn chỗ</option>
              <option value="INDIVIDUAL">Làm cá nhân</option>
              <option value="GROUP">Làm theo nhóm</option>
            </select>
            <label className="kanban-toggle-label">
              <input
                type="checkbox"
                checked={showCancelled}
                onChange={(e) => setShowCancelled(e.target.checked)}
              />
              <span>Hiện việc đã hủy ({summary.cancelledTasks})</span>
            </label>
          </div>

          {isOwner && isProjectActive && (
            <button
              type="button"
              onClick={() =>
                setModalState({ isOpen: true, mode: "create", task: null })
              }
              className="project-btn-primary"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "16px" }}
              >
                add_task
              </span>
              <span>Giao công việc mới</span>
            </button>
          )}
        </div>

        {/* Thống kê nhanh */}
        <div className="kanban-summary-strip">
          <span className="kanban-summary-item">
            Tiến độ kết toán: <strong>{summary.progress}%</strong> (
            {summary.doneTasks}/{summary.totalTasks} công việc hợp lệ)
          </span>
          <span
            className={`kanban-summary-item ${summary.overdueTasks > 0 ? "is-overdue" : ""}`}
          >
            Quá hạn: <strong>{summary.overdueTasks}</strong>
          </span>
        </div>

        {loading ? (
          <div className="project-pane-empty">
            Đang tải bảng công việc Kanban...
          </div>
        ) : errorMsg ? (
          <div className="project-pane-empty" style={{ color: "#dc2626" }}>
            {errorMsg}
          </div>
        ) : (
          <>
            {/* Bảng Kanban 4 cột */}
            <div className="kanban-board">
              {KANBAN_COLUMNS.map((col) => {
                const colTasks = filteredTasks.filter(
                  (t) => t.status === col.key,
                );
                return (
                  <section key={col.key} className="kanban-column">
                    <header className="kanban-column-header">
                      <div className="kanban-column-title-wrap">
                        <span
                          className={`kanban-column-dot ${col.dotClass}`}
                        />
                        <h4 className="kanban-column-title">{col.label}</h4>
                      </div>
                      <span className="kanban-column-count">
                        {colTasks.length}
                      </span>
                    </header>

                    <div className="kanban-column-body">
                      {colTasks.length === 0 ? (
                        <div className="kanban-column-empty">
                          Chưa có công việc ở mục này.
                        </div>
                      ) : (
                        colTasks.map((task) => {
                          const isBusy = busyTaskId === task.id;
                          const isFrozen =
                            task.status === "DONE" ||
                            task.status === "CANCELLED";
                          const assignees = task.assignees || [];
                          const mediaCount = (task.media || []).length;

                          return (
                            <article
                              key={task.id}
                              className={`kanban-card ${task.is_overdue ? "is-overdue" : ""}`}
                            >
                              <div className="kanban-card-top">
                                <div className="kanban-card-tags">
                                  <span className="kanban-tag kanban-tag-type">
                                    {task.task_type_label}
                                  </span>
                                  <span className="kanban-tag kanban-tag-mode">
                                    {task.work_mode_label} {assignees.length}/
                                    {task.max_assignees}
                                  </span>
                                  {task.is_overdue && (
                                    <span className="kanban-tag kanban-tag-overdue">
                                      Quá hạn
                                    </span>
                                  )}
                                </div>

                                {isOwner && isProjectActive && !isFrozen && (
                                  <div className="kanban-card-icon-actions">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setModalState({
                                          isOpen: true,
                                          mode: "edit",
                                          task,
                                        })
                                      }
                                      className="kanban-icon-btn"
                                      title="Chỉnh sửa công việc"
                                    >
                                      <span
                                        className="material-symbols-outlined"
                                        style={{ fontSize: "15px" }}
                                      >
                                        edit
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleStatusChange(task, "CANCELLED")
                                      }
                                      disabled={isBusy}
                                      className="kanban-icon-btn is-danger"
                                      title="Hủy công việc"
                                    >
                                      <span
                                        className="material-symbols-outlined"
                                        style={{ fontSize: "15px" }}
                                      >
                                        cancel
                                      </span>
                                    </button>
                                  </div>
                                )}
                              </div>

                              <h5
                                onClick={() =>
                                  setModalState({
                                    isOpen: true,
                                    mode: "detail",
                                    task,
                                  })
                                }
                                className="kanban-card-title"
                              >
                                {task.title}
                              </h5>

                              {task.description && (
                                <p className="kanban-card-desc">
                                  {task.description}
                                </p>
                              )}

                              <div className="kanban-card-meta">
                                <span
                                  className={`kanban-deadline ${task.is_overdue ? "is-overdue" : ""}`}
                                >
                                  <span
                                    className="material-symbols-outlined"
                                    style={{ fontSize: "14px" }}
                                  >
                                    event
                                  </span>
                                  <span>{formatDateShort(task.due_date)}</span>
                                </span>

                                <span
                                  onClick={() =>
                                    setModalState({
                                      isOpen: true,
                                      mode: "detail",
                                      task,
                                    })
                                  }
                                  className="kanban-media-count"
                                  title="Xem chi tiết & đính kèm minh chứng"
                                >
                                  <span
                                    className="material-symbols-outlined"
                                    style={{ fontSize: "14px" }}
                                  >
                                    attach_file
                                  </span>
                                  <span>{mediaCount}</span>
                                </span>
                              </div>

                              <div className="kanban-assignees">
                                {assignees.length > 0 ? (
                                  assignees.map((a) => (
                                    <span
                                      key={a.user_id}
                                      className="kanban-assignee-pill"
                                    >
                                      {a.user_name}
                                    </span>
                                  ))
                                ) : (
                                  <span className="kanban-assignee-open">
                                    Task mở — Chưa có người nhận
                                  </span>
                                )}
                              </div>

                              <div className="kanban-card-footer">
                                {isProjectActive && task.can_claim && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleClaimTask(task)}
                                    className="kanban-action-btn kanban-btn-primary"
                                  >
                                    Nhận việc
                                  </button>
                                )}

                                {isProjectActive &&
                                  task.status === "TODO" &&
                                  (isOwner || task.is_assignee) && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        handleStatusChange(task, "IN_PROGRESS")
                                      }
                                      className="kanban-action-btn kanban-btn-ghost"
                                    >
                                      Bắt đầu làm
                                    </button>
                                  )}

                                {isProjectActive &&
                                  task.status === "IN_PROGRESS" &&
                                  (isOwner || task.is_assignee) && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          handleStatusChange(task, "REVIEW")
                                        }
                                        className="kanban-action-btn kanban-btn-primary"
                                      >
                                        Nộp nghiệm thu
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setModalState({
                                            isOpen: true,
                                            mode: "detail",
                                            task,
                                          })
                                        }
                                        className="kanban-action-btn kanban-btn-ghost"
                                      >
                                        Minh chứng
                                      </button>
                                    </>
                                  )}

                                {isProjectActive &&
                                  isOwner &&
                                  (task.status === "TODO" ||
                                    task.status === "IN_PROGRESS") && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        handleStatusChange(task, "DONE")
                                      }
                                      className="kanban-action-btn kanban-btn-success"
                                      title="Chủ nhiệm kết toán hoàn thành nhanh"
                                    >
                                      Kết toán
                                    </button>
                                  )}

                                {isProjectActive &&
                                  task.status === "REVIEW" &&
                                  (isOwner ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          handleStatusChange(task, "DONE")
                                        }
                                        className="kanban-action-btn kanban-btn-success"
                                      >
                                        Duyệt xong
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          handleStatusChange(
                                            task,
                                            "IN_PROGRESS",
                                          )
                                        }
                                        className="kanban-action-btn kanban-btn-warning"
                                      >
                                        Yêu cầu sửa
                                      </button>
                                    </>
                                  ) : (
                                    <span className="kanban-wait-note">
                                      Chờ Chủ nhiệm duyệt
                                    </span>
                                  ))}

                                {task.status === "DONE" && (
                                  <>
                                    <span className="kanban-locked-note">
                                      <span
                                        className="material-symbols-outlined"
                                        style={{ fontSize: "14px" }}
                                      >
                                        verified
                                      </span>
                                      Đã kết toán
                                    </span>
                                    {isProjectActive && isOwner && (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          handleStatusChange(
                                            task,
                                            assignees.length > 0
                                              ? "IN_PROGRESS"
                                              : "TODO",
                                          )
                                        }
                                        className="kanban-action-btn kanban-btn-warning"
                                      >
                                        Mở lại
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            </article>
                          );
                        })
                      )}
                    </div>
                  </section>
                );
              })}
            </div>

            {showCancelled && cancelledTasksList.length > 0 && (
              <div className="kanban-cancelled-section">
                <h4 className="kanban-cancelled-title">
                  Công việc đã hủy ({cancelledTasksList.length})
                </h4>
                <div className="kanban-cancelled-list">
                  {cancelledTasksList.map((t) => (
                    <div key={t.id} className="kanban-cancelled-item">
                      <div>
                        <strong>{t.title}</strong>{" "}
                        <span style={{ color: "#64748b" }}>
                          ({t.task_type_label} • Hạn:{" "}
                          {formatDateShort(t.due_date)})
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: "8px" }}>
                        <button
                          type="button"
                          onClick={() =>
                            setModalState({
                              isOpen: true,
                              mode: "detail",
                              task: t,
                            })
                          }
                          className="kanban-action-btn kanban-btn-ghost"
                        >
                          Chi tiết
                        </button>
                        {isProjectActive && isOwner && (
                          <button
                            type="button"
                            disabled={busyTaskId === t.id}
                            onClick={() => handleStatusChange(t, "TODO")}
                            className="kanban-action-btn kanban-btn-warning"
                          >
                            Khôi phục
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <ProjectTaskModal
        isOpen={modalState.isOpen}
        onClose={() =>
          setModalState({ isOpen: false, mode: "create", task: null })
        }
        mode={modalState.mode}
        project={project}
        task={modalState.task}
        isActionBusy={
          Boolean(modalState.task?.id) && busyTaskId === modalState.task.id
        }
        onTaskSaved={handleTaskSavedFromModal}
        onStatusChange={handleStatusChange}
        onClaimTask={handleClaimTask}
        onSwitchToEdit={(t) =>
          setModalState({ isOpen: true, mode: "edit", task: t })
        }
      />
    </div>
  );
};
