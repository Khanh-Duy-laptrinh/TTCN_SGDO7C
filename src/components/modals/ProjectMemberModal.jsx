import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../../context/AppContext";
import {
  API_BASE,
  clearProjectListSession,
} from "../../context/features/useProjectFeature";
import {
  buildMemberColorMap,
  getMemberColor,
  buildMemberDisplayNameMap,
  getMemberDisplayName,
  getMemberInitials,
} from "../../utils/memberColors";
import "./Modal.css";
import "./ProjectMemberModal.css";
const ProjectMemberModal = ({
  isOpen,
  onClose,
  project,
  onMemberCountChanged
}) => {
  const { showToast, user: currentUser, updateProjectMemberRole } = useApp();
  const navigate = useNavigate();
  const isPrimaryOwner = Boolean(
    project?.isPrimaryOwner ??
      (project?.ownerId &&
        currentUser?.id &&
        String(project.ownerId) === String(currentUser.id))
  );
  const isProjectOwner = Boolean(
    isPrimaryOwner || project?.isOwner
  );
  const isProjectActive =
    String(project?.status || "ACTIVE").toUpperCase() === "ACTIVE";
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);

  const activeMembers = useMemo(
    () =>
      members.filter(
        (m) => String(m.status || "ACTIVE").toUpperCase() !== "INVITED",
      ),
    [members],
  );
  const invitedMembers = useMemo(
    () =>
      members.filter(
        (m) => String(m.status || "").toUpperCase() === "INVITED",
      ),
    [members],
  );

  const memberColorMap = useMemo(
    () => buildMemberColorMap(activeMembers),
    [activeMembers],
  );
  const memberDisplayNameMap = useMemo(
    () => buildMemberDisplayNameMap(activeMembers),
    [activeMembers],
  );
  const [errorMsg, setErrorMsg] = useState(null);
  const [emailInput, setEmailInput] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [addError, setAddError] = useState(null);
  const [removingId, setRemovingId] = useState(null);
  const [updatingRoleId, setUpdatingRoleId] = useState(null);
  const onMemberCountChangedRef = useRef(onMemberCountChanged);
  useEffect(() => {
    onMemberCountChangedRef.current = onMemberCountChanged;
  }, [onMemberCountChanged]);
  const fetchMembers = useCallback(async () => {
    if (!project?.id) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/members?include_invited=true`,
        {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "include",
        },
      );
      if (!res.ok) {
        const data2 = await res.json().catch(() => ({}));
        throw new Error(data2.message || "Không thể tải danh sách thành viên");
      }
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      const activeList = list.filter(
        (m) => String(m.status || "ACTIVE").toUpperCase() !== "INVITED",
      );
      setMembers(list);
      if (onMemberCountChangedRef.current) {
        onMemberCountChangedRef.current(activeList.length);
      }
    } catch (err) {
      if (err instanceof Error) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Lỗi không xác định khi tải thành viên.");
      }
    } finally {
      setLoading(false);
    }
  }, [project?.id]);
  useEffect(() => {
    if (isOpen) {
      setEmailInput("");
      setAddError(null);
      fetchMembers();
    }
  }, [isOpen, fetchMembers]);
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);
  if (!isOpen) return null;
  // Gửi lời mời tham gia dự án (tạo bản ghi INVITED, người nhận chấp nhận mới thành ACTIVE)
  const handleAddMember = async (e) => {
    e.preventDefault();
    if (!isProjectActive) {
      setAddError(
        "Dự án không ở trạng thái Đang tiến hành nên không thể gửi lời mời mới.",
      );
      return;
    }
    const email = emailInput.trim();
    if (!email) {
      setAddError("Vui lòng nhập địa chỉ email của thành viên cần mời.");
      return;
    }
    try {
      setIsAdding(true);
      setAddError(null);
      const res = await fetch(`${API_BASE}/api/projects/${project.id}/members`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể gửi lời mời tham gia dự án");
      }
      setEmailInput("");
      showToast(
        `Đã gửi lời mời tham gia dự án tới "${data.user_name || email}"!`,
        "success",
      );
      await fetchMembers();
    } catch (err) {
      if (err instanceof Error) {
        setAddError(err.message);
      } else {
        setAddError("Không thể gửi lời mời tham gia dự án.");
      }
    } finally {
      setIsAdding(false);
    }
  };

  // Thu hồi lời mời đang chờ phản hồi (chuyển INVITED -> LEFT)
  const handleCancelInvitation = async (member) => {
    if (
      !window.confirm(
        `Bạn có muốn thu hồi lời mời tham gia dự án đã gửi cho "${member.user_name || member.email}"?`,
      )
    ) {
      return;
    }
    try {
      setRemovingId(member.user_id);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/members/${member.user_id}`,
        {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "include",
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể thu hồi lời mời");
      }
      showToast(
        `Đã thu hồi lời mời của "${member.user_name || member.email}".`,
        "info",
      );
      await fetchMembers();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Có lỗi xảy ra khi thu hồi lời mời.",
        "error",
      );
    } finally {
      setRemovingId(null);
    }
  };

  // Bổ nhiệm hoặc hạ quyền Đồng chủ nhiệm (chỉ Chủ nhiệm chính mới có quyền thực hiện)
  const handleToggleMemberRole = async (member) => {
    if (!isPrimaryOwner || !isProjectActive) return;
    const isMemberPrimary = Boolean(
      member.is_primary_owner ||
        (project?.ownerId && String(member.user_id) === String(project.ownerId)),
    );
    if (isMemberPrimary) {
      showToast("Không thể thay đổi vai trò của Chủ nhiệm chính.", "error");
      return;
    }

    const isCoOwner = Boolean(
      !isMemberPrimary &&
        (member.is_owner ||
          String(member.member_role || "").toUpperCase() === "OWNER"),
    );
    const nextRole = isCoOwner ? "MEMBER" : "OWNER";
    const confirmMsg = isCoOwner
      ? `Bạn có muốn miễn nhiệm quyền Đồng chủ nhiệm của "${member.user_name}" và đưa về Thành viên thường?`
      : `Bạn có muốn bổ nhiệm "${member.user_name}" làm Đồng chủ nhiệm đề tài?\n\nĐồng chủ nhiệm có thể mời/xóa thành viên thường, giao việc & duyệt hoàn thành (DONE) trên Kanban và đóng & ẩn bản thảo.`;

    if (!window.confirm(confirmMsg)) {
      return;
    }

    try {
      setUpdatingRoleId(member.user_id);
      await updateProjectMemberRole(project.id, member.user_id, nextRole);
      await fetchMembers();
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : "Không thể cập nhật vai trò thành viên.",
        "error",
      );
    } finally {
      setUpdatingRoleId(null);
    }
  };

  const handleRemoveMember = async (member) => {
    const isMemberPrimary = Boolean(
      member.is_primary_owner ||
        (project?.ownerId && String(member.user_id) === String(project.ownerId)),
    );
    if (isMemberPrimary) {
      showToast("Không thể xóa chủ nhiệm chính của đề tài khỏi dự án.", "error");
      return;
    }
    const isSelfLeave =
      Boolean(member.is_current) ||
      currentUser?.id === String(member.user_id) ||
      currentUser?.email === member.email;
    const confirmMsg = isSelfLeave
      ? "Bạn có chắc chắn muốn rời khỏi dự án nghiên cứu này?\n\nLưu ý: Các công việc chưa kết thúc (Chờ thực hiện, Đang thực hiện, Chờ nghiệm thu) mà bạn đang phụ trách sẽ tự động gỡ phân công để Chủ nhiệm giao lại."
      : `Bạn có chắc chắn muốn xóa "${member.user_name}" khỏi dự án này?\n\nLưu ý: Các công việc chưa kết thúc (Chờ thực hiện, Đang thực hiện, Chờ nghiệm thu) của thành viên này sẽ tự động gỡ phân công.`;
    if (!window.confirm(confirmMsg)) {
      return;
    }
    try {
      setRemovingId(member.user_id);
      const res = await fetch(
        `${API_BASE}/api/projects/${project.id}/members/${member.user_id}`,
        {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "include",
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể xóa thành viên khỏi dự án");
      }
      if (isSelfLeave) {
        clearProjectListSession();
        window.dispatchEvent(new CustomEvent("openresearch:project-updated"));
        showToast("Bạn đã rời khỏi dự án thành công.", "info");
        onClose();
        navigate("/projects");
        return;
      }
      showToast(`Đã xóa thành viên "${member.user_name}" khỏi dự án.`, "info");
      await fetchMembers();
    } catch (err) {
      if (err instanceof Error) {
        showToast(err.message, "error");
      } else {
        showToast("Có lỗi xảy ra khi xóa thành viên.", "error");
      }
    } finally {
      setRemovingId(null);
    }
  };
  return <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="modal-member-title"
    className="modal-overlay"
    onClick={(e) => {
      if (e.target === e.currentTarget) {
        onClose();
      }
    }}
  >
      <div className="modal-card modal-card-xl member-modal-card">
        {
    /* Modal Header */
  }
        <div className="modal-header">
          <div className="modal-header-copy">
            <div className="modal-header-icon">
              <span className="material-symbols-outlined modal-header-icon-symbol">group</span>
            </div>
            <div>
              <h3 id="modal-member-title" className="modal-title">
                Quản lý thành viên nhóm nghiên cứu
              </h3>
              <p className="modal-subtitle">
                {project.code} — {project.name}
              </p>
            </div>
          </div>
          <button
    type="button"
    onClick={onClose}
    className="modal-close"
    aria-label="Đóng"
  >
            <span className="material-symbols-outlined modal-close-symbol">close</span>
          </button>
        </div>

        {
    /* Modal Content - Scrollable */
  }
        <div className="member-modal-content">
          {
    /* Form Thêm thành viên (chỉ hiển thị với Chủ nhiệm đề tài) */
  }
          {isProjectOwner ? (
            <div className="member-add-card">
              <div className="member-add-heading">
                <span className="member-add-title">
                  <span className="material-symbols-outlined member-add-icon">mail</span>
                  Mời thành viên tham gia dự án
                </span>
                <span className="member-add-help">
                  {isPrimaryOwner
                    ? "Người được mời phải chấp nhận mới vào dự án; có thể bổ nhiệm Đồng chủ nhiệm bên dưới"
                    : "Đồng chủ nhiệm có thể mời hoặc xóa thành viên thường"}
                </span>
              </div>

              {!isProjectActive ? (
                <div className="member-invite-locked">
                  <span className="material-symbols-outlined">lock</span>
                  <span>
                    Dự án hiện không ở trạng thái Đang tiến hành nên tạm khóa gửi lời mời mới.
                  </span>
                </div>
              ) : (
                <form onSubmit={handleAddMember} className="member-add-form">
                  <div className="member-email-wrap">
                    <span className="material-symbols-outlined member-email-icon">
                      mail
                    </span>
                    <input
                      type="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="VD: nguyen.van.a@university.edu.vn"
                      className="member-email-input"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isAdding || !emailInput.trim()}
                    className="member-add-button"
                  >
                    {isAdding ? (
                      <>
                        <span className="material-symbols-outlined member-loading-symbol">
                          progress_activity
                        </span>
                        <span>Đang gửi...</span>
                      </>
                    ) : (
                      <>
                        <span className="material-symbols-outlined member-add-symbol">send</span>
                        <span>Gửi lời mời</span>
                      </>
                    )}
                  </button>
                </form>
              )}

              {addError && <div className="member-add-error">
                  <span className="material-symbols-outlined">error</span>
                  <span>{addError}</span>
                </div>}
            </div>
          ) : (
            <div className="member-add-card">
              <span className="member-add-help">
                Chỉ Chủ nhiệm đề tài mới có quyền gửi lời mời hoặc xóa thành viên khác khỏi dự án.
              </span>
            </div>
          )}

          {
    /* Danh sách thành viên hiện tại */
  }
          <div>
            <div className="member-list-heading">
              <h4 className="member-list-title">
                Danh sách thành viên ({activeMembers.length})
              </h4>
              <span className="member-list-help">
                Tất cả thành viên đã tham gia và có quyền truy cập đề tài
              </span>
            </div>

            {loading ? <div className="member-state-loading">
                <span className="material-symbols-outlined member-state-loading-icon">
                  progress_activity
                </span>
                <p className="member-loading-text">Đang tải danh sách thành viên...</p>
              </div> : errorMsg ? <div className="member-state-error">
                {errorMsg}
              </div> : activeMembers.length === 0 ? <div className="member-state-empty">
                Chưa có thành viên nào trong đề tài.
              </div> : <div className="member-list">
                {activeMembers.map((m) => {
    const memberColor = getMemberColor(m.user_id, memberColorMap);
    const displayName = getMemberDisplayName(m, memberDisplayNameMap, m.user_name);
    const initial = getMemberInitials(displayName || m.user_name);
    const isCurrent = Boolean(m.is_current) || currentUser?.id === String(m.user_id) || currentUser?.email === m.email;
    const isMemberPrimary = Boolean(
      m.is_primary_owner ||
        (project?.ownerId && String(m.user_id) === String(project.ownerId))
    );
    const isCoOwner = Boolean(
      !isMemberPrimary &&
        (m.is_owner || String(m.member_role || "").toUpperCase() === "OWNER")
    );
    const canManageRole = isPrimaryOwner && isProjectActive && !isMemberPrimary;
    // Thành viên thường & Đồng chủ nhiệm tự rời được; Đồng chủ nhiệm chỉ xóa được Thành viên thường, Chủ nhiệm chính xóa được tất cả trừ mình
    const canRemove =
      !isMemberPrimary &&
      (isCurrent || (isCoOwner ? isPrimaryOwner : isProjectOwner));
    return <div
      key={m.id}
      className="member-row"
    >
                      <div className="member-person">
                        {
      /* Avatar */
    }
                        {m.avatar_url ? <img
      src={m.avatar_url}
      alt={displayName}
      className="member-avatar"
      style={{ border: `2px solid ${memberColor.dot}` }}
    /> : <div
      className="member-avatar member-avatar-fallback"
      style={{
        backgroundColor: memberColor.avatarBg,
        color: memberColor.avatarText,
      }}
    >
                            {initial}
                          </div>}

                        {
      /* Info */
    }
                        <div className="member-info">
                          <div className="member-name-line">
                            <span
                              className="member-color-dot"
                              style={{ backgroundColor: memberColor.dot }}
                            />
                            <span className="member-name">
                              {displayName}
                            </span>
                            {isCurrent && <span className="member-you">
                                Bạn
                              </span>}
                            {isMemberPrimary ? <span className="member-owner">
                                <span className="material-symbols-outlined member-owner-icon">star</span>
                                Chủ nhiệm chính
                              </span> : isCoOwner ? <span className="member-co-owner">
                                <span className="material-symbols-outlined member-owner-icon">verified_user</span>
                                Đồng chủ nhiệm
                              </span> : <span className="member-role">
                                {m.role_name || "Thành viên"}
                              </span>}
                          </div>
                          <div className="member-contact">
                            <span className="member-email">{m.email}</span>
                            {m.joined_at && <>
                                <span className="member-dot">•</span>
                                <span className="member-joined">Tham gia: {m.joined_at}</span>
                              </>}
                          </div>
                        </div>
                      </div>

                      {
      /* Actions */
    }
                      <div className="member-row-actions">
                        {isMemberPrimary ? (
                          <span className="member-owner-label">
                            Chủ nhiệm chính
                          </span>
                        ) : (
                          <>
                            {canManageRole && (
                              <button
                                type="button"
                                onClick={() => handleToggleMemberRole(m)}
                                disabled={
                                  updatingRoleId === m.user_id ||
                                  removingId === m.user_id
                                }
                                className={`member-role-btn ${isCoOwner ? "is-demote" : "is-promote"}`}
                                title={
                                  isCoOwner
                                    ? "Hạ vai trò về Thành viên thường"
                                    : "Bổ nhiệm làm Đồng chủ nhiệm đề tài"
                                }
                              >
                                {updatingRoleId === m.user_id ? (
                                  <span>Đang lưu...</span>
                                ) : (
                                  <>
                                    <span className="material-symbols-outlined">
                                      {isCoOwner ? "person" : "verified_user"}
                                    </span>
                                    <span>
                                      {isCoOwner
                                        ? "Hạ về Thành viên"
                                        : "Bổ nhiệm Đồng CN"}
                                    </span>
                                  </>
                                )}
                              </button>
                            )}
                            {canRemove && (
                              <button
                                type="button"
                                onClick={() => handleRemoveMember(m)}
                                disabled={
                                  removingId === m.user_id ||
                                  updatingRoleId === m.user_id
                                }
                                className="member-remove"
                                title={
                                  isCurrent
                                    ? "Rời khỏi dự án"
                                    : "Xóa thành viên khỏi dự án"
                                }
                              >
                                {removingId === m.user_id ? (
                                  <span className="material-symbols-outlined member-remove-loading">
                                    progress_activity
                                  </span>
                                ) : (
                                  <span className="material-symbols-outlined">
                                    {isCurrent ? "logout" : "person_remove"}
                                  </span>
                                )}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>;
  })}
              </div>}
          </div>

          {/* Danh sách lời mời đang chờ phản hồi (chỉ hiển thị với Chủ nhiệm đề tài) */}
          {isProjectOwner && !loading && !errorMsg && invitedMembers.length > 0 && (
            <div>
              <div className="member-list-heading">
                <h4 className="member-list-title">
                  Lời mời đang chờ phản hồi ({invitedMembers.length})
                </h4>
                <span className="member-list-help">
                  Chưa có quyền truy cập cho tới khi người nhận chấp nhận
                </span>
              </div>
              <div className="member-list member-invited-list">
                {invitedMembers.map((inv) => {
                  const invInitial = getMemberInitials(inv.user_name || inv.email);
                  return (
                    <div key={inv.id || inv.user_id} className="member-row">
                      <div className="member-person">
                        {inv.avatar_url ? (
                          <img
                            src={inv.avatar_url}
                            alt={inv.user_name}
                            className="member-avatar"
                          />
                        ) : (
                          <div className="member-avatar member-avatar-fallback member-avatar-invited">
                            {invInitial}
                          </div>
                        )}
                        <div className="member-info">
                          <div className="member-name-line">
                            <span className="member-name">
                              {inv.user_name || inv.email}
                            </span>
                            <span className="member-invited-badge">
                              Chờ phản hồi
                            </span>
                          </div>
                          <div className="member-contact">
                            <span className="member-email">{inv.email}</span>
                            {inv.joined_at && (
                              <>
                                <span className="member-dot">•</span>
                                <span className="member-joined">
                                  Đã mời: {inv.joined_at}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCancelInvitation(inv)}
                        disabled={removingId === inv.user_id}
                        className="member-revoke-btn"
                      >
                        {removingId === inv.user_id ? "Đang hủy..." : "Thu hồi"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {
    /* Modal Footer */
  }
        <div className="member-modal-footer">
          <button
    type="button"
    onClick={onClose}
    className="member-modal-close-button"
  >
            Đóng
          </button>
        </div>
      </div>
    </div>;
};
export {
  ProjectMemberModal
};
