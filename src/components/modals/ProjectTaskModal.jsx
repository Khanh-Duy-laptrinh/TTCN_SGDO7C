import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useApp } from "../../context/AppContext";
import { API_BASE } from "../../context/features/useProjectFeature";
import {
  getMemberColor,
  buildMemberColorMap,
  buildMemberDisplayNameMap,
  getMemberDisplayName,
  getMemberInitials,
} from "../../utils/memberColors";
import { Badge } from "../common/Badge";
import "./Modal.css";
import "./ProjectTaskModal.css";

export const TASK_TYPE_OPTIONS = [
  {
    value: "RESEARCH_PLANNING",
    label: "1. Lập kế hoạch nghiên cứu (Research Planning)",
  },
  {
    value: "LITERATURE_SEARCH",
    label: "2. Tìm kiếm tài liệu (Literature Search)",
  },
  {
    value: "REFERENCE_MANAGEMENT",
    label: "3. Quản lý tài liệu tham khảo (Reference Management)",
  },
  { value: "SCREENING", label: "4. Sàng lọc tài liệu (Screening)" },
  {
    value: "DATA_EXTRACTION",
    label: "5. Trích xuất dữ liệu (Data Extraction)",
  },
  {
    value: "QUALITY_ASSESSMENT",
    label: "6. Đánh giá chất lượng (Quality Assessment)",
  },
  {
    value: "DATA_SYNTHESIS",
    label: "7. Tổng hợp dữ liệu (Data Synthesis)",
  },
  {
    value: "WRITING_REPORTING",
    label: "8. Viết & Báo cáo (Writing & Reporting)",
  },
  { value: "OTHER", label: "9. Công việc khác (Other)" },
];

export const PRIORITY_OPTIONS = [
  { value: "URGENT", label: "Khẩn cấp", className: "task-priority-urgent" },
  { value: "HIGH", label: "Cao", className: "task-priority-high" },
  { value: "MEDIUM", label: "Trung bình", className: "task-priority-medium" },
  { value: "LOW", label: "Thấp", className: "task-priority-low" },
];

