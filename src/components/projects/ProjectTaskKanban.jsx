import { useState, useEffect, useCallback, useMemo } from "react";
import { useApp } from "../../context/AppContext";
import { API_BASE } from "../../context/features/useProjectFeature";
import {
  getMemberColor,
  buildMemberColorMap,
  buildMemberDisplayNameMap,
  getMemberDisplayName,
} from "../../utils/memberColors";
import {
  ProjectTaskModal,
  TASK_TYPE_OPTIONS,
  PRIORITY_OPTIONS,
} from "../modals/ProjectTaskModal";
import "../modals/Modal.css";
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

const PRIORITY_BADGE_CLASS = {
  URGENT: "kanban-priority-urgent",
  HIGH: "kanban-priority-high",
  MEDIUM: "kanban-priority-medium",
  LOW: "kanban-priority-low",
};

const formatDateShort = (dateStr) => {
  if (!dateStr) return "Chưa đặt";
  const parts = String(dateStr).split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bảng Kanban Kéo-Thả 4 cột chuẩn Doanh nghiệp cho Dự án NCKH
// - Cách hoạt động :
//   + Tải task theo phân quyền (Owner thấy 100%, Member chỉ thấy task được giao)
//   + Hiển thị thanh Workload màu định danh từng thành viên để lọc nhanh
//   + Hỗ trợ kéo-thả HTML5 Drag & Drop kèm kiểm tra quyền thả và Optimistic UI
//   + Bấm vào tên công việc mở Modal 2 cột (Subtasks, Minh chứng, Thảo luận)
// - Lưu ý          : Tự động đồng bộ tiến độ % dự án lên Hero Card sau mỗi thay đổi
// --------------------------------------------------------------------------
export const ProjectTaskKanban = ({
  project,
  refreshSignal = 0,
  onProgressSync,
}) => {
  const { showToast, user: currentUser, setAiOpen, sendAiMessage } = useApp();
  const isOwner = Boolean(project?.isOwner);
  const isProjectActive = project?.status === "ACTIVE";

  const [tasks, setTasks] = useState([]);
  const [members, setMembers] = useState([]);
  const [summary, setSummary] = useState({
    totalTasks: project?.totalTasks || 0,
    doneTasks: project?.completedTasks || 0,
    overdueTasks: 0,
    cancelledTasks: 0,
    progress: project?.progress || 0,
  });
  const [sendingReminders, setSendingReminders] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);
  const [busyTaskId, setBusyTaskId] = useState(null);

  // Bộ lọc Kanban
  const [searchKeyword, setSearchKeyword] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("ALL");
  const [selectedMemberId, setSelectedMemberId] = useState("ALL");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [showCancelled, setShowCancelled] = useState(false);

  // State Kéo-Thả (HTML5 Drag & Drop)
  const [draggingTask, setDraggingTask] = useState(null);
  const [dragOverColumn, setDragOverColumn] = useState(null);

  // Hộp thoại nhập lý do trả bài khi Owner kéo REVIEW -> IN_PROGRESS
  const [revisionPrompt, setRevisionPrompt] = useState({
    isOpen: false,
    task: null,
    note: "",
  });

  // State Modal Tạo / Sửa / Chi tiết 2 cột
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
        const [taskRes, memberRes] = await Promise.all([
          fetch(
            `${API_BASE}/api/projects/${project.id}/tasks?${params.toString()}`,
            {
              method: "GET",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
            },
          ),
          fetch(`${API_BASE}/api/projects/${project.id}/members`, {
            method: "GET",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
          }),
        ]);

        const taskData = await taskRes.json().catch(() => ({}));
        if (!taskRes.ok) {
          throw new Error(
            taskData.message || "Không thể tải danh sách công việc của dự án.",
          );
        }

        if (memberRes.ok) {
          const memberList = await memberRes.json().catch(() => []);
          setMembers(Array.isArray(memberList) ? memberList : []);
        }

        const nextTasks = Array.isArray(taskData.tasks) ? taskData.tasks : [];
        const nextSummary = {
          totalTasks: Number(taskData.total_tasks) || 0,
          doneTasks: Number(taskData.done_tasks) || 0,
          overdueTasks: Number(taskData.overdue_tasks) || 0,
          cancelledTasks: Number(taskData.cancelled_tasks) || 0,
          progress: Number(taskData.progress) || 0,
        };

        setTasks(nextTasks);
        setSummary(nextSummary);
        setModalState((prev) => {
          if (!prev.isOpen || prev.mode !== "detail" || !prev.task?.id) {
            return prev;
          }
          const refreshed = nextTasks.find((item) => item.id === prev.task.id);
          return refreshed ? { ...prev, task: refreshed } : prev;
        });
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

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Tự động đồng bộ bảng Kanban khi chuyển cửa sổ hoặc mỗi 10 giây
  // - Cách hoạt động : Chỉ gọi fetchTasks({ silent: true }) khi tab đang hiển thị
  // - Lưu ý          : Giúp các thành viên làm chung task thấy thẻ đổi cột không cần F5
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!project?.id) return undefined;

    const handleWindowFocus = () => {
      if (document.visibilityState === "visible") {
        fetchTasks({ silent: true });
      }
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchTasks({ silent: true });
      }
    }, 10000);

    window.addEventListener("focus", handleWindowFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, [project?.id, fetchTasks]);

  // Bảng ánh xạ màu riêng tuần tự theo danh sách thành viên trong dự án (tránh trùng tông màu)
  const memberColorMap = useMemo(
    () => buildMemberColorMap(members),
    [members],
  );

  // Bảng tên hiển thị khử trùng: nếu trong dự án có >= 2 người trùng tên sẽ gắn (tiền_tố_email)
  const memberDisplayNameMap = useMemo(
    () => buildMemberDisplayNameMap(members),
    [members],
  );

  // Tính tải công việc cho từng thành viên trên thanh Workload (Owner xem tổng thể)
  const memberWorkloads = useMemo(() => {
    const validTasks = tasks.filter((t) => t.status !== "CANCELLED");
    return members.map((m) => {
      const assigned = validTasks.filter((t) =>
        (t.assignees || []).some((a) => a.user_id === m.user_id),
      );
      const done = assigned.filter((t) => t.status === "DONE").length;
      const overdue = assigned.filter((t) => t.is_overdue).length;
      return {
        ...m,
        total: assigned.length,
        done,
        overdue,
      };
    });
  }, [members, tasks]);

  const handleSendDeadlineReminders = async () => {
    if (!isOwner || !isProjectActive || sendingReminders) return;
    try {
      setSendingReminders(true);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/task-reminders`,
        {
          method: "POST",
          credentials: "include",
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể gửi email nhắc hạn.");
      }
      showToast(
        data.message || "Đã kiểm tra và gửi email nhắc hạn công việc.",
        (data.sent_count || 0) > 0 ? "success" : "info",
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Lỗi khi gửi email nhắc hạn.",
        "error",
      );
    } finally {
      setSendingReminders(false);
    }
  };

  const canDragTask = (task) => {
    if (!isProjectActive || busyTaskId) return false;
    if (task.status === "CANCELLED") return false;
    if (isOwner) return true;
    return Boolean(task.is_assignee && task.status !== "DONE");
  };

  // Kiểm tra điều kiện hợp lệ trước khi thả thẻ vào cột đích
  const checkDropEligibility = (task, targetStatus) => {
    if (!task || task.status === targetStatus) {
      return { allowed: false, reason: "" };
    }
    if (!isProjectActive) {
      return {
        allowed: false,
        reason: "Dự án hiện không ở trạng thái ACTIVE.",
      };
    }

    if (!isOwner) {
      if (targetStatus === "DONE" || task.status === "DONE") {
        return {
          allowed: false,
          reason:
            "Chỉ Chủ nhiệm đề tài mới có quyền nghiệm thu công việc sang cột Đã hoàn thành.",
        };
      }
      if (
        targetStatus === "REVIEW" &&
        (task.subtasks_count || 0) > 0 &&
        (task.completed_subtasks_count || 0) < (task.subtasks_count || 0)
      ) {
        return {
          allowed: false,
          reason: `Chưa hoàn thành toàn bộ công việc nhỏ (${task.completed_subtasks_count}/${task.subtasks_count}), không thể chuyển sang Chờ nghiệm thu.`,
        };
      }
    }

    return { allowed: true, reason: "" };
  };

  const executeStatusTransition = async (
    task,
    nextStatus,
    revisionNote = "",
  ) => {
    if (!isProjectActive || busyTaskId) return;

    if (nextStatus === "CANCELLED") {
      const confirmed = window.confirm(
        `Bạn có chắc chắn muốn hủy công việc "${task.title}" không? Công việc đã hủy sẽ không tính vào mẫu số tiến độ dự án.`,
      );
      if (!confirmed) return;
    }

    // Optimistic UI: chuyển cột tạm thời để kéo-thả mượt tức thì
    const previousTasks = tasks;
    setTasks((prev) =>
      prev.map((item) =>
        item.id === task.id ? { ...item, status: nextStatus } : item,
      ),
    );

    try {
      setBusyTaskId(task.id);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/status`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            status: nextStatus,
            revision_note: revisionNote.trim(),
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể cập nhật trạng thái.");
      }

      const toastMsgMap = {
        IN_PROGRESS:
          task.status === "REVIEW" && isOwner
            ? "Đã trả công việc về Đang thực hiện để chỉnh sửa."
            : "Công việc đã chuyển sang Đang thực hiện.",
        REVIEW: "Đã chuyển công việc sang Chờ nghiệm thu!",
        DONE: "Đã nghiệm thu và hoàn thành 100% công việc!",
        CANCELLED: "Đã hủy công việc.",
        TODO: "Đã chuyển công việc về Chờ thực hiện.",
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
      // Hoàn trả lại vị trí cũ nếu API báo lỗi
      setTasks(previousTasks);
      showToast(
        err instanceof Error ? err.message : "Lỗi khi chuyển trạng thái.",
        "error",
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  // --- Drag & Drop Event Handlers ---
  const handleDragStart = (e, task) => {
    if (!canDragTask(task)) {
      e.preventDefault();
      return;
    }
    setDraggingTask(task);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(task.id));
  };

  const handleDragOverColumn = (e, colKey) => {
    if (!draggingTask) return;
    e.preventDefault();
    // Luôn đặt dropEffect = "move" để trình duyệt luôn cho phép chạy onDrop hiển thị Toast báo lỗi khi bị cấm
    e.dataTransfer.dropEffect = "move";
    if (dragOverColumn !== colKey) {
      setDragOverColumn(colKey);
    }
  };

  const handleDropOnColumn = async (e, colKey) => {
    e.preventDefault();
    const dragged = draggingTask;
    setDraggingTask(null);
    setDragOverColumn(null);

    if (!dragged || dragged.status === colKey) return;

    const check = checkDropEligibility(dragged, colKey);
    if (!check.allowed) {
      if (check.reason) {
        showToast(check.reason, "error");
      }
      return;
    }

    // Nếu Owner kéo trả bài từ REVIEW -> IN_PROGRESS: mở hộp nhập lý do chỉnh sửa
    if (isOwner && dragged.status === "REVIEW" && colKey === "IN_PROGRESS") {
      setRevisionPrompt({ isOpen: true, task: dragged, note: "" });
      return;
    }

    await executeStatusTransition(dragged, colKey);
  };

  const handleDragEnd = () => {
    setDraggingTask(null);
    setDragOverColumn(null);
  };

  const handleConfirmRevision = async (e) => {
    e.preventDefault();
    if (!revisionPrompt.task) return;
    const targetTask = revisionPrompt.task;
    const note = revisionPrompt.note;
    setRevisionPrompt({ isOpen: false, task: null, note: "" });
    await executeStatusTransition(targetTask, "IN_PROGRESS", note);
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
      if (priorityFilter !== "ALL" && t.priority !== priorityFilter) {
        return false;
      }
      if (
        isOwner &&
        selectedMemberId !== "ALL" &&
        !(t.assignees || []).some(
          (a) => String(a.user_id) === String(selectedMemberId),
        )
      ) {
        return false;
      }
      if (
        overdueOnly &&
        t.deadline_status !== "OVERDUE" &&
        !t.is_overdue
      ) {
        return false;
      }
      if (keyword) {
        const hay = `${t.title} ${t.description || ""}`.toLowerCase();
        if (!hay.includes(keyword)) return false;
      }
      return true;
    });
  }, [tasks, searchKeyword, typeFilter, priorityFilter, isOwner, selectedMemberId, overdueOnly]);

  const cancelledTasksList = useMemo(
    () => filteredTasks.filter((t) => t.status === "CANCELLED"),
    [filteredTasks],
  );

  const currentUserColor = getMemberColor(currentUser?.id, memberColorMap);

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
              việc đang ở chế độ Chỉ xem — không thể giao việc, kéo thẻ hoặc
              bình luận.
            </span>
          </div>
        )}

        {/* Thanh Workload & Màu Định danh Thành viên */}
        {isOwner ? (
          <div className="kanban-workload-bar">
            <span className="kanban-workload-label">Thành viên:</span>
            <button
              type="button"
              onClick={() => setSelectedMemberId("ALL")}
              className={`kanban-member-filter-chip ${selectedMemberId === "ALL" ? "is-active" : ""}`}
            >
              <span>Tất cả ({tasks.filter((t) => t.status !== "CANCELLED").length})</span>
            </button>
            {memberWorkloads.map((m) => {
              const color = getMemberColor(m.user_id, memberColorMap);
              const isSelected = String(selectedMemberId) === String(m.user_id);
              return (
                <button
                  key={m.user_id}
                  type="button"
                  onClick={() =>
                    setSelectedMemberId(isSelected ? "ALL" : String(m.user_id))
                  }
                  className={`kanban-member-filter-chip ${isSelected ? "is-active" : ""}`}
                  style={{
                    backgroundColor: color.bg,
                    color: color.text,
                    borderColor: color.border,
                  }}
                >
                  <span
                    className="kanban-member-dot"
                    style={{ backgroundColor: color.dot }}
                  />
                  <span>
                    {getMemberDisplayName(m, memberDisplayNameMap)}
                    {m.is_primary_owner ? " (CN)" : m.is_owner ? " (ĐCN)" : ""}
                  </span>
                  <span className="kanban-member-stat">
                    {m.done}/{m.total}
                  </span>
                  {m.overdue > 0 && (
                    <span className="kanban-member-overdue">
                      ({m.overdue} trễ)
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="kanban-member-notice">
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span
                className="kanban-member-dot"
                style={{ backgroundColor: currentUserColor.dot }}
              />
              <span>
                Bạn đang xem <strong>các công việc được giao cho mình</strong> (
                {tasks.filter((t) => t.status !== "CANCELLED").length} công việc).
              </span>
            </div>
            <span style={{ fontSize: "11px", color: "#64748b" }}>
              Kéo thẻ giữa 3 cột đầu • Bấm tên thẻ để tích việc nhỏ, gắn minh chứng &amp; thảo luận
            </span>
          </div>
        )}

        {/* Thanh công cụ lọc và nút Giao công việc mới (chỉ Owner khi ACTIVE) */}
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
              aria-label="Lọc theo công đoạn Systematic Review"
            >
              <option value="ALL">Tất cả công đoạn</option>
              {TASK_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="kanban-select"
              aria-label="Lọc theo mức độ ưu tiên"
            >
              <option value="ALL">Mọi độ ưu tiên</option>
              {PRIORITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Ưu tiên: {opt.label}
                </option>
              ))}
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

        {/* Thống kê tổng dự án & Hướng dẫn kéo-thả */}
        <div className="kanban-summary-strip">
          <div className="kanban-summary-left">
            <span className="kanban-summary-item">
              Tiến độ chung dự án: <strong>{summary.progress}%</strong> (
              {summary.doneTasks}/{summary.totalTasks} công việc hoàn thành)
            </span>
            <button
              type="button"
              onClick={() => setOverdueOnly((prev) => !prev)}
              className={`kanban-summary-filter-btn ${summary.overdueTasks > 0 ? "has-overdue" : ""} ${overdueOnly ? "is-active" : ""}`}
              title={
                overdueOnly
                  ? "Đang chỉ hiển thị công việc quá hạn — bấm để xem lại tất cả"
                  : "Bấm để lọc nhanh các công việc đang quá hạn"
              }
              aria-pressed={overdueOnly}
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "14px" }}
              >
                {overdueOnly ? "filter_alt_off" : "warning"}
              </span>
              <span>
                Quá hạn toàn dự án: <strong>{summary.overdueTasks}</strong>
                {overdueOnly ? " (Đang lọc)" : ""}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAiOpen(true);
                sendAiMessage(
                  `Hãy rà soát các công việc hợp lệ đang gấp hoặc sắp đến hạn của tôi trong dự án ${project.code} và gợi ý nên đọc tài liệu tham khảo nào cho từng việc.`,
                  {
                    mode: "TASK_ADVISOR",
                    projectId: Number(project.id),
                  },
                );
              }}
              className="kanban-ai-advisor-btn"
              title="Nhờ AI rà soát deadline thuộc quyền và gợi ý tài liệu đọc"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "14px" }}
              >
                auto_awesome
              </span>
              <span>Cố vấn AI (Deadline &amp; Tài liệu)</span>
            </button>
            {isOwner && isProjectActive && (
              <button
                type="button"
                onClick={handleSendDeadlineReminders}
                disabled={sendingReminders}
                className="kanban-reminder-btn"
                title="Gửi email nhắc hạn cho các công việc quá hạn, hạn hôm nay hoặc còn <= 2 ngày"
              >
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "14px" }}
                >
                  mail
                </span>
                <span>
                  {sendingReminders ? "Đang gửi email..." : "Nhắc hạn Email"}
                </span>
              </button>
            )}
          </div>
          <span className="kanban-drag-tip">
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "14px" }}
            >
              drag_indicator
            </span>
            <span>
              Kéo thả thẻ giữa các cột • Bấm tên thẻ để đính kèm &amp; bình luận
            </span>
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
            {/* Bảng Kanban Kéo-Thả 4 cột */}
            <div className="kanban-board">
              {KANBAN_COLUMNS.map((col) => {
                const colTasks = filteredTasks.filter(
                  (t) => t.status === col.key,
                );
                const isDragTarget =
                  draggingTask &&
                  dragOverColumn === col.key &&
                  draggingTask.status !== col.key;
                const dropCheck = isDragTarget
                  ? checkDropEligibility(draggingTask, col.key)
                  : null;
                const colDropClass = isDragTarget
                  ? dropCheck.allowed
                    ? "is-drop-valid"
                    : "is-drop-forbidden"
                  : "";

                return (
                  <section
                    key={col.key}
                    onDragOver={(e) => handleDragOverColumn(e, col.key)}
                    onDragLeave={() => {
                      if (dragOverColumn === col.key) {
                        setDragOverColumn(null);
                      }
                    }}
                    onDrop={(e) => handleDropOnColumn(e, col.key)}
                    className={`kanban-column ${colDropClass}`}
                  >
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
                          {isDragTarget
                            ? dropCheck.allowed
                              ? "Thả thẻ vào đây"
                              : "Không đủ quyền thả vào cột này"
                            : "Chưa có công việc ở mục này."}
                        </div>
                      ) : (
                        colTasks.map((task) => {
                          const draggable = canDragTask(task);
                          const isDraggingThis = draggingTask?.id === task.id;
                          const isFrozen =
                            task.status === "DONE" ||
                            task.status === "CANCELLED";
                          const assignees = task.assignees || [];
                          const mediaCount = (task.media || []).length;
                          const priorityClass =
                            PRIORITY_BADGE_CLASS[task.priority] ||
                            "kanban-priority-medium";

                          return (
                            <article
                              key={task.id}
                              draggable={draggable}
                              onDragStart={(e) => handleDragStart(e, task)}
                              onDragEnd={handleDragEnd}
                              className={`kanban-card ${draggable ? "is-draggable" : ""} ${isDraggingThis ? "is-dragging" : ""} ${task.is_overdue ? "is-overdue" : ""}`}
                            >
                              <div className="kanban-card-top">
                                <div className="kanban-card-tags">
                                  <span
                                    className={`kanban-priority-badge ${priorityClass}`}
                                  >
                                    {task.priority_label || "Trung bình"}
                                  </span>
                                  <span className="kanban-tag kanban-tag-type">
                                    {task.task_type_label}
                                  </span>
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
                                        executeStatusTransition(
                                          task,
                                          "CANCELLED",
                                        )
                                      }
                                      disabled={busyTaskId === task.id}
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
                                title="Bấm để xem chi tiết, công việc nhỏ, đính kèm & bình luận"
                              >
                                {task.title}
                              </h5>

                              {task.description && (
                                <p className="kanban-card-desc">
                                  {task.description}
                                </p>
                              )}

                              {/* Thanh tiến độ nội bộ của công việc */}
                              <div className="kanban-task-progress">
                                <div className="kanban-task-progress-head">
                                  <span>
                                    {(task.subtasks_count || 0) > 0
                                      ? `Việc nhỏ: ${task.completed_subtasks_count || 0}/${task.subtasks_count}`
                                      : "Tiến độ thẻ"}
                                  </span>
                                  <span>{task.task_progress || 0}%</span>
                                </div>
                                <div className="kanban-task-progress-track">
                                  <div
                                    className="kanban-task-progress-fill"
                                    style={{
                                      width: `${task.task_progress || 0}%`,
                                    }}
                                  />
                                </div>
                              </div>

                              {/* Số lượng & danh sách thành viên với màu riêng */}
                              <div className="kanban-assignees-block">
                                <span className="kanban-assignees-count">
                                  Phụ trách ({assignees.length} thành viên •{" "}
                                  {task.work_mode_label}):
                                </span>
                                <div className="kanban-assignees">
                                  {assignees.length > 0 ? (
                                    assignees.map((a) => {
                                      const color = getMemberColor(
                                        a.user_id,
                                        memberColorMap,
                                      );
                                      return (
                                        <span
                                          key={a.user_id}
                                          className="kanban-assignee-pill"
                                          style={{
                                            backgroundColor: color.bg,
                                            color: color.text,
                                            borderColor: color.border,
                                          }}
                                        >
                                          <span
                                            className="kanban-member-dot"
                                            style={{
                                              backgroundColor: color.dot,
                                            }}
                                          />
                                          <span>
                                            {getMemberDisplayName(
                                              a,
                                              memberDisplayNameMap,
                                            )}
                                          </span>
                                        </span>
                                      );
                                    })
                                  ) : (
                                    <span className="kanban-assignee-reassign">
                                      Cần Chủ nhiệm phân công lại
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Footer gọn: Hạn chót 3 cấp + Bộ đếm mở nhanh Modal */}
                              <div className="kanban-card-footer">
                                <div className="kanban-deadline-wrap">
                                  <span className="kanban-deadline">
                                    <span
                                      className="material-symbols-outlined"
                                      style={{ fontSize: "13px" }}
                                    >
                                      event
                                    </span>
                                    <span>
                                      {formatDateShort(task.due_date)}
                                    </span>
                                  </span>
                                  {task.deadline_status === "OVERDUE" && (
                                    <span className="kanban-deadline-badge kanban-deadline-overdue">
                                      {task.deadline_label || "Quá hạn"}
                                    </span>
                                  )}
                                  {task.deadline_status === "DUE_TODAY" && (
                                    <span className="kanban-deadline-badge kanban-deadline-today">
                                      Hạn hôm nay
                                    </span>
                                  )}
                                  {task.deadline_status === "DUE_SOON" && (
                                    <span className="kanban-deadline-badge kanban-deadline-soon">
                                      {task.deadline_label}
                                    </span>
                                  )}
                                </div>

                                <div
                                  onClick={() =>
                                    setModalState({
                                      isOpen: true,
                                      mode: "detail",
                                      task,
                                    })
                                  }
                                  className="kanban-counters"
                                  title="Bấm để mở chi tiết, đính kèm minh chứng & bình luận"
                                >
                                  {(task.subtasks_count || 0) > 0 && (
                                    <span className="kanban-counter-item">
                                      <span
                                        className="material-symbols-outlined"
                                        style={{ fontSize: "13px" }}
                                      >
                                        check_box
                                      </span>
                                      <span>
                                        {task.completed_subtasks_count || 0}/
                                        {task.subtasks_count}
                                      </span>
                                    </span>
                                  )}
                                  <span className="kanban-counter-item">
                                    <span
                                      className="material-symbols-outlined"
                                      style={{ fontSize: "13px" }}
                                    >
                                      attach_file
                                    </span>
                                    <span>{mediaCount}</span>
                                  </span>
                                  <span className="kanban-counter-item">
                                    <span
                                      className="material-symbols-outlined"
                                      style={{ fontSize: "13px" }}
                                    >
                                      chat_bubble_outline
                                    </span>
                                    <span>{task.comments_count || 0}</span>
                                  </span>
                                </div>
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
                          className="modal-btn modal-btn-secondary"
                          style={{ padding: "4px 10px" }}
                        >
                          Chi tiết
                        </button>
                        {isProjectActive && isOwner && (
                          <button
                            type="button"
                            disabled={busyTaskId === t.id}
                            onClick={() =>
                              executeStatusTransition(
                                t,
                                (t.assignees || []).length > 0
                                  ? "IN_PROGRESS"
                                  : "TODO",
                              )
                            }
                            className="modal-btn task-btn-warning"
                            style={{ padding: "4px 10px" }}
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

      {/* Modal nhập lý do trả bài khi Owner kéo REVIEW -> IN_PROGRESS */}
      {revisionPrompt.isOpen && revisionPrompt.task && (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onClick={() =>
            setRevisionPrompt({ isOpen: false, task: null, note: "" })
          }
        >
          <div
            className="modal-card revision-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div className="modal-header-copy">
                <div className="modal-header-icon">
                  <span className="material-symbols-outlined modal-header-icon-symbol">
                    rate_review
                  </span>
                </div>
                <div>
                  <h3 className="modal-title">Yêu cầu chỉnh sửa lại công việc</h3>
                  <p className="modal-subtitle">{revisionPrompt.task.title}</p>
                </div>
              </div>
            </div>
            <form onSubmit={handleConfirmRevision} className="modal-body modal-form">
              <div>
                <label className="modal-field-label">
                  Lý do trả về Đang thực hiện (tùy chọn — sẽ ghim vào Thảo luận)
                </label>
                <textarea
                  rows={3}
                  value={revisionPrompt.note}
                  onChange={(e) =>
                    setRevisionPrompt((prev) => ({
                      ...prev,
                      note: e.target.value,
                    }))
                  }
                  placeholder="VD: Bổ sung thêm kết quả sàng lọc của 10 bài báo năm 2025..."
                  className="modal-textarea"
                  autoFocus
                />
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() =>
                    setRevisionPrompt({ isOpen: false, task: null, note: "" })
                  }
                  className="modal-btn modal-btn-secondary"
                >
                  Hủy kéo
                </button>
                <button type="submit" className="modal-btn modal-btn-primary">
                  Xác nhận trả về sửa
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ProjectTaskModal
        isOpen={modalState.isOpen}
        onClose={() =>
          setModalState({ isOpen: false, mode: "create", task: null })
        }
        mode={modalState.mode}
        project={project}
        task={modalState.task}
        memberColorMap={memberColorMap}
        memberDisplayNameMap={memberDisplayNameMap}
        isActionBusy={
          Boolean(modalState.task?.id) && busyTaskId === modalState.task.id
        }
        onTaskSaved={handleTaskSavedFromModal}
        onStatusChange={executeStatusTransition}
        onSwitchToEdit={(t) =>
          setModalState({ isOpen: true, mode: "edit", task: t })
        }
      />
    </div>
  );
};
