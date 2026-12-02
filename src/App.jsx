import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AppProvider, useApp } from "./context/AppContext";
import { AppLayout } from "./components/layout/AppLayout";
import { AdminLayout } from "./components/layout/AdminLayout";
import { LoginPage } from "./pages/LoginPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ProjectListPage } from "./pages/ProjectListPage";
import { ProjectDetailPage } from "./pages/ProjectDetailPage";
import { PaperSearchPage } from "./pages/PaperSearchPage";
import { PaperDetailPage } from "./pages/PaperDetailPage";
import { ManuscriptEditorPage } from "./pages/ManuscriptEditorPage";
import { AdminPortalPage } from "./pages/AdminPortalPage";

const AuthLoadingFallback = () => (
  <div
    style={{
      minHeight: "100vh",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      color: "#4b5563",
      fontSize: "0.95rem",
    }}
  >
    Đang xác thực phiên làm việc...
  </div>
);

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Phân luồng Route nghiêm ngặt giữa Nghiên cứu sinh (Researcher) và Quản trị viên (Admin)
// - Cách hoạt động : Chờ authLoading hoàn tất (/api/auth/me), Admin tự đẩy sang /admin,
//                    Researcher tự đẩy sang /dashboard nếu truy cập nhầm cổng
// - Lưu ý          : Kết hợp với Middleware AdminOnly / ResearcherOnly ở Backend
// --------------------------------------------------------------------------
const ResearcherRoute = () => {
  const { user, authLoading } = useApp();
  if (authLoading) return <AuthLoadingFallback />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.isAdmin) return <Navigate to="/admin" replace />;
  return <AppLayout />;
};

const AdminRoute = () => {
  const { user, authLoading } = useApp();
  if (authLoading) return <AuthLoadingFallback />;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.isAdmin) return <Navigate to="/dashboard" replace />;
  return <AdminLayout />;
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chặn người dùng đã đăng nhập quay lại trang Login/Register
// - Cách hoạt động : Đẩy đúng về cổng /admin hoặc /dashboard theo vai trò hiện tại
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
const GuestRoute = ({ children }) => {
  const { user, authLoading } = useApp();
  if (authLoading) return <AuthLoadingFallback />;
  if (user) {
    return <Navigate to={user.isAdmin ? "/admin" : "/dashboard"} replace />;
  }
  return children;
};

// Điều hướng gốc cho / hoặc URL không xác định theo đúng vai trò đang đăng nhập
const RoleHomeRedirect = () => {
  const { user, authLoading } = useApp();
  if (authLoading) return <AuthLoadingFallback />;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={user.isAdmin ? "/admin" : "/dashboard"} replace />;
};

function App() {
  return (
    /*
    Context Provider do dự án định nghĩa
    nhiệm vụ cung cấp dữ liệu hoặc trạng thái dùng chung cho toàn bộ website.(useState)
    Các component nằm bên trong có thể truy cập dữ liệu mà AppProvider cung cấp thông qua Context. */
    <AppProvider>
      {/* Tắt useTransitions của RR v7 để điều hướng khỏi trình soạn thảo TipTap/Portals luôn commit đồng bộ trên React 19 */}
      <BrowserRouter useTransitions={false}>
        {
      /* thành phần của thư viện react cho phép điều hướng dựa trên url của
      trình duyệt */
    }
        <Routes>
          {
      /* Các trang xác thực thông tin không có dùng chung layout */
    }
          <Route
            path="/login"
            element={
              <GuestRoute>
                <LoginPage />
              </GuestRoute>
            }
          />
          <Route
            path="/register"
            element={
              <GuestRoute>
                <LoginPage />
              </GuestRoute>
            }
          />
          {/* Trang mặc định điều hướng đúng theo vai trò */}
          <Route index element={<RoleHomeRedirect />} />

          {/* Cổng Quản trị Hệ thống (chỉ dành cho Admin) */}
          <Route element={<AdminRoute />}>
            <Route path="/admin" element={<AdminPortalPage section="overview" />} />
            <Route path="/admin/users" element={<AdminPortalPage section="users" />} />
            <Route path="/admin/templates" element={<AdminPortalPage section="templates" />} />
            <Route path="/admin/categories" element={<AdminPortalPage section="categories" />} />
          </Route>

          {
      /* các trang chính dùng chung applayout cho Nghiên cứu sinh (Researcher) */
    }
          <Route element={<ResearcherRoute />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/projects" element={<ProjectListPage />} />
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
            <Route
              path="/projects/:projectId/manuscripts/:paperId"
              element={<ManuscriptEditorPage />}
            />
            <Route path="/search" element={<PaperSearchPage />} />
            <Route path="/papers/:id" element={<PaperDetailPage />} />
            <Route
              path="/library"
              element={<Navigate to="/search?scope=system" replace />}
            />
            <Route path="/editor" element={<Navigate to="/projects" replace />} />
          </Route>
          {
      /* Đây là tuyến đường bắt tất cả những URL không khớp với các Route đã khai báo */
    }
          <Route path="*" element={<RoleHomeRedirect />} />
        </Routes>
      </BrowserRouter>
    </AppProvider>
  );
}
export {
  App as default
};
