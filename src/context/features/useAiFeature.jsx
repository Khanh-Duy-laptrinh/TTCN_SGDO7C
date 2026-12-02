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
    const effectiveMode = options.mode || aiMode || "AUTO";
    if (
      options.mode &&
      ["AUTO", "PROJECT_RAG", "CLAIM_CRITIQUE", "TASK_ADVISOR"].includes(
        options.mode,
      )
    ) {
      setAiMode(options.mode);
    }
    const targetSessionId = options.forceNewSession ? null : activeSessionId;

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
        doc_id: options.docId ? Number(options.docId) : null,
        mode: effectiveMode,
        message: cleanText,
      };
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
    aiSuggestions,
    setAiSuggestions,
    isAiThinking,
    aiError,
    setAiError,
  };
};
