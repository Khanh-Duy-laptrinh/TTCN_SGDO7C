import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { Toast } from "../components/common/Toast";
import "../styles/pages/LoginPage.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Màn hình Đăng nhập và Khôi phục mật khẩu OTP cho hệ thống nội bộ STU
// - Cách hoạt động : Đóng cổng tự đăng ký công khai; chỉ cho phép người dùng đã được
//                    Quản trị viên trường tạo & cấp phát tài khoản đăng nhập hoặc khôi phục OTP
// - Lưu ý          : Route /register tự động chuyển hướng về /login tại App.jsx
// --------------------------------------------------------------------------
const LoginPage = () => {
  const {
    login,
    requestForgotPasswordOTP,
    confirmForgotPasswordOTP,
    showToast,
  } = useApp();
  const navigate = useNavigate();
  // State điều khiển ô nhập form đăng nhập và lỗi hiển thị
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  // State điều khiển hộp thoại Quên mật khẩu 3 bước ("request" -> "verify" -> "done")
  const [forgotModalOpen, setForgotModalOpen] = useState(false);
  const [forgotStep, setForgotStep] = useState("request"); // "request" | "verify" | "done"
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotOtp, setForgotOtp] = useState("");
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotError, setForgotError] = useState("");
  const [forgotErrorCode, setForgotErrorCode] = useState(0);
  const [forgotInfoMessage, setForgotInfoMessage] = useState("");
  const [forgotCooldown, setForgotCooldown] = useState(0);
  const forgotEmailInputRef = useRef(null);

  // Đếm ngược thời gian chờ gửi lại OTP ngay tại Bước 2
  useEffect(() => {
    if (!forgotModalOpen || forgotCooldown <= 0) return undefined;
    const timerId = window.setInterval(() => {
      setForgotCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [forgotModalOpen, forgotCooldown > 0]);

  // Chọn icon phù hợp theo mã lỗi HTTP ở hộp thoại Quên mật khẩu
  const getForgotErrorIcon = (statusCode) => {
    if (statusCode === 404) return "person_off";
    if (statusCode === 403) return "block";
    if (statusCode === 429) return "schedule";
    return "error";
  };

  // Mở hộp thoại quên mật khẩu và đặt lại toàn bộ trạng thái tạm
  const openForgotDialog = () => {
    setForgotEmail(email.trim());
    setForgotOtp("");
    setForgotError("");
    setForgotErrorCode(0);
    setForgotInfoMessage("");
    setForgotCooldown(0);
    setForgotStep("request");
    setForgotModalOpen(true);
  };

  // Sự kiện Bước 1 Quên MK: gửi yêu cầu mã OTP 6 số về email
  const handleRequestOtpSubmit = async (e) => {
    e.preventDefault();
    const clean = forgotEmail.trim();
    if (!clean) {
      setForgotErrorCode(400);
      setForgotError("Vui lòng nhập email tài khoản đã được Quản trị viên cấp phát.");
      forgotEmailInputRef.current?.focus();
      return;
    }
    setForgotError("");
    setForgotErrorCode(0);
    setForgotBusy(true);
    try {
      const data = await requestForgotPasswordOTP(clean);
      setForgotInfoMessage(
        data?.message ||
          `Mã OTP 6 chữ số đã được gửi tới ${clean}. Vui lòng kiểm tra Hộp thư đến (hoặc mục Spam).`,
      );
      setForgotCooldown(Number(data?.cooldown_seconds) > 0 ? Number(data.cooldown_seconds) : 60);
      setForgotStep("verify");
      setForgotOtp("");
    } catch (err) {
      const status = Number(err?.status) || 0;
      setForgotErrorCode(status);
      setForgotError(
        err instanceof Error ? err.message : "Không thể gửi mã OTP lúc này.",
      );
      if (status === 404 || status === 403 || status === 400) {
        forgotEmailInputRef.current?.focus();
      }
    } finally {
      setForgotBusy(false);
    }
  };

  // Gửi lại mã OTP trực tiếp từ Bước 2 sau khi hết thời gian chờ cooldown
  const handleResendOtp = async () => {
    const clean = forgotEmail.trim();
    if (!clean || forgotBusy || forgotCooldown > 0) return;
    setForgotError("");
    setForgotErrorCode(0);
    setForgotBusy(true);
    try {
      const data = await requestForgotPasswordOTP(clean);
      setForgotInfoMessage(
        data?.message ||
          `Mã OTP 6 chữ số mới đã được gửi tới ${clean}. Vui lòng kiểm tra Hộp thư đến (hoặc mục Spam).`,
      );
      setForgotCooldown(Number(data?.cooldown_seconds) > 0 ? Number(data.cooldown_seconds) : 60);
      setForgotOtp("");
    } catch (err) {
      const status = Number(err?.status) || 0;
      setForgotErrorCode(status);
      setForgotError(
        err instanceof Error ? err.message : "Không thể gửi lại mã OTP lúc này.",
      );
      if (status === 429) {
        setForgotCooldown(60);
      }
    } finally {
      setForgotBusy(false);
    }
  };

  // Sự kiện Bước 2 Quên MK: xác minh OTP 6 số để Backend gửi email MK tạm
  const handleVerifyOtpSubmit = async (e) => {
    e.preventDefault();
    const cleanOtp = forgotOtp.replace(/\D/g, "").slice(0, 6);
    if (cleanOtp.length !== 6) {
      setForgotErrorCode(400);
      setForgotError("Vui lòng nhập đủ 6 chữ số OTP nhận được trong email.");
      return;
    }
    setForgotError("");
    setForgotErrorCode(0);
    setForgotBusy(true);
    try {
      await confirmForgotPasswordOTP(forgotEmail.trim(), cleanOtp);
      setForgotCooldown(0);
      setForgotStep("done");
    } catch (err) {
      setForgotErrorCode(Number(err?.status) || 0);
      setForgotError(
        err instanceof Error ? err.message : "Mã OTP không chính xác hoặc đã hết hạn.",
      );
    } finally {
      setForgotBusy(false);
    }
  };

  // Sự kiện submit chính: kiểm tra dữ liệu rồi gọi API Đăng nhập
  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError("");

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setFormError("Vui lòng nhập email học thuật.");
      return;
    }

    setSubmitting(true);
    try {
      const loggedInUser = await login(cleanEmail, password, rememberMe);
      if (loggedInUser?.isAdmin) {
        navigate("/admin", { replace: true });
      } else {
        navigate("/dashboard", { replace: true });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Đăng nhập thất bại";
      setFormError(msg);
      showToast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-brand-panel">
        <div className="login-lattice" />
        <div className="login-glow login-glow-top" />
        <div className="login-glow login-glow-bottom" />

        <div className="login-brand-header">
          <div className="login-brand-icon">
            <span className="material-symbols-outlined">school</span>
          </div>
          <div>
            <span className="login-brand-name">OpenResearch</span>
            <p className="login-brand-description">
              Nền tảng Quản lý Nghiên cứu Khoa học và Học thuật
            </p>
          </div>
        </div>

        <div className="login-feature-card">
          <div className="login-feature-icon">
            <span className="material-symbols-outlined">school</span>
          </div>
          <h2>Không gian làm việc &amp; Quản lý tài liệu nghiên cứu</h2>
          <p>
            Nền tảng học thuật hợp nhất hỗ trợ nghiên cứu sinh và giảng viên hệ
            thống hóa nguồn tài liệu, tổng quan luận điểm và chuẩn hóa danh mục
            trích dẫn.
          </p>
          <div className="login-feature-list">
            <div className="login-feature-item">
              <span className="login-check-icon">
                <span className="material-symbols-outlined">check</span>
              </span>
              <span>Tra cứu và tổng hợp tài liệu khoa học chuẩn mực</span>
            </div>
            <div className="login-feature-item">
              <span className="login-check-icon">
                <span className="material-symbols-outlined">check</span>
              </span>
              <span>Cộng tác đề tài, phân công Kanban và chèn trích dẫn tự động</span>
            </div>
            <div className="login-feature-item">
              <span className="login-check-icon">
                <span className="material-symbols-outlined">check</span>
              </span>
              <span>Soạn thảo bản thảo IEEE / APA 7th và xuất file PDF chuẩn A4</span>
            </div>
          </div>
        </div>
      </section>

      {/* giao diện chính  */}
      <main className="login-form-panel">
        <div className="login-form-spacer" />

        <div className="login-form-container">
          <div className="login-heading">
            <h1>Đăng nhập hệ thống</h1>
            <p>
              Truy cập không gian nghiên cứu và kho học liệu nội bộ dành cho Giảng viên &amp; Sinh viên STU
            </p>
          </div>

          {/* form submit đăng nhập (onSubmit gọi handleSubmit kiểm tra input rồi gọi login từ useApp) */}
          <form onSubmit={handleSubmit} className="login-form">
            {/* Điều kiện &&: chỉ hiện khung báo lỗi khi useState formError có nội dung */}
            {formError && (
              <div className="login-inline-error" role="alert">
                <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
                  error
                </span>
                <span>{formError}</span>
              </div>
            )}

            <div>
              <label className="login-field-label" htmlFor="auth-email">
                Email học thuật / Cơ quan{" "}
                <span className="login-required">*</span>
              </label>
              <div className="login-input-shell">
                <div className="login-input-icon">
                  <span className="material-symbols-outlined">mail</span>
                </div>
                {/* Controlled input: value lấy từ useState email, onChange gọi setEmail cập nhật lại UI */}
                <input
                  id="auth-email"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (formError) setFormError("");
                  }}
                  required
                  placeholder="ví dụ: nguyen.van.a@stu.edu.vn"
                  className="login-input"
                />
              </div>
            </div>

            <div>
              <label className="login-field-label" htmlFor="auth-password">
                Mật khẩu <span className="login-required">*</span>
              </label>
              <div className="login-input-shell">
                <div className="login-input-icon">
                  <span className="material-symbols-outlined">lock</span>
                </div>
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (formError) setFormError("");
                  }}
                  required
                  placeholder="••••••••"
                  className="login-input has-password-action"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="login-password-button"
                  aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                >
                  <span className="material-symbols-outlined">
                    {showPassword ? "visibility_off" : "visibility"}
                  </span>
                </button>
              </div>
            </div>

            <div className="login-login-options">
              {/* Checkbox điều khiển useState rememberMe (true = JWT 7 ngày, false = 24 giờ) */}
              <label className="login-checkbox-label">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="login-checkbox"
                />
                <span>Ghi nhớ đăng nhập (7 ngày)</span>
              </label>
              {/* Nút mở Modal quên mật khẩu: onClick gọi openForgotDialog bật useState forgotModalOpen = true */}
              <button
                type="button"
                onClick={openForgotDialog}
                className="login-forgot-button"
              >
                Quên mật khẩu?
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="login-submit-button"
            >
              {/* nút submit đăng nhập */}
              <span>{submitting ? "Đang đăng nhập..." : "Đăng nhập"}</span>
              <span className="material-symbols-outlined">
                {submitting ? "progress_activity" : "arrow_forward"}
              </span>
            </button>
          </form>

          {/* Thông báo chính sách cấp tài khoản nội bộ thay cho cổng tự đăng ký */}
          <div className="login-internal-notice">
            <span className="material-symbols-outlined">verified_user</span>
            <span>
              <strong>Tài khoản nội bộ trường đại học:</strong> Hệ thống không mở tự đăng ký công khai. Sinh viên &amp; Giảng viên vui lòng nhận tài khoản do{" "}
              <strong>Quản trị viên STU</strong> cấp phát qua email (và đổi mật khẩu cá nhân ngay ở lần đăng nhập đầu tiên).
            </span>
          </div>
        </div>

        <div className="login-form-spacer" />
      </main>

      {/* Modal Quên mật khẩu 3 bước qua Email OTP */}
      {forgotModalOpen && (
        <div
          className="login-forgot-overlay"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !forgotBusy) {
              setForgotModalOpen(false);
            }
          }}
        >
          <div className="login-forgot-card">
            <div className="login-forgot-head">
              <div className="login-forgot-icon">
                <span className="material-symbols-outlined">
                  {forgotStep === "done"
                    ? "mark_email_read"
                    : forgotStep === "verify"
                      ? "pin"
                      : "lock_reset"}
                </span>
              </div>
              <div>
                <h3>
                  {forgotStep === "request"
                    ? "Khôi phục mật khẩu qua Email OTP"
                    : forgotStep === "verify"
                      ? "Nhập mã OTP xác nhận (6 chữ số)"
                      : "Đã gửi mật khẩu tạm thời qua Email"}
                </h3>
                <p className="login-forgot-sub">
                  Hệ thống gửi OTP xác minh trước khi cấp mật khẩu tạm để bảo vệ tài khoản của bạn.
                </p>
              </div>
            </div>

            {forgotError && (
              <div className="login-inline-error" style={{ marginBottom: "0.75rem" }} role="alert">
                <span className="material-symbols-outlined" style={{ fontSize: "17px", flexShrink: 0 }}>
                  {getForgotErrorIcon(forgotErrorCode)}
                </span>
                <span>{forgotError}</span>
              </div>
            )}

            {/* Điều kiện &&: khối Bước 1 Quên MK hiện khi useState forgotStep === "request", submit gọi handleRequestOtpSubmit */}
            {forgotStep === "request" && (
              <form onSubmit={handleRequestOtpSubmit} className="login-form">
                <p className="login-forgot-body" style={{ marginBottom: 0 }}>
                  Nhập email học thuật đã được Quản trị viên cấp phát. Hệ thống sẽ gửi mã OTP gồm 6 chữ số (hiệu lực 10 phút) tới hộp thư của bạn.
                </p>
                <div>
                  <label className="login-field-label" htmlFor="forgot-email-input">
                    Email tài khoản <span className="login-required">*</span>
                  </label>
                  <div
                    className={`login-input-shell ${
                      forgotError && (forgotErrorCode === 404 || forgotErrorCode === 403 || forgotErrorCode === 400)
                        ? "is-error"
                        : ""
                    }`}
                  >
                    <div className="login-input-icon">
                      <span className="material-symbols-outlined">mail</span>
                    </div>
                    <input
                      ref={forgotEmailInputRef}
                      id="forgot-email-input"
                      type="email"
                      required
                      aria-invalid={
                        Boolean(
                          forgotError &&
                            (forgotErrorCode === 404 || forgotErrorCode === 403 || forgotErrorCode === 400),
                        )
                      }
                      value={forgotEmail}
                      onChange={(e) => {
                        setForgotEmail(e.target.value);
                        if (forgotError) {
                          setForgotError("");
                          setForgotErrorCode(0);
                        }
                      }}
                      placeholder="ví dụ: nguyen.van.a@stu.edu.vn"
                      className="login-input"
                    />
                  </div>
                </div>
                <div className="login-forgot-actions">
                  <button
                    type="button"
                    disabled={forgotBusy}
                    onClick={() => setForgotModalOpen(false)}
                    className="login-forgot-cancel-btn"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={forgotBusy}
                    className="login-submit-button"
                  >
                    {forgotBusy ? "Đang gửi OTP..." : "Gửi mã OTP qua Email"}
                  </button>
                </div>
                <p className="login-forgot-fallback-hint">
                  Trường hợp máy chủ nội bộ chưa bật gửi Email (SMTP), vui lòng liên hệ Quản trị viên để được cấp lại mật khẩu trực tiếp.
                </p>
              </form>
            )}

            {/* Điều kiện &&: khối Bước 2 Quên MK hiện khi useState forgotStep === "verify", submit gọi handleVerifyOtpSubmit */}
            {forgotStep === "verify" && (
              <form onSubmit={handleVerifyOtpSubmit} className="login-form">
                <div className="login-forgot-info-box">
                  {forgotInfoMessage ? (
                    <>
                      {forgotInfoMessage}{" "}
                      <span className="login-forgot-email-highlight">({forgotEmail})</span>
                    </>
                  ) : (
                    <>
                      Mã OTP 6 chữ số đã được gửi tới <strong>{forgotEmail}</strong>. Vui lòng kiểm tra Hộp thư đến (hoặc mục Spam).
                    </>
                  )}
                </div>
                <div>
                  <label className="login-field-label" htmlFor="forgot-otp-input">
                    Mã OTP 6 chữ số <span className="login-required">*</span>
                  </label>
                  <input
                    id="forgot-otp-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={forgotOtp}
                    onChange={(e) => {
                      setForgotOtp(e.target.value.replace(/\D/g, "").slice(0, 6));
                      if (forgotError) {
                        setForgotError("");
                        setForgotErrorCode(0);
                      }
                    }}
                    placeholder="••••••"
                    className="login-otp-input"
                  />
                </div>
                <div className="login-forgot-links-row">
                  <button
                    type="button"
                    disabled={forgotBusy}
                    onClick={() => {
                      setForgotStep("request");
                      setForgotError("");
                      setForgotErrorCode(0);
                    }}
                    className="login-forgot-button"
                  >
                    Đổi email khác
                  </button>
                  <button
                    type="button"
                    disabled={forgotBusy || forgotCooldown > 0}
                    onClick={handleResendOtp}
                    className="login-forgot-button"
                  >
                    {forgotCooldown > 0
                      ? `Gửi lại mã OTP (${forgotCooldown}s)`
                      : "Gửi lại mã OTP"}
                  </button>
                </div>
                <div className="login-forgot-actions">
                  <button
                    type="button"
                    disabled={forgotBusy}
                    onClick={() => setForgotModalOpen(false)}
                    className="login-forgot-cancel-btn"
                  >
                    Đóng
                  </button>
                  <button
                    type="submit"
                    disabled={forgotBusy}
                    className="login-submit-button"
                  >
                    {forgotBusy ? "Đang xác minh..." : "Xác nhận OTP & Nhận mật khẩu tạm"}
                  </button>
                </div>
              </form>
            )}

            {forgotStep === "done" && (
              <div className="login-form">
                <div className="login-forgot-success-box">
                  Mật khẩu tạm thời mới đã được gửi tự động vào hộp thư{" "}
                  <strong>{forgotEmail}</strong>.
                </div>
                <p className="login-forgot-body" style={{ marginBottom: 0 }}>
                  Hãy mở email để lấy mật khẩu tạm thời và đăng nhập lại. Ngay sau khi đăng nhập thành công, hệ thống sẽ yêu cầu bạn tự thiết lập mật khẩu cá nhân mới.
                </p>
                <div className="login-forgot-actions">
                  <button
                    type="button"
                    onClick={() => {
                      setEmail(forgotEmail.trim());
                      setPassword("");
                      setForgotModalOpen(false);
                    }}
                    className="login-submit-button"
                  >
                    Quay lại đăng nhập ngay
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <Toast />
    </div>
  );
};
export { LoginPage };
