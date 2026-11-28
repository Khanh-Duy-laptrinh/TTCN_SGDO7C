import { useState, useEffect } from "react";
import { useApp } from "../../context/AppContext";
import { API_BASE } from "../../context/features/useProjectFeature";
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

const MEDIA_TYPE_OPTIONS = [
  "Tài liệu / Báo cáo",
  "Mã nguồn / Dữ liệu",
  "Bản thảo nghiên cứu",
  "Liên kết tham khảo",
];

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lấy chuỗi ngày YYYY-MM-DD theo đúng múi giờ địa phương của máy người dùng
// - Cách hoạt động : Ghép năm-tháng-ngày từ Date() cục bộ thay vì toISOString() (UTC)
// - Lưu ý          : Tránh bị lệch ngày sang hôm qua vào khung 0h-7h sáng giờ Việt Nam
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

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal đa năng phục vụ Tạo/Sửa Công việc (Owner) và Xem Chi tiết + Minh chứng
// - Cách hoạt động : mode="create"|"edit" hiển thị form cấu hình công việc & phân công;
//                    mode="detail" hiển thị thông tin đầy đủ, nút chuyển trạng thái và
//                    khu vực đính kèm liên kết minh chứng (task_media)
// - Lưu ý          : Khóa toàn bộ thao tác ghi khi dự án không ACTIVE hoặc task đã đóng băng
// --------------------------------------------------------------------------
export const ProjectTaskModal = ({
  isOpen,
  onClose,
  mode,
  project,
  task,
  isActionBusy = false,
  onTaskSaved,
  onStatusChange,
  onClaimTask,
  onSwitchToEdit,
}) => {
  const { showToast } = useApp();
  const todayStr = getLocalTodayDateStr();
  const isProjectActive = project?.status === "ACTIVE";
  const isOwner = Boolean(project?.isOwner);

  // State cho Form Tạo / Chỉnh sửa
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [taskType, setTaskType] = useState("RESEARCH_PLANNING");
  const [workMode, setWorkMode] = useState("INDIVIDUAL");
  const [maxAssignees, setMaxAssignees] = useState(1);
  const [dueDate, setDueDate] = useState(todayStr);
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState([]);
  const [members, setMembers] = useState([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // State cho Form đính kèm minh chứng (task_media) ở chế độ Detail
  const [mediaName, setMediaName] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaType, setMediaType] = useState(MEDIA_TYPE_OPTIONS[0]);
  const [isAddingMedia, setIsAddingMedia] = useState(false);
  const [deletingMediaId, setDeletingMediaId] = useState(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    setErrorMsg(null);

    if (mode === "create") {
      setTitle("");
      setDescription("");
      setTaskType("RESEARCH_PLANNING");
      setWorkMode("INDIVIDUAL");
      setMaxAssignees(1);
      setDueDate(todayStr);
      setSelectedAssigneeIds([]);
    } else if (mode === "edit" && task) {
      setTitle(task.title || "");
      setDescription(task.description || "");
      setTaskType(task.task_type || "OTHER");
      const nextMode = task.work_mode === "GROUP" ? "GROUP" : "INDIVIDUAL";
      setWorkMode(nextMode);
      setMaxAssignees(
        nextMode === "GROUP" ? Math.max(2, Number(task.max_assignees) || 2) : 1,
      );
      setDueDate(task.due_date || todayStr);
      setSelectedAssigneeIds((task.assignees || []).map((a) => a.user_id));
    } else if (mode === "detail") {
      setMediaName("");
      setMediaUrl("");
      setMediaType(MEDIA_TYPE_OPTIONS[0]);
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

  if (!isOpen) return null;

  const handleWorkModeChange = (nextMode) => {
    setWorkMode(nextMode);
    if (nextMode === "INDIVIDUAL") {
      setMaxAssignees(1);
      setSelectedAssigneeIds((prev) => prev.slice(0, 1));
    } else {
      setMaxAssignees((prev) => (Number(prev) >= 2 ? Number(prev) : 2));
    }
  };

  const handleMaxAssigneesChange = (value) => {
    const num = Math.max(2, Math.min(50, Number(value) || 2));
    setMaxAssignees(num);
    setSelectedAssigneeIds((prev) => prev.slice(0, num));
  };

  const toggleAssignee = (userId) => {
    setSelectedAssigneeIds((prev) => {
      if (prev.includes(userId)) {
        return prev.filter((id) => id !== userId);
      }
      const limit = workMode === "INDIVIDUAL" ? 1 : Number(maxAssignees) || 2;
      if (workMode === "INDIVIDUAL") {
        return [userId];
      }
      if (prev.length >= limit) {
        return prev;
      }
      return [...prev, userId];
    });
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

    const isDeadlineChanged = mode === "create" || dueDate !== task?.due_date;
    if (isDeadlineChanged && dueDate < todayStr) {
      setErrorMsg("Hạn hoàn thành không được nhỏ hơn ngày hiện tại.");
      return;
    }

    const finalMax = workMode === "INDIVIDUAL" ? 1 : Number(maxAssignees) || 2;
    if (workMode === "GROUP" && finalMax < 2) {
      setErrorMsg("Công việc theo nhóm phải yêu cầu ít nhất 2 thành viên.");
      return;
    }
    if (selectedAssigneeIds.length > finalMax) {
      setErrorMsg(
        `Số thành viên chỉ định (${selectedAssigneeIds.length}) vượt quá giới hạn (${finalMax}).`,
      );
      return;
    }

    const payload = {
      title: cleanTitle,
      description: description.trim(),
      task_type: taskType,
      work_mode: workMode,
      max_assignees: finalMax,
      due_date: dueDate,
      assignee_ids: selectedAssigneeIds,
    };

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

  const isFrozen =
    task?.status === "DONE" || task?.status === "CANCELLED";
  const canManageMedia = Boolean(
    isProjectActive &&
      task &&
      !isFrozen &&
      (isOwner || task.is_assignee),
  );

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
      <div className="modal-card task-modal-card">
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
                    : "Chi tiết công việc & Minh chứng"}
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
            <div>
              <div className="task-detail-badges">
                <Badge variant={getStatusBadgeVariant(task.status)} size="md">
                  {task.status_label}
                </Badge>
                <Badge variant="neutral" size="md">
                  {task.task_type_label}
                </Badge>
                <Badge variant="processing" size="md">
                  {task.work_mode_label} ({(task.assignees || []).length}/
                  {task.max_assignees} người)
                </Badge>
                {task.is_overdue && (
                  <Badge variant="error" size="md">
                    Quá hạn
                  </Badge>
                )}
              </div>

              <h4 className="task-detail-title">{task.title}</h4>
              <p className="task-detail-desc">
                {task.description || "Không có mô tả chi tiết cho công việc này."}
              </p>

              <div className="task-detail-meta-grid">
                <div className="task-detail-meta-box">
                  <div className="task-detail-meta-label">Hạn hoàn thành</div>
                  <div className="task-detail-meta-value">
                    <span
                      className="material-symbols-outlined"
                      style={{
                        fontSize: "16px",
                        color: task.is_overdue ? "#dc2626" : "#5138d6",
                      }}
                    >
                      event
                    </span>
                    <span
                      style={{
                        color: task.is_overdue ? "#dc2626" : "#0f172a",
                      }}
                    >
                      {formatDisplayDate(task.due_date)}
                    </span>
                  </div>
                </div>
                <div className="task-detail-meta-box">
                  <div className="task-detail-meta-label">Trạng thái đóng băng</div>
                  <div className="task-detail-meta-value">
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px", color: "#64748b" }}
                    >
                      {isFrozen ? "lock" : "lock_open"}
                    </span>
                    <span>
                      {isFrozen
                        ? "Đã khóa sau kết toán/hủy"
                        : "Đang mở cập nhật"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="task-detail-section">
                <div className="task-detail-section-title">
                  <span>
                    Thành viên thực hiện ({(task.assignees || []).length}/
                    {task.max_assignees})
                  </span>
                </div>
                <div className="task-detail-assignees">
                  {(task.assignees || []).length > 0 ? (
                    task.assignees.map((member) => (
                      <span key={member.user_id} className="task-assignee-chip">
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "14px", color: "#5138d6" }}
                        >
                          person
                        </span>
                        <span>
                          {member.user_name}
                          {member.is_owner ? " (Chủ nhiệm)" : ""}
                        </span>
                      </span>
                    ))
                  ) : (
                    <span style={{ fontSize: "12px", color: "#64748b" }}>
                      Task mở — Chưa có thành viên nhận việc.
                    </span>
                  )}
                </div>
              </div>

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
                        {canManageMedia && (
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

                {canManageMedia && (
                  <form onSubmit={handleAddMedia} className="task-media-form">
                    <div className="task-media-form-row">
                      <input
                        type="text"
                        value={mediaName}
                        onChange={(e) => setMediaName(e.target.value)}
                        placeholder="Tên tài liệu (VD: Báo cáo tổng quan vòng 1)"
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
                        <span>{isAddingMedia ? "Đang lưu..." : "Đính kèm"}</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Thanh hành động nghiệp vụ theo vai trò và trạng thái */}
              {isProjectActive && (
                <div className="task-detail-actions">
                  <div className="task-detail-action-group">
                    {task.can_claim && (
                      <button
                        type="button"
                        disabled={isActionBusy}
                        onClick={() => onClaimTask(task)}
                        className="modal-btn modal-btn-primary"
                      >
                        Nhận việc ngay
                      </button>
                    )}

                    {task.status === "TODO" &&
                      (isOwner || task.is_assignee) && (
                        <button
                          type="button"
                          disabled={isActionBusy}
                          onClick={() => onStatusChange(task, "IN_PROGRESS")}
                          className="modal-btn modal-btn-primary"
                        >
                          Bắt đầu thực hiện
                        </button>
                      )}

                    {task.status === "IN_PROGRESS" &&
                      (isOwner || task.is_assignee) && (
                        <button
                          type="button"
                          disabled={isActionBusy}
                          onClick={() => onStatusChange(task, "REVIEW")}
                          className="modal-btn modal-btn-primary"
                        >
                          Nộp kết quả / Chờ nghiệm thu
                        </button>
                      )}

                    {task.status === "REVIEW" && isOwner && (
                      <>
                        <button
                          type="button"
                          disabled={isActionBusy}
                          onClick={() => onStatusChange(task, "DONE")}
                          className="modal-btn task-btn-success"
                        >
                          Duyệt hoàn thành (DONE)
                        </button>
                        <button
                          type="button"
                          disabled={isActionBusy}
                          onClick={() => onStatusChange(task, "IN_PROGRESS")}
                          className="modal-btn task-btn-warning"
                        >
                          Yêu cầu chỉnh sửa
                        </button>
                      </>
                    )}

                    {isOwner &&
                      (task.status === "TODO" ||
                        task.status === "IN_PROGRESS") && (
                        <button
                          type="button"
                          disabled={isActionBusy}
                          onClick={() => onStatusChange(task, "DONE")}
                          className="modal-btn task-btn-success"
                        >
                          Kết toán nhanh (DONE)
                        </button>
                      )}

                    {isOwner && isFrozen && (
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

                  {isOwner && !isFrozen && (
                    <div className="task-detail-action-group">
                      <button
                        type="button"
                        disabled={isActionBusy}
                        onClick={() => onSwitchToEdit(task)}
                        className="modal-btn modal-btn-secondary"
                      >
                        Chỉnh sửa
                      </button>
                      <button
                        type="button"
                        disabled={isActionBusy}
                        onClick={() => onStatusChange(task, "CANCELLED")}
                        className="modal-btn task-btn-danger"
                      >
                        Hủy công việc
                      </button>
                    </div>
                  )}
                </div>
              )}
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
                  placeholder="VD: Tổng hợp 15 bài báo về RAG cho tài liệu khoa học"
                  className="modal-input"
                  required
                />
              </div>

              <div className="modal-edit-grid">
                <div>
                  <label className="modal-field-label">
                    Loại công việc nghiên cứu{" "}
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
                    Hạn hoàn thành (Deadline){" "}
                    <span className="modal-required">*</span>
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    min={mode === "create" ? todayStr : undefined}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="modal-input"
                    required
                  />
                  {mode === "edit" && (
                    <p className="modal-field-hint">
                      Khi thay đổi deadline mới, ngày phải từ hôm nay trở đi.
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="modal-field-label">
                  Hình thức thực hiện <span className="modal-required">*</span>
                </label>
                <div className="task-mode-switch">
                  <label
                    className={`task-mode-option ${workMode === "INDIVIDUAL" ? "is-active" : ""}`}
                  >
                    <input
                      type="radio"
                      name="task-work-mode"
                      checked={workMode === "INDIVIDUAL"}
                      onChange={() => handleWorkModeChange("INDIVIDUAL")}
                    />
                    <div>
                      <div className="task-mode-title">Làm cá nhân (1 người)</div>
                      <div className="task-mode-desc">
                        Tối đa 1 người phụ trách hoặc tự nhận
                      </div>
                    </div>
                  </label>

                  <label
                    className={`task-mode-option ${workMode === "GROUP" ? "is-active" : ""}`}
                  >
                    <input
                      type="radio"
                      name="task-work-mode"
                      checked={workMode === "GROUP"}
                      onChange={() => handleWorkModeChange("GROUP")}
                    />
                    <div>
                      <div className="task-mode-title">Làm theo nhóm</div>
                      <div className="task-mode-desc">
                        Cần nhiều thành viên cùng phối hợp hoàn thành
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {workMode === "GROUP" && (
                <div>
                  <label className="modal-field-label">
                    Số lượng thành viên cần cho nhóm{" "}
                    <span className="modal-required">*</span>
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={50}
                    value={maxAssignees}
                    onChange={(e) => handleMaxAssigneesChange(e.target.value)}
                    className="modal-input"
                    required
                  />
                </div>
              )}

              <div>
                <label className="modal-field-label">
                  Phân công trước (tùy chọn — để trống để tạo Task mở)
                </label>
                <div className="task-assignee-picker">
                  {loadingMembers ? (
                    <span style={{ fontSize: "12px", color: "#64748b", padding: "6px" }}>
                      Đang tải danh sách thành viên dự án...
                    </span>
                  ) : members.length === 0 ? (
                    <span style={{ fontSize: "12px", color: "#64748b", padding: "6px" }}>
                      Không có thành viên nào.
                    </span>
                  ) : (
                    members.map((member) => {
                      const checked = selectedAssigneeIds.includes(
                        member.user_id,
                      );
                      const maxLimit =
                        workMode === "INDIVIDUAL"
                          ? 1
                          : Number(maxAssignees) || 2;
                      const disabled =
                        workMode === "GROUP" &&
                        !checked &&
                        selectedAssigneeIds.length >= maxLimit;
                      return (
                        <label
                          key={member.user_id}
                          className={`task-assignee-check ${disabled ? "is-disabled" : ""}`}
                        >
                          <span className="task-assignee-check-left">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => toggleAssignee(member.user_id)}
                            />
                            <span className="task-assignee-meta">
                              <span className="task-assignee-name">
                                {member.user_name}
                                {member.is_owner ? " (Chủ nhiệm)" : ""}
                              </span>
                              <span className="task-assignee-email">
                                {member.email}
                              </span>
                            </span>
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
                <p className="modal-field-hint">
                  Đã chọn {selectedAssigneeIds.length}/
                  {workMode === "INDIVIDUAL" ? 1 : maxAssignees} người. Phần chỗ
                  còn lại thành viên có thể tự bấm Nhận việc.
                </p>
              </div>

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
                        ? "Tạo công việc"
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
