import { useState, useEffect } from "react";
import { useApp } from "../../context/AppContext";
import { API_BASE } from "../../context/features/useProjectFeature";
import { CategorySelectorField } from "./CategorySelectorField";
import "./Modal.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal chỉnh sửa thông tin đề tài và chuyển quyền Trưởng dự án
// - Cách hoạt động : Khi mở modal, tự động tải danh sách lĩnh vực và thành viên
//                    ACTIVE của dự án; hỗ trợ chọn hoặc tự nhập lĩnh vực mới và
//                    chuyển quyền Trưởng dự án qua new_owner_id trong PUT /api/projects/:id
// - Lưu ý          : Hiển thị cảnh báo xác nhận trước khi lưu nếu có đổi chủ dự án
// --------------------------------------------------------------------------
const EditProjectModal = ({
  isOpen,
  onClose,
  project,
  onProjectUpdated
}) => {
  const { updateProject, user: currentUser } = useApp();
  const isPrimaryOwner = Boolean(
    project?.isPrimaryOwner ??
      (project?.ownerId &&
        currentUser?.id &&
        String(project.ownerId) === String(currentUser.id)),
  );
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description || "");
  const [category, setCategory] = useState(project.category || "Trí tuệ nhân tạo (AI)");
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState("");
  const [status, setStatus] = useState(
    String(project.status || "ACTIVE").toUpperCase(),
  );
  const [categories, setCategories] = useState([
    "Trí tuệ nhân tạo (AI)",
    "Xử lý ngôn ngữ tự nhiên (NLP)",
    "Y sinh & Tin sinh học",
    "An toàn dữ liệu & Blockchain",
    "Khoa học máy tính"
  ]);
  const [members, setMembers] = useState([]);
  const [selectedOwnerId, setSelectedOwnerId] = useState(
    String(project.ownerId || ""),
  );
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen || !project?.id) return undefined;

    const controller = new AbortController();
    setName(project.name);
    setDescription(project.description || "");
    setCategory(project.category || "Trí tuệ nhân tạo (AI)");
    setIsCustomCategory(false);
    setCustomCategory("");
    setStatus(String(project.status || "ACTIVE").toUpperCase());
    setSelectedOwnerId(String(project.ownerId || ""));
    setErrorMsg(null);
    setLoadingMembers(true);

    // Tải danh sách lĩnh vực chuyên môn
    fetch(`${API_BASE}/api/categories`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (controller.signal.aborted) return;
        if (Array.isArray(data) && data.length > 0) {
          const catNames = data.map((c) => c.name).filter(Boolean);
          setCategories(catNames);
        }
      })
      .catch(() => {});

    // Tải danh sách thành viên ACTIVE của dự án để hiển thị trong dropdown Trưởng dự án
    fetch(`${API_BASE}/api/projects/${project.id}/members`, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (controller.signal.aborted) return;
        const list = Array.isArray(data) ? data : [];
        setMembers(list);
        // Đồng bộ selectedOwnerId theo thành viên đang giữ vai trò Chủ nhiệm chính
        const ownerMember =
          list.find((m) => m.is_primary_owner) ||
          list.find((m) => String(m.user_id) === String(project.ownerId));
        if (ownerMember?.user_id) {
          setSelectedOwnerId(String(ownerMember.user_id));
        }
      })
      .catch((err) => {
        if (err?.name !== "AbortError") {
          setMembers([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingMembers(false);
        }
      });

    return () => controller.abort();
  }, [isOpen, project]);

  if (!isOpen) return null;

  const currentOwnerMember =
    members.find((m) => m.is_primary_owner) ||
    members.find((m) => String(m.user_id) === String(project.ownerId));
  const currentOwnerId = String(
    currentOwnerMember?.user_id || project.ownerId || "",
  );
  const selectedMember = members.find(
    (m) => String(m.user_id) === String(selectedOwnerId),
  );
  const isTransferringOwner = Boolean(
    isPrimaryOwner &&
      selectedOwnerId &&
      currentOwnerId &&
      String(selectedOwnerId) !== currentOwnerId,
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim() || name.trim().length < 3) {
      setErrorMsg("Tên dự án nghiên cứu phải có ít nhất 3 ký tự.");
      return;
    }

    const finalCategory = isCustomCategory
      ? customCategory.replace(/\s+/g, " ").trim()
      : category;
    if (isCustomCategory && (finalCategory.length < 2 || finalCategory.length > 100)) {
      setErrorMsg("Tên lĩnh vực nghiên cứu mới phải có từ 2 đến 100 ký tự.");
      return;
    }

    try {
      setIsSubmitting(true);
      setErrorMsg(null);

      const payload = {
        name: name.trim(),
        description: description.trim(),
        category: finalCategory,
      };
      // Chỉ Chủ nhiệm chính mới được đổi trạng thái dự án và chuyển quyền Chủ nhiệm chính
      if (isPrimaryOwner) {
        payload.status = status;
        if (isTransferringOwner && Number(selectedOwnerId) > 0) {
          payload.new_owner_id = Number(selectedOwnerId);
        }
      }

      const updated = await updateProject(project.id, payload);
      onProjectUpdated(updated);
      onClose();
    } catch (err) {
      if (err instanceof Error) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Không thể cập nhật thông tin dự án.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };
  return <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="modal-edit-project-title"
    className="modal-overlay"
  >
      <div className="modal-card modal-card-lg">
        {
    /* Modal Header */
  }
        <div className="modal-header">
          <div className="modal-header-copy">
            <div className="modal-header-icon">
              <span className="material-symbols-outlined modal-header-icon-symbol">edit_square</span>
            </div>
            <div>
              <h3 id="modal-edit-project-title" className="modal-title">
                Chỉnh sửa dự án nghiên cứu
              </h3>
              <p className="modal-subtitle">
                Cập nhật thông tin đề tài {project.code}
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
            <span className="material-symbols-outlined modal-close-symbol">close</span>
          </button>
        </div>

        {
    /* Modal Body Form */
  }
        <form onSubmit={handleSubmit} className="modal-body modal-form">
          {errorMsg && <div className="modal-error">
              <span className="material-symbols-outlined modal-error-symbol">error</span>
              <span>{errorMsg}</span>
            </div>}

          <div>
            <label className="modal-field-label">
              Tên đề tài nghiên cứu <span className="modal-required">*</span>
            </label>
            <input
    type="text"
    value={name}
    onChange={(e) => setName(e.target.value)}
    placeholder="VD: Nghiên cứu ứng dụng Transformer trong xử lý tiếng Việt"
    className="modal-input"
    required
  />
          </div>

          <CategorySelectorField
            id="edit-proj-category-select"
            label="Lĩnh vực chuyên môn"
            categories={categories}
            selectedCategory={category}
            onSelectCategory={setCategory}
            isCustomMode={isCustomCategory}
            onToggleCustomMode={(next) => {
              setIsCustomCategory(next);
              if (errorMsg) setErrorMsg(null);
            }}
            customCategory={customCategory}
            onCustomCategoryChange={(val) => {
              setCustomCategory(val);
              if (errorMsg) setErrorMsg(null);
            }}
            disabled={isSubmitting}
          />

          <div>
            <label className="modal-field-label">
              Trạng thái đề tài
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              disabled={!isPrimaryOwner || isSubmitting}
              className="modal-select"
            >
              <option value="ACTIVE">Đang tiến hành</option>
              <option value="ON_HOLD">Tạm dừng</option>
              <option value="COMPLETED">Hoàn thành</option>
              <option value="ARCHIVED">Đã ẩn (Đóng &amp; Ẩn)</option>
            </select>
            {!isPrimaryOwner && (
              <p className="modal-field-hint">
                Chỉ Chủ nhiệm chính mới có quyền thay đổi trạng thái dự án.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="edit-project-owner-select" className="modal-field-label">
              Chủ nhiệm chính đề tài
            </label>
            <select
              id="edit-project-owner-select"
              value={selectedOwnerId}
              onChange={(e) => setSelectedOwnerId(e.target.value)}
              disabled={!isPrimaryOwner || loadingMembers || isSubmitting}
              className="modal-select"
            >
              {loadingMembers ? (
                <option value={selectedOwnerId}>
                  Đang tải danh sách thành viên...
                </option>
              ) : members.length > 0 ? (
                members.map((member) => (
                  <option key={member.user_id} value={String(member.user_id)}>
                    {member.user_name} ({member.email})
                    {member.is_primary_owner
                      ? " — Chủ nhiệm chính hiện tại"
                      : member.is_owner
                        ? " — Đồng chủ nhiệm"
                        : ""}
                  </option>
                ))
              ) : (
                <option value={selectedOwnerId}>
                  Chủ nhiệm chính hiện tại
                </option>
              )}
            </select>

            {!isPrimaryOwner ? (
              <p className="modal-field-hint">
                Chỉ Chủ nhiệm chính mới có quyền chuyển giao vị trí Chủ nhiệm chính.
              </p>
            ) : (
              !loadingMembers &&
              members.length <= 1 && (
                <p className="modal-field-hint">
                  Dự án hiện chỉ có 1 thành viên. Hãy thêm thành viên ở mục &quot;Quản lý thành viên&quot; trước nếu muốn chuyển quyền Chủ nhiệm chính.
                </p>
              )
            )}

            {isTransferringOwner && selectedMember && (
              <div className="modal-warning">
                <span className="material-symbols-outlined modal-warning-symbol">
                  warning
                </span>
                <span>
                  Sau khi lưu, quyền Chủ nhiệm chính sẽ được chuyển cho{" "}
                  <strong>{selectedMember.user_name}</strong>. Bạn sẽ trở thành thành viên bình thường của dự án này.
                </span>
              </div>
            )}
          </div>

          <div>
            <label className="modal-field-label">
              Mô tả chi tiết / Mục tiêu nghiên cứu
            </label>
            <textarea
    rows={3}
    value={description}
    onChange={(e) => setDescription(e.target.value)}
    placeholder="Tóm tắt phạm vi, phương pháp luận hoặc mục tiêu đề tài..."
    className="modal-textarea"
  />
          </div>

          {
    /* Modal Actions */
  }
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
              {isSubmitting ? <>
                  <span className="material-symbols-outlined modal-loading-symbol">
                    progress_activity
                  </span>
                  <span>Đang lưu...</span>
                </> : <>
                  <span className="material-symbols-outlined modal-btn-symbol">save</span>
                  <span>Lưu thay đổi</span>
                </>}
            </button>
          </div>
        </form>
      </div>
    </div>;
};
export {
  EditProjectModal
};
