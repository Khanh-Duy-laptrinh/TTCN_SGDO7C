import { useState, useEffect } from "react";
import { useApp } from "../context/AppContext";
import "../styles/pages/ManuscriptEditorPage.css";
const ManuscriptEditorPage = () => {
  const {
    currentManuscript,
    papers,
    setCitationModalOpen,
    showToast,
    setAiOpen,
    setAiContext,
    setAiSuggestions,
    sendAiMessage
  } = useApp();
  const [outlineOpen, setOutlineOpen] = useState(true);
  const [referencesOpen, setReferencesOpen] = useState(true);
  const [citationFormat, setCitationFormat] = useState("IEEE");
  const [activeSection, setActiveSection] = useState("1. Giới thiệu");
  const [referenceFilter, setReferenceFilter] = useState("all");
  const [refSearchTerm, setRefSearchTerm] = useState("");
  const [autoSaveState, setAutoSaveState] = useState("saved");
  useEffect(() => {
    setAiContext(`Bản thảo: ${currentManuscript.title}`);
    setAiSuggestions([
      "Gợi ý vị trí chèn trích dẫn phù hợp",
      "Kiểm tra tính mạch lạc của đoạn văn bản",
      "Viết lại phần Giới thiệu theo văn phong học thuật trang trọng"
    ]);
  }, [currentManuscript, setAiContext, setAiSuggestions]);
  const handleFormatChange = (newFormat) => {
    setCitationFormat(newFormat);
    setAutoSaveState("saving");
    setTimeout(() => {
      setAutoSaveState("saved");
      showToast(`Đã chuyển đổi toàn bộ trích dẫn sang chuẩn ${newFormat}`, "info");
    }, 400);
  };
  const handleExport = (formatType) => {
    showToast(`Đang kết xuất tệp ${formatType} cho bản thảo "${currentManuscript.title}"...`, "info");
  };
  const handleAiRewrite = () => {
    setAiOpen(true);
    sendAiMessage("Hãy gợi ý cải thiện văn phong cho đoạn văn bản phần 1. Giới thiệu");
  };
  const handleAiSuggestCitation = () => {
    setAiOpen(true);
    sendAiMessage("Gợi ý tài liệu tham khảo phù hợp để củng cố luận điểm trong phần Giới thiệu");
  };
  const projectReferences = papers.filter((p) => {
    const isCited = currentManuscript.citedPaperIds.includes(p.id);
    if (referenceFilter === "cited" && !isCited) return false;
    if (refSearchTerm.trim()) {
      const term = refSearchTerm.toLowerCase();
      return p.title.toLowerCase().includes(term) || p.authors.some((a) => a.name.toLowerCase().includes(term));
    }
    return true;
  });
  return <div className="editor-page">
      {
    /* 1. DOCUMENT TOP BAR */
  }
      <section className="editor-topbar">
        <div className="editor-topbar-left">
          <div className="editor-project-chip">
            <span className="material-symbols-outlined" style={{ fontSize: "16px", color: "#94a3b8" }}>folder</span>
            <span className="editor-project-name">
              Dự án: {currentManuscript.projectName}
            </span>
          </div>
          <span className="editor-divider">/</span>
          <div className="editor-title-group">
            <span className="editor-paper-tag">
              PAPER
            </span>
            <h1
    className="editor-title"
    title={currentManuscript.title}
  >
              {currentManuscript.title}
            </h1>
          </div>
          <div className="editor-version-pill">
            <span className="material-symbols-outlined" style={{ fontSize: "12px" }}>history_toggle_off</span>
            <span>
              Phiên bản: <strong style={{ fontWeight: 600 }}>{currentManuscript.version}</strong>
            </span>
          </div>
          <div className="editor-save-indicator">
            <span
    className={`material-symbols-outlined ${autoSaveState === "saving" ? "editor-save-spin" : ""}`}
    style={{
      fontSize: "12px",
      color: autoSaveState === "saving" ? "#5138D6" : "#10b981"
    }}
  >
              {autoSaveState === "saving" ? "sync" : "check_circle"}
            </span>
            <span>{autoSaveState === "saving" ? "Đang lưu..." : "Đã lưu tự động"}</span>
          </div>
        </div>

        {
    /* Right Controls */
  }
        <div className="editor-topbar-right">
          {
    /* Format APA / IEEE Toggle */
  }
          <div className="editor-format-toggle">
            <span className="editor-format-label">Kiểu:</span>
            <button
    type="button"
    onClick={() => handleFormatChange("APA")}
    className={`editor-format-btn ${citationFormat === "APA" ? "active" : ""}`}
  >
              APA
            </button>
            <button
    type="button"
    onClick={() => handleFormatChange("IEEE")}
    className={`editor-format-btn ${citationFormat === "IEEE" ? "active" : ""}`}
  >
              IEEE
            </button>
          </div>

          {
    /* Outline & References Toggles */
  }
          <div className="editor-sidebar-toggles">
            <button
    type="button"
    onClick={() => setOutlineOpen((prev) => !prev)}
    className={`editor-sidebar-toggle-btn ${outlineOpen ? "active" : ""}`}
    title="Bật/Tắt Cấu trúc bản thảo"
    aria-label="Bật/Tắt Cấu trúc bản thảo"
  >
              <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>view_sidebar</span>
            </button>
            <span className="editor-toggle-sep" />
            <button
    type="button"
    onClick={() => setReferencesOpen((prev) => !prev)}
    className={`editor-sidebar-toggle-btn ${referencesOpen ? "active" : ""}`}
    title="Bật/Tắt Tài liệu tham khảo"
    aria-label="Bật/Tắt Tài liệu tham khảo"
  >
              <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>chrome_reader_mode</span>
            </button>
          </div>

          {
    /* Export Dropdown Group */
  }
          <div className="editor-export-group">
            <button
    type="button"
    onClick={() => handleExport("Word")}
    className="editor-export-btn"
  >
              <span className="material-symbols-outlined" style={{ fontSize: "16px", color: "#64748b" }}>download</span>
              <span>Xuất</span>
            </button>
            <span className="editor-export-sep" />
            <button
    type="button"
    onClick={() => handleExport("Word")}
    className="editor-export-sub-btn"
  >
              Word
            </button>
            <span className="editor-export-sep" />
            <button
    type="button"
    onClick={() => handleExport("PDF")}
    className="editor-export-sub-btn"
  >
              PDF
            </button>
          </div>
        </div>
      </section>

      {
    /* 2. THREE-COLUMN ACADEMIC WORKSPACE */
  }
      <div className="editor-workspace">
        {
    /* ========================================== */
  }
        {
    /* COLUMN A: OUTLINE & METADATA (~260px)     */
  }
        {
    /* ========================================== */
  }
        <aside
    className={`editor-outline-aside ${outlineOpen ? "open" : "collapsed"}`}
    aria-label="Cấu trúc bản thảo"
  >
          {outlineOpen ? <div className="editor-outline-open">
              <div className="editor-outline-header">
                <div className="editor-outline-header-title">
                  <span className="material-symbols-outlined" style={{ color: "#64748b", fontSize: "18px" }}>view_sidebar</span>
                  <span style={{ fontSize: "12px", fontWeight: 700, color: "#1e293b", letterSpacing: "-0.025em", textTransform: "uppercase" }}>
                    Cấu trúc bản thảo
                  </span>
                </div>
                <button
    type="button"
    onClick={() => setOutlineOpen(false)}
    className="editor-sidebar-close-btn"
    title="Thu gọn"
    aria-label="Thu gọn Cấu trúc bản thảo"
  >
                  <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>chevron_left</span>
                </button>
              </div>

              {
    /* Sections list */
  }
              <div className="editor-sections-list">
                {[
    "Tóm tắt (Abstract)",
    "1. Giới thiệu",
    "1.1 Bối cảnh và động lực",
    "2. Công trình liên quan",
    "3. Phương pháp nghiên cứu",
    "4. Kết quả thực nghiệm",
    "5. Thảo luận",
    "6. Kết luận"
  ].map((sec) => {
    const isActive = activeSection === sec;
    return <button
      key={sec}
      type="button"
      onClick={() => setActiveSection(sec)}
      className={`editor-section-btn ${isActive ? "active" : ""} ${sec.startsWith("1.1") ? "editor-section-sub" : ""}`}
    >
                      <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sec}</span>
                      {isActive && <span style={{ width: "6px", height: "6px", borderRadius: "9999px", backgroundColor: "#5138D6", flexShrink: 0 }} />}
                    </button>;
  })}

                <button
    type="button"
    onClick={() => setActiveSection("Tài liệu tham khảo")}
    className="editor-ref-section-btn"
  >
                  <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontWeight: 500, color: "#334155" }}>Tài liệu tham khảo</span>
                  <span className="editor-paper-tag">
                    {papers.length}
                  </span>
                </button>
              </div>

              {
    /* Bottom statistics */
  }
              <div className="editor-outline-stats">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>Số từ:</span>
                  <span style={{ fontFamily: "monospace", fontWeight: 600, color: "#334155" }}>
                    {currentManuscript.wordCount} từ
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>Thời gian đọc:</span>
                  <span style={{ fontWeight: 600, color: "#334155" }}>{currentManuscript.readingTime}</span>
                </div>
              </div>
            </div> : <div
    onClick={() => setOutlineOpen(true)}
    className="editor-outline-collapsed"
    title="Mở rộng Cấu trúc bản thảo"
  >
              <button
    type="button"
    className="editor-sidebar-close-btn"
    aria-label="Mở rộng Cấu trúc bản thảo"
  >
                <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>chevron_right</span>
              </button>
              <span className="editor-vertical-label">
                CẤU TRÚC BẢN THẢO
              </span>
              <span className="material-symbols-outlined" style={{ color: "#94a3b8", fontSize: "18px" }}>view_sidebar</span>
            </div>}
        </aside>

        {
    /* ========================================== */
  }
        {
    /* COLUMN B: MANUSCRIPT CANVAS                */
  }
        {
    /* ========================================== */
  }
        <section className="editor-canvas-panel">
          {
    /* Sticky Rich-text Toolbar */
  }
          <div className="editor-toolbar">
            <div className="editor-toolbar-tools">
              <div style={{ position: "relative", display: "inline-block", marginRight: "0.25rem" }}>
                <span className="editor-heading-chip">
                  <span>Tiêu đề 1 (H1)</span>
                  <span className="material-symbols-outlined" style={{ fontSize: "14px", color: "#64748b" }}>
                    keyboard_arrow_down
                  </span>
                </span>
              </div>
              <div className="editor-tool-sep" />

              <button
    type="button"
    className="editor-tool-btn"
    title="In đậm"
  >
                B
              </button>
              <button
    type="button"
    className="editor-tool-btn"
    style={{ fontStyle: "italic", fontFamily: "serif" }}
    title="In nghiêng"
  >
                I
              </button>
              <button
    type="button"
    className="editor-tool-btn"
    style={{ textDecoration: "underline" }}
    title="Gạch chân"
  >
                U
              </button>
              <button
    type="button"
    className="editor-tool-btn"
    style={{ textDecoration: "line-through" }}
    title="Gạch ngang"
  >
                S
              </button>

              <div className="editor-tool-sep" />

              <button
    type="button"
    className="editor-tool-btn"
    title="Danh sách số"
  >
                <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>format_list_numbered</span>
              </button>
              <button
    type="button"
    className="editor-tool-btn"
    title="Danh sách gạch đầu dòng"
  >
                <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>format_list_bulleted</span>
              </button>

              <div className="editor-tool-sep" />

              <button
    type="button"
    className="editor-tool-btn"
    title="Chèn liên kết"
  >
                <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>link</span>
              </button>
              <button
    type="button"
    className="editor-tool-btn"
    style={{ fontFamily: "serif", fontWeight: 600 }}
    title="Công thức toán LaTeX"
  >
                ƒ(x)
              </button>
              <button
    type="button"
    className="editor-tool-btn"
    title="Chèn hình ảnh"
  >
                <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>image</span>
              </button>
            </div>

            {
    /* Special Highlighted Action: Chèn trích dẫn */
  }
            <div>
              <button
    type="button"
    onClick={() => setCitationModalOpen(true)}
    className="editor-insert-citation-btn"
  >
                <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>format_quote</span>
                <span>Chèn trích dẫn</span>
              </button>
            </div>
          </div>

          {
    /* Scrollable Document Viewport */
  }
          <div className="editor-viewport">
            {
    /* Academic Paper Sheet */
  }
            <div className="editor-paper-sheet">
              {
    /* Paper Title Header */
  }
              <div className="editor-sheet-header">
                <span className="editor-sheet-tagline">
                  Bản thảo khoa học • OpenResearch Working Paper
                </span>
                <h1 className="editor-sheet-title">
                  {currentManuscript.title}
                </h1>
                <p className="editor-sheet-authors">Nguyễn Văn A¹*, PGS.TS Lê Hoàng C¹</p>
                <p className="editor-sheet-affil">
                  ¹Viện Công nghệ Thông tin &amp; Truyền thông, Đại học Bách Khoa Hà Nội
                </p>
              </div>

              {
    /* Editable Content Sections */
  }
              <div className="editor-sheet-body">
                {
    /* Section 1: Introduction */
  }
                <section style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                  <h2 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: "#0f172a" }}>1. Giới thiệu</h2>
                  <p style={{ margin: 0 }}>
                    Trong thập kỷ qua, lĩnh vực Xử lý Ngôn ngữ Tự nhiên (NLP) đã chứng kiến sự chuyển
                    dịch mang tính bước ngoặt từ các phương pháp dựa trên luật thống kê và mạng nơ-ron
                    hồi quy tuần tự (RNN, LSTM) sang các kiến trúc học sâu dựa trên cơ chế tự chú ý
                    (Self-Attention){" "}
                    <span
    onClick={() => setCitationModalOpen(true)}
    className="editor-citation-inline"
    title="Vaswani et al., 2017"
  >
                      {citationFormat === "IEEE" ? "[1]" : "(Vaswani et al., 2017)"}
                    </span>
                    . Sự ra đời của kiến trúc Transformer không chỉ giải quyết triệt để vấn đề phụ thuộc
                    xa trong chuỗi dữ liệu mà còn khai phóng năng lực tính toán song song quy mô lớn trên
                    hệ thống phần cứng phân tán.
                  </p>

                  {
    /* AI Floating Context Action Bar */
  }
                  <div className="editor-ai-float-wrap">
                    <div className="editor-ai-float-bar">
                      <button
    type="button"
    onClick={handleAiSuggestCitation}
    className="editor-ai-float-btn-primary"
  >
                        <span className="material-symbols-outlined" style={{ fontSize: "14px" }}>auto_awesome</span>
                        <span>Gợi ý trích dẫn AI</span>
                      </button>
                      <div style={{ height: "0.875rem", width: "1px", backgroundColor: "rgba(255,255,255,0.2)", margin: "0 0.25rem" }} />
                      <button
    type="button"
    onClick={handleAiRewrite}
    className="editor-ai-float-btn-ghost"
  >
                        <span className="material-symbols-outlined" style={{ fontSize: "14px" }}>edit_note</span>
                        <span>Viết lại với AI</span>
                      </button>
                    </div>

                    <p style={{ marginTop: "0.75rem", marginBottom: 0 }}>
                      Nhờ khả năng mã hóa ngữ cảnh hai chiều một cách toàn diện, các mô hình ngôn ngữ
                      tiền huấn luyện (Pre-trained Language Models) đã thiết lập các chuẩn mực hiệu năng
                      vượt trội trên hầu hết các bộ benchmark chuẩn hóa như GLUE và SuperGLUE.{" "}
                      <mark className="editor-highlight-mark">
                        Mô hình học chuyển giao kết hợp giữa tiền huấn luyện tự giám sát trên kho ngữ
                        liệu khổng lồ và tinh chỉnh cho từng tác vụ chuyên biệt đã trở thành nền tảng
                        chuẩn mực cho toàn bộ hệ sinh thái NLP hiện đại
                      </mark>{" "}
                      <span
    onClick={() => setCitationModalOpen(true)}
    className="editor-citation-inline"
    title="Devlin et al., 2019"
  >
                        {citationFormat === "IEEE" ? "[2]" : "(Devlin et al., 2019)"}
                      </span>
                      . Đồng thời, sự phát triển này đặt ra các bài toán cấp bách về chi phí tài nguyên
                      tính toán, tính minh bạch và độ tin cậy của tri thức được trích xuất.
                    </p>
                  </div>
                </section>

                {
    /* Section 2: Related Work */
  }
                <section style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                  <h2 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: "#0f172a" }}>
                    2. Công trình liên quan
                  </h2>
                  <p style={{ margin: 0 }}>
                    Nghiên cứu về mô hình hóa chuỗi ngôn ngữ trước kỷ nguyên Transformer phần lớn dựa vào
                    mạng nơ-ron hồi quy có cổng (LSTM, GRU). Mặc dù các mô hình này nắm bắt được tính tuần
                    tự tự nhiên của ngôn ngữ, sự suy giảm gradient theo thời gian tạo ra nút thắt cổ chai
                    nghiêm trọng khi xử lý văn bản dài. Đột phá thực sự đến từ sự kết hợp của cơ chế
                    multi-head self-attention với kiến trúc encoder-decoder thuần túy.
                  </p>
                </section>

                {
    /* Section 3: Bibliography / References */
  }
                <section className="editor-bibliography-section">
                  <h2 style={{ margin: 0, fontSize: "0.875rem", fontWeight: 700, color: "#0f172a" }}>
                    Tài liệu tham khảo (References)
                  </h2>
                  <div className="editor-bibliography-list">
                    <div className="editor-bibliography-item">
                      <span style={{ fontFamily: "monospace", color: "#5138D6", fontWeight: 600, marginRight: "0.25rem" }}>
                        {citationFormat === "IEEE" ? "[1]" : "•"}
                      </span>{" "}
                      Vaswani, A., Shazeer, N., Parmar, N., Uszkoreit, J., Jones, L., Gomez, A. N.,
                      Kaiser, Ł., &amp; Polosukhin, I. (2017). Attention is all you need.{" "}
                      <em>Advances in Neural Information Processing Systems</em>, 30, 5998–6008.{" "}
                      <span style={{ fontFamily: "sans-serif", fontSize: "11px", color: "#94a3b8" }}>arXiv:1706.03762</span>
                    </div>

                    <div className="editor-bibliography-item">
                      <span style={{ fontFamily: "monospace", color: "#5138D6", fontWeight: 600, marginRight: "0.25rem" }}>
                        {citationFormat === "IEEE" ? "[2]" : "•"}
                      </span>{" "}
                      Devlin, J., Chang, M. W., Lee, K., &amp; Toutanova, K. (2019). BERT:
                      Pre-training of deep bidirectional transformers for language understanding.{" "}
                      <em>Proceedings of NAACL-HLT 2019</em>, 4171–4186.
                    </div>
                  </div>
                </section>
              </div>
            </div>
          </div>
        </section>

        {
    /* ========================================== */
  }
        {
    /* COLUMN C: REFERENCES PANEL (~380px)        */
  }
        {
    /* ========================================== */
  }
        <aside
    className={`editor-ref-aside ${referencesOpen ? "open" : "collapsed"}`}
    aria-label="Tài liệu tham khảo dự án"
  >
          {referencesOpen ? <div className="editor-ref-open">
              {
    /* Header */
  }
              <div className="editor-ref-header">
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <span className="material-symbols-outlined" style={{ color: "#5138D6", fontSize: "20px" }}>
                    library_books
                  </span>
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    <span style={{ fontSize: "12px", fontWeight: 700, color: "#1e293b", letterSpacing: "-0.025em", textTransform: "uppercase" }}>
                      Tài liệu tham khảo dự án
                    </span>
                    <span style={{ fontSize: "10px", color: "#64748b", fontWeight: 500 }}>
                      {papers.length} tài liệu được liên kết
                    </span>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
                  <button
    type="button"
    onClick={() => setCitationModalOpen(true)}
    className="editor-sidebar-close-btn"
    title="Chèn trích dẫn mới"
    aria-label="Chèn trích dẫn mới"
  >
                    <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>add_circle</span>
                  </button>
                  <button
    type="button"
    onClick={() => setReferencesOpen(false)}
    className="editor-sidebar-close-btn"
    title="Thu gọn"
    aria-label="Thu gọn Tài liệu tham khảo"
  >
                    <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>chevron_right</span>
                  </button>
                </div>
              </div>

              {
    /* Filter & Search */
  }
              <div className="editor-ref-filter-wrap">
                <div style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
                  <button
    type="button"
    onClick={() => setReferenceFilter("all")}
    className={`editor-ref-filter-btn ${referenceFilter === "all" ? "active" : ""}`}
  >
                    Tất cả ({papers.length})
                  </button>
                  <button
    type="button"
    onClick={() => setReferenceFilter("cited")}
    className={`editor-ref-filter-btn ${referenceFilter === "cited" ? "active" : ""}`}
  >
                    Đã trích dẫn (2)
                  </button>
                </div>

                <div style={{ position: "relative" }}>
                  <span
    className="material-symbols-outlined"
    style={{ position: "absolute", left: "0.625rem", top: "50%", transform: "translateY(-50%)", color: "#94a3b8", fontSize: "16px", pointerEvents: "none" }}
  >
                    search
                  </span>
                  <input
    type="text"
    value={refSearchTerm}
    onChange={(e) => setRefSearchTerm(e.target.value)}
    placeholder="Tìm theo tên bài báo, tác giả..."
    aria-label="Tìm tài liệu tham khảo"
    className="editor-ref-search-input"
  />
                </div>
              </div>

              {
    /* References List */
  }
              <div className="editor-ref-cards-list">
                {projectReferences.map((paper, idx) => {
    const isCited = currentManuscript.citedPaperIds.includes(paper.id);
    return <div
      key={paper.id}
      className={`editor-ref-card ${isCited ? "cited" : ""}`}
    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        {isCited ? <span style={{ fontSize: "10px", fontWeight: 600, color: "#5138D6", backgroundColor: "#eef0fd", padding: "0.125rem 0.5rem", borderRadius: "0.375rem", display: "flex", alignItems: "center", gap: "0.25rem", fontFamily: "monospace" }}>
                            <span style={{ width: "6px", height: "6px", borderRadius: "9999px", backgroundColor: "#5138D6" }} />
                            ĐÃ TRÍCH DẪN [{idx + 1}]
                          </span> : <span style={{ fontSize: "10px", fontWeight: 600, color: "#64748b", backgroundColor: "#f1f5f9", padding: "0.125rem 0.5rem", borderRadius: "0.375rem", fontFamily: "monospace" }}>
                            Chưa chèn vào bài
                          </span>}

                        <button
      type="button"
      onClick={() => setCitationModalOpen(true)}
      style={{ fontSize: "11px", fontWeight: 600, color: "#5138D6", background: "none", border: "none", cursor: "pointer", display: "flex", alignItems: "center", gap: "0.125rem" }}
    >
                          <span className="material-symbols-outlined" style={{ fontSize: "13px" }}>format_quote</span>
                          <span>+ Chèn</span>
                        </button>
                      </div>

                      <h4 className="editor-ref-card-title">
                        {paper.title}
                      </h4>
                      <p className="editor-ref-card-authors">
                        {paper.authors.map((a) => a.name).join(", ")} ({paper.year})
                      </p>
                      <div className="editor-ref-card-footer">
                        <span>{paper.doi}</span>
                        <span style={{ color: "#5138D6", fontFamily: "sans-serif", fontWeight: 500 }}>{paper.venue}</span>
                      </div>
                    </div>;
  })}
              </div>
            </div> : <div
    onClick={() => setReferencesOpen(true)}
    className="editor-ref-collapsed"
    title="Mở rộng Tài liệu tham khảo"
  >
              <button
    type="button"
    className="editor-sidebar-close-btn"
    aria-label="Mở rộng Tài liệu tham khảo"
  >
                <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>chevron_left</span>
              </button>
              <span className="editor-vertical-label">
                TÀI LIỆU THAM KHẢO
              </span>
              <span className="material-symbols-outlined" style={{ color: "#94a3b8", fontSize: "18px" }}>library_books</span>
            </div>}
        </aside>
      </div>
    </div>;
};
export {
  ManuscriptEditorPage
};
