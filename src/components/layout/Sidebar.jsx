import { NavLink, useNavigate } from "react-router-dom";
import { useApp } from "../../context/AppContext";
import "./Sidebar.css";
const Sidebar = () => {
  const { user, logout } = useApp();
  const navigate = useNavigate();
  const navItems = [
    { name: "Dashboard", path: "/dashboard", icon: "dashboard" },
    { name: "Tìm kiếm bài báo", path: "/search", icon: "search" },
    { name: "Thư viện & Tài liệu", path: "/library", icon: "menu_book" },
    { name: "Dự án nghiên cứu", path: "/projects", icon: "folder_open" },
    { name: "Trình soạn thảo", path: "/editor", icon: "edit_note" },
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
  return <aside className="app-sidebar" aria-label="Thanh điều hướng chính">
      <div>
        {
    /* Brand Header */
  }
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

        {
    /* Navigation Links */
  }
        <nav className="sidebar-nav" aria-label="Menu chức năng">
          {navItems.map((item) => <NavLink
    key={item.path}
    to={item.path}
    className={({ isActive }) => `sidebar-nav-link ${isActive ? "sidebar-nav-link-active" : ""}`}
  >
              {({ isActive }) => <>
                  <div className="sidebar-nav-link-copy">
                    <span
    className={`material-symbols-outlined sidebar-nav-icon`}
  >
                      {item.icon}
                    </span>
                    <span className="sidebar-nav-name">{item.name}</span>
                  </div>
                  {item.badgeCount ? <span
    className="sidebar-task-badge"
    title={`${item.badgeCount} tác vụ đang chạy`}
  /> : null}
                </>}
            </NavLink>)}
        </nav>
      </div>

      {
    /* User Profile Footer */
  }
      <div className="sidebar-profile-footer">
        <div className="sidebar-profile-card">
          <div className="sidebar-profile-copy">
            <div className="sidebar-avatar">{user?.avatarText || "N"}</div>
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
    </aside>;
};
export {
  Sidebar
};
