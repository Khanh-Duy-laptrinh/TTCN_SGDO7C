import { useState, useEffect, useCallback } from "react";
import { API_BASE, clearProjectSessionCache } from "./useProjectFeature";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa dữ liệu người dùng từ API Auth (/login và /me) sang state Frontend
// - Cách hoạt động : Map các trường snake_case từ Go API sang camelCase và gán roleName
// - Lưu ý          : Trả về null nếu không có dữ liệu user hợp lệ
// --------------------------------------------------------------------------
const normalizeUser = (rawUser) => {
  if (!rawUser) return null;
  const roleName = rawUser.role_name || rawUser.roleName || "Researcher";
  const isAdmin =
    String(roleName).toLowerCase() === "admin" ||
    Number(rawUser.role_id) === 1;
  const displayName = rawUser.user_name || rawUser.name || "Nghiên cứu sinh";

  return {
    id: String(rawUser.id),
    roleId: rawUser.role_id,
    roleName,
    status: String(rawUser.status || "ACTIVE").toUpperCase(),
    name: displayName,
    title: isAdmin ? "Quản trị viên hệ thống" : "Nghiên cứu sinh",
    institution: "Trường Đại học Công nghệ Sài Gòn (STU)",
    email: rawUser.email,
    avatarText: (displayName || "N")[0].toUpperCase(),
    avatarUrl: rawUser.avatar_url || undefined,
  };
};

export const useAuthFeature = (showToast) => {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Khôi phục phiên đăng nhập thật từ cookie HttpOnly thông qua GET /api/auth/me
  // - Cách hoạt động : Gọi kèm credentials: "include" khi tải ứng dụng để giữ đăng nhập khi F5
  // - Lưu ý          : Xóa cache dự án nếu phiên hết hạn hoặc không hợp lệ
  // --------------------------------------------------------------------------
  const fetchCurrentUser = useCallback(async () => {
    setAuthLoading(true);
    try {
      const response = await fetch(`${API_BASE}/api/auth/me`, {
        method: "GET",
        credentials: "include",
      });
      if (!response.ok) {
        clearProjectSessionCache();
        setUser(null);
        return null;
      }
      const data = await response.json();
      const normalized = normalizeUser(data.user);
      setUser(normalized);
      return normalized;
    } catch {
      setUser(null);
      return null;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCurrentUser();
  }, [fetchCurrentUser]);

  const login = async (email, password) => {
    const response = await fetch(`${API_BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ email, password }),
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Đăng nhập thất bại");
    }

    let normalized = null;
    if (data.user) {
      clearProjectSessionCache();
      normalized = normalizeUser(data.user);
      setUser(normalized);
    }

    showToast("Đăng nhập thành công!", "success");
    return normalized;
  };

  const register = async (userName, email, password) => {
    const response = await fetch(`${API_BASE}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_name: userName, email, password }),
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Đăng ký thất bại");
    }

    showToast(data.message || "Đăng ký tài khoản thành công!", "success");
  };

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Đăng xuất sạch phiên làm việc trên cả Backend (cookie) và Frontend (state/cache)
  // - Cách hoạt động : Gọi POST /api/auth/logout xóa cookie HttpOnly rồi reset user & sessionStorage
  // - Lưu ý          : Luôn dọn state Frontend kể cả khi mạng lỗi để tránh kẹt phiên cũ
  // --------------------------------------------------------------------------
  const logout = async () => {
    try {
      await fetch(`${API_BASE}/api/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
    } catch (err) {
      console.error("Lỗi khi gọi API đăng xuất:", err);
    } finally {
      clearProjectSessionCache();
      setUser(null);
      showToast("Đã đăng xuất khỏi hệ thống.", "info");
    }
  };

  return {
    user,
    setUser,
    authLoading,
    login,
    register,
    logout,
    refreshUser: fetchCurrentUser,
  };
};
