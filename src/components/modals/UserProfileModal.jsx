import { useEffect, useState } from "react";
import { useApp } from "../../context/AppContext";
import "./Modal.css";
import "./UserProfileModal.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal Hồ sơ Cá nhân & Đổi Mật khẩu dùng chung cho cả Researcher và Admin
// - Cách hoạt động :
//   1. Tab "Hồ sơ cá nhân": hiển thị email (cố định), vai trò, xem trước Avatar
//      và gửi PUT /api/auth/profile để cập nhật user_name, avatar_url.
//   2. Tab "Đổi mật khẩu": xác minh mật khẩu hiện tại và đổi mật khẩu mới >= 8 ký tự
//      qua PUT /api/auth/password.
// - Lưu ý          : Tự reset lỗi và đồng bộ lại dữ liệu user mỗi khi mở modal
// --------------------------------------------------------------------------
const UserProfileModal = () => {
  const {
    user,
    profileModalOpen,
    setProfileModalOpen,
    updateProfile,
    changePassword,
  } = useApp();

  const [activeTab, setActiveTab] = useState("profile");
  const [userName, setUserName] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [previewBroken, setPreviewBroken] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!profileModalOpen) return;
    setActiveTab("profile");
    setUserName(user?.name || "");
    setAvatarUrl(user?.avatarUrl || "");
    setPreviewBroken(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowPasswords(false);
    setErrorMsg("");
    setSubmitting(false);
  }, [profileModalOpen, user]);

  useEffect(() => {
    if (!profileModalOpen) return undefined;
    const handleEsc = (e) => {
      if (e.key === "Escape") setProfileModalOpen(false);
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [profileModalOpen, setProfileModalOpen]);

  if (!profileModalOpen || !user) return null;

  const trimmedPreviewUrl = avatarUrl.trim();
  const hasPreviewImg = Boolean(trimmedPreviewUrl) && !previewBroken;

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    const cleanName = userName.replace(/\s+/g, " ").trim();
    if (cleanName.length < 2 || cleanName.length > 100) {
      setErrorMsg("Họ và tên phải có từ 2 đến 100 ký tự.");
      return;
    }

    setErrorMsg("");
    setSubmitting(true);
    try {
      await updateProfile({
        userName: cleanName,
        avatarUrl: trimmedPreviewUrl,
      });
      setProfileModalOpen(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể cập nhật hồ sơ.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePassword = async (e) => {
    e.preventDefault();
    if (!currentPassword) {
      setErrorMsg("Vui lòng nhập mật khẩu hiện tại.");
      return;
    }
    if (newPassword.length < 8) {
      setErrorMsg("Mật khẩu mới phải có ít nhất 8 ký tự.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg("Xác nhận mật khẩu mới không khớp.");
      return;
    }
    if (newPassword === currentPassword) {
      setErrorMsg("Mật khẩu mới phải khác mật khẩu hiện tại.");
      return;
    }

    setErrorMsg("");
    setSubmitting(true);
    try {
      await changePassword({ currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setProfileModalOpen(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể đổi mật khẩu.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      className="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) setProfileModalOpen(false);
      }}
    >
      <div className="modal-card modal-card-lg">
        <div className="modal-header">
          <div className="modal-header-copy">
            <div className="modal-header-icon">
              <span className="material-symbols-outlined modal-header-icon-symbol">
                manage_accounts
              </span>
            </div>
            <div className="modal-title-wrap">
              <h3 id="profile-modal-title" className="modal-title">
                Tài khoản &amp; Bảo mật cá nhân
              </h3>
              <p className="modal-subtitle">
                {user.email} • {user.isAdmin ? "Quản trị viên hệ thống" : "Nghiên cứu sinh / Giảng viên"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setProfileModalOpen(false)}
            className="modal-close"
            aria-label="Đóng"
          >
            <span className="material-symbols-outlined modal-close-symbol">close</span>
          </button>
        </div>

        <div className="profile-modal-tabs">
          <button
            type="button"
            onClick={() => {
              setActiveTab("profile");
              setErrorMsg("");
            }}
            className={`profile-modal-tab ${activeTab === "profile" ? "is-active" : ""}`}
          >
            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
              badge
            </span>
            <span>Thông tin hồ sơ</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("password");
              setErrorMsg("");
            }}
            className={`profile-modal-tab ${activeTab === "password" ? "is-active" : ""}`}
          >
            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
              key
            </span>
            <span>Đổi mật khẩu</span>
          </button>
        </div>

        {activeTab === "profile" ? (
          <form onSubmit={handleSaveProfile} className="modal-body modal-form">
            {errorMsg && <div className="modal-error">{errorMsg}</div>}

            <div className="profile-preview-card">
              {hasPreviewImg ? (
                <img
                  src={trimmedPreviewUrl}
                  alt={userName || user.name}
                  className="profile-preview-avatar-img"
                  onError={() => setPreviewBroken(true)}
                />
              ) : (
                <div className="profile-preview-avatar-fallback">
                  {(userName.trim() || user.name || "N")[0].toUpperCase()}
                </div>
              )}
              <div className="profile-preview-info">
                <div className="profile-preview-name">
                  {userName.trim() || user.name}
                </div>
                <div className="profile-preview-meta">
                  {user.email} • Vai trò: <strong>{user.roleName}</strong>
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="profile-name-input" className="modal-field-label">
                Họ và tên hiển thị <span className="modal-required">*</span>
              </label>
              <input
                id="profile-name-input"
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={userName}
                onChange={(e) => {
                  setUserName(e.target.value);
                  if (errorMsg) setErrorMsg("");
                }}
                placeholder="VD: TS. Nguyễn Văn A"
                className="modal-input"
              />
            </div>

            <div>
              <label htmlFor="profile-email-readonly" className="modal-field-label">
                Email tài khoản (định danh cố định)
              </label>
              <input
                id="profile-email-readonly"
                type="email"
                value={user.email}
                disabled
                className="modal-input profile-input-readonly"
              />
            </div>

            <div>
              <div className="modal-field-head">
                <label htmlFor="profile-avatar-input" className="modal-field-label" style={{ marginBottom: 0 }}>
                  Đường dẫn ảnh đại diện (URL)
                </label>
                {trimmedPreviewUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setAvatarUrl("");
                      setPreviewBroken(false);
                    }}
                    className="modal-inline-action"
                  >
                    Xóa ảnh
                  </button>
                )}
              </div>
              <input
                id="profile-avatar-input"
                type="text"
                maxLength={255}
                value={avatarUrl}
                onChange={(e) => {
                  setAvatarUrl(e.target.value);
                  setPreviewBroken(false);
                  if (errorMsg) setErrorMsg("");
                }}
                placeholder="https://... (để trống nếu dùng chữ cái đại diện)"
                className="modal-input"
              />
              {previewBroken && trimmedPreviewUrl && (
                <p className="profile-avatar-warn">
                  Không tải được ảnh từ URL này để xem trước — vui lòng kiểm tra lại liên kết.
                </p>
              )}
            </div>

            <div className="modal-footer">
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="modal-btn modal-btn-secondary"
                disabled={submitting}
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="modal-btn modal-btn-primary"
              >
                {submitting ? "Đang lưu..." : "Lưu thay đổi"}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSavePassword} className="modal-body modal-form">
            {errorMsg && <div className="modal-error">{errorMsg}</div>}

            <div>
              <label htmlFor="pwd-current" className="modal-field-label">
                Mật khẩu hiện tại <span className="modal-required">*</span>
              </label>
              <input
                id="pwd-current"
                type={showPasswords ? "text" : "password"}
                required
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  if (errorMsg) setErrorMsg("");
                }}
                placeholder="Nhập mật khẩu hiện tại"
                className="modal-input"
              />
            </div>

            <div>
              <label htmlFor="pwd-new" className="modal-field-label">
                Mật khẩu mới (tối thiểu 8 ký tự) <span className="modal-required">*</span>
              </label>
              <input
                id="pwd-new"
                type={showPasswords ? "text" : "password"}
                required
                minLength={8}
                maxLength={128}
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (errorMsg) setErrorMsg("");
                }}
                placeholder="Ít nhất 8 ký tự, nên kết hợp chữ và số"
                className="modal-input"
              />
            </div>

            <div>
              <label htmlFor="pwd-confirm" className="modal-field-label">
                Xác nhận mật khẩu mới <span className="modal-required">*</span>
              </label>
              <input
                id="pwd-confirm"
                type={showPasswords ? "text" : "password"}
                required
                minLength={8}
                maxLength={128}
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (errorMsg) setErrorMsg("");
                }}
                placeholder="Nhập lại mật khẩu mới"
                className="modal-input"
              />
            </div>

            <label className="profile-show-pwd-row">
              <input
                type="checkbox"
                checked={showPasswords}
                onChange={(e) => setShowPasswords(e.target.checked)}
              />
              <span>Hiển thị mật khẩu</span>
            </label>

            <div className="modal-footer">
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="modal-btn modal-btn-secondary"
                disabled={submitting}
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="modal-btn modal-btn-primary"
              >
                {submitting ? "Đang cập nhật..." : "Cập nhật mật khẩu"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export { UserProfileModal };
