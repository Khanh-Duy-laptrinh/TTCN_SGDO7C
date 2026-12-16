import { useCallback, useEffect, useRef, useState } from "react";

export const API_BASE =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8080";
export const DEFAULT_CATEGORY = "Trí tuệ nhân tạo (AI)";
export const PROJECT_LIST_SESSION_KEY = "research.projectListSession";
export const SELECTED_PROJECT_KEY = "research.selectedProject";
export const PROJECTS_PER_PAGE = 10;

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lưu dự án đang xem vào sessionStorage để dùng lại ở ProjectDetailPage
// - Cách hoạt động : Chuẩn hóa và ghi JSON object project vào SELECTED_PROJECT_KEY
// - Lưu ý          : Bọc try/catch tránh lỗi khi trình duyệt chặn storage hoặc đầy bộ nhớ
// --------------------------------------------------------------------------
export const saveSelectedProject = (project) => {
  if (!project?.id) return;
  try {
    sessionStorage.setItem(SELECTED_PROJECT_KEY, JSON.stringify(project));
  } catch (err) {
    console.error("Lỗi khi lưu selectedProject vào sessionStorage:", err);
  }
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tìm dự án đã cache trong sessionStorage theo ID hoặc Code
// - Cách hoạt động : Ưu tiên đọc SELECTED_PROJECT_KEY, nếu chưa khớp thì tìm tiếp
//                    trong danh sách projects của PROJECT_LIST_SESSION_KEY
// - Lưu ý          : Trả về null nếu chưa có hoặc ID trên URL không trùng khớp
// --------------------------------------------------------------------------
export const readCachedProject = (projectId) => {
  if (!projectId) return null;
  const target = String(projectId);
  const matchesProject = (item) =>
    item && (String(item.id) === target || String(item.code) === target);

  try {
    const selectedRaw = sessionStorage.getItem(SELECTED_PROJECT_KEY);
    if (selectedRaw) {
      const parsed = JSON.parse(selectedRaw);
      if (matchesProject(parsed)) {
        return parsed;
      }
    }

    const listRaw = sessionStorage.getItem(PROJECT_LIST_SESSION_KEY);
    if (listRaw) {
      const parsedList = JSON.parse(listRaw);
      if (Array.isArray(parsedList?.projects)) {
        const found = parsedList.projects.find(matchesProject);
        if (found) return found;
      }
    }
  } catch (err) {
    console.error("Lỗi khi đọc project từ sessionStorage:", err);
  }
  return null;
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đồng bộ lại project sau khi cập nhật vào cả detail cache và list cache
// - Cách hoạt động : Ghi đè SELECTED_PROJECT_KEY nếu trùng ID và cập nhật phần tử
//                    tương ứng trong PROJECT_LIST_SESSION_KEY
// - Lưu ý          : Tránh hiển thị dữ liệu cũ khi F5 hoặc quay lại trang danh sách
// --------------------------------------------------------------------------
export const syncProjectToSession = (updatedProject) => {
  if (!updatedProject?.id) return;
  const targetId = String(updatedProject.id);

  try {
    const selectedRaw = sessionStorage.getItem(SELECTED_PROJECT_KEY);
    if (selectedRaw) {
      const parsedSelected = JSON.parse(selectedRaw);
      if (parsedSelected && String(parsedSelected.id) === targetId) {
        sessionStorage.setItem(
          SELECTED_PROJECT_KEY,
          JSON.stringify(updatedProject),
        );
      }
    } else {
      sessionStorage.setItem(
        SELECTED_PROJECT_KEY,
        JSON.stringify(updatedProject),
      );
    }

    const listRaw = sessionStorage.getItem(PROJECT_LIST_SESSION_KEY);
    if (listRaw) {
      const parsedList = JSON.parse(listRaw);
      if (Array.isArray(parsedList?.projects)) {
        const nextProjects = parsedList.projects.map((item) =>
          String(item.id) === targetId ? { ...item, ...updatedProject } : item,
        );
        sessionStorage.setItem(
          PROJECT_LIST_SESSION_KEY,
          JSON.stringify({ ...parsedList, projects: nextProjects }),
        );
      }
    }
  } catch (err) {
    console.error("Lỗi khi đồng bộ project vào sessionStorage:", err);
  }
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xóa cache danh sách dự án hoặc toàn bộ cache dự án trong sessionStorage
// - Cách hoạt động : Dùng khi tạo dự án mới hoặc đăng nhập/đăng xuất đổi tài khoản
// - Lưu ý          : Không có
// --------------------------------------------------------------------------
export const clearProjectListSession = () => {
  try {
    sessionStorage.removeItem(PROJECT_LIST_SESSION_KEY);
  } catch (err) {
    console.error("Lỗi khi xóa projectListSession:", err);
  }
};

export const clearProjectSessionCache = () => {
  try {
    sessionStorage.removeItem(PROJECT_LIST_SESSION_KEY);
    sessionStorage.removeItem(SELECTED_PROJECT_KEY);
  } catch (err) {
    console.error("Lỗi khi xóa cache dự án trong sessionStorage:", err);
  }
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa trạng thái dự án sang chữ hoa đồng bộ với Backend/DB
// - Cách hoạt động : Chuyển giá trị status về ACTIVE | COMPLETED | ARCHIVED | ON_HOLD
// - Lưu ý          : Mặc định ACTIVE nếu giá trị rỗng hoặc chưa hợp lệ
// --------------------------------------------------------------------------
export const toProjectStatus = (value) => {
  const normalized = String(value || "").trim().toUpperCase();
  return normalized === "COMPLETED" ||
    normalized === "ARCHIVED" ||
    normalized === "ON_HOLD"
    ? normalized
    : "ACTIVE";
};

export const toProject = (data, options = {}) => {
  const id = String(data.id);
  const status = toProjectStatus(data.status);
  const today = new Date().toISOString().split("T")[0];

  return {
    id,
    code: String(data.code || `PRJ-${id.padStart(3, "0")}`),
    ownerId: String(data.owner_id || ""),
    isOwner: Boolean(data.is_owner),
    isPrimaryOwner: Boolean(data.is_primary_owner),
    memberRole: String(
      data.member_role || (data.is_owner ? "OWNER" : "MEMBER"),
    ).toUpperCase(),
    name: String(data.name || ""),
    description: String(data.description || options.description || ""),
    category: String(data.category || options.category || DEFAULT_CATEGORY),
    status,
    statusLabel: String(
      data.status_label ||
        (status === "COMPLETED"
          ? "Hoàn thành"
          : status === "ARCHIVED"
            ? "Đã ẩn"
            : status === "ON_HOLD"
              ? "Tạm dừng"
              : "Đang tiến hành"),
    ),
    createdAt: String(
      data.created_at ??
        (options.createdAt !== undefined ? options.createdAt : today),
    ),
    updatedAt: String(data.updated_at || today),
    membersCount: Number(data.members_count) || 1,
    progress: Number(data.progress) || 0,
    totalTasks: Number(data.total_tasks) || 0,
    completedTasks: Number(data.completed_tasks) || 0,
    referencesCount: Number(data.references_count) || 0,
    manuscriptsCount: Number(data.manuscripts_count) || 0,
    paperIds: [],
  };
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hook quản lý state Dự án và Lời mời tham gia dự án
// - Cách hoạt động : Nạp danh sách dự án, thao tác CRUD dự án và đồng bộ lời
//                    mời đang chờ phản hồi (INVITED) cho tài khoản Researcher
// - Lưu ý          : Tự động làm mới/xóa pendingInvitations theo auth.user
// --------------------------------------------------------------------------
export const useProjectFeature = (showToast, currentUser = null) => {
  const [projects, setProjects] = useState([]);
  const [pendingInvitations, setPendingInvitations] = useState([]);
  const [loadingInvitations, setLoadingInvitations] = useState(false);
  const invitationsLoadedRef = useRef(false);
  const knownInvitationIdsRef = useRef(new Set());

  // Tải danh sách lời mời tham gia dự án đang chờ phản hồi của người dùng hiện tại
  // Hỗ trợ silent = true cho polling nền & window focus để không làm nháy UI
  const fetchMyInvitations = useCallback(
    async ({ silent = false } = {}) => {
      if (!currentUser?.id || currentUser?.isAdmin) {
        setPendingInvitations([]);
        invitationsLoadedRef.current = false;
        knownInvitationIdsRef.current = new Set();
        return [];
      }

      if (!silent) {
        setLoadingInvitations(true);
      }
      try {
        const response = await fetch(`${API_BASE}/api/projects/invitations`, {
          method: "GET",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
        });
        if (!response.ok) return [];

        const data = await response.json();
        const list = Array.isArray(data.invitations) ? data.invitations : [];

        const nextIds = new Set(
          list.map((inv) => Number(inv.id || inv.project_id || 0)).filter(Boolean),
        );
        if (silent && invitationsLoadedRef.current && showToast) {
          const hasBrandNewInvite = list.some((inv) => {
            const invKey = Number(inv.id || inv.project_id || 0);
            return invKey > 0 && !knownInvitationIdsRef.current.has(invKey);
          });
          if (hasBrandNewInvite) {
            showToast("Bạn vừa nhận được lời mời tham gia dự án mới!", "info");
          }
        }
        invitationsLoadedRef.current = true;
        knownInvitationIdsRef.current = nextIds;

        setPendingInvitations((prev) => {
          const prevSig = prev
            .map((p) => `${p.id}:${p.project_id}:${p.status || ""}`)
            .join("|");
          const nextSig = list
            .map((p) => `${p.id}:${p.project_id}:${p.status || ""}`)
            .join("|");
          return prevSig === nextSig ? prev : list;
        });
        return list;
      } catch {
        return [];
      } finally {
        if (!silent) {
          setLoadingInvitations(false);
        }
      }
    },
    [currentUser?.id, currentUser?.isAdmin, showToast],
  );

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Đồng bộ lời mời tham gia dự án tự động không cần F5 (Polling + Focus)
  // - Cách hoạt động : Nạp ngay khi đăng nhập -> tự làm mới im lặng mỗi 15 giây (chỉ khi tab đang
  //                    mở visible) và ngay lúc người dùng quay lại tab (focus/visibilitychange).
  // - Lưu ý          : Kết hợp so sánh chữ ký chuỗi prevSig === nextSig ở trên để không re-render thừa
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!currentUser?.id || currentUser?.isAdmin) {
      setPendingInvitations([]);
      invitationsLoadedRef.current = false;
      knownInvitationIdsRef.current = new Set();
      return undefined;
    }

    fetchMyInvitations({ silent: false });

    const refreshQuietly = () => {
      if (document.visibilityState === "visible") {
        fetchMyInvitations({ silent: true });
      }
    };

    window.addEventListener("focus", refreshQuietly);
    document.addEventListener("visibilitychange", refreshQuietly);
    const pollTimer = setInterval(refreshQuietly, 15000);

    return () => {
      window.removeEventListener("focus", refreshQuietly);
      document.removeEventListener("visibilitychange", refreshQuietly);
      clearInterval(pollTimer);
    };
  }, [currentUser?.id, currentUser?.isAdmin, fetchMyInvitations]);

  const fetchProjects = async ({ page = 1, limit = PROJECTS_PER_PAGE } = {}) => {
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      const response = await fetch(`${API_BASE}/api/projects?${params.toString()}`, {
        method: "GET",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      });

      if (!response.ok) return [];

      const data = await response.json();
      const list = (data.projects || []).map((item) => toProject(item));

      setProjects(list);
      return list;
    } catch {
      return [];
    }
  };

  const addProject = async (data) => {
    const response = await fetch(`${API_BASE}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        name: data.name,
        description: data.description || "",
        category: data.category || DEFAULT_CATEGORY,
      }),
    });

    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.message || "Không thể tạo dự án nghiên cứu");
    }

    const newProject = toProject(result, {
      category: data.category || DEFAULT_CATEGORY,
      description: "Chưa có mô tả chi tiết cho dự án này.",
    });

    setProjects((current) => [newProject, ...current]);
    // Xóa cache danh sách cũ để trang danh sách tải lại từ trang 1 và lưu sẵn project mới
    clearProjectListSession();
    saveSelectedProject(newProject);
    window.dispatchEvent(new CustomEvent("openresearch:project-updated"));
    showToast(
      `Dự án "${newProject.name}" (${newProject.code}) đã được tạo thành công!`,
      "success",
    );
    return newProject;
  };

  const updateProject = async (id, data) => {
    const response = await fetch(`${API_BASE}/api/projects/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(data),
    });

    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.message || "Không thể cập nhật dự án nghiên cứu");
    }

    const updatedProject = toProject(result, { createdAt: "" });

    setProjects((current) =>
      current.map((project) =>
        project.id === id || project.code === id ? updatedProject : project,
      ),
    );
    syncProjectToSession(updatedProject);
    window.dispatchEvent(new CustomEvent("openresearch:project-updated"));
    showToast(
      `Dự án "${updatedProject.name}" đã được cập nhật thành công!`,
      "success",
    );
    return updatedProject;
  };

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Bổ nhiệm hoặc miễn nhiệm Đồng chủ nhiệm (OWNER / MEMBER) trong dự án
  // - Cách hoạt động : Chỉ Chủ nhiệm chính được gọi PATCH /api/projects/:id/members/:userId/role
  // - Lưu ý          : Trả về bản ghi ProjectMemberResponse mới nhất để modal cập nhật ngay
  // --------------------------------------------------------------------------
  const updateProjectMemberRole = async (projectId, targetUserId, role) => {
    const response = await fetch(
      `${API_BASE}/api/projects/${projectId}/members/${targetUserId}/role`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ role }),
      },
    );

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        result.message || "Không thể cập nhật vai trò thành viên dự án",
      );
    }

    showToast(
      result.message || "Đã cập nhật vai trò thành viên thành công!",
      "success",
    );
    return result.member;
  };

  // Chấp nhận lời mời tham gia dự án (INVITED -> ACTIVE)
  const acceptProjectInvitation = async (projectId) => {
    const response = await fetch(
      `${API_BASE}/api/projects/${projectId}/invitation/accept`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      },
    );
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        result.message || "Không thể chấp nhận lời mời tham gia dự án",
      );
    }

    // Gỡ lời mời đã phản hồi khỏi danh sách chờ và cập nhật danh sách dự án cục bộ
    setPendingInvitations((current) =>
      current.filter((item) => String(item.project_id) !== String(projectId)),
    );
    if (result.project) {
      const joinedProject = toProject(result.project);
      setProjects((current) => {
        const exists = current.some(
          (item) => String(item.id) === String(joinedProject.id),
        );
        if (exists) {
          return current.map((item) =>
            String(item.id) === String(joinedProject.id) ? joinedProject : item,
          );
        }
        return [joinedProject, ...current];
      });
    }

    clearProjectListSession();
    window.dispatchEvent(new CustomEvent("openresearch:project-updated"));
    showToast(result.message || "Đã tham gia dự án nghiên cứu!", "success");
    return result;
  };

  // Từ chối lời mời tham gia dự án (INVITED -> LEFT)
  const declineProjectInvitation = async (projectId) => {
    const response = await fetch(
      `${API_BASE}/api/projects/${projectId}/invitation/decline`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      },
    );
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        result.message || "Không thể từ chối lời mời tham gia dự án",
      );
    }

    setPendingInvitations((current) =>
      current.filter((item) => String(item.project_id) !== String(projectId)),
    );
    showToast(
      result.message || "Đã từ chối lời mời tham gia dự án",
      "info",
    );
    return result;
  };

  const getProjectById = (id) =>
    projects.find((project) => project.id === id || project.code === id);

  return {
    projects,
    setProjects,
    fetchProjects,
    addProject,
    updateProject,
    updateProjectMemberRole,
    getProjectById,
    pendingInvitations,
    loadingInvitations,
    fetchMyInvitations,
    acceptProjectInvitation,
    declineProjectInvitation,
  };
};
