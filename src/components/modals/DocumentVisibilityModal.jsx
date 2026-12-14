import { useEffect, useMemo, useState } from "react";
import { API_BASE } from "../../context/features/useProjectFeature";
import {
  buildMemberColorMap,
  buildMemberDisplayNameMap,
  getMemberColor,
  getMemberDisplayName,
  getMemberInitials,
} from "../../utils/memberColors";
import "./Modal.css";
import "./DocumentVisibilityModal.css";

const VISIBILITY_OPTIONS = [
  {
    value: "PROJECT",
    label: "Nội bộ dự án",
    icon: "groups",
    desc: "Mọi thành viên đang hoạt động trong dự án được xem PDF, Abstract và hỏi đáp AI RAG.",
  },
  {
    value: "RESTRICTED",
    label: "Giới hạn người xem",
    icon: "lock_person",
    desc: "Chỉ Người tải lên, Chủ nhiệm chính và các thành viên được tích chọn mới được phép xem.",
  },
  {
    value: "PUBLIC",
    label: "Công khai (Hệ thống)",
    icon: "public",
    desc: "Hiển thị trong Kho Học liệu toàn hệ thống; mọi thành viên dự án đều xem được.",
  },
];

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bộ chọn Phân quyền Tài liệu 3 Cấp dùng chung (Upload PDF & Sửa quyền)
// - Cách hoạt động : Chuẩn hóa trạng thái PUBLIC | PROJECT | RESTRICTED; tự động khóa
//                    và tích sẵn cho Chủ nhiệm chính + Người tải lên khi ở chế độ RESTRICTED
// - Lưu ý          : Loại bỏ code trùng lặp giữa Modal Upload PDF và Modal Cập nhật quyền
// --------------------------------------------------------------------------
export const DocumentVisibilitySelector = ({
  visibilityScope = "PROJECT",
  onChangeVisibilityScope,
  allowedUserIds = [],
  onChangeAllowedUserIds,
  members = [],
  addedByUserId = null,
  currentUserId = null,
  memberColorMap = null,
  memberDisplayNameMap = null,
  disabled = false,
}) => {
  const activeMembers = useMemo(
    () =>
      (Array.isArray(members) ? members : []).filter(
        (m) => !m.status || String(m.status).toUpperCase() === "ACTIVE",
      ),
    [members],
  );

  const colorMap = useMemo(
    () => memberColorMap || buildMemberColorMap(activeMembers),
    [memberColorMap, activeMembers],
  );
  const displayNameMap = useMemo(
    () => memberDisplayNameMap || buildMemberDisplayNameMap(activeMembers),
    [memberDisplayNameMap, activeMembers],
  );

  const mandatoryIds = useMemo(() => {
    const set = new Set();
    const uploaderId = Number(addedByUserId || currentUserId || 0);
    if (uploaderId > 0) set.add(uploaderId);
    activeMembers.forEach((m) => {
      const uid = Number(m.user_id ?? m.id);
      if (uid > 0 && m.is_primary_owner) {
        set.add(uid);
      }
    });
    return set;
  }, [activeMembers, addedByUserId, currentUserId]);

  const selectedSet = useMemo(() => {
    const set = new Set(
      (Array.isArray(allowedUserIds) ? allowedUserIds : [])
        .map((id) => Number(id))
        .filter((id) => id > 0),
    );
    mandatoryIds.forEach((id) => set.add(id));
    return set;
  }, [allowedUserIds, mandatoryIds]);

  const toggleMember = (uid) => {
    if (disabled || mandatoryIds.has(uid)) return;
    const next = new Set(selectedSet);
    if (next.has(uid)) {
      next.delete(uid);
    } else {
      next.add(uid);
    }
    onChangeAllowedUserIds?.(Array.from(next));
  };

  const handleSelectAll = () => {
    if (disabled) return;
    const allIds = activeMembers
      .map((m) => Number(m.user_id ?? m.id))
      .filter((id) => id > 0);
    mandatoryIds.forEach((id) => {
      if (!allIds.includes(id)) allIds.push(id);
    });
    onChangeAllowedUserIds?.(allIds);
  };

  const handleClearOptional = () => {
    if (disabled) return;
    onChangeAllowedUserIds?.(Array.from(mandatoryIds));
  };

  return (
    <div className="doc-vis-selector">
      <div className="doc-vis-cards" role="radiogroup" aria-label="Quyền xem tài liệu">
        {VISIBILITY_OPTIONS.map((opt) => {
          const isSelected = visibilityScope === opt.value;
          return (
            <label
              key={opt.value}
              className={`doc-vis-card ${isSelected ? "is-selected" : ""} ${
                disabled ? "is-disabled" : ""
              }`}
            >
              <div className="doc-vis-card-head">
                <span className="doc-vis-card-title-wrap">
                  <span className="material-symbols-outlined">{opt.icon}</span>
                  <span>{opt.label}</span>
                </span>
                <input
                  type="radio"
                  name="doc_visibility_scope"
                  value={opt.value}
                  checked={isSelected}
                  disabled={disabled}
                  onChange={() => onChangeVisibilityScope?.(opt.value)}
                  className="doc-vis-radio"
                />
              </div>
              <p className="doc-vis-card-desc">{opt.desc}</p>
            </label>
          );
        })}
      </div>

      {visibilityScope === "RESTRICTED" && (
        <div className="doc-vis-members-box">
          <div className="doc-vis-members-head">
            <span className="doc-vis-members-title">
              Thành viên được cấp quyền xem ({selectedSet.size}/{activeMembers.length})
            </span>
            {!disabled && activeMembers.length > 0 && (
              <div className="doc-vis-members-quick-btns">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="doc-vis-quick-btn"
                >
                  Chọn tất cả
                </button>
                <button
                  type="button"
                  onClick={handleClearOptional}
                  className="doc-vis-quick-btn"
                >
                  Chỉ giữ mặc định
                </button>
              </div>
            )}
          </div>

          <div className="doc-vis-members-list">
            {activeMembers.map((member) => {
              const uid = Number(member.user_id ?? member.id);
              const isLocked = mandatoryIds.has(uid);
              const isChecked = selectedSet.has(uid);
              const color = getMemberColor(uid, colorMap);
              const name = getMemberDisplayName(member, displayNameMap);

              const roleText = member.is_primary_owner
                ? "Chủ nhiệm chính • Mặc định có quyền"
                : Number(addedByUserId || currentUserId) === uid
                  ? "Người tải lên • Mặc định có quyền"
                  : member.member_role === "OWNER"
                    ? "Đồng chủ nhiệm"
                    : "Thành viên";

              return (
                <label
                  key={uid}
                  className={`doc-vis-member-item ${isChecked ? "is-checked" : ""} ${
                    isLocked || disabled ? "is-locked" : ""
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    disabled={disabled || isLocked}
                    onChange={() => toggleMember(uid)}
                    className="doc-vis-member-checkbox"
                  />
                  <span
                    className="doc-vis-member-avatar"
                    style={{
                      backgroundColor: color.avatarBg,
                      color: color.avatarText,
                    }}
                  >
                    {getMemberInitials(name)}
                  </span>
                  <div className="doc-vis-member-copy">
                    <span className="doc-vis-member-name" title={name}>
                      {name}
                    </span>
                    <span className="doc-vis-member-sub">{roleText}</span>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal Cập nhật Quyền xem Tài liệu (2A) trên Tab Tài liệu Dự án
// - Cách hoạt động : Gọi PUT /api/projects/:id/references/:docId/visibility để cập
//                    nhật visibility_scope và allowed_user_ids trên MySQL
// - Lưu ý          : Chỉ Người tải lên hoặc Chủ nhiệm chính (khi dự án ACTIVE) được lưu
// --------------------------------------------------------------------------
export const DocumentVisibilityModal = ({
  isOpen,
  onClose,
  projectId,
  documentItem,
  members = [],
  currentUserId = null,
  memberColorMap = null,
  memberDisplayNameMap = null,
  isProjectActive = true,
  onUpdated,
  showToast,
}) => {
  const [visibilityScope, setVisibilityScope] = useState("PROJECT");
  const [allowedUserIds, setAllowedUserIds] = useState([]);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!isOpen || !documentItem) return;
    setVisibilityScope(
      String(documentItem.visibilityScope || documentItem.visibility_scope || "PROJECT")
        .trim()
        .toUpperCase(),
    );
    const initAllowed = Array.isArray(documentItem.allowedUserIds)
      ? documentItem.allowedUserIds
      : Array.isArray(documentItem.allowed_user_ids)
        ? documentItem.allowed_user_ids
        : [];
    setAllowedUserIds(initAllowed);
    setErrorMsg("");
    setSaving(false);
  }, [isOpen, documentItem]);

  if (!isOpen || !documentItem) return null;

  const docId = Number(documentItem.researchDocumentId || documentItem.id);
  const canEdit = Boolean(
    isProjectActive &&
      (documentItem.canManageVisibility ?? documentItem.can_manage_visibility),
  );

  const handleSave = async () => {
    if (!canEdit || !docId || saving) return;
    setSaving(true);
    setErrorMsg("");
    try {
      const res = await fetch(
        `${API_BASE}/api/projects/${projectId}/references/${docId}/visibility`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            visibility_scope: visibilityScope,
            allowed_user_ids: visibilityScope === "RESTRICTED" ? allowedUserIds : [],
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể cập nhật quyền xem tài liệu.");
      }
      showToast?.(data.message || "Đã cập nhật quyền xem tài liệu!", "success");
      await onUpdated?.(data.data);
      onClose?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi khi cập nhật phân quyền tài liệu.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-doc-visibility-title"
      className="modal-overlay"
    >
      <div className="modal-card doc-vis-modal-card">
        <div className="modal-header">
          <div className="modal-header-copy modal-header-copy-md">
            <div className="modal-header-icon modal-header-icon-md">
              <span className="material-symbols-outlined modal-header-icon-symbol">
                admin_panel_settings
              </span>
            </div>
            <div>
              <h3 id="modal-doc-visibility-title" className="modal-title">
                Phân quyền truy cập tài liệu
              </h3>
              <p className="modal-subtitle">
                Kiểm soát phạm vi hiển thị trong dự án, Kho hệ thống và Trợ lý AI RAG
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="modal-close"
            aria-label="Đóng"
          >
            <span className="material-symbols-outlined modal-close-symbol">
              close
            </span>
          </button>
        </div>

        <div className="doc-vis-modal-body">
          <div className="doc-vis-doc-summary">
            <p className="doc-vis-doc-title">{documentItem.title}</p>
            <p className="doc-vis-doc-meta">
              {documentItem.source === "upload" ? "Tệp PDF tải lên nội bộ" : `Nguồn: ${documentItem.source || "Hệ thống"}`}
              {documentItem.year ? ` • ${documentItem.year}` : ""}
            </p>
          </div>

          {!isProjectActive && (
            <div className="doc-vis-error-banner">
              Dự án hiện không ở trạng thái Hoạt động (ACTIVE) nên chỉ có thể xem cấu hình quyền.
            </div>
          )}

          {errorMsg && (
            <div className="doc-vis-error-banner" role="alert">
              {errorMsg}
            </div>
          )}

          <DocumentVisibilitySelector
            visibilityScope={visibilityScope}
            onChangeVisibilityScope={setVisibilityScope}
            allowedUserIds={allowedUserIds}
            onChangeAllowedUserIds={setAllowedUserIds}
            members={members}
            addedByUserId={documentItem.addedBy ?? documentItem.added_by}
            currentUserId={currentUserId}
            memberColorMap={memberColorMap}
            memberDisplayNameMap={memberDisplayNameMap}
            disabled={!canEdit || saving}
          />
        </div>

        <div className="doc-vis-modal-footer">
          <button
            type="button"
            onClick={onClose}
            className="modal-btn modal-btn-secondary"
          >
            Đóng
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="modal-btn modal-btn-primary"
            >
              {saving ? "Đang lưu quyền..." : "Lưu phân quyền"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
