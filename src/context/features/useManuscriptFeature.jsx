import { useCallback, useRef, useState } from "react";
import {
  API_BASE,
  clearProjectListSession,
  readCachedProject,
  syncProjectToSession,
} from "./useProjectFeature";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Ánh xạ danh sách trạng thái bản thảo đồng bộ chk_paper_status MySQL
// - Cách hoạt động : Cung cấp nhãn Tiếng Việt và tông màu chuẩn UI cho 5 trạng thái
// - Lưu ý          : DRAFT là Bản nháp khởi đầu; ARCHIVED là đã lưu trữ mềm
// --------------------------------------------------------------------------
export const PAPER_STATUS_OPTIONS = [
  { value: "DRAFT", label: "Bản nháp", badgeVariant: "neutral" },
  { value: "IN_PROGRESS", label: "Đang viết", badgeVariant: "processing" },
  { value: "REVIEW", label: "Chờ duyệt", badgeVariant: "warning" },
  { value: "COMPLETED", label: "Hoàn thành", badgeVariant: "success" },
  { value: "ARCHIVED", label: "Đã lưu trữ", badgeVariant: "neutral" },
];

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Quản lý state & API thật cho Mẫu bài báo (templates) và Bản thảo (paper)
// - Cách hoạt động : Thay thế hoàn toàn dữ liệu giả mockData bằng các endpoint thật
//                    /api/templates và /api/projects/:id/papers*, đồng thời cung cấp
//                    cầu nối (editorCitationBridge) để CitationModal chèn trực tiếp vào TipTap
// - Lưu ý          : Tự động đồng bộ manuscriptsCount trong sessionStorage khi tạo/lưu trữ
// --------------------------------------------------------------------------
export const useManuscriptFeature = (_user, projects, setProjects, showToast) => {
  const [templates, setTemplates] = useState([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);

  // Cầu nối dùng chung giữa ManuscriptEditorPage (TipTap) và CitationModal toàn cục
  const [editorBridgeState, setEditorBridgeState] = useState({
    projectId: "",
    projectName: "",
    paperId: "",
    citationStyle: "IEEE",
    projectReferences: [],
    citedDocIds: [],
  });
  const insertCitationCallbackRef = useRef(null);

  const registerEditorCitationBridge = useCallback((bridgeConfig, onInsertFn) => {
    setEditorBridgeState({
      projectId: bridgeConfig?.projectId || "",
      projectName: bridgeConfig?.projectName || "",
      paperId: bridgeConfig?.paperId || "",
      citationStyle: bridgeConfig?.citationStyle || "IEEE",
      projectReferences: Array.isArray(bridgeConfig?.projectReferences)
        ? bridgeConfig.projectReferences
        : [],
      citedDocIds: Array.isArray(bridgeConfig?.citedDocIds)
        ? bridgeConfig.citedDocIds
        : [],
    });
    insertCitationCallbackRef.current =
      typeof onInsertFn === "function" ? onInsertFn : null;
  }, []);

  const clearEditorCitationBridge = useCallback(() => {
    insertCitationCallbackRef.current = null;
    setEditorBridgeState({
      projectId: "",
      projectName: "",
      paperId: "",
      citationStyle: "IEEE",
      projectReferences: [],
      citedDocIds: [],
    });
  }, []);

  const insertCitationFromModal = useCallback(
    (paperItem) => {
      if (typeof insertCitationCallbackRef.current === "function") {
        insertCitationCallbackRef.current(paperItem);
      }
    },
    [],
  );

  // Điều chỉnh số lượng bản thảo trên sessionStorage & state ProjectListPage
  const adjustProjectManuscriptCount = useCallback(
    (projectId, delta) => {
      const targetId = String(projectId || "");
      if (!targetId || delta === 0) return;

      const cached = readCachedProject(targetId);
      if (cached) {
        syncProjectToSession({
          ...cached,
          manuscriptsCount: Math.max(0, (cached.manuscriptsCount || 0) + delta),
          updatedAt: new Date().toISOString().split("T")[0],
        });
      } else {
        clearProjectListSession();
      }

      if (typeof setProjects === "function") {
        setProjects((current) =>
          (current || []).map((project) =>
            String(project.id) === targetId || project.code === targetId
              ? {
                  ...project,
                  manuscriptsCount: Math.max(
                    0,
                    (project.manuscriptsCount || 0) + delta,
                  ),
                }
              : project,
          ),
        );
      }

      window.dispatchEvent(new CustomEvent("openresearch:project-updated"));
    },
    [setProjects],
  );

  const fetchTemplates = useCallback(
    async (force = false) => {
      if (!force && templates.length > 0) return templates;
      setLoadingTemplates(true);
      try {
        const res = await fetch(`${API_BASE}/api/templates`, {
          credentials: "include",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.message || "Không thể tải kho mẫu bài báo");
        }
        const list = Array.isArray(data.templates) ? data.templates : [];
        setTemplates(list);
        return list;
      } catch (err) {
        console.error("Lỗi khi tải templates:", err);
        return [];
      } finally {
        setLoadingTemplates(false);
      }
    },
    [templates],
  );

  const fetchProjectPapers = useCallback(
    async (projectId, includeArchived = false) => {
      if (!projectId) return [];
      const query = includeArchived ? "?include_archived=true" : "";
      const res = await fetch(`${API_BASE}/api/projects/${projectId}/papers${query}`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể tải danh sách bản thảo của dự án");
      }
      return Array.isArray(data.papers) ? data.papers : [];
    },
    [],
  );

  const createPaper = useCallback(
    async (projectId, payload) => {
      const res = await fetch(`${API_BASE}/api/projects/${projectId}/papers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể khởi tạo bản thảo mới");
      }

      adjustProjectManuscriptCount(projectId, 1);
      window.dispatchEvent(
        new CustomEvent("openresearch:paper-updated", {
          detail: { projectId: String(projectId), action: "created", paper: data.paper },
        }),
      );
      showToast(
        `Đã khởi tạo bản thảo "${data?.paper?.title || payload.title}" thành công!`,
        "success",
      );
      return data;
    },
    [adjustProjectManuscriptCount, showToast],
  );

  const updatePaperMeta = useCallback(
    async (projectId, paperId, payload, { deltaManuscriptCount = 0 } = {}) => {
      const res = await fetch(
        `${API_BASE}/api/projects/${projectId}/papers/${paperId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể cập nhật thông tin bản thảo");
      }
      if (deltaManuscriptCount !== 0) {
        adjustProjectManuscriptCount(projectId, deltaManuscriptCount);
      }
      window.dispatchEvent(
        new CustomEvent("openresearch:paper-updated", {
          detail: { projectId: String(projectId), action: "updated", paper: data },
        }),
      );
      return data;
    },
    [adjustProjectManuscriptCount],
  );

  const archivePaper = useCallback(
    async (projectId, paperId) => {
      const res = await fetch(
        `${API_BASE}/api/projects/${projectId}/papers/${paperId}`,
        {
          method: "DELETE",
          credentials: "include",
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể chuyển bản thảo vào kho lưu trữ");
      }
      adjustProjectManuscriptCount(projectId, -1);
      window.dispatchEvent(
        new CustomEvent("openresearch:paper-updated", {
          detail: { projectId: String(projectId), action: "archived", paperId },
        }),
      );
      showToast(data.message || "Đã chuyển bản thảo vào kho lưu trữ.", "info");
      return true;
    },
    [adjustProjectManuscriptCount, showToast],
  );

  return {
    templates,
    loadingTemplates,
    fetchTemplates,
    fetchProjectPapers,
    createPaper,
    updatePaperMeta,
    archivePaper,
    editorBridgeState,
    registerEditorCitationBridge,
    clearEditorCitationBridge,
    insertCitationFromModal,
  };
};
