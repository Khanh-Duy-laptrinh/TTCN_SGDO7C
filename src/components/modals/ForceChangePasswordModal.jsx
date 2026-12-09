import { useEffect, useState } from "react";
import { useApp } from "../../context/AppContext";
import "./Modal.css";
import "./UserProfileModal.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hộp thoại bắt buộc tự đổi mật khẩu mới sau khi đăng nhập bằng MK tạm
// - Cách hoạt động : Hiển thị tự động khi user.mustChangePassword === true; không cho phép
//                    tắt bằng ESC hoặc bấm ra ngoài (chỉ có thể Đổi mật khẩu hoặc Đăng xuất).
// - Lưu ý          : Sau khi PUT /api/auth/password thành công, server tắt cờ must_change_password
//                    trên DB và UI đóng hộp thoại cho phép truy cập không gian làm việc
// --------------------------------------------------------------------------
const ForceChangePasswordModal = () => {
  const { user, changePassword, logout } = useApp();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!user?.mustChangePassword) return;
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowPasswords(false);
    setErrorMsg("");
    setSubmitting(false);
  }, [user?.id, user?.mustChangePassword]);

  if (!user || !user.mustChangePassword) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!currentPassword) {
      setErrorMsg("Vui lòng nhập mật khẩu tạm thời vừa dùng để đăng nhập.");
      return;
    }
    if (newPassword.length < 8) {
      setErrorMsg("Mật khẩu cá nhân mới phải có tối thiểu 8 ký tự.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg("Xác nhận mật khẩu mới chưa khớp.");
      return;
    }
    if (newPassword === currentPassword) {
      setErrorMsg("Mật khẩu mới phải khác mật khẩu tạm thời.");
      return;
    }

    setErrorMsg("");
    setSubmitting(true);
    try {
      await changePassword({ currentPassword, newPassword });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể cập nhật mật khẩu mới.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="force-pwd-title"
      className="modal-overlay"
      style={{ zIndex: 70 }}
    >
      <div className="modal-card modal-card-md">
        <div className="modal-header">
          <div className="modal-header-copy">
            <div className="modal-header-icon">
              <span className="material-symbols-outlined modal-header-icon-symbol">
                lock_reset
              </span>
            </div>
            <div className="modal-title-wrap">
              <h3 id="force-pwd-title" className="modal-title">
                Thiết lập mật khẩu cá nhân mới
              </h3>
              <p className="modal-subtitle">
                Bắt buộc cho lần đầu đăng nhập bằng mật khẩu tạm thời
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="modal-body modal-form">
          <div className="modal-warning" style={{ marginTop: 0 }}>
            <span className="material-symbols-outlined modal-warning-symbol">
              shield
            </span>
            <span>
              Tài khoản <strong>{user.email}</strong> đang dùng mật khẩu tạm
              thời. Để bảo vệ dữ liệu nghiên cứu riêng tư, hãy đặt mật khẩu riêng
              của bạn trước khi tiếp tục.
            </span>
          </div>

          {errorMsg && <div className="modal-error">{errorMsg}</div>}

          <div>
            <label htmlFor="force-pwd-current" className="modal-field-label">
              Mật khẩu tạm thời hiện tại <span className="modal-required">*</span>
            </label>
            <input
              id="force-pwd-current"
              type={showPasswords ? "text" : "password"}
              required
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                if (errorMsg) setErrorMsg("");
              }}
              placeholder="Nhập mật khẩu tạm thời bạn vừa đăng nhập"
              className="modal-input"
            />
          </div>

          <div>
            <label htmlFor="force-pwd-new" className="modal-field-label">
              Mật khẩu cá nhân mới (tối thiểu 8 ký tự){" "}
              <span className="modal-required">*</span>
            </label>
            <input
              id="force-pwd-new"
              type={showPasswords ? "text" : "password"}
              required
              minLength={8}
              maxLength={128}
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (errorMsg) setErrorMsg("");
              }}
              placeholder="Ít nhất 8 ký tự (nên gồm chữ hoa, số, ký tự đặc biệt)"
              className="modal-input"
            />
          </div>

          <div>
            <label htmlFor="force-pwd-confirm" className="modal-field-label">
              Xác nhận mật khẩu mới <span className="modal-required">*</span>
            </label>
            <input
              id="force-pwd-confirm"
              type={showPasswords ? "text" : "password"}
              required
              minLength={8}
              maxLength={128}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (errorMsg) setErrorMsg("");
              }}
              placeholder="Nhập lại mật khẩu cá nhân mới"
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
              onClick={logout}
              disabled={submitting}
              className="modal-btn modal-btn-secondary"
            >
              Đăng xuất
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="modal-btn modal-btn-primary"
            >
              {submitting ? "Đang lưu mật khẩu..." : "Lưu mật khẩu & Tiếp tục"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export { ForceChangePasswordModal };
