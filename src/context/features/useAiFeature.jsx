import { useCallback, useEffect, useRef, useState } from "react";
import { API_BASE } from "./useProjectFeature";

const buildDefaultGreeting = (scopeLabel) => ({
  id: "greeting",
  sender: "ai",
  text: scopeLabel
    ? `Xin chào! Tôi đang hỗ trợ trong ngữ cảnh **${scopeLabel}**. Bạn có thể hỏi đáp theo tài liệu tham khảo của dự án, kiểm tra các nhiệm vụ sắp đến hạn, phản biện một nhận định khoa học hoặc đánh giá bản thảo.`
    : "Xin chào! Tôi là **Trợ lý Nghiên cứu AI OpenResearch**. Tôi có thể tóm tắt bài báo, kiểm tra các nhiệm vụ cá nhân sắp đến hạn trên toàn dự án, gợi ý tài liệu đọc cho từng đầu việc hoặc đánh giá lập luận khoa học.",
  timestamp: "Sẵn sàng",
  metadata: null,
});

// Chuyển đổi bản ghi ChatMessage từ Backend sang cấu trúc thống nhất hiển thị trong UI
const mapServerMessage = (msg) => ({
  id: String(msg.id),
  sender: msg.sender_type === "USER" ? "user" : "ai",
  text: msg.content || "",
  timestamp: msg.created_at || "",
  metadata: msg.metadata || null,
});

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hook quản lý Trợ lý Nghiên cứu AI, Lịch sử hội thoại & Đồng bộ Qdrant RAG
// - Cách hoạt động :
//   1. Tự động đồng bộ ngữ cảnh (global vs projectId) khi người dùng chuyển trang.
//   2. Tải/tạo/chọn/xóa các phiên chat thật lưu trong MySQL (chatsession + chat_message).
//   3. Gửi câu hỏi sang POST /api/ai/chat để Backend xử lý Qdrant RAG + RBAC + Gemini.
// - Lưu ý          : Chặn chạy cho tài khoản Admin; hiển thị thông báo rõ khi thiếu GEMINI_API_KEY
// --------------------------------------------------------------------------
export const useAiFeature = (showToast, currentUser = null) => {
  const [isAiOpen, setAiOpen] = useState(false);
  const [isAiMaximized, setAiMaximized] = useState(false);
  const [isAiThinking, setIsAiThinking] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiStatus, setAiStatus] = useState(null);

  const [aiContext, setAiContext] = useState("Không gian nghiên cứu OpenResearch");
  const [aiScope, setAiScope] = useState({
    projectId: null,
    projectCode: "",
    projectName: "",
    paperId: null,
  });
  const [aiMode, setAiMode] = useState("AUTO");
  const [aiSuggestions, setAiSuggestions] = useState([
    "Tôi đang có những nhiệm vụ nào gấp hoặc sắp đến hạn?",
    "Với công việc hiện tại tôi nên đọc tài liệu tham khảo nào?",
    "Đánh giá giúp tôi một nhận định khoa học",
  ]);

  const [aiSessions, setAiSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [aiMessages, setAiMessages] = useState([buildDefaultGreeting("")]);

  const activeScopeKeyRef = useRef("");
  const editorAiBridgeRef = useRef(null);

  // State cho Modal Sơ đồ Mindmap AI Tài liệu Tham khảo (3A)
  const [mindmapModalOpen, setMindmapModalOpen] = useState(false);
  const [mindmapLoading, setMindmapLoading] = useState(false);
  const [mindmapError, setMindmapError] = useState("");
  const [mindmapData, setMindmapData] = useState(null);
  const [mindmapProjectInfo, setMindmapProjectInfo] = useState(null);
  const mindmapReqSeqRef = useRef(0);

  // State cho Modal Phiếu Tóm tắt Học thuật & Xuất PDF Bài báo (4A)
  const [paperSummaryModalOpen, setPaperSummaryModalOpen] = useState(false);
  const [paperSummaryLoading, setPaperSummaryLoading] = useState(false);
  const [paperSummaryError, setPaperSummaryError] = useState("");
  const [paperSummaryData, setPaperSummaryData] = useState(null);
  const [paperSummaryTargetPaper, setPaperSummaryTargetPaper] = useState(null);
  const [paperSummaryProjectId, setPaperSummaryProjectId] = useState(null);
  const paperSummaryReqSeqRef = useRef(0);

  // Đặt lại cache/state modal AI nếu người dùng chuyển tài khoản
  useEffect(() => {
    setMindmapModalOpen(false);
    setMindmapLoading(false);
    setMindmapError("");
    setMindmapData(null);
    setMindmapProjectInfo(null);
    setPaperSummaryModalOpen(false);
    setPaperSummaryLoading(false);
    setPaperSummaryError("");
    setPaperSummaryData(null);
    setPaperSummaryTargetPaper(null);
    setPaperSummaryProjectId(null);
  }, [currentUser?.id]);

  const registerEditorAiBridge = useCallback((bridgeObj) => {
    editorAiBridgeRef.current = bridgeObj;
  }, []);

  const clearEditorAiBridge = useCallback(() => {
    editorAiBridgeRef.current = null;
  }, []);

  const reapplyEditorAiSuggestions = useCallback(
    (suggestions) => {
      if (!editorAiBridgeRef.current || !Array.isArray(suggestions) || suggestions.length === 0) {
        return { appliedCount: 0 };
      }
      return editorAiBridgeRef.current.applySuggestions?.(suggestions, null) || { appliedCount: 0 };
    },
    [],
  );

  // Kiểm tra trạng thái Qdrant Vector DB & Gemini API Key
  const fetchAiStatus = useCallback(async () => {
    if (!currentUser?.id || currentUser?.isAdmin) return null;
    try {
      const res = await fetch(`${API_BASE}/api/ai/status`, {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) return null;
      const data = await res.json();
      setAiStatus(data);
      return data;
    } catch {
      return null;
    }
  }, [currentUser?.id, currentUser?.isAdmin]);

  // Tải lịch sử tin nhắn của 1 phiên chat từ MySQL
  const selectAiSession = useCallback(
    async (sessionId) => {
      if (!sessionId) {
        setActiveSessionId(null);
        setAiMessages([buildDefaultGreeting(aiScope.projectName)]);
        setAiError("");
        return;
      }

      setLoadingMessages(true);
      setAiError("");
      setActiveSessionId(Number(sessionId));
      try {
        const res = await fetch(`${API_BASE}/api/ai/sessions/${sessionId}/messages`, {
          method: "GET",
          credentials: "include",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.message || "Không thể tải lịch sử trò chuyện");
        }
        const mapped = Array.isArray(data.messages)
          ? data.messages.map(mapServerMessage)
          : [];
        setAiMessages(
          mapped.length > 0 ? mapped : [buildDefaultGreeting(aiScope.projectName)],
        );
      } catch (err) {
        setAiError(err instanceof Error ? err.message : "Lỗi tải phiên chat");
      } finally {
        setLoadingMessages(false);
      }
    },
    [aiScope.projectName],
  );

  // Bắt đầu cuộc trò chuyện mới trong đúng ngữ cảnh hiện tại
  const startNewAiSession = useCallback(() => {
    setActiveSessionId(null);
    setAiError("");
    setAiMessages([buildDefaultGreeting(aiScope.projectName)]);
  }, [aiScope.projectName]);

  // Tải danh sách các phiên trò chuyện thuộc phạm vi hiện tại (Global hoặc ProjectID)
  const fetchAiSessions = useCallback(
    async (projectId = aiScope.projectId, { autoOpenLatest = false } = {}) => {
      if (!currentUser?.id || currentUser?.isAdmin) {
        setAiSessions([]);
        return [];
      }

      setLoadingSessions(true);
      try {
        const query =
          projectId && Number(projectId) > 0
            ? `project_id=${Number(projectId)}`
            : "scope=global";
        const res = await fetch(`${API_BASE}/api/ai/sessions?${query}`, {
          method: "GET",
          credentials: "include",
        });
        if (!res.ok) return [];
        const data = await res.json().catch(() => ({}));
        const list = Array.isArray(data.sessions) ? data.sessions : [];
        setAiSessions(list);

        if (autoOpenLatest && list.length > 0) {
          await selectAiSession(list[0].id);
        } else if (autoOpenLatest) {
          setActiveSessionId(null);
          setAiMessages([buildDefaultGreeting(aiScope.projectName)]);
        }
        return list;
      } catch {
        return [];
      } finally {
        setLoadingSessions(false);
      }
    },
    [
      currentUser?.id,
      currentUser?.isAdmin,
      aiScope.projectId,
      aiScope.projectName,
      selectAiSession,
    ],
  );

  const deleteAiSession = useCallback(
    async (sessionId) => {
      try {
        const res = await fetch(`${API_BASE}/api/ai/sessions/${sessionId}`, {
          method: "DELETE",
          credentials: "include",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.message || "Không thể xóa phiên trò chuyện");
        }
        setAiSessions((prev) => prev.filter((s) => Number(s.id) !== Number(sessionId)));
        if (Number(activeSessionId) === Number(sessionId)) {
          startNewAiSession();
        }
        if (showToast) {
          showToast("Đã xóa phiên trò chuyện AI.", "info");
        }
      } catch (err) {
        if (showToast) {
          showToast(
            err instanceof Error ? err.message : "Lỗi xóa phiên trò chuyện",
            "error",
          );
        }
      }
    },
    [activeSessionId, startNewAiSession, showToast],
  );

  // Tự động xóa state AI khi đăng xuất hoặc đổi tài khoản
  useEffect(() => {
    if (!currentUser?.id || currentUser?.isAdmin) {
      setAiSessions([]);
      setActiveSessionId(null);
      setAiMessages([buildDefaultGreeting("")]);
      setAiStatus(null);
      setAiError("");
      activeScopeKeyRef.current = "";
      return;
    }
    fetchAiStatus();
  }, [currentUser?.id, currentUser?.isAdmin, fetchAiStatus]);

  // Khi chuyển ngữ cảnh giữa Global và các Dự án khác nhau, nạp lại lịch sử phiên của đúng ngữ cảnh đó
  useEffect(() => {
    if (!currentUser?.id || currentUser?.isAdmin) return;
    if (!aiScope.projectId && aiMode === "PROJECT_RAG") {
      setAiMode("AUTO");
    }
    const nextKey = `${currentUser.id}:${aiScope.projectId || "global"}`;
    if (activeScopeKeyRef.current === nextKey) return;
    activeScopeKeyRef.current = nextKey;

    setAiError("");
    setActiveSessionId(null);
    setAiMessages([buildDefaultGreeting(aiScope.projectName)]);
    fetchAiSessions(aiScope.projectId, { autoOpenLatest: false });
  }, [
    currentUser?.id,
    currentUser?.isAdmin,
    aiScope.projectId,
    aiScope.projectName,
    aiMode,
    fetchAiSessions,
  ]);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Gửi câu hỏi hoặc tác vụ phân tích chuyên sâu tới POST /api/ai/chat
  // - Cách hoạt động : Hỗ trợ truyền (text) trực tiếp hoặc kèm options { mode, projectId,
  //                    paperId, docId, paperSnapshot, forceNewSession }
  // - Lưu ý          : Tự cập nhật lại danh sách sessions & nguồn trích dẫn RAG thật
  // --------------------------------------------------------------------------
  const sendAiMessage = async (messageText, options = {}) => {
    const cleanText = String(messageText || "").trim();
    if (!cleanText || isAiThinking) return null;

    const effectiveProjectId =
      options.projectId !== undefined ? options.projectId : aiScope.projectId;
    const effectivePaperId =
      options.paperId !== undefined ? options.paperId : aiScope.paperId;
    const effectiveVersionId =
      options.versionId !== undefined ? options.versionId : aiScope.versionId;
    const effectiveMode = options.mode || aiMode || "AUTO";
    if (
      options.mode &&
      [
        "AUTO",
        "PROJECT_RAG",
        "CLAIM_CRITIQUE",
        "MANUSCRIPT_REVIEW",
        "MANUSCRIPT_SUGGEST",
        "TASK_ADVISOR",
      ].includes(options.mode)
    ) {
      setAiMode(options.mode);
    }
    const targetSessionId = options.forceNewSession ? null : activeSessionId;

    // Thu thập đoạn văn đang bôi đen & toàn văn live trên trình soạn thảo (nếu đang mở bài viết đó)
    let editorSnap = null;
    if (
      effectivePaperId &&
      editorAiBridgeRef.current &&
      Number(editorAiBridgeRef.current.paperId) === Number(effectivePaperId) &&
      !["PAPER_SUMMARY", "TASK_ADVISOR"].includes(effectiveMode)
    ) {
      editorSnap = editorAiBridgeRef.current.getContextSnapshot?.({
        selectionOverride: options.selectionOverride || null,
      });
    }

    const optimisticId = `tmp-usr-${Date.now()}`;
    setAiError("");
    setAiMessages((current) => {
      const base =
        current.length === 1 && current[0].id === "greeting" ? [] : current;
      return [
        ...base,
        {
          id: optimisticId,
          sender: "user",
          text: cleanText,
          timestamp: "Đang gửi...",
          metadata: null,
        },
      ];
    });
    setIsAiThinking(true);

    try {
      const payload = {
        session_id: targetSessionId ? Number(targetSessionId) : null,
        project_id: effectiveProjectId ? Number(effectiveProjectId) : null,
        paper_id: effectivePaperId ? Number(effectivePaperId) : null,
        version_id: effectiveVersionId ? Number(effectiveVersionId) : null,
        doc_id: options.docId ? Number(options.docId) : null,
        mode: effectiveMode,
        message: cleanText,
      };
      if (options.selectedText || editorSnap?.selectedText) {
        payload.selected_text = options.selectedText || editorSnap.selectedText;
      }
      if (options.draftBody || editorSnap?.draftBody) {
        payload.draft_body = options.draftBody || editorSnap.draftBody;
      }
      if (options.paperSnapshot) {
        payload.paper_snapshot = options.paperSnapshot;
      }

      const res = await fetch(`${API_BASE}/api/ai/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.message || `Trợ lý AI không phản hồi (mã ${res.status})`,
        );
      }

      const sessionObj = data.session;
      const userMsg = mapServerMessage(data.user_message);
      const aiMsg = mapServerMessage(data.assistant_message);

      if (sessionObj?.id) {
        setActiveSessionId(Number(sessionObj.id));
        setAiSessions((prev) => {
          const rest = prev.filter((s) => Number(s.id) !== Number(sessionObj.id));
          return [sessionObj, ...rest];
        });
      }

      setAiMessages((current) => {
        const withoutTmp = current.filter((m) => m.id !== optimisticId);
        return [...withoutTmp, userMsg, aiMsg];
      });

      const suggestions = aiMsg?.metadata?.suggestions || [];
      if (
        suggestions.length > 0 &&
        effectivePaperId &&
        editorAiBridgeRef.current &&
        Number(editorAiBridgeRef.current.paperId) === Number(effectivePaperId)
      ) {
        editorAiBridgeRef.current.applySuggestions?.(
          suggestions,
          editorSnap?.selectionBounds || null,
        );
      }

      return data;
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : "Lỗi khi kết nối tới Trợ lý AI.";
      setAiError(errMsg);
      // Gỡ tin nhắn optimistic để người dùng có thể sửa lại hoặc thử lại khi khắc phục API key/Qdrant
      setAiMessages((current) => current.filter((m) => m.id !== optimisticId));
      return null;
    } finally {
      setIsAiThinking(false);
    }
  };

  // Đồng bộ tài liệu dự án sang Qdrant Vector DB
  const syncProjectRag = async (projectId, docId = null) => {
    if (!projectId) return null;
    const url = docId
      ? `${API_BASE}/api/projects/${projectId}/references/${docId}/sync-rag`
      : `${API_BASE}/api/projects/${projectId}/references/sync-rag`;

    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        data.message || "Không thể đồng bộ tài liệu vào Qdrant Vector DB",
      );
    }
    if (showToast) {
      showToast(data.message || "Đã đồng bộ kho tri thức AI!", "success");
    }
    await fetchAiStatus();
    return data;
  };

  // Helper dựng khóa cache sessionStorage an toàn theo người dùng hiện tại
  const getMindmapCacheKey = useCallback(
    (projectId) =>
      `openresearch_mindmap_v1_${currentUser?.id || 0}_${Number(projectId) || 0}`,
    [currentUser?.id],
  );

  // Tự động xóa cache Mindmap khi tài liệu dự án vừa thêm/gỡ/đổi phân quyền
  useEffect(() => {
    const handleRefChanged = (event) => {
      const pid = Number(event?.detail?.projectId || 0);
      try {
        if (pid > 0) {
          sessionStorage.removeItem(getMindmapCacheKey(pid));
        } else {
          const prefix = `openresearch_mindmap_v1_${currentUser?.id || 0}_`;
          Object.keys(sessionStorage).forEach((key) => {
            if (key.startsWith(prefix)) sessionStorage.removeItem(key);
          });
        }
      } catch {
        // Bỏ qua lỗi xóa storage
      }
    };
    window.addEventListener("openresearch:reference-updated", handleRefChanged);
    return () => {
      window.removeEventListener("openresearch:reference-updated", handleRefChanged);
    };
  }, [currentUser?.id, getMindmapCacheKey]);

  const getPaperBriefCacheKey = useCallback(
    (paper, projectId = null) => {
      const numericId = Number(paper?.researchDocumentId ?? paper?.id);
      const docPart =
        Number.isInteger(numericId) && numericId > 0
          ? `doc_${numericId}`
          : `ext_${encodeURIComponent(
              String(paper?.doi || paper?.openalexId || paper?.title || "unknown").slice(0, 80),
            )}`;
      return `openresearch_brief_v1_${currentUser?.id || 0}_${Number(projectId) || 0}_${docPart}`;
    },
    [currentUser?.id],
  );

  const getCachedPaperSummaryBrief = useCallback(
    (paper, projectId = null) => {
      if (!paper) return null;
      try {
        const raw = sessionStorage.getItem(getPaperBriefCacheKey(paper, projectId));
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    [getPaperBriefCacheKey],
  );

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Gọi AI phân cụm & sinh Sơ đồ Mindmap tài liệu tham khảo dự án (3A)
  // - Cách hoạt động : Lưu cache sessionStorage theo user+project; nếu force=true
  //                    gọi POST /api/projects/:id/references/mindmap để sinh mới
  // - Lưu ý          : Chống race condition qua mindmapReqSeqRef khi đóng/mở nhanh
  // --------------------------------------------------------------------------
  const openProjectMindmapModal = useCallback(
    async (projectObj, { force = false } = {}) => {
      const pid = Number(projectObj?.id ?? projectObj);
      if (!pid || Number.isNaN(pid)) return null;

      setMindmapProjectInfo({
        id: pid,
        code: projectObj?.code || "",
        name: projectObj?.name || "",
      });
      setMindmapModalOpen(true);
      setMindmapError("");

      const cacheKey = getMindmapCacheKey(pid);
      if (!force) {
        try {
          const cachedRaw = sessionStorage.getItem(cacheKey);
          if (cachedRaw) {
            const cachedData = JSON.parse(cachedRaw);
            if (cachedData && Array.isArray(cachedData.branches)) {
              setMindmapData(cachedData);
              setMindmapLoading(false);
              return cachedData;
            }
          }
        } catch {
          // Bỏ qua lỗi đọc sessionStorage
        }
      }

      const reqSeq = ++mindmapReqSeqRef.current;
      setMindmapLoading(true);
      if (force) {
        setMindmapData(null);
      }

      try {
        const res = await fetch(`${API_BASE}/api/projects/${pid}/references/mindmap`, {
          method: "POST",
          credentials: "include",
        });
        const data = await res.json().catch(() => ({}));
        if (reqSeq !== mindmapReqSeqRef.current) return null;
        if (!res.ok) {
          throw new Error(
            data.message || "Không thể phân tích AI để tạo Sơ đồ Mindmap tài liệu.",
          );
        }
        setMindmapData(data);
        try {
          sessionStorage.setItem(cacheKey, JSON.stringify(data));
        } catch {
          // Bỏ qua nếu vượt quota sessionStorage
        }
        return data;
      } catch (err) {
        if (reqSeq !== mindmapReqSeqRef.current) return null;
        setMindmapError(
          err instanceof Error
            ? err.message
            : "Lỗi khi kết nối dịch vụ AI tạo Mindmap.",
        );
        return null;
      } finally {
        if (reqSeq === mindmapReqSeqRef.current) {
          setMindmapLoading(false);
        }
      }
    },
    [getMindmapCacheKey],
  );

  const regenerateProjectMindmap = useCallback(() => {
    if (!mindmapProjectInfo?.id) return null;
    return openProjectMindmapModal(mindmapProjectInfo, { force: true });
  }, [mindmapProjectInfo, openProjectMindmapModal]);

  const closeProjectMindmapModal = useCallback(() => {
    mindmapReqSeqRef.current += 1;
    setMindmapModalOpen(false);
    setMindmapLoading(false);
  }, []);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Sinh Phiếu Tóm tắt Học thuật có cấu trúc (JSON -> Modal Xem trước -> PDF A4) (4A)
  // - Cách hoạt động : Gọi POST /api/ai/paper-summary-brief với doc_id hoặc paper_snapshot,
  //                    phát sự kiện "openresearch:paper-summary-generated" để đồng bộ lên PaperDetailPage
  // - Lưu ý          : Chống race condition qua paperSummaryReqSeqRef
  // --------------------------------------------------------------------------
  const openPaperSummaryPdfModal = useCallback(
    async (paper, { projectId = null, force = false } = {}) => {
      if (!paper) return null;
      const pid = Number(projectId) > 0 ? Number(projectId) : null;
      const numericDocId = Number(paper.researchDocumentId ?? paper.id);
      const validDocId =
        Number.isInteger(numericDocId) && numericDocId > 0 ? numericDocId : null;

      setPaperSummaryTargetPaper(paper);
      setPaperSummaryProjectId(pid);
      setPaperSummaryModalOpen(true);
      setPaperSummaryError("");

      const cacheKey = getPaperBriefCacheKey(paper, pid);
      if (!force) {
        try {
          const cachedRaw = sessionStorage.getItem(cacheKey);
          if (cachedRaw) {
            const cachedBrief = JSON.parse(cachedRaw);
            if (cachedBrief && cachedBrief.research_problem) {
              setPaperSummaryData(cachedBrief);
              setPaperSummaryLoading(false);
              window.dispatchEvent(
                new CustomEvent("openresearch:paper-summary-generated", {
                  detail: { docId: validDocId, brief: cachedBrief },
                }),
              );
              return cachedBrief;
            }
          }
        } catch {
          // Bỏ qua lỗi đọc sessionStorage
        }
      }

      const authorsText = Array.isArray(paper.authors)
        ? paper.authors
            .map((a) => (typeof a === "string" ? a : a?.name || ""))
            .filter(Boolean)
            .join(", ")
        : String(paper.authors_text || paper.authorsText || paper.authors || "");

      const payload = {
        ...(pid ? { project_id: pid } : {}),
        ...(validDocId ? { doc_id: validDocId } : {}),
        ...(!validDocId
          ? {
              paper_snapshot: {
                id: 0,
                title: String(paper.title || "").trim(),
                authors_text: authorsText,
                publication_year: Number(paper.year || paper.publication_year || 0) || 0,
                venue: String(paper.venue || "").trim(),
                doi: String(paper.doi || "").trim(),
                abstract: String(paper.abstract || "").trim(),
              },
            }
          : {}),
      };

      const reqSeq = ++paperSummaryReqSeqRef.current;
      setPaperSummaryLoading(true);
      if (force) {
        setPaperSummaryData(null);
      }

      try {
        const res = await fetch(`${API_BASE}/api/ai/paper-summary-brief`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (reqSeq !== paperSummaryReqSeqRef.current) return null;
        if (!res.ok) {
          throw new Error(
            data.message || "Không thể tạo Phiếu tóm tắt học thuật cho bài báo này.",
          );
        }
        setPaperSummaryData(data);
        try {
          sessionStorage.setItem(cacheKey, JSON.stringify(data));
        } catch {
          // Bỏ qua nếu vượt quota sessionStorage
        }
        window.dispatchEvent(
          new CustomEvent("openresearch:paper-summary-generated", {
            detail: { docId: validDocId || data.research_document_id || null, brief: data },
          }),
        );
        return data;
      } catch (err) {
        if (reqSeq !== paperSummaryReqSeqRef.current) return null;
        setPaperSummaryError(
          err instanceof Error
            ? err.message
            : "Lỗi khi kết nối dịch vụ AI tóm tắt bài báo.",
        );
        return null;
      } finally {
        if (reqSeq === paperSummaryReqSeqRef.current) {
          setPaperSummaryLoading(false);
        }
      }
    },
    [getPaperBriefCacheKey],
  );

  const regeneratePaperSummaryBrief = useCallback(() => {
    if (!paperSummaryTargetPaper) return null;
    return openPaperSummaryPdfModal(paperSummaryTargetPaper, {
      projectId: paperSummaryProjectId,
      force: true,
    });
  }, [paperSummaryTargetPaper, paperSummaryProjectId, openPaperSummaryPdfModal]);

  const closePaperSummaryPdfModal = useCallback(() => {
    paperSummaryReqSeqRef.current += 1;
    setPaperSummaryModalOpen(false);
    setPaperSummaryLoading(false);
  }, []);

  return {
    isAiOpen,
    setAiOpen,
    isAiMaximized,
    setAiMaximized,
    aiMessages,
    aiContext,
    setAiContext,
    aiScope,
    setAiScope,
    aiMode,
    setAiMode,
    aiStatus,
    fetchAiStatus,
    aiSessions,
    activeSessionId,
    loadingSessions,
    loadingMessages,
    fetchAiSessions,
    selectAiSession,
    startNewAiSession,
    deleteAiSession,
    sendAiMessage,
    syncProjectRag,
    registerEditorAiBridge,
    clearEditorAiBridge,
    reapplyEditorAiSuggestions,
    aiSuggestions,
    setAiSuggestions,
    isAiThinking,
    aiError,
    setAiError,
    // 3A Mindmap
    mindmapModalOpen,
    mindmapLoading,
    mindmapError,
    mindmapData,
    mindmapProjectInfo,
    openProjectMindmapModal,
    regenerateProjectMindmap,
    closeProjectMindmapModal,
    // 4A Paper Summary Brief PDF
    paperSummaryModalOpen,
    paperSummaryLoading,
    paperSummaryError,
    paperSummaryData,
    paperSummaryTargetPaper,
    openPaperSummaryPdfModal,
    regeneratePaperSummaryBrief,
    closePaperSummaryPdfModal,
    getCachedPaperSummaryBrief,
  };
};
