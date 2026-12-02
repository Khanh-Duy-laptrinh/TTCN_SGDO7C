import { useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useApp } from "../../context/AppContext";
import "./Sidebar.css";

const Sidebar = () => {
  const {
    user,
    logout,
    setProfileModalOpen,
    pendingInvitations,
  } = useApp();
  const navigate = useNavigate();
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Tự động reset trạng thái lỗi ảnh khi người dùng cập nhật URL ảnh đại diện mới
  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.avatarUrl]);

  const pendingCount = Array.isArray(pendingInvitations)
    ? pendingInvitations.length
    : 0;

  const navItems = [
    { name: "Dashboard", path: "/dashboard", icon: "dashboard" },
    { name: "Tìm kiếm & Học liệu", path: "/search", icon: "manage_search" },
    {
      name: "Dự án nghiên cứu",
      path: "/projects",
      icon: "folder_open",
      inviteCount: pendingCount,
    },
  ];

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Xử lý đăng xuất và điều hướng về màn hình đăng nhập
  // - Cách hoạt động : Chờ logout() xóa cookie và sessionStorage rồi replace route sang /login
  // - Lưu ý          : Dùng replace: true để người dùng không bấm Back quay lại trang bảo mật
  // --------------------------------------------------------------------------
  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  const hasAvatarImg = Boolean(user?.avatarUrl) && !avatarFailed;

  return (
    <aside className="app-sidebar" aria-label="Thanh điều hướng chính">
      <div>
        {/* Brand Header */}
        <div className="sidebar-brand">
          <div className="sidebar-brand-icon">
            <span className="material-symbols-outlined sidebar-brand-icon-symbol">
              school
            </span>
          </div>
          <div className="sidebar-brand-copy">
            <span className="sidebar-brand-name">OpenResearch</span>
            <span className="sidebar-brand-subtitle">
              Nghiên cứu &amp; Học thuật
            </span>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="sidebar-nav" aria-label="Menu chức năng">
          {navItems.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              className={({ isActive }) =>
                `sidebar-nav-link ${isActive ? "sidebar-nav-link-active" : ""}`
              }
            >
              {() => (
                <>
                  <div className="sidebar-nav-link-copy">
                    <span className="material-symbols-outlined sidebar-nav-icon">
                      {item.icon}
                    </span>
                    <span className="sidebar-nav-name">{item.name}</span>
                  </div>
                  {item.inviteCount > 0 ? (
                    <span
                      className="sidebar-invite-badge"
                      title={`${item.inviteCount} lời mời tham gia dự án đang chờ`}
                    >
                      {item.inviteCount}
                    </span>
                  ) : null}
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </div>

      {/* User Profile Footer (nhấp để mở Hồ sơ cá nhân & Đổi mật khẩu) */}
      <div className="sidebar-profile-footer">
        <div className="sidebar-profile-card">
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
            className="sidebar-profile-copy"
            title="Cập nhật hồ sơ cá nhân & Đổi mật khẩu"
          >
            {hasAvatarImg ? (
              <img
                src={user.avatarUrl}
                alt={user?.name || "Avatar"}
                className="sidebar-avatar-img"
                onError={() => setAvatarFailed(true)}
              />
            ) : (
              <div className="sidebar-avatar">{user?.avatarText || "N"}</div>
            )}
            <div className="sidebar-profile-text">
              <div className="sidebar-profile-name">
                {user?.name || "Khách"}
              </div>
              <div className="sidebar-profile-title">
                {user?.title || "Nghiên cứu sinh"}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="sidebar-logout"
            title="Đăng xuất"
            aria-label="Đăng xuất"
          >
            <span className="material-symbols-outlined sidebar-logout-symbol">
              logout
            </span>
          </button>
        </div>
      </div>
    </aside>
  );
};
export { Sidebar };
