import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useApp } from "../../context/AppContext";
import { UserProfileModal } from "../modals/UserProfileModal";
import { ForceChangePasswordModal } from "../modals/ForceChangePasswordModal";
import { Toast } from "../common/Toast";
import "./AdminLayout.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Khung giao diện Quản trị Hệ thống tách biệt hoàn toàn với Researcher
// - Cách hoạt động : Hiển thị thanh điều hướng Admin (/admin/*), thông tin hồ sơ
//                    cá nhân và cửa sổ UserProfileModal để Admin đổi tên/avatar/mật khẩu
// - Lưu ý          : Không gắn AI Assistant hay dữ liệu nghiên cứu cá nhân vào AdminLayout
// --------------------------------------------------------------------------
const AdminLayout = () => {
  const { user, logout, setProfileModalOpen } = useApp();
  const navigate = useNavigate();
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Đặt lại cờ lỗi ảnh khi Admin vừa cập nhật avatar_url mới
  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.avatarUrl]);

  const navItems = [
    { name: "Tổng quan hệ thống", path: "/admin", icon: "analytics", end: true },
    { name: "Quản lý tài khoản", path: "/admin/users", icon: "manage_accounts" },
    { name: "Kho mẫu bài báo", path: "/admin/templates", icon: "article" },
    { name: "Danh mục lĩnh vực", path: "/admin/categories", icon: "category" },
  ];

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  const hasAvatarImg = Boolean(user?.avatarUrl) && !avatarFailed;

  return (
    <div className="admin-layout">
      <aside className="admin-sidebar" aria-label="Thanh điều hướng Quản trị">
        <div>
          <div className="admin-brand">
            <div className="admin-brand-icon">
              <span className="material-symbols-outlined">admin_panel_settings</span>
            </div>
            <div className="admin-brand-copy">
              <span className="admin-brand-name">OpenResearch</span>
              <span className="admin-brand-subtitle">Cổng Quản trị Hệ thống</span>
            </div>
          </div>

          <div className="admin-privacy-chip">
            <span className="material-symbols-outlined">verified_user</span>
            <span>Không truy cập dữ liệu NCKH riêng</span>
          </div>

          <nav className="admin-nav" aria-label="Menu quản trị">
            {navItems.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                end={Boolean(item.end)}
                className={({ isActive }) =>
                  `admin-nav-link ${isActive ? "admin-nav-link-active" : ""}`
                }
              >
                <span className="material-symbols-outlined admin-nav-icon">
                  {item.icon}
                </span>
                <span className="admin-nav-name">{item.name}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="admin-profile-footer">
          <div className="admin-profile-card">
            <div
              role="button"
              tabIndex={0}
              onClick={() => setProfileModalOpen(true)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setProfileModalOpen(true);
                }
              }}
              className="admin-profile-copy"
              title="Cập nhật hồ sơ & Đổi mật khẩu"
            >
              {hasAvatarImg ? (
                <img
                  src={user.avatarUrl}
                  alt={user?.name || "Admin Avatar"}
                  className="admin-avatar-img"
                  onError={() => setAvatarFailed(true)}
                />
              ) : (
                <div className="admin-avatar">{user?.avatarText || "A"}</div>
              )}
              <div className="admin-profile-text">
                <div className="admin-profile-name">{user?.name || "Quản trị viên"}</div>
                <div className="admin-profile-role">Admin Hệ thống</div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="admin-logout"
              title="Đăng xuất"
              aria-label="Đăng xuất"
            >
              <span className="material-symbols-outlined">logout</span>
            </button>
          </div>
        </div>
      </aside>

      <div className="admin-layout-content">
        <main className="admin-layout-main">
          <Outlet />
        </main>
      </div>

      <UserProfileModal />
      <ForceChangePasswordModal />
      <Toast />
    </div>
  );
};

export { AdminLayout };
