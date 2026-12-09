import { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../../context/AppContext";
import "./AIResearchAssistant.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bộ render Markdown nhẹ an toàn (không dùng dangerouslySetInnerHTML)
// - Cách hoạt động : Tách dòng thành đoạn văn, tiêu đề (###), danh sách (- / 1.) và
//                    xử lý inline bold (**...**) + code (`...`) bằng JSX thuần
// - Lưu ý          : Chống XSS tuyệt đối trước nội dung phản hồi từ LLM bên ngoài
// --------------------------------------------------------------------------
const renderInlineTokens = (line, keyPrefix) => {
  const parts = String(line || "").split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={`${keyPrefix}-b-${idx}`}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={`${keyPrefix}-i-${idx}`}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={`${keyPrefix}-c-${idx}`} className="ai-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={`${keyPrefix}-t-${idx}`}>{part}</span>;
  });
};

const renderSafeMarkdown = (rawText) => {
  const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      blocks.push(<div key={`sp-${idx}`} className="ai-md-spacer" />);
      return;
    }
    if (trimmed.startsWith("> ")) {
      blocks.push(
        <blockquote key={`bq-${idx}`} className="ai-md-quote">
          {renderInlineTokens(trimmed.slice(2), `bq-${idx}`)}
        </blockquote>,
      );
      return;
    }
    if (trimmed.startsWith("### ")) {
      blocks.push(
        <h5 key={`h3-${idx}`} className="ai-md-h3">
          {renderInlineTokens(trimmed.slice(4), `h3-${idx}`)}
        </h5>,
      );
      return;
    }
    if (trimmed.startsWith("## ")) {
      blocks.push(
        <h4 key={`h2-${idx}`} className="ai-md-h2">
          {renderInlineTokens(trimmed.slice(3), `h2-${idx}`)}
        </h4>,
      );
      return;
    }
    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      blocks.push(
        <div key={`ul-${idx}`} className="ai-md-list-item">
          <span className="ai-md-bullet">•</span>
          <span>{renderInlineTokens(trimmed.slice(2), `ul-${idx}`)}</span>
        </div>,
      );
      return;
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      const m = trimmed.match(/^(\d+\.)\s+(.*)$/);
      blocks.push(
        <div key={`ol-${idx}`} className="ai-md-list-item">
          <span className="ai-md-num">{m[1]}</span>
          <span>{renderInlineTokens(m[2], `ol-${idx}`)}</span>
        </div>,
      );
      return;
    }
    blocks.push(
      <p key={`p-${idx}`} className="ai-md-p">
        {renderInlineTokens(trimmed, `p-${idx}`)}
      </p>,
    );
  });

  return blocks;
};

