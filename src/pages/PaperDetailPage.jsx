import { useState, useEffect, useMemo } from "react";
import { useParams, useLocation, useNavigate, Link } from "react-router-dom";
import { useApp } from "../context/AppContext";
import "../styles/pages/PaperDetailPage.css";

const SELECTED_PAPER_KEY = "research.selectedPaper";

const PaperDetailPage = () => {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const {
    papers,
    openAddPaperModal,
    setCitationModalOpen,
    showToast,
    setAiOpen,
    setAiContext,
    setAiSuggestions,
    sendAiMessage,
  } = useApp();

  const [activeTab, setActiveTab] = useState("abstract");

  const decodedId = id ? decodeURIComponent(id) : "";

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Đọc dữ liệu bài báo theo thứ tự ưu tiên:
  // 1. location.state.paper
  // 2. sessionStorage.selectedPaper
  // 3. Bài báo mock/local, nếu vẫn cần tương thích
  // 4. Nếu không tìm thấy: hiển thị lỗi thay vì fallback sang bài báo đầu tiên
  // Không gọi API backend để lấy lại bài báo trong luồng này.
  // --------------------------------------------------------------------------
  const paper = useMemo(() => {
    // 1. location.state.paper
    if (location.state?.paper) {
      return location.state.paper;
    }

    // 2. sessionStorage.selectedPaper
    try {
      const stored = sessionStorage.getItem(SELECTED_PAPER_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed) {
          // Khớp ID hoặc nếu không có ID trên URL
          if (
            !decodedId ||
            parsed.id === decodedId ||
            parsed.doi === decodedId ||
            String(parsed.id) === String(id)
          ) {
            return parsed;
          }
        }
      }
    } catch (e) {
      console.error("Lỗi khi đọc selectedPaper từ sessionStorage:", e);
    }

    // 3. Bài báo mock/local nếu vẫn cần tương thích
    if (decodedId && Array.isArray(papers)) {
      const found = papers.find(
        (p) =>
          p.id === decodedId ||
          p.id === id ||
          p.doi === decodedId ||
          p.doi === id,
      );
      if (found) return found;
    }

    // 4. Không tìm thấy
    return null;
  }, [location.state?.paper, decodedId, id, papers]);

  // Đồng bộ bài báo vào sessionStorage khi có dữ liệu từ location.state
  useEffect(() => {
    if (paper) {
      try {
        sessionStorage.setItem(SELECTED_PAPER_KEY, JSON.stringify(paper));
      } catch (e) {
        console.error("Lỗi khi ghi selectedPaper vào sessionStorage:", e);
      }
    }
  }, [paper]);

  // Chuẩn hóa danh sách tác giả để luôn là array của { name, affiliation }
  const normalizedAuthors = useMemo(() => {
    if (!paper?.authors) return [];
    if (Array.isArray(paper.authors)) {
      return paper.authors
        .map((a) => {
          if (typeof a === "string") return { name: a.trim(), affiliation: "" };
          return {
            name: (a.name || a.display_name || "").trim(),
            affiliation: a.affiliation || "",
          };
        })
        .filter((a) => a.name);
    }
    if (typeof paper.authors === "string") {
      try {
        const parsed = JSON.parse(paper.authors);
        if (Array.isArray(parsed)) {
          return parsed.map((a) => ({
            name: (typeof a === "string" ? a : a.name || "").trim(),
            affiliation: typeof a === "object" ? a.affiliation || "" : "",
          }));
        }
      } catch {
        return paper.authors
          .split(paper.authors.includes(";") ? ";" : ",")
          .map((n) => ({ name: n.trim(), affiliation: "" }))
          .filter((a) => a.name);
      }
    }
    return [];
  }, [paper?.authors]);

  // Lấy danh sách affiliations không trùng lặp
  const affiliations = useMemo(() => {
    const list = normalizedAuthors
      .map((a) => a.affiliation)
      .filter(Boolean);
    return [...new Set(list)];
  }, [normalizedAuthors]);

  // Tạo mã BibTeX chuẩn nếu bài báo chưa có trường bibtex
  const bibtexContent = useMemo(() => {
    if (!paper) return "";
    if (paper.bibtex) return paper.bibtex;
    const firstAuthor = normalizedAuthors[0]?.name || "Author";
    const authorLastName =
      firstAuthor.split(" ").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
      "paper";
    const year = paper.year || "";
    const citeKey = `${authorLastName}${year}`;
    const authorStr =
      normalizedAuthors.map((a) => a.name).join(" and ") || "Unknown";

    return `@article{${citeKey},
  title={${paper.title || "Untitled"}},
  author={${authorStr}},
  journal={${paper.venue || "N/A"}},
  year={${year || "N/A"}},
  doi={${paper.doi || "N/A"}}
}`;
  }, [paper, normalizedAuthors]);

  // Dữ liệu tóm tắt AI an toàn (tránh crash khi bài chưa có aiSummary)
  const aiSummary = useMemo(() => {
    if (paper?.aiSummary) return paper.aiSummary;
    return {
      researchProblem:
        "Chưa có phân tích tự động về vấn đề nghiên cứu cho tài liệu này. Bạn có thể nhấn 'Tóm tắt bằng AI' để hệ thống phân tích trực tiếp.",
      methodology:
        "Phương pháp luận và cơ chế nghiên cứu đang chờ phân tích. Sử dụng trợ lý AI bên khung phải để trích xuất nhanh.",
      practicalSignificance:
        "Ý nghĩa thực tiễn và tiềm năng ứng dụng đang được cập nhật.",
    };
  }, [paper?.aiSummary]);

  useEffect(() => {
    if (paper) {
      const firstAuthorName = normalizedAuthors[0]?.name || "";
      setAiContext(
        `${paper.title}${firstAuthorName ? ` (${firstAuthorName} et al.)` : ""}`,
      );
      setAiSuggestions([
        `Tóm tắt các đóng góp cốt lõi của bài báo "${paper.title}"`,
        "Giải thích phương pháp nghiên cứu chính của bài báo",
        "Đánh giá tính mới và khả năng ứng dụng thực tiễn",
      ]);
    }
  }, [paper, normalizedAuthors, setAiContext, setAiSuggestions]);

  // --------------------------------------------------------------------------
  // Hiển thị lỗi khi không tìm thấy tài liệu (không fallback sang bài đầu tiên)
  // --------------------------------------------------------------------------
  if (!paper) {
    return (
      <div className="paper-detail-page">
        <div
          style={{
            padding: "4rem 2rem",
            maxWidth: "600px",
            margin: "3rem auto",
            textAlign: "center",
            background: "#fff",
            borderRadius: "16px",
            border: "1px solid #fee2e2",
            boxShadow: "0 4px 12px rgba(0, 0, 0, 0.05)",
          }}
        >
          <span
            className="material-symbols-outlined"
            style={{ fontSize: "48px", color: "#dc2626" }}
          >
            article_off
          </span>
          <h2
            style={{
              fontSize: "1.25rem",
              fontWeight: 600,
              color: "#1e293b",
              marginTop: "1rem",
            }}
          >
            Không tìm thấy thông tin bài báo khoa học
          </h2>
          <p
            style={{
              color: "#64748b",
              fontSize: "0.875rem",
              marginTop: "0.5rem",
              lineHeight: 1.5,
            }}
          >
            Không có dữ liệu bài báo trong phiên làm việc hiện tại hoặc bài báo
            không tồn tại. Vui lòng quay lại trang tìm kiếm để chọn bài báo.
          </p>
          <div
            style={{
              marginTop: "1.5rem",
              display: "flex",
              gap: "1rem",
              justifyContent: "center",
            }}
          >
            <button
              type="button"
              onClick={() => navigate("/search")}
              className="paper-btn-primary"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "16px" }}
              >
                search
              </span>
              <span>Quay lại trang tìm kiếm</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleCopyBibtex = () => {
    navigator.clipboard.writeText(bibtexContent);
    showToast("Đã sao chép mã trích dẫn BibTeX vào bộ nhớ tạm!", "success");
  };

  const handleAiSummarize = () => {
    setAiOpen(true);
    sendAiMessage(`Tóm tắt các đóng góp cốt lõi của bài báo "${paper.title}"`);
  };

  const isOpenAccess = Boolean(paper.openAccess || paper.is_open_access);

  return (
    <div className="paper-detail-page">
      {/* Breadcrumb & Contextual Nav */}
      <div className="paper-breadcrumb-bar">
        <nav aria-label="Breadcrumb" className="paper-breadcrumb">
          <Link to="/dashboard" className="paper-breadcrumb-link">
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "16px" }}
            >
              home
            </span>
            <span>Trang chủ</span>
          </Link>
          <span className="paper-breadcrumb-separator">/</span>
          <Link to="/search" className="paper-breadcrumb-link">
            Tìm kiếm bài báo
          </Link>
          <span className="paper-breadcrumb-separator">/</span>
          <span className="paper-breadcrumb-current">{paper.title}</span>
        </nav>

        <div>
          {isOpenAccess ? (
            <span className="paper-openaccess-pill">
              <span className="paper-openaccess-dot" />
              Truy cập mở (Open Access / arXiv)
            </span>
          ) : (
            <span
              className="paper-openaccess-pill"
              style={{ background: "#f1f5f9", color: "#64748b" }}
            >
              Tài liệu tiêu chuẩn
            </span>
          )}
        </div>
      </div>

      {/* Paper Hero Card */}
      <div className="paper-hero-card">
        <div>
          <div className="paper-hero-meta">
            {paper.venue && (
              <span className="paper-hero-venue">{paper.venue}</span>
            )}
            {paper.doi && (
              <span className="paper-hero-doi">DOI: {paper.doi}</span>
            )}
            {paper.year && (
              <>
                <span className="paper-hero-dot">•</span>
                <span className="paper-hero-year">
                  Năm xuất bản: {paper.year}
                </span>
              </>
            )}
          </div>

          <h1 className="paper-hero-title">{paper.title}</h1>

          <div className="paper-hero-authors-wrap">
            <div className="paper-hero-authors">
              {normalizedAuthors.map((author, index) => (
                <span key={index} className="paper-hero-author">
                  {author.name}
                  {index < normalizedAuthors.length - 1 ? "," : ""}
                </span>
              ))}
            </div>
            <div className="paper-hero-affiliation">
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "16px", color: "#94a3b8" }}
              >
                corporate_fare
              </span>
              <span>
                {affiliations.length > 0
                  ? affiliations.join(" • ")
                  : paper.venue || "Tài liệu học thuật nghiên cứu"}
              </span>
            </div>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="paper-hero-actions-bar">
          <div className="paper-hero-btn-group">
            <button
              type="button"
              onClick={() => openAddPaperModal(paper)}
              className="paper-btn-primary"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "18px" }}
              >
                folder_special
              </span>
              <span>Thêm vào Dự án nghiên cứu</span>
            </button>

            {paper.pdfUrl && (
              <a
                href={paper.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="paper-btn-secondary"
              >
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "18px", color: "#475569" }}
                >
                  picture_as_pdf
                </span>
                <span>Xem PDF / Bài báo gốc</span>
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "14px", color: "#94a3b8" }}
                >
                  open_in_new
                </span>
              </a>
            )}

            <button
              type="button"
              onClick={() => setCitationModalOpen(true)}
              className="paper-btn-secondary"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "18px", color: "#475569" }}
              >
                format_quote
              </span>
              <span>Trích dẫn</span>
            </button>
          </div>

          {/* AI Summarize Button */}
          <button
            type="button"
            onClick={handleAiSummarize}
            className="paper-btn-ai-hero"
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              auto_awesome
            </span>
            <span>Tóm tắt bằng AI</span>
          </button>
        </div>
      </div>

      {/* Two-Tab Section */}
      <div className="paper-tabs-wrapper">
        {/* Tab Headers */}
        <div className="paper-tab-nav">
          <button
            type="button"
            onClick={() => setActiveTab("abstract")}
            className={`paper-tab-btn ${activeTab === "abstract" ? "active" : ""}`}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              article
            </span>
            <span>Tóm tắt</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("metadata")}
            className={`paper-tab-btn ${activeTab === "metadata" ? "active" : ""}`}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              info
            </span>
            <span>Thông tin bài báo</span>
          </button>
        </div>

        {/* Tab 1: Abstract & AI Academic Summary */}
        {activeTab === "abstract" && (
          <div className="paper-tab-pane">
            {/* AI Summary Block */}
            <div className="paper-ai-summary-card">
              <div className="paper-ai-summary-header">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                  }}
                >
                  <div className="paper-ai-summary-icon">
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      auto_awesome
                    </span>
                  </div>
                  <div>
                    <h2 className="paper-ai-summary-title">
                      Bản tóm tắt hỗ trợ bởi AI
                    </h2>
                    <p className="paper-ai-summary-subtitle">
                      Tổng hợp tự động từ nội dung bài báo khoa học
                    </p>
                  </div>
                </div>
                <span className="paper-ai-summary-tag">Academic Summary</span>
              </div>

              <div className="paper-ai-summary-grid">
                <div className="paper-ai-card">
                  <div className="paper-ai-card-title">
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      troubleshoot
                    </span>
                    Vấn đề nghiên cứu
                  </div>
                  <p className="paper-ai-card-text">
                    {aiSummary.researchProblem}
                  </p>
                </div>
                <div className="paper-ai-card">
                  <div className="paper-ai-card-title">
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      schema
                    </span>
                    Phương pháp luận &amp; Cơ chế
                  </div>
                  <p className="paper-ai-card-text">{aiSummary.methodology}</p>
                </div>
                <div className="paper-ai-card">
                  <div className="paper-ai-card-title">
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      military_tech
                    </span>
                    Ý nghĩa thực tiễn
                  </div>
                  <p className="paper-ai-card-text">
                    {aiSummary.practicalSignificance}
                  </p>
                </div>
              </div>
            </div>

            {/* Original Abstract */}
            <div className="paper-abstract-section">
              <div className="paper-abstract-header">
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "18px", color: "#64748b" }}
                >
                  format_align_left
                </span>
                <h2 className="paper-abstract-title">
                  Tóm tắt gốc (Original Abstract)
                </h2>
              </div>
              <div className="paper-abstract-content">
                {paper.abstract ||
                  "Chưa có nội dung tóm tắt chi tiết cho bài báo này."}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Metadata */}
        {activeTab === "metadata" && (
          <div className="paper-tab-pane">
            <div className="paper-metadata-grid">
              <div>
                <h3 className="paper-metadata-title">
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px", color: "#94a3b8" }}
                  >
                    menu_book
                  </span>
                  Thông tin ấn phẩm &amp; Xuất bản
                </h3>
                <dl className="paper-dl-box">
                  <div className="paper-dl-row">
                    <dt className="paper-dl-term">Năm xuất bản</dt>
                    <dd className="paper-dl-desc" style={{ fontWeight: 600 }}>
                      {paper.year || "N/A"}
                    </dd>
                  </div>
                  <div className="paper-dl-row">
                    <dt className="paper-dl-term">Hội nghị / Tạp chí</dt>
                    <dd className="paper-dl-desc">{paper.venue || "N/A"}</dd>
                  </div>
                  <div className="paper-dl-row">
                    <dt className="paper-dl-term">Định danh DOI</dt>
                    <dd
                      className="paper-dl-desc"
                      style={{ fontFamily: "monospace", color: "#5138d6" }}
                    >
                      {paper.doi || "N/A"}
                    </dd>
                  </div>
                  <div className="paper-dl-row">
                    <dt className="paper-dl-term">Chế độ truy cập</dt>
                    <dd className="paper-dl-desc">
                      {isOpenAccess
                        ? "Truy cập mở (Open Access)"
                        : "Tiêu chuẩn / Đóng phí"}
                    </dd>
                  </div>
                </dl>
              </div>

              <div>
                <h3 className="paper-metadata-title">
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px", color: "#94a3b8" }}
                  >
                    groups
                  </span>
                  Tác giả &amp; Tổ chức nghiên cứu
                </h3>
                <div className="paper-authors-box">
                  <div>
                    <span
                      style={{
                        color: "#64748b",
                        display: "block",
                        marginBottom: "0.25rem",
                        fontWeight: 500,
                      }}
                    >
                      Danh sách tác giả:
                    </span>
                    <div
                      style={{
                        color: "#0f172a",
                        fontWeight: 500,
                        lineHeight: 1.625,
                      }}
                    >
                      {normalizedAuthors.map((a) => a.name).join(", ") ||
                        "Chưa có thông tin tác giả"}
                    </div>
                  </div>
                  {affiliations.length > 0 && (
                    <div
                      style={{
                        paddingTop: "0.5rem",
                        borderTop: "1px solid #e2e8f0",
                      }}
                    >
                      <span
                        style={{
                          color: "#64748b",
                          display: "block",
                          marginBottom: "0.25rem",
                          fontWeight: 500,
                        }}
                      >
                        Tổ chức nghiên cứu:
                      </span>
                      <div className="paper-affil-pills">
                        {affiliations.map((affil, idx) => (
                          <span key={idx} className="paper-affil-pill">
                            {affil}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* BibTeX Box */}
            <div className="paper-bibtex-section">
              <div className="paper-bibtex-header">
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.375rem",
                  }}
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px", color: "#94a3b8" }}
                  >
                    code
                  </span>
                  Mã trích dẫn BibTeX chuẩn:
                </span>
                <button
                  type="button"
                  onClick={handleCopyBibtex}
                  className="paper-bibtex-copy-btn"
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "14px" }}
                  >
                    content_copy
                  </span>
                  <span>Sao chép BibTeX</span>
                </button>
              </div>
              <pre className="paper-bibtex-code">{bibtexContent}</pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export { PaperDetailPage };
