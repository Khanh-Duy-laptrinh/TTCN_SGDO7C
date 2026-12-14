import { useEffect, useMemo, useState } from "react";
import { useApp } from "../../context/AppContext";
import {
  formatAcademicCitation,
  formatInTextCitation,
  normalizeDocumentRecord,
} from "../../utils/academic";
import "./Modal.css";
import "./CitationModal.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal Chèn Trích dẫn Học thuật thật từ Reference Documents của Dự án
// - Cách hoạt động : Đọc danh sách bài báo tham khảo từ editorBridgeState (được
//                    ManuscriptEditorPage đăng ký khi mở bài), cho phép lọc nhanh và
//                    chèn trực tiếp CitationNode vào đúng vị trí con trỏ TipTap
// - Lưu ý          : Chỉ hiển thị tài liệu thuộc chính dự án đang soạn thảo
// --------------------------------------------------------------------------
const CitationModal = () => {
  const {
    citationModalOpen,
    setCitationModalOpen,
    editorBridgeState,
    insertCitationFromModal,
  } = useApp();

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedDocId, setSelectedDocId] = useState(0);

  const normalizedRefs = useMemo(() => {
    return (editorBridgeState?.projectReferences || [])
      .map((ref) =>
        normalizeDocumentRecord({
          ...(ref.document || ref),
          in_system: true,
          reference_id: ref.reference_id,
          restricted_mask: Boolean(
            ref.restricted_mask ?? ref.document?.restricted_mask,
          ),
        }),
      )
      .filter((p) => !p.restrictedMask);
  }, [editorBridgeState?.projectReferences]);

  useEffect(() => {
    if (!citationModalOpen) return;
    setSearchTerm("");
    const firstId = normalizedRefs[0]?.researchDocumentId || Number(normalizedRefs[0]?.id || 0);
    setSelectedDocId(firstId || 0);
  }, [citationModalOpen, normalizedRefs]);

  if (!citationModalOpen) return null;

  const style = editorBridgeState?.citationStyle || "IEEE";
  const citedSet = new Set(
    (editorBridgeState?.citedDocIds || []).map((id) => Number(id)),
  );

  const filteredPapers = normalizedRefs.filter((p) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    const authorsText = (p.authors || []).map((a) => a.name).join(" ").toLowerCase();
    return (
      String(p.title || "").toLowerCase().includes(term) ||
      String(p.doi || "").toLowerCase().includes(term) ||
      String(p.venue || "").toLowerCase().includes(term) ||
      authorsText.includes(term)
    );
  });

  const selectedPaper =
    filteredPapers.find(
      (p) => Number(p.researchDocumentId || p.id) === Number(selectedDocId),
    ) ||
    normalizedRefs.find(
      (p) => Number(p.researchDocumentId || p.id) === Number(selectedDocId),
    ) ||
    filteredPapers[0] ||
    null;

  const existingIndex = selectedPaper
    ? (editorBridgeState?.citedDocIds || []).indexOf(
        Number(selectedPaper.researchDocumentId || selectedPaper.id),
      )
    : -1;
  const previewNum =
    existingIndex >= 0
      ? existingIndex + 1
      : (editorBridgeState?.citedDocIds || []).length + 1;
  const inlinePreview = selectedPaper
    ? formatInTextCitation(selectedPaper, previewNum, style)
    : "";
  const fullPreview = selectedPaper
    ? formatAcademicCitation(selectedPaper, style, previewNum)
    : "";

  const handleConfirm = () => {
    if (!selectedPaper) return;
    insertCitationFromModal(selectedPaper);
    setCitationModalOpen(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-citation-header"
      className="modal-overlay"
    >
      <div className="modal-card modal-card-xl member-modal-card">
        <div className="modal-header">
          <div className="modal-header-copy modal-header-copy-md">
            <div className="modal-header-icon modal-header-icon-md">
              <span className="material-symbols-outlined modal-header-icon-symbol">
                format_quote
              </span>
            </div>
            <div>
              <h3 id="modal-citation-header" className="modal-title">
                Chèn trích dẫn từ Tài liệu Dự án
              </h3>
              <p className="modal-subtitle">
                Dự án: <strong>{editorBridgeState?.projectName || "Dự án nghiên cứu"}</strong> • Chuẩn:{" "}
                <strong>{style === "APA" ? "APA 7th" : "IEEE"}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCitationModalOpen(false)}
            className="modal-close"
            aria-label="Đóng"
          >
            <span className="material-symbols-outlined modal-close-symbol">
              close
            </span>
          </button>
        </div>

        <div className="member-modal-content">
          <div className="citation-search-wrap">
            <span className="citation-search-icon">
              <span className="material-symbols-outlined">search</span>
            </span>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm theo tiêu đề bài báo, tác giả, tạp chí hoặc DOI..."
              aria-label="Tìm kiếm bài báo để trích dẫn"
              className="citation-search-input"
            />
          </div>

          <div className="citation-papers">
            <div className="citation-papers-heading">
              <span>Tài liệu đã lưu trong dự án ({filteredPapers.length} bài)</span>
              <span className="citation-papers-help">Chọn 1 bài để chèn tại vị trí con trỏ</span>
            </div>

            {normalizedRefs.length === 0 ? (
              <div style={{ padding: "1.5rem", textAlign: "center", fontSize: "12px", color: "#64748b" }}>
                Dự án này chưa lưu tài liệu tham khảo nào. Hãy vào <strong>Tìm kiếm &amp; Học liệu</strong> để lưu bài báo vào dự án trước!
              </div>
            ) : (
              <div className="citation-list">
                {filteredPapers.map((paper) => {
                  const docId = Number(paper.researchDocumentId || paper.id);
                  const isSelected =
                    Number(selectedPaper?.researchDocumentId || selectedPaper?.id) === docId;
                  const citedIdx = (editorBridgeState?.citedDocIds || []).indexOf(docId);
                  const isAlreadyCited = citedSet.has(docId);

                  return (
                    <label
                      key={docId}
                      onClick={() => setSelectedDocId(docId)}
                      className={`citation-paper ${isSelected ? "citation-paper-selected" : "citation-paper-unselected"}`}
                    >
                      <input
                        type="radio"
                        name="selected_paper_citation"
                        checked={isSelected}
                        onChange={() => setSelectedDocId(docId)}
                        className="citation-radio"
                      />
                      <div className="citation-paper-content">
                        <div className="citation-paper-head">
                          <span className="citation-paper-title">{paper.title}</span>
                          {isAlreadyCited ? (
                            <span className="citation-paper-tag citation-paper-cited">
                              {style === "IEEE" && citedIdx >= 0
                                ? `Đã trích dẫn [${citedIdx + 1}]`
                                : "Đã trích dẫn"}
                            </span>
                          ) : (
                            <span className="citation-paper-tag citation-paper-new">
                              Chưa chèn
                            </span>
                          )}
                        </div>
                        <p className="citation-paper-meta">
                          {(paper.authors || []).map((a) => a.name).join(", ") || "Tác giả"}{" "}
                          {paper.year ? `(${paper.year})` : ""}
                          {paper.venue ? ` • ${paper.venue}` : ""}
                          {paper.doi ? (
                            <>
                              {" "}
                              • <span className="citation-paper-doi">{paper.doi}</span>
                            </>
                          ) : null}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {selectedPaper && (
            <div className="citation-preview" style={{ flexDirection: "column", alignItems: "flex-start", gap: "4px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <span className="citation-preview-label">Nhãn chèn vào văn bản:</span>
                <span className="citation-preview-value">{inlinePreview}</span>
              </div>
              <div style={{ fontSize: "11px", color: "#475569", lineHeight: 1.4 }}>
                {fullPreview}
              </div>
            </div>
          )}
        </div>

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
            disabled={!selectedPaper}
            onClick={handleConfirm}
            className="modal-btn modal-btn-primary"
          >
            <span className="material-symbols-outlined citation-confirm-symbol">
              format_quote
            </span>
            <span>Chèn trích dẫn</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export { CitationModal };
