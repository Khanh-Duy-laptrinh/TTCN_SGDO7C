import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { API_BASE } from "../context/features/useProjectFeature";
import "../components/modals/Modal.css";
import "../styles/pages/AdminPortalPage.css";

const USER_STATUS_META = {
  ACTIVE: { label: "Hoạt động", className: "status-active" },
  SUSPENDED: { label: "Tạm khóa", className: "status-suspended" },
  DISABLED: { label: "Vô hiệu hóa", className: "status-disabled" },
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đọc cấu hình JSON của mẫu bài báo (template_config) thành dữ liệu Form
// - Cách hoạt động : Parse chuỗi/object JSON lấy layout, citation_style, tagline và
//                    danh sách đề mục (sections); cung cấp giá trị mặc định nếu thiếu
// - Lưu ý          : Giúp Admin chỉnh sửa trực quan mà không phải viết JSON thủ công
// --------------------------------------------------------------------------
const parseTemplateConfig = (rawConfig) => {
  let cfg = rawConfig;
  if (typeof rawConfig === "string") {
    try {
      cfg = JSON.parse(rawConfig);
    } catch {
      cfg = {};
    }
  }
  if (!cfg || typeof cfg !== "object") {
    cfg = {};
  }

  const sections =
    Array.isArray(cfg.sections) && cfg.sections.length > 0
      ? cfg.sections.map((sec, idx) => ({
          id: String(sec?.id || `sec-${idx + 1}`),
          title: String(sec?.title || ""),
          placeholder: String(sec?.placeholder || ""),
        }))
      : [
          {
            id: "introduction",
            title: "I. GIỚI THIỆU",
            placeholder: "Trình bày bối cảnh, bài toán và mục tiêu nghiên cứu...",
          },
        ];

  return {
    layout: cfg.layout === "two-column" ? "two-column" : "single-column",
    citation_style: cfg.citation_style === "APA" ? "APA" : "IEEE",
    tagline: String(cfg.tagline || ""),
    sections,
  };
};

// Sinh mật khẩu ngẫu nhiên an toàn 12 ký tự để Admin cấp lại nhanh cho người dùng
const generateStrongPassword = () => {
  const chars =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  let out = "";
  for (let i = 0; i < 12; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
};

// Tạo nội dung tin nhắn bàn giao mật khẩu tạm thời (dùng chung cho Tạo mới & Cấp lại MK)
const buildCredentialHandoverText = (result, isNewAccount) => {
  if (!result?.temporary_password) return "";
  const actionLine = isNewAccount
    ? `Tài khoản OpenResearch (${result.email}) — Vai trò: ${result.role_name || "Researcher"} vừa được Quản trị viên khởi tạo với mật khẩu tạm thời: ${result.temporary_password}`
    : `Tài khoản OpenResearch (${result.email}) của bạn vừa được cấp lại mật khẩu tạm thời: ${result.temporary_password}`;
  return `Xin chào ${result.user_name || "bạn"},\n${actionLine}\nVui lòng đăng nhập và đặt lại mật khẩu cá nhân mới ngay ở lần đăng nhập đầu tiên.`;
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Khối chọn phương thức mật khẩu tạm & gửi Email SMTP (dùng chung)
// - Cách hoạt động : Tái sử dụng giữa Modal Tạo tài khoản mới và Modal Cấp lại mật khẩu
// - Lưu ý          : Đảm bảo trải nghiệm & thông báo SMTP nhất quán ở 2 luồng
// --------------------------------------------------------------------------
const TemporaryPasswordFields = ({
  autoGen,
  onToggleAutoGen,
  password,
  onChangePassword,
  showPassword,
  onToggleShowPassword,
  sendEmail,
  onToggleSendEmail,
  smtpConfigured,
  emailPreview,
  customLabel,
  emailDescWhenReady,
}) => (
  <>
    <label className="admin-check-card">
      <input
        type="checkbox"
        checked={autoGen}
        onChange={(e) => onToggleAutoGen(e.target.checked)}
      />
      <div>
        <div className="admin-check-title">
          Hệ thống tự sinh mật khẩu tạm ngẫu nhiên an toàn (Khuyến nghị)
        </div>
        <div className="admin-check-desc">
          Tự tạo chuỗi mạnh gồm chữ hoa, thường, số, ký tự đặc biệt và ép người dùng tự đổi khi đăng nhập.
        </div>
      </div>
    </label>

    {!autoGen && (
      <div>
        <div className="admin-modal-label-row">
          <label className="modal-field-label" style={{ marginBottom: 0 }}>
            {customLabel}
          </label>
          <button
            type="button"
            onClick={() => onChangePassword(generateStrongPassword())}
            className="admin-inline-link"
          >
            Sinh mẫu
          </button>
        </div>
        <div className="admin-pwd-input-wrap">
          <input
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => onChangePassword(e.target.value)}
            placeholder="Nhập mật khẩu tạm thời..."
            className="modal-input"
            required={!autoGen}
          />
          <button
            type="button"
            onClick={onToggleShowPassword}
            className="admin-pwd-eye"
            aria-label="Hiện/ẩn mật khẩu"
          >
            <span className="material-symbols-outlined">
              {showPassword ? "visibility_off" : "visibility"}
            </span>
          </button>
        </div>
      </div>
    )}

    <label className="admin-check-card">
      <input
        type="checkbox"
        checked={sendEmail}
        onChange={(e) => onToggleSendEmail(e.target.checked)}
      />
      <div>
        <div className="admin-check-title">
          Tự động gửi Email thông báo đính kèm mật khẩu tạm thời
        </div>
        <div className="admin-check-desc">
          {smtpConfigured
            ? emailDescWhenReady || `Gửi thẳng tới hộp thư ${emailPreview || "người dùng"} qua SMTP đã cấu hình.`
            : "SMTP chưa được bật trong backend/.env — hệ thống sẽ hiện phiếu bàn giao 1 lần để sao chép dự phòng."}
        </div>
      </div>
    </label>
  </>
);

// Khối hiển thị kết quả gửi email hoặc Phiếu bàn giao dự phòng 1 lần (dùng chung)
const CredentialHandoverResult = ({
  result,
  isNewAccount,
  onCopyHandover,
  onClose,
}) => {
  const handoverBody = buildCredentialHandoverText(result, isNewAccount);
  const mailSubject = isNewAccount
    ? "[OpenResearch] Thông tin tài khoản nghiên cứu nội bộ mới"
    : "[OpenResearch] Cấp lại mật khẩu tạm thời";

  return (
    <div className="modal-form">
      {result.email_sent ? (
        <div className="admin-reset-success-box">
          <div className="admin-reset-box-head">
            <span className="material-symbols-outlined">mark_email_read</span>
            <strong>Đã tự động gửi Email thông báo thành công!</strong>
          </div>
          <p>
            {isNewAccount
              ? "Hệ thống đã khởi tạo tài khoản, bật yêu cầu "
              : "Hệ thống đã tạo mật khẩu tạm thời mới, bật yêu cầu "}
            <strong>Bắt buộc đổi mật khẩu ở lần đăng nhập đầu tiên</strong>{" "}
            và gửi email tự động tới <strong>{result.email}</strong>.
          </p>
          <p className="admin-reset-subnote">
            Quản trị viên không cần sao chép hay gửi tay — người dùng chỉ cần mở hộp thư để nhận mật khẩu tạm.
          </p>
        </div>
      ) : (
        <div className="admin-reset-fallback-wrap">
          <div className="admin-reset-warn-box">
            <span className="material-symbols-outlined">warning</span>
            <div>
              <strong>Chưa thể gửi Email tự động</strong>
              <div className="admin-reset-warn-reason">
                {result.email_error ||
                  "Máy chủ chưa cấu hình biến SMTP_HOST / SMTP_USER / SMTP_PASS trong backend/.env."}
              </div>
            </div>
          </div>

          <div className="admin-handover-card">
            <div className="admin-handover-label">
              Phiếu bàn giao dự phòng (Chỉ hiển thị 1 lần)
            </div>
            <div className="admin-handover-row">
              <span>Tài khoản:</span>
              <strong>{result.email}</strong>
            </div>
            {isNewAccount && result.role_name && (
              <div className="admin-handover-row">
                <span>Vai trò:</span>
                <strong>{result.role_name}</strong>
              </div>
            )}
            <div className="admin-handover-row">
              <span>Mật khẩu tạm thời:</span>
              <code className="admin-handover-pwd">
                {result.temporary_password}
              </code>
            </div>
            <div className="admin-handover-actions">
              <button
                type="button"
                onClick={onCopyHandover}
                className="admin-btn-secondary"
              >
                <span className="material-symbols-outlined">content_copy</span>
                <span>Sao chép tin nhắn bàn giao</span>
              </button>
              <a
                href={`mailto:${encodeURIComponent(result.email)}?subject=${encodeURIComponent(mailSubject)}&body=${encodeURIComponent(handoverBody)}`}
                className="admin-btn-secondary"
                style={{ textDecoration: "none" }}
              >
                <span className="material-symbols-outlined">mail</span>
                <span>Mở ứng dụng Email</span>
              </a>
            </div>
          </div>
        </div>
      )}

      <div className="modal-footer">
        <button
          type="button"
          onClick={onClose}
          className="modal-btn modal-btn-primary"
        >
          Hoàn tất
        </button>
      </div>
    </div>
  );
};

// ==========================================================================
// 1. TAB TỔNG QUAN HỆ THỐNG (Chỉ hiển thị số liệu đếm ẩn danh)
// ==========================================================================
const AdminOverviewPanel = () => {
  const navigate = useNavigate();
  // State lưu số liệu thống kê tổng quan hệ thống
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Gọi API lấy số lượng người dùng và tài nguyên dùng chung toàn nền tảng
  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/api/admin/overview`, {
        method: "GET",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể tải thống kê tổng quan");
      }
      setOverview(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Lỗi kết nối máy chủ quản trị",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Tự động tải thống kê tổng quan khi vừa mở trang quản trị
  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const users = overview?.users || {};
  const system = overview?.system || {};

  return (
    <div className="admin-section">
      <div className="admin-page-header">
        <div>
          <h1 className="admin-page-title">Tổng quan Hệ thống</h1>
          <p className="admin-page-subtitle">
            Giám sát trạng thái tài khoản và tài nguyên dùng chung toàn nền tảng OpenResearch.
          </p>
        </div>
        {/* Nút làm mới số liệu tổng quan */}
        <button type="button" onClick={loadOverview} className="admin-btn-secondary">
          <span className="material-symbols-outlined">refresh</span>
          <span>Làm mới</span>
        </button>
      </div>

      <div className="admin-privacy-banner">
        <span className="material-symbols-outlined">shield_lock</span>
        <div>
          <strong>Bảo mật &amp; Quyền riêng tư nghiên cứu (Non-negotiable):</strong>{" "}
          Quản trị viên chỉ xem thống kê ẩn danh ở cấp hệ thống; mọi dự án, bản thảo, tài liệu
          tham khảo và hội thoại AI riêng tư của sinh viên/giảng viên đều được cách ly hoàn toàn.
        </div>
      </div>

      {/* Toán tử 3 ngôi ? : kiểm tra useState loading / error trong AdminOverviewPanel trước khi vẽ 4 thẻ KPI từ useState overview */}
      {loading ? (
        <div className="admin-state-box">Đang tải số liệu tổng quan...</div>
      ) : error ? (
        <div className="admin-error-box">
          <span>{error}</span>
          <button type="button" onClick={loadOverview} className="admin-btn-secondary">
            Thử lại
          </button>
        </div>
      ) : (
        <>
          {/* 4 thẻ KPI thống kê cấp hệ thống đọc từ useState overview (users & system lấy qua GET /api/admin/overview) */}
          <div className="admin-kpi-grid">
            <div className="admin-kpi-card">
              <div className="admin-kpi-head">
                <span className="admin-kpi-label">Tổng tài khoản</span>
                <span className="material-symbols-outlined admin-kpi-icon indigo">
                  group
                </span>
              </div>
              <div className="admin-kpi-value">{users.total ?? 0}</div>
              <div className="admin-kpi-foot">
                +{users.new_last_7_days ?? 0} tài khoản mới trong 7 ngày qua
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-head">
                <span className="admin-kpi-label">Đang hoạt động</span>
                <span className="material-symbols-outlined admin-kpi-icon emerald">
                  verified_user
                </span>
              </div>
              <div className="admin-kpi-value">{users.active ?? 0}</div>
              <div className="admin-kpi-foot">
                Tạm khóa: {users.suspended ?? 0} • Vô hiệu: {users.disabled ?? 0}
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-head">
                <span className="admin-kpi-label">Mẫu &amp; Danh mục</span>
                <span className="material-symbols-outlined admin-kpi-icon amber">
                  library_books
                </span>
              </div>
              <div className="admin-kpi-value">
                {(system.total_templates ?? 0) + (system.total_categories ?? 0)}
              </div>
              <div className="admin-kpi-foot">
                {system.total_templates ?? 0} mẫu bài báo • {system.total_categories ?? 0} lĩnh vực
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-head">
                <span className="admin-kpi-label">Kho học liệu hệ thống</span>
                <span className="material-symbols-outlined admin-kpi-icon sky">
                  menu_book
                </span>
              </div>
              <div className="admin-kpi-value">
                {system.total_system_documents ?? 0}
              </div>
              <div className="admin-kpi-foot">
                Open Access: {system.open_access_documents ?? 0} tài liệu
              </div>
            </div>
          </div>

          <div className="admin-split-grid">
            <div className="admin-card">
              <h2 className="admin-card-title">Phân bổ Vai trò &amp; Quy mô ẩn danh</h2>
              <div className="admin-metric-list">
                <div className="admin-metric-row">
                  <span>Tài khoản Nghiên cứu (Researcher)</span>
                  <strong>{users.researchers ?? 0}</strong>
                </div>
                <div className="admin-metric-row">
                  <span>Tài khoản Quản trị (Admin)</span>
                  <strong>{users.admins ?? 0}</strong>
                </div>
                <div className="admin-metric-row">
                  <span>Tổng số dự án trên hệ thống (ẩn danh)</span>
                  <strong>{system.total_projects_count ?? 0}</strong>
                </div>
              </div>
            </div>

            <div className="admin-card">
              <h2 className="admin-card-title">Lối tắt Quản trị Nhanh</h2>
              <div className="admin-shortcut-grid">
                <button
                  type="button"
                  onClick={() => navigate("/admin/users")}
                  className="admin-shortcut-btn"
                >
                  <span className="material-symbols-outlined">manage_accounts</span>
                  <div>
                    <strong>Quản lý tài khoản</strong>
                    <span>Khóa/mở khóa hoặc cấp lại mật khẩu</span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/admin/templates")}
                  className="admin-shortcut-btn"
                >
                  <span className="material-symbols-outlined">article</span>
                  <div>
                    <strong>Kho mẫu bài báo chuẩn</strong>
                    <span>Cấu hình IEEE, APA và các đề mục mẫu</span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/admin/categories")}
                  className="admin-shortcut-btn"
                >
                  <span className="material-symbols-outlined">category</span>
                  <div>
                    <strong>Danh mục lĩnh vực nghiên cứu</strong>
                    <span>Chuẩn hóa danh mục cho đề tài NCKH</span>
                  </div>
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// ==========================================================================
// 2. TAB QUẢN LÝ TÀI KHOẢN NGƯỜI DÙNG
// ==========================================================================
const AdminUsersPanel = () => {
  const { user: currentUser, showToast } = useApp();
  // State danh sách tài khoản, phân trang và bộ lọc tìm kiếm
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const limit = 15;

  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyUserId, setBusyUserId] = useState(null);

  // State modal cấp lại mật khẩu
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [resetTarget, setResetTarget] = useState(null);
  const [autoGenPwd, setAutoGenPwd] = useState(true);
  const [resetPwd, setResetPwd] = useState("");
  const [sendEmailOpt, setSendEmailOpt] = useState(true);
  const [showResetPwd, setShowResetPwd] = useState(false);
  const [resetError, setResetError] = useState("");
  const [resetting, setResetting] = useState(false);
  const [resetResult, setResetResult] = useState(null);

  // State modal tạo & cấp phát tài khoản nội bộ mới
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createEmail, setCreateEmail] = useState("");
  const [createRole, setCreateRole] = useState("Researcher");
  const [createAutoGenPwd, setCreateAutoGenPwd] = useState(true);
  const [createPwd, setCreatePwd] = useState("");
  const [createSendEmail, setCreateSendEmail] = useState(true);
  const [showCreatePwd, setShowCreatePwd] = useState(false);
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);
  const [createResult, setCreateResult] = useState(null);

  // Gọi API lấy danh sách tài khoản theo trang, từ khóa và bộ lọc trạng thái/vai trò
  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (appliedSearch.trim()) params.set("search", appliedSearch.trim());
      if (statusFilter) params.set("status", statusFilter);
      if (roleFilter) params.set("role", roleFilter);

      const res = await fetch(`${API_BASE}/api/admin/users?${params.toString()}`, {
        method: "GET",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể tải danh sách tài khoản");
      }
      setUsers(Array.isArray(data.users) ? data.users : []);
      setTotal(Number(data.total) || 0);
      setSmtpConfigured(Boolean(data.smtp_configured));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Lỗi tải danh sách tài khoản",
      );
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch, statusFilter, roleFilter]);

  // Tự động tải lại danh sách khi đổi trang hoặc thay đổi bộ lọc
  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  // Áp dụng từ khóa tìm kiếm và đặt lại về trang 1
  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  // Khóa hoặc mở khóa trạng thái tài khoản người dùng (kèm xác nhận)
  const handleStatusChange = async (targetUser, nextStatus) => {
    if (String(targetUser.status).toUpperCase() === nextStatus) return;
    const statusLabel = USER_STATUS_META[nextStatus]?.label || nextStatus;
    if (
      !window.confirm(
        `Chuyển trạng thái tài khoản "${targetUser.user_name}" (${targetUser.email}) sang "${statusLabel}"?`,
      )
    ) {
      return;
    }

    setBusyUserId(targetUser.id);
    try {
      const res = await fetch(
        `${API_BASE}/api/admin/users/${targetUser.id}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể cập nhật trạng thái");
      }
      showToast(
        data.message || `Đã chuyển trạng thái sang ${statusLabel}.`,
        "success",
      );
      await loadUsers();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Lỗi cập nhật trạng thái",
        "error",
      );
    } finally {
      setBusyUserId(null);
    }
  };

  const openResetModal = (targetUser) => {
    setResetTarget(targetUser);
    setAutoGenPwd(true);
    setResetPwd("");
    setSendEmailOpt(true);
    setShowResetPwd(false);
    setResetError("");
    setResetResult(null);
  };

  // Cấp lại mật khẩu tạm thời (và gửi email nếu bật) để người dùng đổi khi đăng nhập lại
  const handleConfirmResetPassword = async (e) => {
    e.preventDefault();
    setResetError("");
    if (!autoGenPwd && resetPwd.length < 8) {
      setResetError("Mật khẩu cấp lại phải có tối thiểu 8 ký tự.");
      return;
    }

    setResetting(true);
    try {
      const res = await fetch(
        `${API_BASE}/api/admin/users/${resetTarget.id}/reset-password`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            auto_generate: autoGenPwd,
            new_password: autoGenPwd ? "" : resetPwd,
            send_email: sendEmailOpt,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể cấp lại mật khẩu");
      }
      setResetResult(data);
      showToast(
        data.message || `Đã cấp lại mật khẩu tạm thời cho ${resetTarget.email}.`,
        data.email_sent ? "success" : "info",
      );
      loadUsers();
    } catch (err) {
      setResetError(
        err instanceof Error ? err.message : "Lỗi cấp lại mật khẩu",
      );
    } finally {
      setResetting(false);
    }
  };

  const openCreateModal = () => {
    setCreateName("");
    setCreateEmail("");
    setCreateRole("Researcher");
    setCreateAutoGenPwd(true);
    setCreatePwd("");
    setCreateSendEmail(true);
    setShowCreatePwd(false);
    setCreateError("");
    setCreateResult(null);
    setCreateModalOpen(true);
  };

  // Gửi POST /api/admin/users để tạo tài khoản nội bộ mới, ép đổi MK lần đầu & gửi email
  const handleConfirmCreateUser = async (e) => {
    e.preventDefault();
    setCreateError("");

    const cleanName = createName.replace(/\s+/g, " ").trim();
    const cleanEmail = createEmail.trim().toLowerCase();
    if (cleanName.length < 2 || cleanName.length > 100) {
      setCreateError("Họ và tên phải có từ 2 đến 100 ký tự.");
      return;
    }
    if (!cleanEmail || !cleanEmail.includes("@")) {
      setCreateError("Vui lòng nhập địa chỉ Email hợp lệ.");
      return;
    }
    if (!createAutoGenPwd && createPwd.trim().length < 8) {
      setCreateError("Mật khẩu tạm thời ban đầu phải có tối thiểu 8 ký tự.");
      return;
    }

    setCreating(true);
    try {
      const res = await fetch(`${API_BASE}/api/admin/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          user_name: cleanName,
          email: cleanEmail,
          role_name: createRole,
          auto_generate: createAutoGenPwd,
          password: createAutoGenPwd ? "" : createPwd.trim(),
          send_email: createSendEmail,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể tạo tài khoản mới");
      }
      setCreateResult(data);
      showToast(
        data.message || `Đã tạo tài khoản ${cleanEmail} thành công!`,
        data.email_sent ? "success" : "info",
      );
      setPage(1);
      loadUsers();
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Lỗi tạo tài khoản mới",
      );
    } finally {
      setCreating(false);
    }
  };

  // Sao chép nội dung tin nhắn bàn giao mật khẩu tạm thời vào clipboard
  const handleCopyHandoverMessage = (resultObj, isNewAccount = false) => {
    const msg = buildCredentialHandoverText(resultObj, isNewAccount);
    if (!msg) return;
    navigator.clipboard.writeText(msg);
    showToast("Đã sao chép trọn bộ tin nhắn bàn giao!", "success");
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="admin-section">
      <div className="admin-page-header">
        <div>
          <h1 className="admin-page-title">Quản lý Tài khoản</h1>
          <p className="admin-page-subtitle">
            Tạo và cấp phát tài khoản nội bộ trường đại học, kiểm soát trạng thái truy cập và cấp lại mật khẩu tạm thời.
          </p>
        </div>
        <div className="admin-header-actions">
          <div
            className={`admin-smtp-pill ${smtpConfigured ? "is-ready" : "is-warn"}`}
            title={
              smtpConfigured
                ? "Đã cấu hình SMTP trong backend/.env — có thể gửi thông tin tài khoản qua Email tự động"
                : "Chưa cấu hình SMTP_HOST/SMTP_USER/SMTP_PASS trong backend/.env — dùng phiếu bàn giao dự phòng"
            }
          >
            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
              {smtpConfigured ? "mark_email_read" : "mail_off"}
            </span>
            <span>
              {smtpConfigured ? "SMTP Email: Đã bật" : "SMTP Email: Chưa cấu hình"}
            </span>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="admin-btn-primary"
          >
            <span className="material-symbols-outlined">person_add</span>
            <span>Tạo tài khoản mới</span>
          </button>
        </div>
      </div>

      <div className="admin-toolbar-card">
        {/* Form tìm kiếm tài khoản (Controlled input useState searchInput; submit gọi handleSearchSubmit() đưa page về 1) */}
        <form onSubmit={handleSearchSubmit} className="admin-search-form">
          <div className="admin-search-wrap">
            <span className="material-symbols-outlined">search</span>
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Tìm theo tên hoặc email..."
              className="admin-input"
            />
          </div>
          <button type="submit" className="admin-btn-primary">
            Tìm kiếm
          </button>
        </form>

        {/* 2 Dropdown lọc theo vai trò & trạng thái: onChange đặt setPage(1) + đổi useState roleFilter / statusFilter -> tự gọi loadUsers() */}
        <div className="admin-filter-group">
          <select
            value={roleFilter}
            onChange={(e) => {
              setPage(1);
              setRoleFilter(e.target.value);
            }}
            className="admin-select"
          >
            <option value="">Tất cả vai trò</option>
            <option value="Researcher">Researcher</option>
            <option value="Admin">Admin</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="admin-select"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="ACTIVE">Hoạt động (ACTIVE)</option>
            <option value="SUSPENDED">Tạm khóa (SUSPENDED)</option>
            <option value="DISABLED">Vô hiệu hóa (DISABLED)</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="admin-state-box">Đang tải danh sách tài khoản...</div>
      ) : error ? (
        <div className="admin-error-box">
          <span>{error}</span>
          <button type="button" onClick={loadUsers} className="admin-btn-secondary">
            Thử lại
          </button>
        </div>
      ) : users.length === 0 ? (
        <div className="admin-state-box">
          Không tìm thấy tài khoản nào khớp với bộ lọc hiện tại.
        </div>
      ) : (
        <div className="admin-table-card">
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Người dùng</th>
                  <th>Vai trò</th>
                  <th>Trạng thái</th>
                  <th>Ngày tạo</th>
                  <th className="align-right">Thao tác quản trị</th>
                </tr>
              </thead>
              <tbody>
                {/* Lặp mảng useState users để vẽ từng hàng; isSelf/isTargetAdmin dùng để khóa nút tự khóa chính mình */}
                {users.map((u) => {
                  const isSelf = String(u.id) === String(currentUser?.id);
                  const isTargetAdmin =
                    String(u.role_name || "").toLowerCase() === "admin";
                  const statusUpper = String(u.status || "ACTIVE").toUpperCase();
                  const statusMeta =
                    USER_STATUS_META[statusUpper] || USER_STATUS_META.ACTIVE;
                  const initials = String(u.user_name || u.email || "U")
                    .trim()
                    .charAt(0)
                    .toUpperCase();

                  return (
                    <tr key={u.id}>
                      <td>
                        <div className="admin-user-cell">
                          {u.avatar_url ? (
                            <img
                              src={u.avatar_url}
                              alt={u.user_name}
                              className="admin-table-avatar"
                            />
                          ) : (
                            <div className="admin-table-avatar-fallback">
                              {initials}
                            </div>
                          )}
                          <div className="admin-user-meta">
                            <div className="admin-user-name">
                              {u.user_name}
                              {isSelf && <span className="admin-self-tag">Bạn</span>}
                            </div>
                            <div className="admin-user-email">{u.email}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span
                          className={`admin-role-badge ${
                            isTargetAdmin ? "role-admin" : "role-researcher"
                          }`}
                        >
                          {u.role_name}
                        </span>
                      </td>
                      <td>
                        <div className="admin-status-stack">
                          <span className={`admin-status-badge ${statusMeta.className}`}>
                            {statusMeta.label}
                          </span>
                          {u.must_change_password && (
                            <span
                              className="admin-must-change-pill"
                              title="Tài khoản đang dùng mật khẩu tạm, sẽ phải đổi mật khẩu ngay khi đăng nhập"
                            >
                              Chờ đổi MK
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="admin-muted-cell">{u.created_at || "—"}</td>
                      <td className="align-right">
                        <div className="admin-row-actions">
                          <select
                            value={statusUpper}
                            disabled={isSelf || busyUserId === u.id}
                            onChange={(e) => handleStatusChange(u, e.target.value)}
                            title={
                              isSelf
                                ? "Không thể tự thay đổi trạng thái của chính bạn"
                                : "Đổi trạng thái tài khoản"
                            }
                            className="admin-inline-select"
                          >
                            <option value="ACTIVE">ACTIVE</option>
                            <option value="SUSPENDED">SUSPENDED</option>
                            <option value="DISABLED">DISABLED</option>
                          </select>

                          <button
                            type="button"
                            disabled={isTargetAdmin || busyUserId === u.id}
                            onClick={() => openResetModal(u)}
                            title={
                              isTargetAdmin
                                ? "Không cấp lại mật khẩu cho tài khoản Admin"
                                : "Cấp lại mật khẩu mới"
                            }
                            className="admin-btn-table"
                          >
                            <span className="material-symbols-outlined">key</span>
                            <span>Cấp lại MK</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="admin-pagination">
            <span className="admin-pagination-info">
              Tổng {total} tài khoản • Trang {page}/{totalPages}
            </span>
            <div className="admin-pagination-actions">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="admin-btn-secondary"
              >
                Trước
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="admin-btn-secondary"
              >
                Sau
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal tạo & cấp phát tài khoản nội bộ mới */}
      {createModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !creating) {
              setCreateModalOpen(false);
            }
          }}
        >
          <div className="modal-card modal-card-md">
            <div className="modal-header">
              <div className="modal-header-copy">
                <div className="modal-header-icon">
                  <span className="material-symbols-outlined modal-header-icon-symbol">
                    person_add
                  </span>
                </div>
                <div>
                  <h3 className="modal-title">Tạo &amp; Cấp phát tài khoản mới</h3>
                  <p className="modal-subtitle">
                    Cấp tài khoản nội bộ cho Giảng viên / Sinh viên STU (tự động yêu cầu đổi mật khẩu lần đầu).
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={creating}
                onClick={() => setCreateModalOpen(false)}
                className="modal-close"
              >
                <span className="material-symbols-outlined modal-close-symbol">
                  close
                </span>
              </button>
            </div>

            <div className="modal-body">
              {createResult ? (
                <CredentialHandoverResult
                  result={createResult}
                  isNewAccount
                  onCopyHandover={() => handleCopyHandoverMessage(createResult, true)}
                  onClose={() => setCreateModalOpen(false)}
                />
              ) : (
                <form onSubmit={handleConfirmCreateUser} className="modal-form">
                  {createError && <div className="modal-error">{createError}</div>}

                  <div>
                    <label className="modal-field-label" htmlFor="admin-create-name">
                      Họ và tên <span style={{ color: "#dc2626" }}>*</span>
                    </label>
                    <input
                      id="admin-create-name"
                      type="text"
                      value={createName}
                      onChange={(e) => {
                        setCreateName(e.target.value);
                        if (createError) setCreateError("");
                      }}
                      minLength={2}
                      maxLength={100}
                      required
                      placeholder="VD: ThS. Nguyễn Văn A"
                      className="modal-input"
                    />
                  </div>

                  <div className="admin-form-two-cols">
                    <div>
                      <label className="modal-field-label" htmlFor="admin-create-email">
                        Email học thuật <span style={{ color: "#dc2626" }}>*</span>
                      </label>
                      <input
                        id="admin-create-email"
                        type="email"
                        value={createEmail}
                        onChange={(e) => {
                          setCreateEmail(e.target.value);
                          if (createError) setCreateError("");
                        }}
                        required
                        placeholder="ví dụ: sv@stu.edu.vn"
                        className="modal-input"
                      />
                    </div>

                    <div>
                      <label className="modal-field-label" htmlFor="admin-create-role">
                        Vai trò hệ thống
                      </label>
                      <select
                        id="admin-create-role"
                        value={createRole}
                        onChange={(e) => setCreateRole(e.target.value)}
                        className="modal-input"
                      >
                        <option value="Researcher">Researcher (Sinh viên / Giảng viên)</option>
                        <option value="Admin">Admin (Quản trị viên)</option>
                      </select>
                    </div>
                  </div>

                  <TemporaryPasswordFields
                    autoGen={createAutoGenPwd}
                    onToggleAutoGen={(checked) => {
                      setCreateAutoGenPwd(checked);
                      if (createError) setCreateError("");
                    }}
                    password={createPwd}
                    onChangePassword={(val) => {
                      setCreatePwd(val);
                      if (createError) setCreateError("");
                    }}
                    showPassword={showCreatePwd}
                    onToggleShowPassword={() => setShowCreatePwd((v) => !v)}
                    sendEmail={createSendEmail}
                    onToggleSendEmail={setCreateSendEmail}
                    smtpConfigured={smtpConfigured}
                    emailPreview={createEmail.trim()}
                    customLabel="Mật khẩu tạm thời ban đầu (tối thiểu 8 ký tự)"
                    emailDescWhenReady={`Gửi thẳng thông tin đăng nhập tới ${createEmail.trim() || "email người dùng"} qua SMTP đã cấu hình.`}
                  />

                  <div className="modal-footer">
                    <button
                      type="button"
                      disabled={creating}
                      onClick={() => setCreateModalOpen(false)}
                      className="modal-btn modal-btn-secondary"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={creating}
                      className="modal-btn modal-btn-primary"
                    >
                      {creating
                        ? "Đang tạo tài khoản..."
                        : createSendEmail && smtpConfigured
                          ? "Tạo & Gửi Email"
                          : "Tạo tài khoản"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal cấp lại mật khẩu người dùng */}
      {resetTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setResetTarget(null);
          }}
        >
          <div className="modal-card modal-card-md">
            <div className="modal-header">
              <div className="modal-header-copy">
                <div className="modal-header-icon">
                  <span className="material-symbols-outlined modal-header-icon-symbol">
                    key
                  </span>
                </div>
                <div>
                  <h3 className="modal-title">Cấp lại mật khẩu tài khoản</h3>
                  <p className="modal-subtitle">
                    {resetTarget.user_name} ({resetTarget.email})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="modal-close"
              >
                <span className="material-symbols-outlined modal-close-symbol">
                  close
                </span>
              </button>
            </div>

            <div className="modal-body">
              {resetResult ? (
                <CredentialHandoverResult
                  result={resetResult}
                  isNewAccount={false}
                  onCopyHandover={() => handleCopyHandoverMessage(resetResult, false)}
                  onClose={() => setResetTarget(null)}
                />
              ) : (
                <form onSubmit={handleConfirmResetPassword} className="modal-form">
                  {resetError && <div className="modal-error">{resetError}</div>}

                  <TemporaryPasswordFields
                    autoGen={autoGenPwd}
                    onToggleAutoGen={(checked) => {
                      setAutoGenPwd(checked);
                      if (resetError) setResetError("");
                    }}
                    password={resetPwd}
                    onChangePassword={setResetPwd}
                    showPassword={showResetPwd}
                    onToggleShowPassword={() => setShowResetPwd((v) => !v)}
                    sendEmail={sendEmailOpt}
                    onToggleSendEmail={setSendEmailOpt}
                    smtpConfigured={smtpConfigured}
                    emailPreview={resetTarget.email}
                    customLabel="Mật khẩu tạm thời tùy chỉnh (tối thiểu 8 ký tự)"
                    emailDescWhenReady={`Gửi thẳng tới hộp thư ${resetTarget.email} qua SMTP đã cấu hình.`}
                  />

                  <div className="modal-footer">
                    <button
                      type="button"
                      disabled={resetting}
                      onClick={() => setResetTarget(null)}
                      className="modal-btn modal-btn-secondary"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={resetting}
                      className="modal-btn modal-btn-primary"
                    >
                      {resetting
                        ? "Đang cấp lại & gửi..."
                        : sendEmailOpt && smtpConfigured
                          ? "Cấp lại & Gửi Email"
                          : "Xác nhận cấp lại"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ==========================================================================
// 3. TAB KHO MẪU BÀI BÁO KHOA HỌC (templates)
// ==========================================================================
const createEmptySection = (index) => ({
  id: `sec-${index + 1}`,
  title: "",
  placeholder: "",
});

const AdminTemplatesPanel = () => {
  const { showToast } = useApp();
  // State danh sách mẫu bài báo khoa học dùng chung trong hệ thống
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [deletingId, setDeletingId] = useState(null);

  // State modal thêm / sửa mẫu trực quan
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formLayout, setFormLayout] = useState("single-column");
  const [formCitation, setFormCitation] = useState("IEEE");
  const [formTagline, setFormTagline] = useState("");
  const [formSections, setFormSections] = useState([createEmptySection(0)]);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  // Gọi API tải danh sách mẫu bài báo chuẩn (IEEE, APA, IMRaD...)
  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/api/admin/templates`, {
        method: "GET",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể tải danh sách mẫu bài báo");
      }
      setTemplates(Array.isArray(data.templates) ? data.templates : []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Lỗi kết nối máy chủ mẫu bài báo",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const openCreateModal = () => {
    setEditingTemplate(null);
    setFormName("");
    setFormDesc("");
    setFormLayout("single-column");
    setFormCitation("IEEE");
    setFormTagline("");
    setFormSections([
      {
        id: "introduction",
        title: "I. GIỚI THIỆU",
        placeholder: "Trình bày bài toán và đóng góp chính...",
      },
      {
        id: "methodology",
        title: "II. PHƯƠNG PHÁP NGHIÊN CỨU",
        placeholder: "Mô tả quy trình, mô hình hoặc thí nghiệm...",
      },
    ]);
    setFormError("");
    setModalOpen(true);
  };

  const openEditModal = (tpl) => {
    const parsed = parseTemplateConfig(tpl.template_config);
    setEditingTemplate(tpl);
    setFormName(tpl.template_name || "");
    setFormDesc(tpl.description || "");
    setFormLayout(parsed.layout);
    setFormCitation(parsed.citation_style);
    setFormTagline(parsed.tagline);
    setFormSections(parsed.sections);
    setFormError("");
    setModalOpen(true);
  };

  const updateSectionField = (index, field, value) => {
    setFormSections((prev) =>
      prev.map((sec, idx) => (idx === index ? { ...sec, [field]: value } : sec)),
    );
  };

  const moveSection = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= formSections.length) return;
    setFormSections((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  // Tạo mới hoặc cập nhật cấu trúc mẫu bài báo (đề mục, bố cục, chuẩn trích dẫn)
  const handleSaveTemplate = async (e) => {
    e.preventDefault();
    setFormError("");
    const cleanName = formName.trim();
    if (cleanName.length < 2) {
      setFormError("Tên mẫu bài báo phải có ít nhất 2 ký tự.");
      return;
    }
    const validSections = formSections
      .filter((s) => s.title.trim())
      .map((s, idx) => ({
        id: s.id.trim() || `sec-${idx + 1}`,
        title: s.title.trim(),
        placeholder: s.placeholder.trim(),
      }));
    if (validSections.length === 0) {
      setFormError("Vui lòng nhập ít nhất 1 đề mục hợp lệ cho mẫu bài báo.");
      return;
    }

    setSaving(true);
    try {
      const endpoint = editingTemplate
        ? `${API_BASE}/api/admin/templates/${editingTemplate.id}`
        : `${API_BASE}/api/admin/templates`;
      const res = await fetch(endpoint, {
        method: editingTemplate ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          template_name: cleanName,
          description: formDesc.trim(),
          layout: formLayout,
          citation_style: formCitation,
          tagline: formTagline.trim(),
          sections: validSections,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể lưu mẫu bài báo");
      }
      showToast(
        editingTemplate
          ? `Đã cập nhật mẫu "${cleanName}".`
          : `Đã tạo mẫu bài báo "${cleanName}".`,
        "success",
      );
      setModalOpen(false);
      await loadTemplates();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Lỗi lưu mẫu bài báo");
    } finally {
      setSaving(false);
    }
  };

  // Xóa mẫu bài báo (tự động gỡ template_id để giữ nguyên bản thảo đang dùng)
  const handleDeleteTemplate = async (tpl) => {
    const usageNote =
      tpl.papers_usage_count > 0
        ? `\n\nLưu ý: Hiện có ${tpl.papers_usage_count} bản thảo đang liên kết mẫu này. Hệ thống sẽ tự động gỡ liên kết (template_id = NULL) để giữ nguyên hoàn toàn nội dung bản thảo của người viết.`
        : "";
    if (
      !window.confirm(
        `Bạn có chắc chắn muốn xóa mẫu "${tpl.template_name}"?${usageNote}`,
      )
    ) {
      return;
    }

    setDeletingId(tpl.id);
    try {
      const res = await fetch(`${API_BASE}/api/admin/templates/${tpl.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể xóa mẫu bài báo");
      }
      showToast(data.message || "Đã xóa mẫu bài báo.", "info");
      await loadTemplates();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Lỗi xóa mẫu bài báo",
        "error",
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="admin-section">
      <div className="admin-page-header">
        <div>
          <h1 className="admin-page-title">Kho Mẫu Bài báo Khoa học</h1>
          <p className="admin-page-subtitle">
            Thiết lập cấu trúc chuẩn (IEEE, APA 7th, IMRaD...) để sinh viên và giảng viên khởi tạo bản thảo nhanh chóng.
          </p>
        </div>
        {/* Nút mở modal tạo mẫu bài báo mới */}
        <button type="button" onClick={openCreateModal} className="admin-btn-primary">
          <span className="material-symbols-outlined">add</span>
          <span>Tạo mẫu bài báo</span>
        </button>
      </div>

      {loading ? (
        <div className="admin-state-box">Đang tải danh sách mẫu bài báo...</div>
      ) : error ? (
        <div className="admin-error-box">
          <span>{error}</span>
          <button type="button" onClick={loadTemplates} className="admin-btn-secondary">
            Thử lại
          </button>
        </div>
      ) : templates.length === 0 ? (
        <div className="admin-state-box">Chưa có mẫu bài báo nào.</div>
      ) : (
        <div className="admin-template-grid">
          {/* Lặp mảng useState templates; mỗi thẻ giải mã cấu hình JSON qua parseTemplateConfig() */}
          {templates.map((tpl) => {
            const parsed = parseTemplateConfig(tpl.template_config);
            return (
              <div key={tpl.id} className="admin-template-card">
                <div className="admin-template-top">
                  <div className="admin-template-badges">
                    <span className="admin-badge indigo">
                      {parsed.citation_style === "APA" ? "APA 7th" : "IEEE"}
                    </span>
                    <span className="admin-badge slate">
                      {parsed.layout === "two-column" ? "2 cột" : "1 cột"}
                    </span>
                    {tpl.is_system_default ? (
                      <span className="admin-badge emerald">Mặc định hệ thống</span>
                    ) : (
                      <span className="admin-badge muted">
                        {tpl.created_by_name || "Admin"}
                      </span>
                    )}
                  </div>
                  <span className="admin-usage-pill">
                    Đang dùng: {tpl.papers_usage_count} bản thảo
                  </span>
                </div>

                <h3 className="admin-template-name">{tpl.template_name}</h3>
                <p className="admin-template-desc">
                  {tpl.description || parsed.tagline || "Chưa có mô tả chi tiết."}
                </p>

                <div className="admin-template-sections-preview">
                  <div className="admin-preview-label">
                    Đề mục cấu trúc ({parsed.sections.length}):
                  </div>
                  <ul>
                    {parsed.sections.slice(0, 5).map((s, idx) => (
                      <li key={`${s.id}-${idx}`}>{s.title}</li>
                    ))}
                    {parsed.sections.length > 5 && (
                      <li className="more-items">
                        +{parsed.sections.length - 5} đề mục khác...
                      </li>
                    )}
                  </ul>
                </div>

                <div className="admin-template-actions">
                  <button
                    type="button"
                    onClick={() => openEditModal(tpl)}
                    className="admin-btn-secondary"
                  >
                    <span className="material-symbols-outlined">edit</span>
                    <span>Chỉnh sửa</span>
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === tpl.id}
                    onClick={() => handleDeleteTemplate(tpl)}
                    className="admin-btn-danger-outline"
                  >
                    <span className="material-symbols-outlined">delete</span>
                    <span>{deletingId === tpl.id ? "Đang xóa..." : "Xóa"}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal tạo / sửa mẫu bài báo trực quan */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <div className="modal-card modal-card-xl admin-template-modal">
            <div className="modal-header">
              <div className="modal-header-copy">
                <div className="modal-header-icon">
                  <span className="material-symbols-outlined modal-header-icon-symbol">
                    article
                  </span>
                </div>
                <div>
                  <h3 className="modal-title">
                    {editingTemplate ? "Chỉnh sửa mẫu bài báo" : "Tạo mẫu bài báo mới"}
                  </h3>
                  <p className="modal-subtitle">
                    Cấu hình bố cục, chuẩn trích dẫn và danh sách đề mục chuẩn
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="modal-close"
              >
                <span className="material-symbols-outlined modal-close-symbol">
                  close
                </span>
              </button>
            </div>

            <div className="modal-body admin-modal-scroll">
              <form onSubmit={handleSaveTemplate} className="modal-form">
                {formError && <div className="modal-error">{formError}</div>}

                <div className="admin-form-two-cols">
                  <div>
                    <label className="modal-field-label">
                      Tên mẫu bài báo <span className="modal-required">*</span>
                    </label>
                    <input
                      type="text"
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder="VD: IEEE Conference Paper (2 cột)"
                      className="modal-input"
                      required
                    />
                  </div>
                  <div>
                    <label className="modal-field-label">Nhãn phụ (Tagline)</label>
                    <input
                      type="text"
                      value={formTagline}
                      onChange={(e) => setFormTagline(e.target.value)}
                      placeholder="VD: Chuẩn hội nghị khoa học quốc tế"
                      className="modal-input"
                    />
                  </div>
                </div>

                <div className="admin-form-two-cols">
                  <div>
                    <label className="modal-field-label">Bố cục trang giấy</label>
                    <select
                      value={formLayout}
                      onChange={(e) => setFormLayout(e.target.value)}
                      className="modal-select"
                    >
                      <option value="single-column">1 cột (Báo cáo / Luận văn / APA)</option>
                      <option value="two-column">2 cột (Hội nghị IEEE)</option>
                    </select>
                  </div>
                  <div>
                    <label className="modal-field-label">Chuẩn trích dẫn mặc định</label>
                    <select
                      value={formCitation}
                      onChange={(e) => setFormCitation(e.target.value)}
                      className="modal-select"
                    >
                      <option value="IEEE">IEEE ([1], [2]...)</option>
                      <option value="APA">APA 7th ((Tác giả, Năm))</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="modal-field-label">Mô tả mẫu bài báo</label>
                  <textarea
                    rows={2}
                    value={formDesc}
                    onChange={(e) => setFormDesc(e.target.value)}
                    placeholder="Mô tả ngắn gọn mục đích sử dụng của mẫu này..."
                    className="modal-textarea"
                  />
                </div>

                <div className="admin-sections-builder">
                  <div className="admin-sections-header">
                    <label className="modal-field-label" style={{ marginBottom: 0 }}>
                      Danh sách đề mục cấu trúc ({formSections.length})
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setFormSections((prev) => [
                          ...prev,
                          createEmptySection(prev.length),
                        ])
                      }
                      className="admin-btn-secondary"
                    >
                      <span className="material-symbols-outlined">add</span>
                      <span>Thêm đề mục</span>
                    </button>
                  </div>

                  <div className="admin-sections-list">
                    {formSections.map((sec, idx) => (
                      <div key={`${sec.id}-${idx}`} className="admin-section-item">
                        <div className="admin-section-order">#{idx + 1}</div>
                        <div className="admin-section-inputs">
                          <input
                            type="text"
                            value={sec.title}
                            onChange={(e) =>
                              updateSectionField(idx, "title", e.target.value)
                            }
                            placeholder="Tiêu đề đề mục (VD: I. GIỚI THIỆU)"
                            className="modal-input"
                          />
                          <input
                            type="text"
                            value={sec.placeholder}
                            onChange={(e) =>
                              updateSectionField(idx, "placeholder", e.target.value)
                            }
                            placeholder="Gợi ý nội dung cho người viết..."
                            className="modal-input"
                          />
                        </div>
                        <div className="admin-section-item-actions">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveSection(idx, -1)}
                            title="Chuyển lên"
                            className="admin-icon-btn"
                          >
                            <span className="material-symbols-outlined">arrow_upward</span>
                          </button>
                          <button
                            type="button"
                            disabled={idx === formSections.length - 1}
                            onClick={() => moveSection(idx, 1)}
                            title="Chuyển xuống"
                            className="admin-icon-btn"
                          >
                            <span className="material-symbols-outlined">arrow_downward</span>
                          </button>
                          <button
                            type="button"
                            disabled={formSections.length <= 1}
                            onClick={() =>
                              setFormSections((prev) =>
                                prev.filter((_, i) => i !== idx),
                              )
                            }
                            title="Xóa đề mục"
                            className="admin-icon-btn danger"
                          >
                            <span className="material-symbols-outlined">delete</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="modal-footer">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="modal-btn modal-btn-secondary"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="modal-btn modal-btn-primary"
                  >
                    {saving
                      ? "Đang lưu..."
                      : editingTemplate
                        ? "Lưu thay đổi"
                        : "Tạo mẫu"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ==========================================================================
// 4. TAB DANH MỤC LĨNH VỰC NGHIÊN CỨU (category)
// ==========================================================================
const AdminCategoriesPanel = () => {
  const { showToast } = useApp();
  // State danh sách danh mục lĩnh vực nghiên cứu và trạng thái modal thêm/sửa
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [deletingId, setDeletingId] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const [nameInput, setNameInput] = useState("");
  const [descInput, setDescInput] = useState("");
  const [urlInput, setUrlInput] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  // Gọi API tải danh sách danh mục lĩnh vực nghiên cứu
  const loadCategories = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/api/admin/categories`, {
        method: "GET",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể tải danh mục lĩnh vực");
      }
      setCategories(Array.isArray(data.categories) ? data.categories : []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Lỗi kết nối máy chủ danh mục",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  const openCreateModal = () => {
    setEditingCategory(null);
    setNameInput("");
    setDescInput("");
    setUrlInput("");
    setFormError("");
    setModalOpen(true);
  };

  const openEditModal = (cat) => {
    setEditingCategory(cat);
    setNameInput(cat.name || "");
    setDescInput(cat.description || "");
    setUrlInput(cat.url || "");
    setFormError("");
    setModalOpen(true);
  };

  // Tạo mới hoặc cập nhật tên, mô tả danh mục lĩnh vực nghiên cứu
  const handleSaveCategory = async (e) => {
    e.preventDefault();
    setFormError("");
    const cleanName = nameInput.trim();
    if (cleanName.length < 2 || cleanName.length > 100) {
      setFormError("Tên lĩnh vực phải từ 2 đến 100 ký tự.");
      return;
    }

    setSaving(true);
    try {
      const endpoint = editingCategory
        ? `${API_BASE}/api/admin/categories/${editingCategory.id}`
        : `${API_BASE}/api/admin/categories`;
      const res = await fetch(endpoint, {
        method: editingCategory ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: cleanName,
          description: descInput.trim(),
          url: urlInput.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể lưu danh mục lĩnh vực");
      }
      showToast(
        editingCategory
          ? `Đã cập nhật danh mục "${cleanName}".`
          : `Đã thêm danh mục "${cleanName}".`,
        "success",
      );
      setModalOpen(false);
      await loadCategories();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Lỗi lưu danh mục");
    } finally {
      setSaving(false);
    }
  };

  // Xóa danh mục (tự động đặt category_id = NULL trên dự án liên quan, không xóa dự án)
  const handleDeleteCategory = async (cat) => {
    const usageNote =
      cat.projects_count > 0
        ? `\n\nLưu ý: Hiện có ${cat.projects_count} dự án thuộc lĩnh vực này. Hệ thống sẽ đặt category_id = NULL ở các dự án đó mà không xóa dự án.`
        : "";
    if (
      !window.confirm(`Bạn có chắc chắn muốn xóa danh mục "${cat.name}"?${usageNote}`)
    ) {
      return;
    }

    setDeletingId(cat.id);
    try {
      const res = await fetch(`${API_BASE}/api/admin/categories/${cat.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể xóa danh mục");
      }
      showToast(data.message || "Đã xóa danh mục lĩnh vực.", "info");
      await loadCategories();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Lỗi xóa danh mục",
        "error",
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="admin-section">
      <div className="admin-page-header">
        <div>
          <h1 className="admin-page-title">Danh mục Lĩnh vực Nghiên cứu</h1>
          <p className="admin-page-subtitle">
            Quản lý chuẩn hóa tên lĩnh vực dùng chung khi tạo hoặc phân loại đề tài nghiên cứu.
          </p>
        </div>
        <button type="button" onClick={openCreateModal} className="admin-btn-primary">
          <span className="material-symbols-outlined">add</span>
          <span>Thêm danh mục</span>
        </button>
      </div>

      {loading ? (
        <div className="admin-state-box">Đang tải danh mục lĩnh vực...</div>
      ) : error ? (
        <div className="admin-error-box">
          <span>{error}</span>
          <button type="button" onClick={loadCategories} className="admin-btn-secondary">
            Thử lại
          </button>
        </div>
      ) : categories.length === 0 ? (
        <div className="admin-state-box">Chưa có danh mục lĩnh vực nào.</div>
      ) : (
        <div className="admin-table-card">
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Tên lĩnh vực</th>
                  <th>Mô tả &amp; Liên kết tham khảo</th>
                  <th>Số dự án sử dụng (ẩn danh)</th>
                  <th className="align-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {/* Lặp mảng useState categories hiển thị danh mục lĩnh vực nghiên cứu dùng chung */}
                {categories.map((cat) => (
                  <tr key={cat.id}>
                    <td>
                      <div className="admin-cat-name">{cat.name}</div>
                    </td>
                    <td>
                      <div className="admin-cat-desc">
                        {cat.description || "Chưa có mô tả"}
                      </div>
                      {cat.url && (
                        <a
                          href={cat.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="admin-cat-url"
                        >
                          {cat.url}
                        </a>
                      )}
                    </td>
                    <td>
                      <span className="admin-usage-pill">
                        {cat.projects_count} dự án
                      </span>
                    </td>
                    <td className="align-right">
                      <div className="admin-row-actions">
                        <button
                          type="button"
                          onClick={() => openEditModal(cat)}
                          className="admin-btn-table"
                        >
                          <span className="material-symbols-outlined">edit</span>
                          <span>Sửa</span>
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === cat.id}
                          onClick={() => handleDeleteCategory(cat)}
                          className="admin-btn-table danger"
                        >
                          <span className="material-symbols-outlined">delete</span>
                          <span>{deletingId === cat.id ? "..." : "Xóa"}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <div className="modal-card modal-card-md">
            <div className="modal-header">
              <div className="modal-header-copy">
                <div className="modal-header-icon">
                  <span className="material-symbols-outlined modal-header-icon-symbol">
                    category
                  </span>
                </div>
                <div>
                  <h3 className="modal-title">
                    {editingCategory ? "Cập nhật danh mục" : "Thêm danh mục lĩnh vực"}
                  </h3>
                  <p className="modal-subtitle">
                    Độ dài tên tối đa 100 ký tự, không trùng lặp
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="modal-close"
              >
                <span className="material-symbols-outlined modal-close-symbol">
                  close
                </span>
              </button>
            </div>

            <div className="modal-body">
              <form onSubmit={handleSaveCategory} className="modal-form">
                {formError && <div className="modal-error">{formError}</div>}
                <div>
                  <label className="modal-field-label">
                    Tên lĩnh vực <span className="modal-required">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="VD: Trí tuệ nhân tạo (AI)"
                    className="modal-input"
                    required
                  />
                </div>
                <div>
                  <label className="modal-field-label">Mô tả ngắn</label>
                  <textarea
                    rows={2}
                    value={descInput}
                    onChange={(e) => setDescInput(e.target.value)}
                    placeholder="Mô tả phạm vi chuyên ngành..."
                    className="modal-textarea"
                  />
                </div>
                <div>
                  <label className="modal-field-label">URL tham khảo (tùy chọn)</label>
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://..."
                    className="modal-input"
                  />
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="modal-btn modal-btn-secondary"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="modal-btn modal-btn-primary"
                  >
                    {saving ? "Đang lưu..." : editingCategory ? "Lưu thay đổi" : "Thêm mới"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Component cổng Quản trị hợp nhất điều phối 4 phân hệ theo prop section
// - Cách hoạt động : Nhận section ("overview"|"users"|"templates"|"categories") từ Route
//                    và render panel tương ứng trong AdminLayout
// - Lưu ý          : Toàn bộ dữ liệu gọi trực tiếp từ /api/admin/* được AdminOnly bảo vệ
// --------------------------------------------------------------------------
const AdminPortalPage = ({ section = "overview" }) => {
  if (section === "users") return <AdminUsersPanel />;
  if (section === "templates") return <AdminTemplatesPanel />;
  if (section === "categories") return <AdminCategoriesPanel />;
  return <AdminOverviewPanel />;
};

export { AdminPortalPage };