const AIResearchAssistant = () => {
  const navigate = useNavigate();
  const {
    isAiOpen,
    setAiOpen,
    isAiMaximized,
    setAiMaximized,
    aiMessages,
    aiContext,
    aiScope,
    aiMode,
    setAiMode,
    aiStatus,
    fetchAiStatus,
    aiSessions,
    activeSessionId,
    loadingSessions,
    loadingMessages,
    selectAiSession,
    startNewAiSession,
    deleteAiSession,
    sendAiMessage,
    aiSuggestions,
    isAiThinking,
    aiError,
    setAiError,
  } = useApp();

  const [inputVal, setInputVal] = useState("");
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    if (!isAiOpen || isAiThinking) {
      setHistoryDrawerOpen(false);
    }
  }, [isAiOpen, isAiThinking]);

  useEffect(() => {
    if (isAiOpen) {
      fetchAiStatus?.();
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [aiMessages, isAiOpen, isAiThinking, fetchAiStatus]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!inputVal.trim() || isAiThinking) return;
    const text = inputVal.trim();
    setInputVal("");
    sendAiMessage(text);
  };

  const handleSuggestionClick = (suggestion) => {
    if (isAiThinking) return;
    sendAiMessage(suggestion);
  };

  const modeOptions = [
    { value: "AUTO", label: "Tự động" },
    ...(aiScope?.projectId
      ? [{ value: "PROJECT_RAG", label: "Kho tài liệu" }]
      : []),
    { value: "CLAIM_CRITIQUE", label: "Phản biện nhận định" },
    { value: "TASK_ADVISOR", label: "Deadline & Việc" },
  ];

  const isOnlyGreeting =
    aiMessages.length === 1 && aiMessages[0]?.id === "greeting";

  return (
    <div className="ai-assistant">
      {isAiOpen && (
        <div
          role="dialog"
          aria-label="Hộp thoại Trợ lý Nghiên cứu AI"
          className={`ai-dialog ${
            isAiMaximized ? "ai-dialog-maximized" : "ai-dialog-normal"
          }`}
        >
          {/* Header Navy #191735 */}
          <div className="ai-header">
            <div className="ai-header-copy">
              <div className="ai-header-icon">
                <span className="material-symbols-outlined">smart_toy</span>
              </div>
              <div>
                <div className="ai-header-title">
                  Trợ lý Nghiên cứu AI
                  <span
                    className={`ai-online ${
                      aiStatus && !aiStatus.gemini_configured ? "offline" : ""
                    }`}
                    title={aiStatus?.message || "Sẵn sàng"}
                  />
                </div>
                <div className="ai-header-subtitle">
                  {aiStatus?.qdrant_ready
                    ? `Qdrant RAG (${aiStatus.qdrant_points} vector)`
                    : "Gemini API + MySQL RBAC"}
                </div>
              </div>
            </div>

            <div className="ai-header-actions">
              <button
                type="button"
                onClick={() => setHistoryDrawerOpen((prev) => !prev)}
                className={`ai-header-button ${historyDrawerOpen ? "active" : ""}`}
                title="Lịch sử phiên trò chuyện"
                aria-label="Lịch sử phiên trò chuyện"
              >
                <span className="material-symbols-outlined">history</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  startNewAiSession();
                  setHistoryDrawerOpen(false);
                }}
                className="ai-header-button"
                title="Cuộc trò chuyện mới"
                aria-label="Cuộc trò chuyện mới"
              >
                <span className="material-symbols-outlined">add_comment</span>
              </button>
              <button
                type="button"
                onClick={() => setAiMaximized((prev) => !prev)}
                className="ai-header-button"
                title={isAiMaximized ? "Thu nhỏ" : "Mở rộng"}
                aria-label={isAiMaximized ? "Thu nhỏ" : "Mở rộng"}
              >
                <span className="material-symbols-outlined">
                  {isAiMaximized ? "close_fullscreen" : "open_in_full"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setAiOpen(false)}
                className="ai-header-button"
                title="Đóng hộp thoại"
                aria-label="Đóng hộp thoại"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
          </div>

          {/* Context Banner + Mode Switcher */}
          <div className="ai-context">
            <span className="material-symbols-outlined ai-context-icon">
              menu_book
            </span>
            <div className="ai-context-copy">
              <span className="ai-context-label">Ngữ cảnh: </span>
              <span className="ai-context-value" title={aiContext}>
                {aiContext}
              </span>
            </div>
            {aiStatus && (
              <span
                className={`ai-rag-pill ${aiStatus.qdrant_ready ? "ready" : "warn"}`}
                title={aiStatus.message}
              >
                {aiStatus.qdrant_ready ? "Qdrant RAG" : "Chưa bật Qdrant"}
              </span>
            )}
          </div>

          <div className="ai-mode-bar">
            {modeOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setAiMode(opt.value)}
                className={`ai-mode-pill ${aiMode === opt.value ? "active" : ""}`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Drawer Lịch sử Phiên Trò chuyện (chatsession) */}
          {historyDrawerOpen && (
            <div className="ai-history-drawer">
              <div className="ai-history-header">
                <span>
                  Lịch sử hội thoại{" "}
                  {aiScope?.projectCode ? `(${aiScope.projectCode})` : "(Trang chính)"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    startNewAiSession();
                    setHistoryDrawerOpen(false);
                  }}
                  className="ai-history-new-btn"
                >
                  + Phiên mới
                </button>
              </div>

              {loadingSessions ? (
                <div className="ai-history-empty">Đang tải danh sách phiên...</div>
              ) : aiSessions.length === 0 ? (
                <div className="ai-history-empty">
                  Chưa có phiên trò chuyện nào trong ngữ cảnh này.
                </div>
              ) : (
                <div className="ai-history-list">
                  {aiSessions.map((ses) => {
                    const isActive = Number(activeSessionId) === Number(ses.id);
                    return (
                      <div
                        key={ses.id}
                        className={`ai-history-item ${isActive ? "active" : ""}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            selectAiSession(ses.id);
                            setHistoryDrawerOpen(false);
                          }}
                          className="ai-history-item-btn"
                        >
                          <div className="ai-history-item-title">{ses.title}</div>
                          <div className="ai-history-item-meta">
                            {ses.message_count || 0} tin nhắn • {ses.updated_at}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteAiSession(ses.id)}
                          className="ai-history-del-btn"
                          title="Xóa phiên này"
                          aria-label="Xóa phiên này"
                        >
                          <span className="material-symbols-outlined">delete</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Chat Messages Stream */}
          <div className="ai-messages">
            {loadingMessages ? (
              <div className="ai-thinking">
                <span className="material-symbols-outlined ai-thinking-icon">
                  progress_activity
                </span>
                <span>Đang khôi phục lịch sử trò chuyện...</span>
              </div>
            ) : (
              aiMessages.map((msg) => {
                const sources = msg.metadata?.sources || [];
                return (
                  <div
                    key={msg.id}
                    className={`ai-message-row ${
                      msg.sender === "user" ? "ai-message-user" : "ai-message-ai"
                    }`}
                  >
                    {msg.sender === "ai" && (
                      <div className="ai-message-icon">
                        <span className="material-symbols-outlined">
                          auto_awesome
                        </span>
                      </div>
                    )}
                    <div
                      className={`ai-message-bubble ${
                        msg.sender === "user"
                          ? "ai-message-bubble-user"
                          : "ai-message-bubble-ai"
                      }`}
                    >
                      {msg.sender === "ai" ? (
                        <div className="ai-md-body">
                          {renderSafeMarkdown(msg.text)}
                        </div>
                      ) : (
                        <p>{msg.text}</p>
                      )}

                      {msg.sender === "ai" && sources.length > 0 && (
                        <div className="ai-sources-box">
                          <div className="ai-sources-title">
                            Nguồn tham chiếu ({sources.length}):
                          </div>
                          <div className="ai-sources-list">
                            {sources.map((src, idx) => (
                              <button
                                key={`${msg.id}-src-${src.research_document_id || idx}`}
                                type="button"
                                disabled={!src.research_document_id}
                                onClick={() => {
                                  if (src.research_document_id) {
                                    navigate(`/papers/${src.research_document_id}`);
                                  }
                                }}
                                className="ai-source-chip"
                                title={
                                  src.research_document_id
                                    ? "Nhấn để xem chi tiết tài liệu"
                                    : "Bài báo tham khảo từ OpenAlex"
                                }
                              >
                                <span className="ai-source-id">
                                  {src.research_document_id
                                    ? `TL#${src.research_document_id}`
                                    : "OpenAlex"}
                                </span>
                                <span className="ai-source-name">
                                  {src.title}
                                  {src.publication_year ? ` (${src.publication_year})` : ""}
                                </span>
                                {src.score > 0 && src.score < 1 && (
                                  <span className="ai-source-score">
                                    {Math.round(src.score * 100)}%
                                  </span>
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {isAiThinking && (
              <div className="ai-thinking">
                <span className="material-symbols-outlined ai-thinking-icon">
                  progress_activity
                </span>
                <span>Trợ lý đang truy xuất RAG và phân tích ngữ cảnh...</span>
              </div>
            )}

            {aiError && (
              <div className="ai-error-banner">
                <span className="material-symbols-outlined">error</span>
                <span>{aiError}</span>
                <button
                  type="button"
                  onClick={() => setAiError("")}
                  className="ai-error-close"
                >
                  ×
                </button>
              </div>
            )}

            {isOnlyGreeting && aiSuggestions && aiSuggestions.length > 0 && (
              <div className="ai-suggestions">
                <div className="ai-suggestions-title">Gợi ý câu hỏi nhanh:</div>
                <div className="ai-suggestions-list">
                  {aiSuggestions.map((sug, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSuggestionClick(sug)}
                      className="ai-suggestion"
                    >
                      <span className="material-symbols-outlined ai-suggestion-icon">
                        help_outline
                      </span>
                      <span className="ai-suggestion-text">{sug}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Chat Input Section */}
          <form onSubmit={handleSubmit} className="ai-form">
            <div className="ai-input-wrap">
              <input
                type="text"
                value={inputVal}
                disabled={isAiThinking}
                onChange={(e) => setInputVal(e.target.value)}
                placeholder="Hỏi về tài liệu dự án, đánh giá nhận định, hoặc deadline..."
                aria-label="Nhập tin nhắn cho trợ lý AI"
                className="ai-input"
              />
              <button
                type="submit"
                disabled={isAiThinking || !inputVal.trim()}
                className="ai-send"
                title="Gửi câu hỏi"
                aria-label="Gửi câu hỏi"
              >
                <span className="material-symbols-outlined ai-send-icon">
                  send
                </span>
              </button>
            </div>
            <div className="ai-form-note">
              Hỗ trợ RAG Qdrant • Phân quyền an toàn theo dự án &amp; nhiệm vụ cá nhân
            </div>
          </form>
        </div>
      )}

      {/* Floating Action Trigger Button */}
      <button
        type="button"
        onClick={() => setAiOpen((prev) => !prev)}
        className="ai-trigger"
        title="Trợ lý Nghiên cứu AI"
        aria-label="Bật/Tắt Trợ lý Nghiên cứu AI"
      >
        <span className="material-symbols-outlined ai-trigger-icon">
          smart_toy
        </span>
        <span className="ai-trigger-status" />
      </button>
    </div>
  );
};

export { AIResearchAssistant };