const MEDIA_TYPE_OPTIONS = [
  "Tài liệu / Báo cáo",
  "Mã nguồn / Dữ liệu",
  "Bản thảo nghiên cứu",
  "Liên kết tham khảo",
];

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lấy chuỗi ngày YYYY-MM-DD theo đúng múi giờ địa phương của máy người dùng
// - Cách hoạt động : Ghép năm-tháng-ngày từ Date() cục bộ thay vì toISOString() (UTC)
// - Lưu ý          : Tránh lệch ngày vào khung 0h-7h sáng giờ Việt Nam
// --------------------------------------------------------------------------
export const getLocalTodayDateStr = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const formatDisplayDate = (dateStr) => {
  if (!dateStr) return "Chưa đặt";
  const parts = String(dateStr).split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const getStatusBadgeVariant = (status) => {
  switch (status) {
    case "DONE":
      return "success";
    case "IN_PROGRESS":
      return "processing";
    case "REVIEW":
      return "warning";
    case "CANCELLED":
      return "error";
    default:
      return "neutral";
  }
};

export const getPriorityMeta = (priority) =>
  PRIORITY_OPTIONS.find((p) => p.value === priority) || PRIORITY_OPTIONS[2];

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal doanh nghiệp phục vụ Tạo/Sửa Công việc (Owner) và Chi tiết 2 cột
// - Cách hoạt động :
//   + mode="create"|"edit": Owner chọn công đoạn, độ ưu tiên, deadline, tích 1-N người
//     (tự suy ra Cá nhân/Nhóm) và nhập danh sách công việc nhỏ ban đầu.
//   + mode="detail": Cột trái hiển thị thông tin, checklist công việc nhỏ (task_subtask),
//     đính kèm minh chứng (task_media); Cột phải hiển thị luồng thảo luận & nhật ký
//     hoạt động hợp nhất (task_comment: USER | REVISION_REQUEST | SYSTEM).
// - Lưu ý          : Khóa thao tác ghi khi dự án không ACTIVE hoặc task đã đóng băng
// --------------------------------------------------------------------------
export const ProjectTaskModal = ({
  isOpen,
  onClose,
  mode,
  project,
  task,
  memberColorMap = {},
  memberDisplayNameMap = {},
  isActionBusy = false,
  onTaskSaved,
  onStatusChange,
  onSwitchToEdit,
}) => {
  const { showToast } = useApp();
  const todayStr = getLocalTodayDateStr();
  const isProjectActive = project?.status === "ACTIVE";
  const isOwner = Boolean(project?.isOwner);

  // State Form Tạo / Sửa
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [taskType, setTaskType] = useState("RESEARCH_PLANNING");
  const [priority, setPriority] = useState("MEDIUM");
  const [dueDate, setDueDate] = useState(todayStr);
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState([]);
  const [draftSubtasks, setDraftSubtasks] = useState([]);
  const [subtaskDraftInput, setSubtaskDraftInput] = useState("");
  const [members, setMembers] = useState([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // State Chi tiết (Subtasks + Media + Comments)
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [busySubtask, setBusySubtask] = useState(false);
  const [mediaName, setMediaName] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaType, setMediaType] = useState(MEDIA_TYPE_OPTIONS[0]);
  const [isAddingMedia, setIsAddingMedia] = useState(false);
  const [deletingMediaId, setDeletingMediaId] = useState(null);

  const [comments, setComments] = useState([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [showSystemLogs, setShowSystemLogs] = useState(true);
  const [commentInput, setCommentInput] = useState("");
  const [sendingComment, setSendingComment] = useState(false);
  const [deletingCommentId, setDeletingCommentId] = useState(null);
  const commentFeedRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    setErrorMsg(null);

    if (mode === "create") {
      setTitle("");
      setDescription("");
      setTaskType("RESEARCH_PLANNING");
      setPriority("MEDIUM");
      setDueDate(todayStr);
      setSelectedAssigneeIds([]);
      setDraftSubtasks([]);
      setSubtaskDraftInput("");
    } else if (mode === "edit" && task) {
      setTitle(task.title || "");
      setDescription(task.description || "");
      setTaskType(task.task_type || "OTHER");
      setPriority(task.priority || "MEDIUM");
      setDueDate(task.due_date || todayStr);
      setSelectedAssigneeIds((task.assignees || []).map((a) => a.user_id));
      setDraftSubtasks([]);
      setSubtaskDraftInput("");
    } else if (mode === "detail") {
      setNewSubtaskTitle("");
      setMediaName("");
      setMediaUrl("");
      setMediaType(MEDIA_TYPE_OPTIONS[0]);
      setCommentInput("");
    }
  }, [isOpen, mode, task, todayStr]);

  // Tải danh sách thành viên ACTIVE của dự án khi Owner mở form tạo/sửa task
  useEffect(() => {
    if (!isOpen || !project?.id || (mode !== "create" && mode !== "edit")) {
      return undefined;
    }

    const controller = new AbortController();
    setLoadingMembers(true);
    fetch(`${API_BASE}/api/projects/${project.id}/members`, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!controller.signal.aborted) {
          setMembers(Array.isArray(data) ? data : []);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setMembers([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingMembers(false);
      });

    return () => controller.abort();
  }, [isOpen, project?.id, mode]);

  const fetchComments = useCallback(
    async ({ signal, silent = false } = {}) => {
      if (!project?.id || !task?.id) return;
      if (!silent) {
        setLoadingComments(true);
      }
      try {
        const res = await fetch(
          `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/comments`,
          {
            method: "GET",
            credentials: "include",
            signal,
          },
        );
        if (res.ok) {
          const data = await res.json();
          if (!signal?.aborted) {
            const nextList = Array.isArray(data.comments) ? data.comments : [];
            setComments((prev) => {
              if (
                prev.length === nextList.length &&
                prev[prev.length - 1]?.id === nextList[nextList.length - 1]?.id
              ) {
                return prev;
              }
              return nextList;
            });
          }
        }
      } catch {
        // Bỏ qua khi abort
      } finally {
        if (!signal?.aborted && !silent) {
          setLoadingComments(false);
        }
      }
    },
    [project?.id, task?.id],
  );

  // Tải bình luận khi mở modal chi tiết và tự đồng bộ ngầm mỗi 3 giây giữa Owner và Member
  useEffect(() => {
    if (!isOpen || mode !== "detail" || !task?.id) return undefined;
    const controller = new AbortController();
    fetchComments({ signal: controller.signal, silent: false });


    // load lại giao diện mỗi 3s 
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchComments({ silent: true });
      }
    }, 3000);

    return () => {
      controller.abort();
      window.clearInterval(intervalId);
    };
  }, [isOpen, mode, task?.id, task?.updated_at, fetchComments]);

  useEffect(() => {
    if (commentFeedRef.current) {
      commentFeedRef.current.scrollTop = commentFeedRef.current.scrollHeight;
    }
  }, [comments.length, showSystemLogs]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleEsc = (e) => {
      if (e.key === "Escape" && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [isOpen, isSubmitting, onClose]);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Tính bảng màu & bảng tên khử trùng thành viên TRƯỚC early return
  // - Cách hoạt động : Khai báo 2 useMemo cố định trước lệnh `if (!isOpen) return null`
  // - Lưu ý          : Bắt buộc tuân thủ Rules of Hooks của React để khi mở modal
  //                    từ trạng thái đóng không bị lệch số lượng hook gây trắng màn hình
  // --------------------------------------------------------------------------
  const effectiveColorMap = useMemo(() => {
    if (memberColorMap && Object.keys(memberColorMap).length > 0) {
      return memberColorMap;
    }
    return buildMemberColorMap(members);
  }, [memberColorMap, members]);

  const effectiveNameMap = useMemo(() => {
    if (
      memberDisplayNameMap &&
      Object.keys(memberDisplayNameMap).length > 0
    ) {
      return memberDisplayNameMap;
    }
    return buildMemberDisplayNameMap(members);
  }, [memberDisplayNameMap, members]);

  if (!isOpen) return null;

  const toggleAssignee = (userId) => {
    setSelectedAssigneeIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId],
    );
  };

  const handleToggleAllAssignees = () => {
    if (selectedAssigneeIds.length === members.length) {
      setSelectedAssigneeIds([]);
    } else {
      setSelectedAssigneeIds(members.map((m) => m.user_id));
    }
  };

  const handleAddDraftSubtask = () => {
    const clean = subtaskDraftInput.trim();
    if (!clean) return;
    setDraftSubtasks((prev) => [...prev, clean]);
    setSubtaskDraftInput("");
  };

  const handleSubmitForm = async (e) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (cleanTitle.length < 3) {
      setErrorMsg("Tiêu đề công việc phải có ít nhất 3 ký tự.");
      return;
    }
    if (!dueDate) {
      setErrorMsg("Vui lòng chọn hạn hoàn thành (deadline) cho công việc.");
      return;
    }
    if (selectedAssigneeIds.length === 0) {
      setErrorMsg("Vui lòng chỉ định ít nhất 1 thành viên thực hiện công việc.");
      return;
    }

    const isDeadlineChanged = mode === "create" || dueDate !== task?.due_date;
    if (isDeadlineChanged && dueDate < todayStr) {
      setErrorMsg("Hạn hoàn thành không được nhỏ hơn ngày hiện tại.");
      return;
    }

    const payload = {
      title: cleanTitle,
      description: description.trim(),
      task_type: taskType,
      priority,
      due_date: dueDate,
      assignee_ids: selectedAssigneeIds,
    };
    if (mode === "create" && draftSubtasks.length > 0) {
      payload.subtasks = draftSubtasks;
    }

    try {
      setIsSubmitting(true);
      setErrorMsg(null);
      const url =
        mode === "create"
          ? `${API_BASE}/api/projects/${project.id}/tasks`
          : `${API_BASE}/api/projects/${project.id}/tasks/${task.id}`;
      const res = await fetch(url, {
        method: mode === "create" ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể lưu công việc.");
      }

      showToast(
        mode === "create"
          ? "Đã giao công việc mới thành công!"
          : "Đã cập nhật thông tin công việc!",
        "success",
      );
      onTaskSaved(data);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi khi lưu công việc.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // --- Thao tác Công việc nhỏ (Subtasks) ---
  const handleToggleSubtask = async (subtaskId) => {
    if (!task || busySubtask) return;
    try {
      setBusySubtask(true);
      setErrorMsg(null);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/subtasks/${subtaskId}/toggle`,
        {
          method: "PATCH",
          credentials: "include",
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể cập nhật công việc nhỏ.");
      }
      onTaskSaved(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi cập nhật công việc nhỏ.",
      );
    } finally {
      setBusySubtask(false);
    }
  };

  const handleAddSubtaskInDetail = async (e) => {
    e.preventDefault();
    const clean = newSubtaskTitle.trim();
    if (!clean || !task || busySubtask) return;
    try {
      setBusySubtask(true);
      setErrorMsg(null);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/subtasks`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ title: clean }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể thêm công việc nhỏ.");
      }
      setNewSubtaskTitle("");
      onTaskSaved(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi thêm công việc nhỏ.",
      );
    } finally {
      setBusySubtask(false);
    }
  };

  const handleDeleteSubtask = async (subtaskId) => {
    if (!task || busySubtask) return;
    try {
      setBusySubtask(true);
      setErrorMsg(null);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/subtasks/${subtaskId}`,
        {
          method: "DELETE",
          credentials: "include",
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể xóa công việc nhỏ.");
      }
      onTaskSaved(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi xóa công việc nhỏ.",
      );
    } finally {
      setBusySubtask(false);
    }
  };

  // --- Thao tác Minh chứng (task_media) ---
  const handleAddMedia = async (e) => {
    e.preventDefault();
    if (!task) return;
    if (!mediaName.trim() || !mediaUrl.trim()) {
      setErrorMsg("Vui lòng nhập tên và đường dẫn tài liệu minh chứng.");
      return;
    }
    try {
      setIsAddingMedia(true);
      setErrorMsg(null);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/media`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            file_name: mediaName.trim(),
            file_url: mediaUrl.trim(),
            media_type: mediaType,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể đính kèm minh chứng.");
      }
      setMediaName("");
      setMediaUrl("");
      showToast("Đã đính kèm tài liệu minh chứng!", "success");
      onTaskSaved(data);
      fetchComments();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi khi thêm minh chứng.",
      );
    } finally {
      setIsAddingMedia(false);
    }
  };

  const handleDeleteMedia = async (mediaId) => {
    if (!task) return;
    try {
      setDeletingMediaId(mediaId);
      setErrorMsg(null);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/media/${mediaId}`,
        {
          method: "DELETE",
          credentials: "include",
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể xóa minh chứng.");
      }
      showToast("Đã gỡ tài liệu minh chứng.", "info");
      onTaskSaved(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi khi xóa minh chứng.",
      );
    } finally {
      setDeletingMediaId(null);
    }
  };

  // --- Thao tác Thảo luận (task_comment) ---
  const handleSendComment = async (e) => {
    e?.preventDefault();
    const content = commentInput.trim();
    if (!content || !task || sendingComment) return;
    try {
      setSendingComment(true);
      setErrorMsg(null);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/comments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ content }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể gửi bình luận.");
      }
      setComments(Array.isArray(data.comments) ? data.comments : []);
      setCommentInput("");
      onTaskSaved({ ...task, comments_count: (task.comments_count || 0) + 1 });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi khi gửi bình luận.",
      );
    } finally {
      setSendingComment(false);
    }
  };

  const handleDeleteComment = async (commentId) => {
    if (!task || deletingCommentId) return;
    try {
      setDeletingCommentId(commentId);
      setErrorMsg(null);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/tasks/${task.id}/comments/${commentId}`,
        {
          method: "DELETE",
          credentials: "include",
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể xóa bình luận.");
      }
      const nextComments = Array.isArray(data.comments) ? data.comments : [];
      setComments(nextComments);
      const humanCount = nextComments.filter(
        (c) => c.comment_type !== "SYSTEM",
      ).length;
      onTaskSaved({ ...task, comments_count: humanCount });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi khi xóa bình luận.",
      );
    } finally {
      setDeletingCommentId(null);
    }
  };

  const isFrozen = task?.status === "DONE" || task?.status === "CANCELLED";
  const canEditContent = Boolean(
    isProjectActive && task && !isFrozen && (isOwner || task.is_assignee),
  );
  const priorityMeta = getPriorityMeta(task?.priority);
  const visibleComments = showSystemLogs
    ? comments
    : comments.filter((c) => c.comment_type !== "SYSTEM");

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div
        className={`modal-card task-modal-card ${mode === "detail" ? "is-detail-wide" : ""}`}
      >
        <div className="modal-header">
          <div className="modal-header-copy">
            <div className="modal-header-icon">
              <span className="material-symbols-outlined modal-header-icon-symbol">
                {mode === "detail" ? "assignment" : "add_task"}
              </span>
            </div>
            <div className="modal-title-wrap">
              <h3 className="modal-title">
                {mode === "create"
                  ? "Giao công việc nghiên cứu mới"
                  : mode === "edit"
                    ? "Chỉnh sửa thông tin công việc"
                    : "Chi tiết công việc, Minh chứng & Thảo luận"}
              </h3>
              <p className="modal-subtitle">
                {project?.code} — {project?.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="modal-close"
            aria-label="Đóng"
          >
            <span className="material-symbols-outlined modal-close-symbol">
              close
            </span>
          </button>
        </div>

        <div className="task-modal-scroll">
          {errorMsg && (
            <div className="modal-error" style={{ marginBottom: "14px" }}>
              <span className="material-symbols-outlined modal-error-symbol">
                error
              </span>
              <span>{errorMsg}</span>
            </div>
          )}

          {mode === "detail" && task ? (
            <div className="task-detail-layout">
              {/* CỘT TRÁI: Thông tin, Tiến độ, Công việc nhỏ & Đính kèm Minh chứng */}
              <div className="task-detail-left">
                <div className="task-detail-badges">
                  <Badge variant={getStatusBadgeVariant(task.status)} size="md">
                    {task.status_label}
                  </Badge>
                  <span className={`task-priority-pill ${priorityMeta.className}`}>
                    Ưu tiên: {task.priority_label || priorityMeta.label}
                  </span>
                  <Badge variant="neutral" size="md">
                    {task.task_type_label}
                  </Badge>
                  {task.deadline_status === "OVERDUE" && (
                    <Badge variant="error" size="md">
                      {task.deadline_label || "Quá hạn"}
                    </Badge>
                  )}
                  {task.deadline_status === "DUE_TODAY" && (
                    <Badge variant="warning" size="md">
                      Hạn hôm nay
                    </Badge>
                  )}
                  {task.deadline_status === "DUE_SOON" && (
                    <Badge variant="warning" size="md">
                      {task.deadline_label}
                    </Badge>
                  )}
                </div>

                <h4 className="task-detail-title">{task.title}</h4>
                <p className="task-detail-desc">
                  {task.description || "Không có mô tả chi tiết cho công việc này."}
                </p>

                <div className="task-detail-meta-grid">
                  <div className="task-detail-meta-box">
                    <div className="task-detail-meta-label">Thành viên</div>
                    <div className="task-detail-meta-value">
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px", color: "#5138d6" }}
                      >
                        group
                      </span>
                      <span>
                        {(task.assignees || []).length} người ({task.work_mode_label})
                      </span>
                    </div>
                  </div>

                  <div className="task-detail-meta-box">
                    <div className="task-detail-meta-label">Thời gian (Hạn chót)</div>
                    <div
                      className="task-detail-meta-value"
                      style={{
                        color:
                          task.deadline_status === "OVERDUE"
                            ? "#dc2626"
                            : "#0f172a",
                      }}
                    >
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px" }}
                      >
                        event
                      </span>
                      <span>{formatDisplayDate(task.due_date)}</span>
                    </div>
                  </div>

                  <div className="task-detail-meta-box">
                    <div className="task-detail-meta-label">Tiến độ công việc</div>
                    <div className="task-detail-meta-value">
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px", color: "#16a34a" }}
                      >
                        donut_large
                      </span>
                      <span>{task.task_progress || 0}%</span>
                    </div>
                  </div>
                </div>

                <div className="task-detail-section">
                  <div className="task-detail-section-title">
                    <span>
                      Thành viên đảm nhận ({(task.assignees || []).length})
                    </span>
                    <span style={{ fontSize: "11px", fontWeight: 400, color: "#64748b" }}>
                      Tạo lúc: {task.created_at}
                    </span>
                  </div>
                  <div className="task-detail-assignees">
                    {(task.assignees || []).length > 0 ? (
                      task.assignees.map((member) => {
                        const color = getMemberColor(
                          member.user_id,
                          effectiveColorMap,
                        );
                        return (
                          <span
                            key={member.user_id}
                            className="task-assignee-chip"
                            style={{
                              backgroundColor: color.bg,
                              color: color.text,
                              borderColor: color.border,
                            }}
                          >
                            <span
                              className="task-color-dot"
                              style={{ backgroundColor: color.dot }}
                            />
                            <span>
                              {getMemberDisplayName(member, effectiveNameMap)}
                              {member.is_primary_owner
                                ? " (Chủ nhiệm chính)"
                                : member.is_owner
                                  ? " (Đồng chủ nhiệm)"
                                  : ""}
                            </span>
                          </span>
                        );
                      })
                    ) : (
                      <span style={{ fontSize: "12px", color: "#dc2626" }}>
                        Chưa có thành viên phụ trách — Cần Chủ nhiệm phân công lại.
                      </span>
                    )}
                  </div>
                </div>

                {/* Công việc nhỏ (Subtasks / Checklist) */}
                <div className="task-detail-section">
                  <div className="task-detail-section-title">
                    <span>
                      Công việc nhỏ ({task.completed_subtasks_count || 0}/
                      {task.subtasks_count || 0})
                    </span>
                    <span style={{ color: "#5138d6" }}>
                      {task.task_progress || 0}%
                    </span>
                  </div>

                  {(task.subtasks_count || 0) > 0 && (
                    <div className="task-subtask-progress-bar">
                      <div
                        className="task-subtask-progress-fill"
                        style={{ width: `${task.task_progress || 0}%` }}
                      />
                    </div>
                  )}

                  {(task.subtasks || []).length > 0 ? (
                    <div className="task-subtask-list">
                      {task.subtasks.map((st) => (
                        <div
                          key={st.id}
                          className={`task-subtask-item ${st.is_completed ? "is-completed" : ""}`}
                        >
                          <label className="task-subtask-label">
                            <input
                              type="checkbox"
                              checked={st.is_completed}
                              disabled={!canEditContent || busySubtask}
                              onChange={() => handleToggleSubtask(st.id)}
                            />
                            <span className="task-subtask-text">{st.title}</span>
                          </label>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            {st.is_completed && st.completed_by_name && (
                              <span className="task-subtask-done-by">
                                ✓{" "}
                                {getMemberDisplayName(
                                  {
                                    user_id: st.completed_by,
                                    user_name: st.completed_by_name,
                                  },
                                  effectiveNameMap,
                                  st.completed_by_name,
                                )}
                              </span>
                            )}
                            {isOwner && canEditContent && (
                              <button
                                type="button"
                                disabled={busySubtask}
                                onClick={() => handleDeleteSubtask(st.id)}
                                className="task-comment-del-btn"
                                title="Xóa công việc nhỏ"
                              >
                                <span
                                  className="material-symbols-outlined"
                                  style={{ fontSize: "14px" }}
                                >
                                  close
                                </span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: "12px", color: "#64748b" }}>
                      Chưa chia công việc nhỏ cho thẻ này.
                    </p>
                  )}

                  {isOwner && canEditContent && (
                    <form
                      onSubmit={handleAddSubtaskInDetail}
                      className="task-subtask-add-form"
                    >
                      <input
                        type="text"
                        value={newSubtaskTitle}
                        onChange={(e) => setNewSubtaskTitle(e.target.value)}
                        placeholder="Thêm bước công việc nhỏ..."
                        className="modal-input"
                      />
                      <button
                        type="submit"
                        disabled={busySubtask || !newSubtaskTitle.trim()}
                        className="modal-btn modal-btn-secondary"
                        style={{
                          background: "#eef2ff",
                          color: "#4338ca",
                          flexShrink: 0,
                        }}
                      >
                        + Thêm
                      </button>
                    </form>
                  )}
                </div>

                {/* Minh chứng & Tài liệu bàn giao (task_media) */}
                <div className="task-detail-section">
                  <div className="task-detail-section-title">
                    <span>
                      Minh chứng &amp; Tài liệu bàn giao (
                      {(task.media || []).length})
                    </span>
                  </div>

                  {(task.media || []).length > 0 ? (
                    <div className="task-media-list">
                      {task.media.map((m) => (
                        <div key={m.id} className="task-media-item">
                          <a
                            href={m.file_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="task-media-link"
                          >
                            <span className="task-media-name">{m.file_name}</span>
                            <span className="task-media-meta">
                              {m.media_type || "Liên kết"} • {m.created_at}
                            </span>
                          </a>
                          {canEditContent && (
                            <button
                              type="button"
                              onClick={() => handleDeleteMedia(m.id)}
                              disabled={deletingMediaId === m.id}
                              className="task-media-delete-btn"
                            >
                              <span
                                className="material-symbols-outlined"
                                style={{ fontSize: "14px" }}
                              >
                                delete
                              </span>
                              <span>Gỡ</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: "12px", color: "#64748b" }}>
                      Chưa có minh chứng đính kèm (tùy chọn theo tính chất công
                      việc).
                    </p>
                  )}

                  {canEditContent && (
                    <form onSubmit={handleAddMedia} className="task-media-form">
                      <div className="task-media-form-row">
                        <input
                          type="text"
                          value={mediaName}
                          onChange={(e) => setMediaName(e.target.value)}
                          placeholder="Tên tài liệu (VD: File tổng hợp vòng 1)"
                          className="modal-input"
                          required
                        />
                        <select
                          value={mediaType}
                          onChange={(e) => setMediaType(e.target.value)}
                          className="modal-select"
                        >
                          {MEDIA_TYPE_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div style={{ display: "flex", gap: "8px" }}>
                        <input
                          type="url"
                          value={mediaUrl}
                          onChange={(e) => setMediaUrl(e.target.value)}
                          placeholder="https://drive.google.com/... hoặc link GitHub/Docs"
                          className="modal-input"
                          required
                        />
                        <button
                          type="submit"
                          disabled={isAddingMedia}
                          className="modal-btn modal-btn-primary"
                          style={{ flexShrink: 0 }}
                        >
                          <span className="material-symbols-outlined modal-btn-symbol">
                            attach_file_add
                          </span>
                          <span>
                            {isAddingMedia ? "Đang lưu..." : "Đính kèm"}
                          </span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Hành động quản trị của Chủ nhiệm (Chỉnh sửa / Hủy / Mở lại) */}
                {isProjectActive && isOwner && (
                  <div className="task-detail-actions">
                    <div className="task-detail-action-group">
                      {!isFrozen ? (
                        <>
                          <button
                            type="button"
                            disabled={isActionBusy}
                            onClick={() => onSwitchToEdit(task)}
                            className="modal-btn modal-btn-secondary"
                            style={{ background: "#f1f5f9" }}
                          >
                            Chỉnh sửa thông tin
                          </button>
                          <button
                            type="button"
                            disabled={isActionBusy}
                            onClick={() => onStatusChange(task, "CANCELLED")}
                            className="modal-btn task-btn-danger"
                          >
                            Hủy công việc
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={isActionBusy}
                          onClick={() =>
                            onStatusChange(
                              task,
                              (task.assignees || []).length > 0
                                ? "IN_PROGRESS"
                                : "TODO",
                            )
                          }
                          className="modal-btn task-btn-warning"
                        >
                          Mở lại công việc
                        </button>
                      )}
                    </div>
                    <span style={{ fontSize: "11px", color: "#64748b" }}>
                      Kéo thẻ trên Kanban để đổi trạng thái
                    </span>
                  </div>
                )}
              </div>

              {/* CỘT PHẢI: Khung Thảo luận & Nhật ký Hoạt động chuẩn Doanh nghiệp */}
              <div className="task-comment-panel">
                <div className="task-comment-header">
                  <h4 className="task-comment-heading">
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "17px", color: "#5138d6" }}
                    >
                      forum
                    </span>
                    <span>Thảo luận &amp; Hoạt động</span>
                  </h4>
                  <label className="task-comment-toggle">
                    <input
                      type="checkbox"
                      checked={showSystemLogs}
                      onChange={(e) => setShowSystemLogs(e.target.checked)}
                    />
                    <span>Hiện nhật ký hệ thống</span>
                  </label>
                </div>

                <div ref={commentFeedRef} className="task-comment-feed">
                  {loadingComments ? (
                    <div className="task-comment-empty">
                      Đang tải luồng thảo luận...
                    </div>
                  ) : visibleComments.length === 0 ? (
                    <div className="task-comment-empty">
                      Chưa có bình luận nào. Hãy trao đổi tiến độ hoặc vướng mắc
                      ngay tại đây!
                    </div>
                  ) : (
                    visibleComments.map((c) => {
                      if (c.comment_type === "SYSTEM") {
                        return (
                          <div key={c.id} className="task-system-event">
                            <span className="task-system-dot" />
                            <span className="task-system-text">
                              <strong>
                                {getMemberDisplayName(c, effectiveNameMap)}
                              </strong>
                              : {c.content}
                            </span>
                            <span className="task-system-time">
                              {c.created_at}
                            </span>
                          </div>
                        );
                      }

                      const color = getMemberColor(
                        c.user_id,
                        effectiveColorMap,
                      );
                      const isRevision = c.comment_type === "REVISION_REQUEST";

                      // có quyền xóa bình luận 
                      const canDeleteComment = Boolean(
                        canEditContent && (c.is_current_user || isOwner),
                      );

                      return (
                        <div key={c.id} className="task-comment-row">
                          <div
                            className="task-comment-avatar"
                            style={{
                              backgroundColor: color.avatarBg,
                              color: color.avatarText,
                            }}
                          >
                            {getMemberInitials(c.user_name)}
                          </div>
                          <div
                            className={`task-comment-bubble ${isRevision ? "is-revision" : ""}`}
                          >
                            <div className="task-comment-meta">
                              <div className="task-comment-author">
                                <span>
                                  {getMemberDisplayName(c, effectiveNameMap)}
                                </span>
                                {c.is_owner && (
                                  <span className="task-comment-role-tag">
                                    {c.is_primary_owner
                                      ? "Chủ nhiệm chính"
                                      : "Đồng chủ nhiệm"}
                                  </span>
                                )}
                                {isRevision && (
                                  <span className="task-comment-revision-tag">
                                    Yêu cầu chỉnh sửa
                                  </span>
                                )}
                              </div>
                              <div className="task-comment-time-wrap">
                                <span className="task-comment-time">
                                  {c.created_at}
                                </span>
                                {canDeleteComment && (
                                  <button
                                    type="button"
                                    disabled={deletingCommentId === c.id}
                                    onClick={() => handleDeleteComment(c.id)}
                                    className="task-comment-del-btn"
                                    title="Xóa bình luận"
                                  >
                                    <span
                                      className="material-symbols-outlined"
                                      style={{ fontSize: "14px" }}
                                    >
                                      delete
                                    </span>
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="task-comment-body">{c.content}</div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {canEditContent ? (
                  <form
                    onSubmit={handleSendComment}
                    className="task-comment-composer"
                  >
                    <textarea
                      rows={2}
                      value={commentInput}
                      onChange={(e) => setCommentInput(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                          handleSendComment(e);
                        }
                      }}
                      placeholder="Nhập bình luận trao đổi... (Ctrl + Enter để gửi)"
                      className="modal-textarea"
                    />
                    <div className="task-comment-composer-footer">
                      <span className="task-comment-hint">
                        Chỉ thành viên trong task và Chủ nhiệm xem được
                      </span>
                      <button
                        type="submit"
                        disabled={sendingComment || !commentInput.trim()}
                        className="modal-btn modal-btn-primary"
                      >
                        <span className="material-symbols-outlined modal-btn-symbol">
                          send
                        </span>
                        <span>{sendingComment ? "Đang gửi..." : "Gửi"}</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <div
                    className="task-comment-composer"
                    style={{
                      textAlign: "center",
                      fontSize: "11px",
                      color: "#64748b",
                    }}
                  >
                    {isFrozen
                      ? "Công việc đã kết toán hoặc đã hủy — khung bình luận đã khóa."
                      : "Dự án không ở trạng thái ACTIVE — chỉ xem lịch sử trao đổi."}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmitForm} className="modal-form">
              <div>
                <label className="modal-field-label">
                  Tiêu đề công việc <span className="modal-required">*</span>
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="VD: Sàng lọc 120 bài báo từ OpenAlex theo tiêu chí PRISMA"
                  className="modal-input"
                  required
                />
              </div>

              <div className="task-form-grid-3">
                <div>
                  <label className="modal-field-label">
                    Công đoạn Systematic Review{" "}
                    <span className="modal-required">*</span>
                  </label>
                  <select
                    value={taskType}
                    onChange={(e) => setTaskType(e.target.value)}
                    className="modal-select"
                  >
                    {TASK_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="modal-field-label">
                    Mức độ ưu tiên <span className="modal-required">*</span>
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                    className="modal-select"
                  >
                    {PRIORITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="modal-field-label">
                    Hạn hoàn thành <span className="modal-required">*</span>
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    min={mode === "create" ? todayStr : undefined}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="modal-input"
                    required
                  />
                </div>
              </div>

              <div>
                <div className="task-assign-header">
                  <label className="modal-field-label" style={{ marginBottom: 0 }}>
                    Giao cho thành viên <span className="modal-required">*</span>
                  </label>
                  <div className="task-assign-actions">
                    <span className="task-mode-auto-pill">
                      {selectedAssigneeIds.length <= 1
                        ? `Cá nhân (${selectedAssigneeIds.length} người)`
                        : `Theo nhóm (${selectedAssigneeIds.length} người)`}
                    </span>
                    {members.length > 0 && (
                      <button
                        type="button"
                        onClick={handleToggleAllAssignees}
                        className="task-link-btn"
                      >
                        {selectedAssigneeIds.length === members.length
                          ? "Bỏ chọn tất cả"
                          : "Chọn tất cả"}
                      </button>
                    )}
                  </div>
                </div>

                <div className="task-assignee-picker">
                  {loadingMembers ? (
                    <span
                      style={{ fontSize: "12px", color: "#64748b", padding: "6px" }}
                    >
                      Đang tải danh sách thành viên...
                    </span>
                  ) : members.length === 0 ? (
                    <span
                      style={{ fontSize: "12px", color: "#64748b", padding: "6px" }}
                    >
                      Không có thành viên nào.
                    </span>
                  ) : (
                    members.map((member) => {
                      const checked = selectedAssigneeIds.includes(
                        member.user_id,
                      );
                      const color = getMemberColor(
                        member.user_id,
                        effectiveColorMap,
                      );
                      return (
                        <label
                          key={member.user_id}
                          className={`task-assignee-check ${checked ? "is-selected" : ""}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAssignee(member.user_id)}
                          />
                          <span
                            className="task-color-dot"
                            style={{ backgroundColor: color.dot }}
                          />
                          <span className="task-assignee-meta">
                            <span className="task-assignee-name">
                              {getMemberDisplayName(member, effectiveNameMap)}
                              {member.is_primary_owner
                                ? " (Chủ nhiệm chính)"
                                : member.is_owner
                                  ? " (Đồng chủ nhiệm)"
                                  : ""}
                            </span>
                            <span className="task-assignee-email">
                              {member.email}
                            </span>
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
                <p className="modal-field-hint">
                  Chọn 1 người sẽ tự đặt chế độ Cá nhân; chọn từ 2 người trở lên
                  sẽ tự đặt chế độ Theo nhóm.
                </p>
              </div>

              {mode === "create" && (
                <div>
                  <label className="modal-field-label">
                    Chia công việc nhỏ (Checklist — tùy chọn)
                  </label>
                  <div className="task-subtask-draft-row">
                    <input
                      type="text"
                      value={subtaskDraftInput}
                      onChange={(e) => setSubtaskDraftInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddDraftSubtask();
                        }
                      }}
                      placeholder="VD: Lọc trùng lặp bài báo bằng DOI..."
                      className="modal-input"
                    />
                    <button
                      type="button"
                      onClick={handleAddDraftSubtask}
                      className="modal-btn modal-btn-secondary"
                      style={{
                        background: "#eef2ff",
                        color: "#4338ca",
                        flexShrink: 0,
                      }}
                    >
                      + Thêm bước
                    </button>
                  </div>
                  {draftSubtasks.length > 0 && (
                    <div className="task-subtask-draft-list">
                      {draftSubtasks.map((st, idx) => (
                        <div key={idx} className="task-subtask-draft-item">
                          <span>
                            {idx + 1}. {st}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setDraftSubtasks((prev) =>
                                prev.filter((_, i) => i !== idx),
                              )
                            }
                            className="task-comment-del-btn"
                          >
                            <span
                              className="material-symbols-outlined"
                              style={{ fontSize: "15px" }}
                            >
                              close
                            </span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="modal-field-label">Mô tả chi tiết yêu cầu</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ghi rõ đầu ra mong muốn, tiêu chí nghiệm thu hoặc lưu ý thực hiện..."
                  className="modal-textarea"
                />
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="modal-btn modal-btn-secondary"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="modal-btn modal-btn-primary"
                >
                  <span className="material-symbols-outlined modal-btn-symbol">
                    {mode === "create" ? "add_task" : "save"}
                  </span>
                  <span>
                    {isSubmitting
                      ? "Đang lưu..."
                      : mode === "create"
                        ? "Giao công việc"
                        : "Lưu thay đổi"}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
