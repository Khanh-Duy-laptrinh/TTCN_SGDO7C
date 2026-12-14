import { useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../../context/AppContext";
import { formatAcademicCitation, normalizeDocumentRecord } from "../../utils/academic";
import "./Modal.css";
import "./PaperSummaryPdfModal.css";

// Dựng nội dung Phiếu tóm tắt A4 thuần JSX để hiển thị xem trước và in PDF giống nhau 100%
const SummaryBriefSheetContent = ({ brief, citationIeee, citationApa }) => {
  if (!brief) return null;
  const isFullText = brief.source_level === "FULL_TEXT";
  const coverageLabel =
    brief.source_level === "FULL_TEXT"
      ? "Phân tích toàn văn PDF"
      : brief.source_level === "ABSTRACT_ONLY"
        ? "Phân tích từ Abstract (Kho hệ thống)"
        : "Phân tích từ Metadata & Abstract";

  return (
    <article className="paper-brief-sheet">
      <div className="paper-brief-top-banner">
        <span className="paper-brief-brand">
          Phiếu Tóm tắt Tài liệu Khoa học • OpenResearch
        </span>
        <span
          className={`paper-brief-coverage-pill ${isFullText ? "is-full" : "is-partial"}`}
          title={brief.source_coverage_note}
        >
          {coverageLabel}
        </span>
      </div>

      <h1 className="paper-brief-title">{brief.title}</h1>

      <div className="paper-brief-meta-grid">
        {brief.authors_text && (
          <div>
            <strong>Tác giả:</strong> {brief.authors_text}
          </div>
        )}
        <div>
          <strong>Nơi công bố:</strong> {brief.venue || "Tài liệu nghiên cứu"}
          {brief.publication_year ? ` (${brief.publication_year})` : ""}
          {brief.citation_count > 0 ? ` • ${brief.citation_count} trích dẫn` : ""}
        </div>
        {brief.doi && (
          <div>
            <strong>DOI:</strong> {brief.doi}
          </div>
        )}
      </div>

      {Array.isArray(brief.keywords) && brief.keywords.length > 0 && (
        <div className="paper-brief-keywords">
          {brief.keywords.map((kw, idx) => (
            <span key={idx} className="paper-brief-keyword-chip">
              #{kw}
            </span>
          ))}
        </div>
      )}

      {brief.one_line_takeaway && (
        <div className="paper-brief-takeaway">
          <span className="paper-brief-takeaway-label">
            Thông điệp cốt lõi (Key Takeaway)
          </span>
          <p>{brief.one_line_takeaway}</p>
        </div>
      )}

      <section className="paper-brief-section">
        <h3>1. Bài toán & Mục tiêu nghiên cứu</h3>
        <p>{brief.research_problem}</p>
      </section>

      <section className="paper-brief-section">
        <h3>2. Phương pháp luận & Thiết kế nghiên cứu</h3>
        <p>{brief.methodology}</p>
      </section>

      {Array.isArray(brief.key_findings) && brief.key_findings.length > 0 && (
        <section className="paper-brief-section">
          <h3>3. Các phát hiện & Kết quả nổi bật</h3>
          <ul>
            {brief.key_findings.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </section>
      )}

      {Array.isArray(brief.limitations) && brief.limitations.length > 0 && (
        <section className="paper-brief-section">
          <h3>4. Hạn chế & Khoảng trống mở rộng</h3>
          <ul>
            {brief.limitations.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </section>
      )}

      {brief.practical_relevance && (
        <section className="paper-brief-section">
          <h3>5. Giá trị tham khảo & Gợi ý ứng dụng cho nghiên cứu</h3>
          <p>{brief.practical_relevance}</p>
        </section>
      )}

      <div className="paper-brief-citations">
        <h3>6. Mẫu trích dẫn tham khảo</h3>
        {citationIeee && (
          <div className="paper-brief-citation-row">
            <span className="paper-brief-citation-tag">[IEEE]</span>
            <span>{citationIeee}</span>
          </div>
        )}
        {citationApa && (
          <div className="paper-brief-citation-row">
            <span className="paper-brief-citation-tag">[APA 7th]</span>
            <span>{citationApa}</span>
          </div>
        )}
      </div>

      <div className="paper-brief-footer-note">
        <span>
          {brief.source_coverage_note || coverageLabel}
        </span>
        <span>
          Tạo bởi OpenResearch AI{brief.generated_at ? ` • ${brief.generated_at}` : ""}
        </span>
      </div>
    </article>
  );
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal Xem trước & Xuất File PDF Phiếu Tóm tắt Học thuật (4A)
// - Cách hoạt động : Hiển thị bản A4 gọn gàng 6 mục chuẩn học thuật từ POST
//                    /api/ai/paper-summary-brief; xuất PDF qua React Portal A4 sạch
//                    (@page { size: A4; margin: 0mm; }) bảo toàn 100% font Tiếng Việt
// - Lưu ý          : Dùng body.printing-paper-summary-brief để tách biệt khỏi #root
// --------------------------------------------------------------------------
export const PaperSummaryPdfModal = () => {
  const {
    paperSummaryModalOpen,
    paperSummaryLoading,
    paperSummaryError,
    paperSummaryData,
    paperSummaryTargetPaper,
    regeneratePaperSummaryBrief,
    closePaperSummaryPdfModal,
    showToast,
  } = useApp();

  const printCleanupTimerRef = useRef(null);

  useEffect(() => {
    const cleanupPrint = () => {
      document.body.classList.remove("printing-paper-summary-brief");
      if (printCleanupTimerRef.current) {
        clearTimeout(printCleanupTimerRef.current);
        printCleanupTimerRef.current = null;
      }
    };
    window.addEventListener("afterprint", cleanupPrint);
    return () => {
      window.removeEventListener("afterprint", cleanupPrint);
      cleanupPrint();
    };
  }, []);

  const citationData = useMemo(() => {
    if (!paperSummaryData) return { ieee: "", apa: "" };
    const normalized = normalizeDocumentRecord({
      ...(paperSummaryTargetPaper || {}),
      id: paperSummaryData.research_document_id || paperSummaryTargetPaper?.id,
      title: paperSummaryData.title,
      authors:
        paperSummaryTargetPaper?.authors?.length > 0
          ? paperSummaryTargetPaper.authors
          : paperSummaryData.authors_text,
      publication_year: paperSummaryData.publication_year,
      venue: paperSummaryData.venue,
      doi: paperSummaryData.doi,
    });
    return {
      ieee: formatAcademicCitation(normalized, "IEEE", 1),
      apa: formatAcademicCitation(normalized, "APA", 1),
    };
  }, [paperSummaryData, paperSummaryTargetPaper]);

  if (!paperSummaryModalOpen) return null;

  const handlePrintPdf = () => {
    document.body.classList.add("printing-paper-summary-brief");
    if (printCleanupTimerRef.current) {
      clearTimeout(printCleanupTimerRef.current);
    }
    printCleanupTimerRef.current = setTimeout(() => {
      document.body.classList.remove("printing-paper-summary-brief");
    }, 3000);
    window.print();
  };

  const handleCopyMarkdown = async () => {
    if (!paperSummaryData) return;
    const b = paperSummaryData;
    const md = [
      `# ${b.title}`,
      b.authors_text ? `- **Tác giả:** ${b.authors_text}` : "",
      `- **Xuất bản:** ${b.venue || "N/A"}${b.publication_year ? ` (${b.publication_year})` : ""}`,
      b.doi ? `- **DOI:** ${b.doi}` : "",
      "",
      `> **Thông điệp cốt lõi:** ${b.one_line_takeaway}`,
      "",
      `## 1. Bài toán & Mục tiêu`,
      b.research_problem,
      "",
      `## 2. Phương pháp luận`,
      b.methodology,
      "",
      `## 3. Phát hiện chính`,
      ...(b.key_findings || []).map((k) => `- ${k}`),
      "",
      `## 4. Hạn chế & Khoảng trống`,
      ...(b.limitations || []).map((l) => `- ${l}`),
      "",
      `## 5. Giá trị ứng dụng`,
      b.practical_relevance,
      "",
      `## 6. Trích dẫn`,
      `- **IEEE:** ${citationData.ieee}`,
      `- **APA 7th:** ${citationData.apa}`,
    ]
      .filter((line) => line !== undefined)
      .join("\n");

    try {
      await navigator.clipboard.writeText(md);
      showToast?.("Đã sao chép bản tóm tắt Markdown vào clipboard!", "success");
    } catch {
      showToast?.("Không thể tự động ghi clipboard trên trình duyệt này.", "info");
    }
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-paper-brief-title"
        className="modal-overlay"
      >
        <div className="modal-card paper-brief-modal-card">
          <div className="modal-header">
            <div className="modal-header-copy modal-header-copy-md">
              <div className="modal-header-icon modal-header-icon-md">
                <span className="material-symbols-outlined modal-header-icon-symbol">
                  description
                </span>
              </div>
              <div>
                <h3 id="modal-paper-brief-title" className="modal-title">
                  Phiếu Tóm tắt Học thuật (Xuất PDF A4)
                </h3>
                <p className="modal-subtitle">
                  Đọc nhanh 6 mục cốt lõi • Lưu trực tiếp dưới dạng PDF tiếng Việt sạch để đọc offline
                </p>
              </div>
            </div>

            <div className="paper-brief-header-actions">
              <button
                type="button"
                onClick={regeneratePaperSummaryBrief}
                disabled={paperSummaryLoading}
                className="mindmap-action-btn"
                title="Yêu cầu AI phân tích lại bài báo này"
              >
                <span className="material-symbols-outlined">refresh</span>
                <span>Tóm tắt lại</span>
              </button>
              <button
                type="button"
                onClick={handleCopyMarkdown}
                disabled={paperSummaryLoading || !paperSummaryData}
                className="mindmap-action-btn"
              >
                <span className="material-symbols-outlined">content_copy</span>
                <span>Copy Markdown</span>
              </button>
              <button
                type="button"
                onClick={handlePrintPdf}
                disabled={paperSummaryLoading || !paperSummaryData}
                className="mindmap-action-btn primary"
              >
                <span className="material-symbols-outlined">picture_as_pdf</span>
                <span>Lưu / Xuất PDF</span>
              </button>
              <button
                type="button"
                onClick={closePaperSummaryPdfModal}
                className="modal-close"
                aria-label="Đóng"
              >
                <span className="material-symbols-outlined modal-close-symbol">
                  close
                </span>
              </button>
            </div>
          </div>

          <div className="paper-brief-viewport">
            {paperSummaryLoading ? (
              <div className="paper-brief-state-box">
                <span
                  className="material-symbols-outlined mindmap-spin"
                  style={{ fontSize: "38px", color: "#5138d6" }}
                >
                  progress_activity
                </span>
                <strong>AI đang đọc và tổng hợp Phiếu Tóm tắt Học thuật...</strong>
                <span style={{ fontSize: "12.5px" }}>
                  Hệ thống tự động ưu tiên toàn văn PDF (hoặc bóc tách trực tiếp nếu sẵn có) để trích bài toán, phương pháp và kết quả.
                </span>
              </div>
            ) : paperSummaryError ? (
              <div className="paper-brief-state-box">
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "40px", color: "#dc2626" }}
                >
                  error
                </span>
                <strong style={{ color: "#b91c1c" }}>{paperSummaryError}</strong>
                <button
                  type="button"
                  onClick={regeneratePaperSummaryBrief}
                  className="mindmap-action-btn primary"
                >
                  Thử tạo lại tóm tắt
                </button>
              </div>
            ) : paperSummaryData ? (
              <SummaryBriefSheetContent
                brief={paperSummaryData}
                citationIeee={citationData.ieee}
                citationApa={citationData.apa}
              />
            ) : null}
          </div>
        </div>
      </div>

      {paperSummaryData &&
        createPortal(
          <div className="paper-summary-print-portal" aria-hidden="true">
            <SummaryBriefSheetContent
              brief={paperSummaryData}
              citationIeee={citationData.ieee}
              citationApa={citationData.apa}
            />
          </div>,
          document.body,
        )}
    </>
  );
};
