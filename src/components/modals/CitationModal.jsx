import { useState } from "react";
import { useApp } from "../../context/AppContext";
import { formatCitation } from "../../utils/academic";
import "./Modal.css";
import "./CitationModal.css";
const CitationModal = () => {
  const {
    citationModalOpen,
    setCitationModalOpen,
    papers,
    currentManuscript,
    insertCitationToCurrentManuscript
  } = useApp();
  const [format, setFormat] = useState("APA");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedPaperId, setSelectedPaperId] = useState(papers[0]?.id || "");
  if (!citationModalOpen) return null;
  const filteredPapers = papers.filter((p) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return p.title.toLowerCase().includes(term) || p.doi.toLowerCase().includes(term) || p.authors.some((a) => a.name.toLowerCase().includes(term));
  });
  const selectedPaper = papers.find((p) => p.id === selectedPaperId) || papers[0];
  const firstAuthor = selectedPaper ? selectedPaper.authors[0]?.name.split(" ").slice(-1)[0] + " et al." : "Author et al.";
  const citationPreview = selectedPaper ? formatCitation(firstAuthor, selectedPaper.year, 1, format) : "";
  const handleConfirm = () => {
    if (selectedPaper) {
      insertCitationToCurrentManuscript(citationPreview, selectedPaper.id);
      setCitationModalOpen(false);
    }
  };
  return <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="modal-citation-header"
    className="modal-overlay"
  >
      <div className="modal-card modal-card-xl member-modal-card">
        {
    /* Modal Header */
  }
        <div className="modal-header">
          <div className="modal-header-copy modal-header-copy-md">
            <div className="modal-header-icon modal-header-icon-md">
              <span className="material-symbols-outlined modal-header-icon-symbol">format_quote</span>
            </div>
            <div>
              <h3 id="modal-citation-header" className="modal-title">
                Chèn trích dẫn học thuật
              </h3>
              <p className="modal-subtitle">
                Dự án: <strong>{currentManuscript.projectName}</strong>
              </p>
            </div>
          </div>
          <button
    type="button"
    onClick={() => setCitationModalOpen(false)}
    className="modal-close"
    aria-label="Đóng"
  >
            <span className="material-symbols-outlined modal-close-symbol">close</span>
          </button>
        </div>

        {
    /* Modal Body */
  }
        <div className="member-modal-content">
          {
    /* Format Selector Toggle */
  }
          <div className="citation-format-row">
            <div className="citation-format-copy">
              <span className="citation-format-title">Kiểu trích dẫn</span>
              <span className="citation-format-help">Định dạng hiển thị tại vị trí trỏ chuột</span>
            </div>
            <div className="citation-format-toggle">
              <button
    type="button"
    onClick={() => setFormat("APA")}
    className={`citation-format-btn ${format === "APA" ? "citation-format-btn-active" : "citation-format-btn-inactive"}`}
  >
                APA <span className="citation-format-detail">(Tác giả, Năm)</span>
              </button>
              <button
    type="button"
    onClick={() => setFormat("IEEE")}
    className={`citation-format-btn ${format === "IEEE" ? "citation-format-btn-active" : "citation-format-btn-inactive"}`}
  >
                IEEE <span className="citation-format-detail">[Số thứ tự]</span>
              </button>
            </div>
          </div>

          {
    /* Search Filter Input */
  }
          <div className="citation-search-wrap">
            <span className="citation-search-icon">
              <span className="material-symbols-outlined">search</span>
            </span>
            <input
    type="text"
    value={searchTerm}
    onChange={(e) => setSearchTerm(e.target.value)}
    placeholder="Tìm theo tiêu đề bài báo, tác giả hoặc DOI..."
    aria-label="Tìm kiếm bài báo để trích dẫn"
    className="citation-search-input"
  />
          </div>

          {
    /* Papers List */
  }
          <div className="citation-papers">
            <div className="citation-papers-heading">
              <span>Tài liệu trong dự án ({filteredPapers.length} bài báo)</span>
              <span className="citation-papers-help">Nhấp để chọn bài cần trích dẫn</span>
            </div>

            <div className="citation-list">
              {filteredPapers.map((paper, idx) => {
    const isSelected = paper.id === selectedPaperId;
    const isAlreadyCited = currentManuscript.citedPaperIds.includes(paper.id);
    return <label
      key={paper.id}
      onClick={() => setSelectedPaperId(paper.id)}
      className={`citation-paper ${isSelected ? "citation-paper-selected" : "citation-paper-unselected"}`}
    >
                    <input
      type="radio"
      name="selected_paper_citation"
      checked={isSelected}
      onChange={() => setSelectedPaperId(paper.id)}
      className="citation-radio"
    />
                    <div className="citation-paper-content">
                      <div className="citation-paper-head">
                        <span className="citation-paper-title">
                          {paper.title}
                        </span>
                        {isAlreadyCited ? <span className="citation-paper-tag citation-paper-cited">
                            Đã có trong bài [{idx + 1}]
                          </span> : <span className="citation-paper-tag citation-paper-new">
                            Chưa chèn
                          </span>}
                      </div>
                      <p className="citation-paper-meta">
                        {paper.authors.map((a) => a.name).join(", ")} ({paper.year}) •{" "}
                        <span className="citation-paper-doi">{paper.doi}</span>
                      </p>
                    </div>
                  </label>;
  })}
            </div>
          </div>

          {
    /* Live Preview Bar */
  }
          <div className="citation-preview">
            <span className="citation-preview-label">Mẫu trích dẫn sẽ chèn vào văn bản:</span>
            <span className="citation-preview-value">
              {citationPreview}
            </span>
          </div>
        </div>

        {
    /* Modal Footer */
  }
        <div className="citation-modal-footer">
          <button
    type="button"
    onClick={() => setCitationModalOpen(false)}
    className="modal-btn modal-btn-secondary"
  >
            Hủy
          </button>
          <button
    type="button"
    onClick={handleConfirm}
    className="modal-btn modal-btn-primary"
  >
            <span className="material-symbols-outlined citation-confirm-symbol">format_quote</span>
            <span>Chèn trích dẫn</span>
          </button>
        </div>
      </div>
    </div>;
};
export {
  CitationModal
};
