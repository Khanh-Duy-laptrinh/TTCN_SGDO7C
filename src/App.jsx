import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AppProvider, useApp } from "./context/AppContext";
import { AppLayout } from "./components/layout/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ProjectListPage } from "./pages/ProjectListPage";
import { ProjectDetailPage } from "./pages/ProjectDetailPage";
import { PaperSearchPage } from "./pages/PaperSearchPage";
import { PaperDetailPage } from "./pages/PaperDetailPage";
import { ManuscriptEditorPage } from "./pages/ManuscriptEditorPage";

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
// [CƠ CHẾ]: Bảo vệ các route yêu cầu đã đăng nhập hợp lệ
// - Cách hoạt động : Chờ authLoading hoàn tất (/api/auth/me), nếu chưa có user thì đẩy về /login
// - Lưu ý          : Ngăn chớp màn hình redirect về /login khi vừa bấm F5
// --------------------------------------------------------------------------
const ProtectedRoute = () => {
  const { user, authLoading } = useApp();
  if (authLoading) return <AuthLoadingFallback />;
  if (!user) return <Navigate to="/login" replace />;
  return <AppLayout />;
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chặn người dùng đã đăng nhập quay lại trang Login/Register
// - Cách hoạt động : Nếu đã khôi phục được user thì chuyển thẳng vào /dashboard
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
const GuestRoute = ({ children }) => {
  const { user, authLoading } = useApp();
  if (authLoading) return <AuthLoadingFallback />;
  if (user) return <Navigate to="/dashboard" replace />;
  return children;
};

function App() {
  return (
    /*
    Context Provider do dự án định nghĩa
    nhiệm vụ cung cấp dữ liệu hoặc trạng thái dùng chung cho toàn bộ website.(useState)
    Các component nằm bên trong có thể truy cập dữ liệu mà AppProvider cung cấp thông qua Context. */
    <AppProvider>
      <BrowserRouter>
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
          {
      /* các trang chính dùng chung applayout */
    }
          <Route element={<ProtectedRoute />}>
            {
      /*  (định tuyến lồng nhau). Sử dụng AppLayout là bộ khung
      giao diện chung, các trang bên trong sẽ được hiển thị tại vị trí mà
      AppLayout dành sẵn. */
    }
            <Route index element={<Navigate to="/dashboard" replace />} />
            {
      /* tuyến đường mặc định khi truy cập / sẽ chuyển hướng đến /dashboard (qua ProtectedRoute) */
    }
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/projects" element={<ProjectListPage />} />
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
            <Route path="/search" element={<PaperSearchPage />} />
            <Route path="/papers/:id" element={<PaperDetailPage />} />
            <Route
              path="/library"
              element={<Navigate to="/search?scope=system" replace />}
            />
            <Route path="/editor" element={<ManuscriptEditorPage />} />
          </Route>
          {
      /* Đây là tuyến đường bắt tất cả những URL không khớp với các Route đã khai báo */
    }
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
    </AppProvider>
  );
}
export {
  App as default
};
