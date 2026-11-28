import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { Toast } from "../components/common/Toast";
import "../styles/pages/LoginPage.css";
const LoginPage = () => {
  const { login, register, showToast } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [authMode, setAuthMode] = useState(
    location.pathname === "/register" ? "register" : "login"
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (authMode === "register") {
        if (password !== confirmPassword) {
          throw new Error("Mật khẩu xác nhận không khớp");
        }
        await register(fullName, email, password);
        setAuthMode("login");
        setPassword("");
        setConfirmPassword("");
        return;
      }
      await login(email, password);
      navigate("/dashboard");
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Đăng nhập thất bại",
        "error"
      );
    }
  };
  return <div className="login-page">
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
              <span>Hỗ trợ trích xuất thông tin luận điểm tự động</span>
            </div>
            <div className="login-feature-item">
              <span className="login-check-icon">
                <span className="material-symbols-outlined">check</span>
              </span>
              <span>Quản lý thư mục trích dẫn và đồng bộ dự án</span>
            </div>
          </div>
        </div>
      </section>

      <main className="login-form-panel">
        <div className="login-form-spacer" />

        <div className="login-form-container">
          <div className="login-heading">
            <h1>
              {authMode === "login" ? "Chào mừng bạn trở lại" : "Đăng ký tài khoản học thuật"}
            </h1>
            <p>
              {authMode === "login" ? "Truy cập không gian làm việc và kho học liệu nghiên cứu của bạn" : "Bắt đầu tối ưu hóa quy trình nghiên cứu cùng trợ lý AI của OpenResearch"}
            </p>
          </div>

          <div className="login-tabs">
            <button
    type="button"
    onClick={() => setAuthMode("login")}
    className={`login-tab ${authMode === "login" ? "is-active" : ""}`}
  >
              <span className="material-symbols-outlined">login</span>
              <span>Đăng nhập</span>
            </button>
            <button
    type="button"
    onClick={() => setAuthMode("register")}
    className={`login-tab ${authMode === "register" ? "is-active" : ""}`}
  >
              <span className="material-symbols-outlined">person_add</span>
              <span>Đăng ký</span>
            </button>
          </div>

          <form onSubmit={handleSubmit} className="login-form">
            {authMode === "register" && <div>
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
    onChange={(e) => setFullName(e.target.value)}
    required
    placeholder="TS. Nguyễn Văn A"
    className="login-input"
  />
                </div>
              </div>}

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
    onChange={(e) => setEmail(e.target.value)}
    required
    placeholder="ví dụ: nguyen.van.a@university.edu.vn"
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
    onChange={(e) => setPassword(e.target.value)}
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

            {authMode === "register" && <div>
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
    onChange={(e) => setConfirmPassword(e.target.value)}
    required
    placeholder="Nhập lại mật khẩu"
    className="login-input has-password-action"
  />
                </div>
              </div>}

            {authMode === "login" ? <div className="login-login-options">
                <label className="login-checkbox-label">
                  <input
    type="checkbox"
    checked={rememberMe}
    onChange={(e) => setRememberMe(e.target.checked)}
    className="login-checkbox"
  />
                  <span>Ghi nhớ đăng nhập</span>
                </label>
                <button
    type="button"
    onClick={() => alert(
      "Liên hệ quản trị viên cơ sở đào tạo để nhận lại mật khẩu."
    )}
    className="login-forgot-button"
  >
                  Quên mật khẩu?
                </button>
              </div> : <div className="login-terms">
                <label className="login-terms-label">
                  <input
    type="checkbox"
    required
    defaultChecked
    className="login-checkbox"
  />
                  <span>
                    Tôi đồng ý với Điều khoản nghiên cứu và Chính sách bảo mật
                    dữ liệu học thuật.
                  </span>
                </label>
              </div>}

            <button type="submit" className="login-submit-button">
              <span>
                {authMode === "login" ? "Đăng nhập" : "Tạo tài khoản"}
              </span>
              <span className="material-symbols-outlined">arrow_forward</span>
            </button>
          </form>
        </div>

        <div className="login-form-spacer" />
      </main>

      <Toast />
    </div>;
};
export {
  LoginPage
};
