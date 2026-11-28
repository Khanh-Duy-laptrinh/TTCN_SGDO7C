import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { Badge } from "../components/common/Badge";
import "../styles/pages/LibraryPage.css";
const LibraryPage = () => {
  const { papers, openAddPaperModal, setAiContext, setAiSuggestions } = useApp();
  const navigate = useNavigate();
  const [activeFolder, setActiveFolder] = useState("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedTag, setSelectedTag] = useState("all");
  useEffect(() => {
    setAiContext("Thư viện & Kho học liệu");
    setAiSuggestions([
      "Tổng hợp các bài báo tôi đã đọc về Transformer",
      "Đề xuất tài liệu liên quan đến các bài báo đang lưu",
      "Xuất toàn bộ trích dẫn của thư viện sang file BibTeX"
    ]);
  }, [setAiContext, setAiSuggestions]);
  const filteredPapers = papers.filter((p) => {
    if (activeFolder !== "all" && p.readStatus !== activeFolder) return false;
    if (selectedTag !== "all" && !(p.tags || []).includes(selectedTag)) return false;
    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase();
      const matchTitle = p.title.toLowerCase().includes(term);
      const matchAuthor = p.authors.some((a) => a.name.toLowerCase().includes(term));
      const matchDoi = p.doi.toLowerCase().includes(term);
      if (!matchTitle && !matchAuthor && !matchDoi) return false;
    }
    return true;
  });
  return <div className="library-page">
      {
    /* Header */
  }
      <div className="library-header">
        <div>
          <h1 className="library-title">Thư viện &amp; Tài liệu</h1>
          <p className="library-subtitle">
            Kho lưu trữ tài liệu khoa học cá nhân, phân loại ghi chú và danh mục trích dẫn đã lưu.
          </p>
        </div>

        <div className="library-header-actions">
          <button
    type="button"
    onClick={() => navigate("/search")}
    className="library-btn-primary"
  >
            <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>search</span>
            <span>Khám phá thêm bài báo</span>
          </button>
        </div>
      </div>

      {
    /* Filter and Organization Tabs */
  }
      <div className="library-filter-panel">
        <div className="library-filter-toolbar">
          {
    /* Status folder tabs */
  }
          <div className="library-tabs">
            <button
    type="button"
    onClick={() => setActiveFolder("all")}
    className={`library-tab-btn ${activeFolder === "all" ? "active" : ""}`}
  >
              Tất cả tài liệu ({papers.length})
            </button>
            <button
    type="button"
    onClick={() => setActiveFolder("completed")}
    className={`library-tab-btn ${activeFolder === "completed" ? "active" : ""}`}
  >
              Đã đọc ({papers.filter((p) => p.readStatus === "completed").length})
            </button>
            <button
    type="button"
    onClick={() => setActiveFolder("reading")}
    className={`library-tab-btn ${activeFolder === "reading" ? "active" : ""}`}
  >
              Đang đọc ({papers.filter((p) => p.readStatus === "reading").length})
            </button>
            <button
    type="button"
    onClick={() => setActiveFolder("unread")}
    className={`library-tab-btn ${activeFolder === "unread" ? "active" : ""}`}
  >
              Chưa đọc ({papers.filter((p) => p.readStatus === "unread").length})
            </button>
          </div>

          {
    /* Search in library */
  }
          <div className="library-search-box">
            <span className="material-symbols-outlined library-search-icon">
              search
            </span>
            <input
    type="text"
    value={searchTerm}
    onChange={(e) => setSearchTerm(e.target.value)}
    placeholder="Tìm kiếm trong thư viện..."
    aria-label="Tìm kiếm trong thư viện"
    className="library-search-input"
  />
          </div>
        </div>

        {
    /* Tags bar */
  }
        <div className="library-tags-bar">
          <span className="library-tags-label">
            Nhãn (Tags):
          </span>
          {["all", "Transformer", "NLP", "BERT", "RAG", "Blockchain", "Deep Learning"].map((tag) => <button
    key={tag}
    type="button"
    onClick={() => setSelectedTag(tag)}
    className={`library-tag-pill ${selectedTag === tag ? "active" : ""}`}
  >
              {tag === "all" ? "Tất cả thẻ" : tag}
            </button>)}
        </div>
      </div>

      {
    /* Documents List */
  }
      <div className="library-papers-list">
        {filteredPapers.map((paper) => <div key={paper.id} className="library-paper-card">
            <div className="library-paper-info">
              <div className="library-paper-meta">
                {paper.openAccess && <Badge variant="open-access">Open Access</Badge>}
                <span className="library-paper-doi">{paper.doi}</span>
                <span className="library-meta-dot">•</span>
                <span className="library-paper-venue">{paper.venue}</span>
                <span className="library-meta-dot">•</span>
                <span className="library-paper-year">{paper.year}</span>
                {paper.readStatus && <Badge
    variant={paper.readStatus === "completed" ? "success" : paper.readStatus === "reading" ? "processing" : "neutral"}
  >
                    {paper.readStatus === "completed" ? "Đã đọc" : paper.readStatus === "reading" ? "Đang đọc" : "Chưa đọc"}
                  </Badge>}
              </div>

              <h3
    onClick={() => navigate(`/papers/${paper.id}`)}
    className="library-paper-title"
  >
                {paper.title}
              </h3>

              <div className="library-paper-authors">
                {paper.authors.map((a) => a.name).join(", ")}
              </div>

              {
    /* Tags */
  }
              {paper.tags && paper.tags.length > 0 && <div className="library-paper-tags">
                  {paper.tags.map((t, idx) => <span key={idx} className="library-paper-tag">
                      #{t}
                    </span>)}
                </div>}
            </div>

            <div className="library-paper-actions">
              <button
    type="button"
    onClick={() => openAddPaperModal(paper)}
    className="library-btn-assign"
  >
                <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>folder_special</span>
                <span>Gán vào dự án</span>
              </button>

              <button
    type="button"
    onClick={() => navigate(`/papers/${paper.id}`)}
    className="library-btn-outline"
  >
                Chi tiết &amp; Tóm tắt
              </button>

              {paper.pdfUrl && <a
    href={paper.pdfUrl}
    target="_blank"
    rel="noopener noreferrer"
    className="library-btn-icon"
    title="Mở PDF gốc"
  >
                  <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>picture_as_pdf</span>
                </a>}
            </div>
          </div>)}

        {filteredPapers.length === 0 && <div className="library-empty-state">
            Không tìm thấy tài liệu phù hợp trong thư mục này.
          </div>}
      </div>
    </div>;
};
export {
  LibraryPage
};
