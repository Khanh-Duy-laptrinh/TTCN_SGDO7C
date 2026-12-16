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
    isAdmin,
    status: String(rawUser.status || "ACTIVE").toUpperCase(),
    name: displayName,
    title: isAdmin ? "Quản trị viên hệ thống" : "Nghiên cứu sinh",
    institution: "Trường Đại học Công nghệ Sài Gòn (STU)",
    email: rawUser.email,
    mustChangePassword: Boolean(
      rawUser.must_change_password ?? rawUser.mustChangePassword,
    ),
    avatarText: (displayName || "N")[0].toUpperCase(),
    avatarUrl: rawUser.avatar_url || "",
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

  const login = async (email, password, rememberMe = true) => {
    const response = await fetch(`${API_BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include", 
      body: JSON.stringify({
        email,
        password,
        remember_me: Boolean(rememberMe),
      }),
    });
    const data = await response.json().catch(() => ({}));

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

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Cập nhật hồ sơ cá nhân (tên hiển thị & ảnh đại diện) lên Backend
  // - Cách hoạt động : Gửi PUT /api/auth/profile với user_name và avatar_url,
  //                    đồng bộ ngay user state toàn cục và phát sự kiện cập nhật
  // - Lưu ý          : Dùng chung cho cả Researcher và Admin
  // --------------------------------------------------------------------------
  const updateProfile = async ({ userName, avatarUrl }) => {
    const response = await fetch(`${API_BASE}/api/auth/profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        user_name: String(userName || "").trim(),
        avatar_url: String(avatarUrl ?? "").trim(),
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.message || "Không thể cập nhật hồ sơ cá nhân");
    }

    let normalized = null;
    if (data.user) {
      normalized = normalizeUser(data.user);
      setUser(normalized);
    }
    showToast(data.message || "Đã cập nhật hồ sơ cá nhân!", "success");
    return normalized;
  };

  // Đổi mật khẩu cá nhân sau khi xác minh mật khẩu hiện tại (tự tắt cờ mustChangePassword)
  const changePassword = async ({ currentPassword, newPassword }) => {
    const response = await fetch(`${API_BASE}/api/auth/password`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        current_password: currentPassword,
        new_password: newPassword,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.message || "Không thể đổi mật khẩu");
    }
    if (data.user) {
      setUser(normalizeUser(data.user));
    } else {
      setUser((prev) => (prev ? { ...prev, mustChangePassword: false } : prev));
    }
    showToast(data.message || "Đổi mật khẩu thành công!", "success");
    return data.user || null;
  };

  // Bước 1 Quên mật khẩu: Gửi mã OTP 6 số xác minh qua Email
  const requestForgotPasswordOTP = async (email) => {
    const response = await fetch(`${API_BASE}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: String(email || "").trim() }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.message || "Không thể gửi mã OTP khôi phục mật khẩu");
    }
    showToast(
      data.message || "Đã gửi mã OTP 6 số tới email của bạn!",
      "info",
    );
    return data;
  };

  // Bước 2 Quên mật khẩu: Xác minh OTP 6 số & nhận mật khẩu tạm thời qua Email
  const confirmForgotPasswordOTP = async (email, otp) => {
    const response = await fetch(`${API_BASE}/api/auth/reset-password-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: String(email || "").trim(),
        otp: String(otp || "").trim(),
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.message || "Mã OTP không chính xác hoặc đã hết hạn");
    }
    showToast(
      data.message || "Mật khẩu tạm thời mới đã được gửi về email của bạn!",
      "success",
    );
    return data;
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
    updateProfile,
    changePassword,
    requestForgotPasswordOTP,
    confirmForgotPasswordOTP,
    refreshUser: fetchCurrentUser,
  };
};
