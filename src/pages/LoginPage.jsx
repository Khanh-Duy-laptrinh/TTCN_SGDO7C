import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { Toast } from "../components/common/Toast";
import "../styles/pages/LoginPage.css";

// Tính mức độ mạnh mật khẩu theo tiêu chí độ dài, chữ hoa, chữ số và ký tự đặc biệt
const getPasswordStrength = (pwd) => {
  if (!pwd) return null;
  let score = 0;
  if (pwd.length >= 8) score += 1;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1;
  if (/[0-9]/.test(pwd) || /[^A-Za-z0-9]/.test(pwd)) score += 1;

  if (pwd.length < 8 || score <= 1) {
    return { level: "weak", label: "Cần ít nhất 8 ký tự, nên thêm số hoặc chữ hoa" };
  }
  if (score === 2) {
    return { level: "medium", label: "Độ mạnh: Khá tốt" };
  }
  return { level: "strong", label: "Độ mạnh: Mạnh" };
};

const LoginPage = () => {
  const { login, register, showToast } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [authMode, setAuthMode] = useState(
    location.pathname === "/register" ? "register" : "login",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [forgotModalOpen, setForgotModalOpen] = useState(false);

  // Đồng bộ tab khi URL thay đổi giữa /login và /register
  useEffect(() => {
    const nextMode = location.pathname === "/register" ? "register" : "login";
    setAuthMode(nextMode);
    setFormError("");
  }, [location.pathname]);

  const handleSwitchMode = (nextMode) => {
    setAuthMode(nextMode);
    setFormError("");
    setPassword("");
    setConfirmPassword("");
    navigate(nextMode === "register" ? "/register" : "/login", { replace: true });
  };

  const passwordStrength = authMode === "register" ? getPasswordStrength(password) : null;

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
      if (authMode === "register") {
        const cleanName = fullName.replace(/\s+/g, " ").trim();
        if (cleanName.length < 2) {
          throw new Error("Họ và tên phải có ít nhất 2 ký tự.");
        }
        if (password.length < 8) {
          throw new Error("Mật khẩu đăng ký phải có ít nhất 8 ký tự.");
        }
        if (password !== confirmPassword) {
          throw new Error("Mật khẩu xác nhận không khớp.");
        }
        await register(cleanName, cleanEmail, password);
        setAuthMode("login");
        setPassword("");
        setConfirmPassword("");
        navigate("/login", { replace: true });
        return;
      }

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

      <main className="login-form-panel">
        <div className="login-form-spacer" />

        <div className="login-form-container">
          <div className="login-heading">
            <h1>
              {authMode === "login"
                ? "Chào mừng bạn trở lại"
                : "Đăng ký tài khoản học thuật"}
            </h1>
            <p>
              {authMode === "login"
                ? "Truy cập không gian làm việc và kho học liệu nghiên cứu của bạn"
                : "Tạo tài khoản Sinh viên / Giảng viên để tham gia các dự án nghiên cứu tại STU"}
            </p>
          </div>

          <div className="login-tabs">
            <button
              type="button"
              onClick={() => handleSwitchMode("login")}
              className={`login-tab ${authMode === "login" ? "is-active" : ""}`}
            >
              <span className="material-symbols-outlined">login</span>
              <span>Đăng nhập</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode("register")}
              className={`login-tab ${authMode === "register" ? "is-active" : ""}`}
            >
              <span className="material-symbols-outlined">person_add</span>
              <span>Đăng ký</span>
            </button>
          </div>

          <form onSubmit={handleSubmit} className="login-form">
            {formError && (
              <div className="login-inline-error" role="alert">
                <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
                  error
                </span>
                <span>{formError}</span>
              </div>
            )}

            {authMode === "register" && (
              <div>
                <label className="login-field-label" htmlFor="auth-name">
                  Họ và tên <span className="login-required">*</span>
                </label>
                <div className="login-input-shell">
                  <div className="login-input-icon">
                    <span className="material-symbols-outlined">badge</span>
                  </div>
                  <input
                    id="auth-name"
                    type="text"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (formError) setFormError("");
                    }}
                    minLength={2}
                    maxLength={100}
                    required
                    placeholder="VD: TS. Nguyễn Văn A"
                    className="login-input"
                  />
                </div>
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
                  minLength={authMode === "register" ? 8 : undefined}
                  required
                  placeholder={authMode === "register" ? "Tối thiểu 8 ký tự" : "••••••••"}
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
              {passwordStrength && (
                <div className={`login-pwd-strength is-${passwordStrength.level}`}>
                  <div className="login-pwd-strength-bars">
                    <span className="bar active" />
                    <span
                      className={`bar ${
                        passwordStrength.level === "medium" ||
                        passwordStrength.level === "strong"
                          ? "active"
                          : ""
                      }`}
                    />
                    <span
                      className={`bar ${
                        passwordStrength.level === "strong" ? "active" : ""
                      }`}
                    />
                  </div>
                  <span>{passwordStrength.label}</span>
                </div>
              )}
            </div>

            {authMode === "register" && (
              <div>
                <label className="login-field-label" htmlFor="auth-confirm-pwd">
                  Xác nhận mật khẩu <span className="login-required">*</span>
                </label>
                <div className="login-input-shell">
                  <div className="login-input-icon">
                    <span className="material-symbols-outlined">
                      verified_user
                    </span>
                  </div>
                  <input
                    id="auth-confirm-pwd"
                    type={showPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (formError) setFormError("");
                    }}
                    minLength={8}
                    required
                    placeholder="Nhập lại mật khẩu"
                    className="login-input has-password-action"
                  />
                </div>
              </div>
            )}

            {authMode === "login" ? (
              <div className="login-login-options">
                <label className="login-checkbox-label">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="login-checkbox"
                  />
                  <span>Ghi nhớ đăng nhập (7 ngày)</span>
                </label>
                <button
                  type="button"
                  onClick={() => setForgotModalOpen(true)}
                  className="login-forgot-button"
                >
                  Quên mật khẩu?
                </button>
              </div>
            ) : (
              <div className="login-terms">
                <label className="login-terms-label">
                  <input
                    type="checkbox"
                    required
                    defaultChecked
                    className="login-checkbox"
                  />
                  <span>
                    Tôi đồng ý với Điều khoản nghiên cứu và Chính sách bảo mật dữ
                    liệu học thuật.
                  </span>
                </label>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="login-submit-button"
            >
              <span>
                {submitting
                  ? authMode === "login"
                    ? "Đang đăng nhập..."
                    : "Đang tạo tài khoản..."
                  : authMode === "login"
                    ? "Đăng nhập"
                    : "Tạo tài khoản"}
              </span>
              <span className="material-symbols-outlined">
                {submitting ? "progress_activity" : "arrow_forward"}
              </span>
            </button>
          </form>
        </div>

        <div className="login-form-spacer" />
      </main>

      {forgotModalOpen && (
        <div
          className="login-forgot-overlay"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setForgotModalOpen(false);
          }}
        >
          <div className="login-forgot-card">
            <div className="login-forgot-head">
              <div className="login-forgot-icon">
                <span className="material-symbols-outlined">support_agent</span>
              </div>
              <h3>Hướng dẫn cấp lại mật khẩu</h3>
            </div>
            <p className="login-forgot-body">
              Để đảm bảo an toàn dữ liệu nghiên cứu nội bộ tại Trường Đại học
              Công nghệ Sài Gòn (STU), việc đặt lại mật khẩu được thực hiện qua
              Quản trị viên hệ thống.
            </p>
            <ul className="login-forgot-steps">
              <li>Chuẩn bị email học thuật bạn đã dùng để đăng ký tài khoản.</li>
              <li>
                Liên hệ Quản trị viên hệ thống để xác minh và nhận mật khẩu cấp
                lại mới.
              </li>
              <li>
                Sau khi đăng nhập, hãy vào mục <strong>Hồ sơ cá nhân</strong> ở
                góc dưới thanh bên trái để tự đổi mật khẩu riêng.
              </li>
            </ul>
            <div className="login-forgot-footer">
              <button
                type="button"
                onClick={() => setForgotModalOpen(false)}
                className="login-submit-button"
              >
                Đã hiểu
              </button>
            </div>
          </div>
        </div>
      )}

      <Toast />
    </div>
  );
};
export { LoginPage };
