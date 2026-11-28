import { useState, useRef, useEffect } from "react";
import { useApp } from "../../context/AppContext";
import "./AIResearchAssistant.css";
const AIResearchAssistant = () => {
  const {
    isAiOpen,
    setAiOpen,
    isAiMaximized,
    setAiMaximized,
    aiMessages,
    aiContext,
    sendAiMessage,
    aiSuggestions,
    isAiThinking
  } = useApp();
  const [inputVal, setInputVal] = useState("");
  const messagesEndRef = useRef(null);
  useEffect(() => {
    if (isAiOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [aiMessages, isAiOpen, isAiThinking]);
  const handleSubmit = (e) => {
    e.preventDefault();
    if (!inputVal.trim()) return;
    const text = inputVal.trim();
    setInputVal("");
    sendAiMessage(text);
  };
  const handleSuggestionClick = (suggestion) => {
    sendAiMessage(suggestion);
  };
  return <div className="ai-assistant">
      {
    /* AI Chat Dialog */
  }
      {isAiOpen && <div
    role="dialog"
    aria-label="Hộp thoại Trợ lý Nghiên cứu AI"
    className={`ai-dialog ${isAiMaximized ? "ai-dialog-maximized" : "ai-dialog-normal"}`}
  >
          {
    /* Header Navy #191735 */
  }
          <div className="ai-header">
            <div className="ai-header-copy">
              <div className="ai-header-icon">
                <span className="material-symbols-outlined">smart_toy</span>
              </div>
              <div>
                <div className="ai-header-title">
                  Trợ lý Nghiên cứu AI
                  <span className="ai-online" title="Đang trực tuyến" />
                </div>
                <div className="ai-header-subtitle">
                  Sẵn sàng phân tích tài liệu &amp; tác vụ
                </div>
              </div>
            </div>
            <div className="ai-header-actions">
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

          {
    /* Context Banner */
  }
          <div className="ai-context">
            <span className="material-symbols-outlined ai-context-icon">menu_book</span>
            <div className="ai-context-copy">
              <span className="ai-context-label">Ngữ cảnh: </span>
              <span className="ai-context-value">{aiContext}</span>
            </div>
          </div>

          {
    /* Chat Messages Stream */
  }
          <div className="ai-messages">
            {aiMessages.map((msg) => <div
    key={msg.id}
    className={`ai-message-row ${msg.sender === "user" ? "ai-message-user" : "ai-message-ai"}`}
  >
                {msg.sender === "ai" && <div className="ai-message-icon">
                    <span className="material-symbols-outlined">auto_awesome</span>
                  </div>}
                <div
    className={`ai-message-bubble ${msg.sender === "user" ? "ai-message-bubble-user" : "ai-message-bubble-ai"}`}
  >
                  <p>{msg.text}</p>
                </div>
              </div>)}

            {isAiThinking && <div className="ai-thinking">
                <span className="material-symbols-outlined ai-thinking-icon">
                  progress_activity
                </span>
                <span>Trợ lý đang suy nghĩ và tổng hợp dữ liệu...</span>
              </div>}

            {
    /* Suggestions Pills */
  }
            {aiSuggestions && aiSuggestions.length > 0 && <div className="ai-suggestions">
                <div className="ai-suggestions-title">
                  Gợi ý câu hỏi nhanh:
                </div>
                <div className="ai-suggestions-list">
                  {aiSuggestions.map((sug, idx) => <button
    key={idx}
    type="button"
    onClick={() => handleSuggestionClick(sug)}
    className="ai-suggestion"
  >
                      <span className="material-symbols-outlined ai-suggestion-icon">help_outline</span>
                      <span className="ai-suggestion-text">{sug}</span>
                    </button>)}
                </div>
              </div>}
            <div ref={messagesEndRef} />
          </div>

          {
    /* Chat Input Section */
  }
          <form onSubmit={handleSubmit} className="ai-form">
            <div className="ai-input-wrap">
              <input
    type="text"
    value={inputVal}
    onChange={(e) => setInputVal(e.target.value)}
    placeholder="Đặt câu hỏi về bài báo, trích dẫn, hoặc tác vụ..."
    aria-label="Nhập tin nhắn cho trợ lý AI"
    className="ai-input"
  />
              <button
    type="submit"
    className="ai-send"
    title="Gửi câu hỏi"
    aria-label="Gửi câu hỏi"
  >
                <span className="material-symbols-outlined ai-send-icon">send</span>
              </button>
            </div>
            <div className="ai-form-note">
              Hỗ trợ đối thoại học thuật &amp; tổng quan tài liệu
            </div>
          </form>
        </div>}

      {
    /* Floating Action Trigger Button */
  }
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
    </div>;
};
export {
  AIResearchAssistant
};
