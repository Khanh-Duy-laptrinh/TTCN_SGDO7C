import { useState, useEffect, useMemo, useRef } from "react";
import { useParams, useLocation, useNavigate, Link } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { API_BASE } from "../context/features/useProjectFeature";
import {
  extractUniqueAffiliations,
  formatAcademicCitation,
  hasValidPdfUrl,
  normalizeDocumentRecord,
} from "../utils/academic";
import "../styles/pages/PaperDetailPage.css";

const SELECTED_PAPER_KEY = "research.selectedPaper";

const CITATION_STYLES = [
  { key: "IEEE", label: "Chuẩn IEEE", hint: "Dạng số thứ tự [1], thông dụng nhất trong Kỹ thuật & CNTT" },
  { key: "APA", label: "Chuẩn APA 7th", hint: "Tác giả, (Năm), phổ biến trong Khoa học Xã hội & Y sinh" },
  { key: "BIBTEX", label: "BibTeX", hint: "Mã nguồn trích dẫn dùng trực tiếp cho LaTeX / Overleaf" },
];

const PaperDetailPage = () => {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const {
    papers,
    openAddPaperModal,
    openPaperSummaryPdfModal,
    getCachedPaperSummaryBrief,
    showToast,
    setAiOpen,
    setAiContext,
    setAiScope,
    setAiSuggestions,
    sendAiMessage,
  } = useApp();

  // State điều khiển tab chi tiết, chuẩn trích dẫn, dữ liệu tải từ API và trạng thái khóa quyền
  const [activeTab, setActiveTab] = useState("abstract");
  const [citationStyle, setCitationStyle] = useState("IEEE");
  const [apiPaper, setApiPaper] = useState(null);
  const [fetchingDetail, setFetchingDetail] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [generatedBrief, setGeneratedBrief] = useState(null);
  const tabsWrapperRef = useRef(null);

  const decodedId = id ? decodeURIComponent(id) : "";

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Đọc và chuẩn hóa bài báo theo thứ tự ưu tiên + hỗ trợ F5 qua Backend API
  // - Cách hoạt động :
  //   1. Dữ liệu truyền trực tiếp từ Router state hoặc vừa tải về qua GET /api/research/:id
  //   2. Cache trong sessionStorage (research.selectedPaper) nếu khớp ID/DOI
  //   3. Khả năng tương thích dữ liệu cục bộ nếu có
  //   4. Nếu URL là ID số nguyên trong DB -> tự động gọi API làm mới dữ liệu thật
  // - Lưu ý          : Toàn bộ đầu ra đi qua normalizeDocumentRecord để tách bạch PDF & DOI
  // --------------------------------------------------------------------------
  const cachedOrLocalPaper = useMemo(() => {
    if (location.state?.paper) {
      return normalizeDocumentRecord(location.state.paper);
    }

    try {
      const stored = sessionStorage.getItem(SELECTED_PAPER_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed) {
          if (
            !decodedId ||
            String(parsed.id) === decodedId ||
            parsed.doi === decodedId ||
            parsed.openalexId === decodedId ||
            String(parsed.id) === String(id)
          ) {
            return normalizeDocumentRecord(parsed);
          }
        }
      }
    } catch (e) {
      console.error("Lỗi khi đọc selectedPaper từ sessionStorage:", e);
    }

    if (decodedId && Array.isArray(papers)) {
      const found = papers.find(
        (p) =>
          String(p.id) === decodedId ||
          String(p.id) === String(id) ||
          p.doi === decodedId ||
          p.doi === id,
      );
      if (found) return normalizeDocumentRecord(found);
    }

    return null;
  }, [location.state?.paper, decodedId, id, papers]);

  // Nếu URL là ID số nguyên (bài đã lưu trong DB), gọi GET /api/research/:id khi chưa có cache hoặc để làm mới dự án liên kết
  useEffect(() => {
    setAccessDenied(false);
    setApiPaper(null);
    const isNumericDbId = /^\d+$/.test(decodedId);
    if (!isNumericDbId) return undefined;

    let cancelled = false;
    const loadFromBackend = async () => {
      if (!cachedOrLocalPaper) {
        setFetchingDetail(true);
      }
      setFetchError("");
      try {
        const res = await fetch(`${API_BASE}/api/research/${decodedId}`, {
          credentials: "include",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 403) {
            if (!cancelled) {
              setAccessDenied(true);
              setApiPaper(null);
              setFetchError(
                data.message ||
                  "Bạn không có quyền truy cập vào tài liệu nội bộ hoặc tài liệu giới hạn này.",
              );
              try {
                sessionStorage.removeItem(SELECTED_PAPER_KEY);
              } catch {
                // Bỏ qua lỗi xóa storage
              }
            }
            return;
          }
          if (!cachedOrLocalPaper && !cancelled) {
            setFetchError(
              data.message || "Không tìm thấy thông tin bài báo trong hệ thống.",
            );
          }
          return;
        }
        if (!cancelled) {
          const normalized = normalizeDocumentRecord(data);
          setAccessDenied(false);
          setApiPaper(normalized);
          try {
            sessionStorage.setItem(SELECTED_PAPER_KEY, JSON.stringify(normalized));
          } catch (e) {
            console.error("Lỗi lưu selectedPaper:", e);
          }
        }
      } catch {
        if (!cancelled && !cachedOrLocalPaper) {
          setFetchError("Không thể kết nối máy chủ để tải thông tin bài báo.");
        }
      } finally {
        if (!cancelled) {
          setFetchingDetail(false);
        }
      }
    };

    loadFromBackend();
    return () => {
      cancelled = true;
    };
  }, [decodedId]);

  // Cập nhật ngay danh sách dự án liên kết khi người dùng vừa Lưu / Gỡ bài báo
  useEffect(() => {
    const handleRefUpdated = async (event) => {
      const detail = event?.detail || {};
      const targetId =
        apiPaper?.researchDocumentId ||
        cachedOrLocalPaper?.researchDocumentId ||
        (/^\d+$/.test(decodedId) ? Number(decodedId) : null) ||
        detail.savedData?.research_document_id;

      if (targetId) {
        try {
          const res = await fetch(`${API_BASE}/api/research/${targetId}`, {
            credentials: "include",
          });
          if (res.ok) {
            const data = await res.json();
            const normalized = normalizeDocumentRecord(data);
            setApiPaper(normalized);
            sessionStorage.setItem(
              SELECTED_PAPER_KEY,
              JSON.stringify(normalized),
            );
          }
        } catch {
          // Bỏ qua lỗi mạng nền
        }
      }
    };

    window.addEventListener("openresearch:reference-updated", handleRefUpdated);
    return () =>
      window.removeEventListener(
        "openresearch:reference-updated",
        handleRefUpdated,
      );
  }, [apiPaper?.researchDocumentId, cachedOrLocalPaper?.researchDocumentId, decodedId]);

  // Ưu tiên dữ liệu mới nhất từ API, fallback cache; trả null nếu bị chặn quyền 403
  const paper = accessDenied ? null : apiPaper || cachedOrLocalPaper;

  // Khởi tạo và tự động cập nhật bản tóm tắt AI khi vừa tạo Phiếu Tóm tắt
  useEffect(() => {
    if (!paper) {
      setGeneratedBrief(null);
      return undefined;
    }
    const cached = getCachedPaperSummaryBrief(paper);
    setGeneratedBrief(cached || null);

    const handleBriefGenerated = (event) => {
      const detail = event?.detail;
      if (!detail?.brief) return;
      const matchDocId =
        paper.researchDocumentId &&
        detail.docId &&
        Number(detail.docId) === Number(paper.researchDocumentId);
      const matchTitle =
        detail.brief.title &&
        paper.title &&
        detail.brief.title.trim().toLowerCase() === paper.title.trim().toLowerCase();
      if (matchDocId || matchTitle) {
        setGeneratedBrief(detail.brief);
      }
    };

    window.addEventListener("openresearch:paper-summary-generated", handleBriefGenerated);
    return () => {
      window.removeEventListener("openresearch:paper-summary-generated", handleBriefGenerated);
    };
  }, [paper, getCachedPaperSummaryBrief]);

  useEffect(() => {
    if (paper) {
      try {
        sessionStorage.setItem(SELECTED_PAPER_KEY, JSON.stringify(paper));
      } catch (e) {
        console.error("Lỗi khi ghi selectedPaper vào sessionStorage:", e);
      }
    }
  }, [paper]);

  const normalizedAuthors = useMemo(() => paper?.authors || [], [paper?.authors]);
  const affiliations = useMemo(
    () => extractUniqueAffiliations(normalizedAuthors),
    [normalizedAuthors],
  );

  const bibtexContent = useMemo(
    () => (paper ? formatAcademicCitation(paper, "BIBTEX") : ""),
    [paper],
  );
  const activeCitationText = useMemo(
    () => (paper ? formatAcademicCitation(paper, citationStyle) : ""),
    [paper, citationStyle],
  );

  const aiSummary = useMemo(() => {
    if (generatedBrief?.research_problem) {
      return {
        researchProblem: generatedBrief.research_problem,
        methodology: generatedBrief.methodology,
        practicalSignificance: generatedBrief.practical_relevance,
      };
    }
    if (paper?.aiSummary && paper.aiSummary.researchProblem) {
      return paper.aiSummary;
    }
    return null;
  }, [generatedBrief, paper?.aiSummary]);

  useEffect(() => {
    setAiScope({
      projectId: null,
      projectCode: "",
      projectName: "",
      paperId: null,
    });
  }, [setAiScope]);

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

  if (fetchingDetail && !paper) {
    return (
      <div className="paper-detail-page" style={{ textAlign: "center", paddingTop: "5rem" }}>
        <span
          className="material-symbols-outlined dashboard-pulse"
          style={{ fontSize: "40px", color: "#5138d6" }}
        >
          progress_activity
        </span>
        <p style={{ marginTop: "0.75rem", color: "#64748b", fontSize: "0.875rem" }}>
          Đang tải chi tiết tài liệu khoa học...
        </p>
      </div>
    );
  }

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
            {accessDenied ? "lock" : "article_off"}
          </span>
          <h2
            style={{
              fontSize: "1.25rem",
              fontWeight: 600,
              color: "#1e293b",
              marginTop: "1rem",
            }}
          >
            {accessDenied
              ? "Không có quyền truy cập tài liệu"
              : "Không tìm thấy thông tin bài báo khoa học"}
          </h2>
          <p
            style={{
              color: "#64748b",
              fontSize: "0.875rem",
              marginTop: "0.5rem",
              lineHeight: 1.5,
            }}
          >
            {fetchError ||
              "Không có dữ liệu bài báo trong phiên làm việc hiện tại hoặc bài báo không tồn tại. Vui lòng quay lại trung tâm tìm kiếm."}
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
              <span>Quay lại Trung tâm Tìm kiếm</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Sao chép chuỗi trích dẫn học thuật (IEEE / APA / BibTeX) vào clipboard
  const handleCopyCitation = (text, label) => {
    navigator.clipboard.writeText(text);
    showToast(`Đã sao chép trích dẫn chuẩn ${label} vào bộ nhớ tạm!`, "success");
  };

  // Chuyển sang Tab Trích dẫn và cuộn mượt tới khung trích dẫn
  const handleOpenCitationBox = () => {
    setActiveTab("citation");
    tabsWrapperRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Mở khung Chat AI ở chế độ tóm tắt bài báo đang xem
  const handleAiSummarize = () => {
    setAiOpen(true);
    sendAiMessage(`Tóm tắt các đóng góp cốt lõi của bài báo "${paper.title}"`, {
      mode: "PAPER_SUMMARY",
      projectId: null,
      docId: paper.researchDocumentId || null,
      paperSnapshot: {
        id: paper.researchDocumentId || 0,
        title: paper.title || "",
        authors_text: normalizedAuthors.map((a) => a.name).filter(Boolean).join(", "),
        publication_year: Number(paper.year) || 0,
        venue: paper.venue || "",
        doi: paper.doi || "",
        abstract: paper.abstract || "",
      },
    });
  };

  const hasPdf = hasValidPdfUrl(paper.pdfUrl);
  const doiUrl = paper.doi ? `https://doi.org/${paper.doi}` : paper.documentUrl;

  return (
    <div className="paper-detail-page">
      {/* Breadcrumb & Contextual Academic Badges */}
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
            Tìm kiếm &amp; Học liệu
          </Link>
          <span className="paper-breadcrumb-separator">/</span>
          <span className="paper-breadcrumb-current">{paper.title}</span>
        </nav>

        <div className="paper-detail-badges-group">
          <span className="paper-citation-count-pill">
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "14px" }}
            >
              format_quote
            </span>
            {(paper.citationCount || 0).toLocaleString("vi-VN")} lượt trích dẫn
          </span>

          {/* Toán tử 3 ngôi ? : hiển thị huy hiệu Truy cập mở (Open Access) + hạng OA hoặc Tài liệu tiêu chuẩn từ biến paper */}
          {paper.openAccess ? (
            <>
              <span className="paper-openaccess-pill">
                <span className="paper-openaccess-dot" />
                Truy cập mở (Open Access)
              </span>
              {paper.oaStatus && (
                <span className="paper-oa-tier-badge">
                  Hạng {paper.oaStatus}
                </span>
              )}
            </>
          ) : (
            <span
              className="paper-openaccess-pill"
              style={{ background: "#f1f5f9", color: "#64748b", borderColor: "#e2e8f0" }}
            >
              Tài liệu tiêu chuẩn
            </span>
          )}

          {/* Điều kiện &&: hiện huy hiệu quyền xem 3 cấp nếu tài liệu ở mức Giới hạn (RESTRICTED) hoặc Nội bộ dự án (PROJECT) */}
          {paper.visibilityScope === "RESTRICTED" && (
            <span
              className="paper-openaccess-pill"
              style={{ background: "#fef3c7", color: "#92400e", borderColor: "#fde68a" }}
            >
              Giới hạn ({Math.max(1, (paper.allowedUserIds || []).length)} người xem)
            </span>
          )}
          {paper.visibilityScope === "PROJECT" && (
            <span
              className="paper-openaccess-pill"
              style={{ background: "#eef2ff", color: "#3730a3", borderColor: "#c7d2fe" }}
            >
              Nội bộ dự án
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
              <a
                href={`https://doi.org/${paper.doi}`}
                target="_blank"
                rel="noopener noreferrer"
                className="paper-hero-doi-link"
              >
                DOI: {paper.doi}
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "13px" }}
                >
                  open_in_new
                </span>
              </a>
            )}
            {paper.year && (
              <>
                <span className="paper-hero-dot">•</span>
                <span className="paper-hero-year">
                  Năm xuất bản: <strong>{paper.year}</strong>
                </span>
              </>
            )}
            <span className="paper-hero-dot">•</span>
            <span className="paper-hero-year">
              {paper.inSystem ? "Đã lưu trong hệ thống" : "Nguồn: OpenAlex"}
            </span>
          </div>

          <h1 className="paper-hero-title">{paper.title}</h1>

          <div className="paper-hero-authors-wrap">
            <div className="paper-hero-authors">
              {normalizedAuthors.length > 0 ? (
                normalizedAuthors.map((author, index) => (
                  <span
                    key={`${author.name}-${index}`}
                    className="paper-hero-author"
                    title={author.affiliation || author.name}
                  >
                    {author.name}
                    {author.orcid && (
                      <a
                        href={
                          author.orcid.startsWith("http")
                            ? author.orcid
                            : `https://orcid.org/${author.orcid}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="paper-orcid-link"
                        title="Hồ sơ ORCID tác giả"
                      >
                        [ORCID]
                      </a>
                    )}
                    {index < normalizedAuthors.length - 1 ? "," : ""}
                  </span>
                ))
              ) : (
                <span style={{ color: "#64748b" }}>Chưa có thông tin tác giả</span>
              )}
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

            {Array.isArray(paper.projects) && paper.projects.length > 0 && (
              <div className="paper-linked-projects-row">
                <span>Đang lưu trong dự án:</span>
                {paper.projects.map((proj) => (
                  <button
                    key={proj.project_id}
                    type="button"
                    onClick={() => navigate(`/projects/${proj.project_id}`)}
                    className="paper-linked-project-chip"
                    title={proj.project_name}
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "13px" }}
                    >
                      folder
                    </span>
                    {proj.project_code} — {proj.project_name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="paper-hero-actions-bar">
          <div className="paper-hero-btn-group">
            {(() => {
              // Xác định bài báo đã lưu ở dự án nào chưa để đổi trạng thái nút
              const savedProjects = Array.isArray(paper.projects)
                ? paper.projects
                : [];
              const isSaved = savedProjects.length > 0;
              return (
                <button
                  type="button"
                  onClick={() => openAddPaperModal(paper)}
                  className={isSaved ? "paper-btn-saved" : "paper-btn-primary"}
                  title={
                    isSaved
                      ? `Bài báo đang lưu tại ${savedProjects.length} dự án — bấm để quản lý`
                      : "Thêm bài báo vào dự án nghiên cứu"
                  }
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "18px" }}
                  >
                    {isSaved ? "bookmark_added" : "folder_special"}
                  </span>
                  <span>
                    {isSaved
                      ? `Đã lưu (${savedProjects.length} dự án)`
                      : "Thêm vào Dự án nghiên cứu"}
                  </span>
                </button>
              );
            })()}

            {/* CHỈ hiện nút Xem / Tải PDF khi có URL PDF thực sự hợp lệ */}
            {hasPdf && (
              <a
                href={paper.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="paper-btn-secondary"
              >
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "18px", color: "#dc2626" }}
                >
                  picture_as_pdf
                </span>
                <span>Xem / Tải PDF</span>
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "14px", color: "#94a3b8" }}
                >
                  open_in_new
                </span>
              </a>
            )}

            {/* Tách riêng nút Trang gốc nhà xuất bản / DOI */}
            {doiUrl && (
              <a
                href={doiUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="paper-btn-secondary"
              >
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "18px", color: "#475569" }}
                >
                  language
                </span>
                <span>Trang gốc bài báo</span>
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "14px", color: "#94a3b8" }}
                >
                  open_in_new
                </span>
              </a>
            )}

            {/* Nút cuộn xuống hộp Trích dẫn (IEEE / APA / BibTeX) */}
            <button
              type="button"
              onClick={handleOpenCitationBox}
              className="paper-btn-secondary"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "18px", color: "#5138d6" }}
              >
                format_quote
              </span>
              <span>Trích dẫn (IEEE / APA / BibTeX)</span>
            </button>
          </div>

          {/* AI Summarize & Export PDF Brief Buttons */}
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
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
              <span>Hỏi đáp Tóm tắt AI</span>
            </button>
            {/* Nút mở modal tạo và xuất Phiếu Tóm tắt Học thuật PDF A4 */}
            <button
              type="button"
              onClick={() => openPaperSummaryPdfModal(paper)}
              className="paper-btn-secondary"
              title="Tạo Phiếu Tóm tắt Học thuật & Lưu thành tệp PDF A4"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "18px", color: "#5138d6" }}
              >
                picture_as_pdf
              </span>
              <span>Xuất PDF Tóm tắt</span>
            </button>
          </div>
        </div>
      </div>

      {/* Three-Tab Section */}
      <div className="paper-tabs-wrapper" ref={tabsWrapperRef}>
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
            <span>Tóm tắt &amp; Phân tích AI</span>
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
            <span>Thông tin xuất bản</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("citation")}
            className={`paper-tab-btn ${activeTab === "citation" ? "active" : ""}`}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              format_quote
            </span>
            <span>Trích dẫn học thuật</span>
          </button>
        </div>

        {/* Tab 1: Abstract & AI Academic Summary */}
        {activeTab === "abstract" && (
          <div className="paper-tab-pane">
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
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => openPaperSummaryPdfModal(paper)}
                    className="paper-btn-secondary"
                    style={{ padding: "0.3rem 0.65rem", fontSize: "11px" }}
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "14px", color: "#5138d6" }}
                    >
                      picture_as_pdf
                    </span>
                    <span>Xuất PDF Tóm tắt</span>
                  </button>
                  <span className="paper-ai-summary-tag">Academic Summary</span>
                </div>
              </div>

              {/* Toán tử 3 ngôi ? : kiểm tra aiSummary (từ state generatedBrief hoặc dữ liệu lưu sẵn) để hiện 3 thẻ AI hoặc hộp CTA */}
              {aiSummary ? (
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
              ) : (
                <div className="paper-ai-cta-box">
                  <p className="paper-ai-cta-text">
                    Tài liệu này chưa có bản tóm tắt AI lưu sẵn. Nhấn{" "}
                    <strong>Tóm tắt bằng AI ngay</strong> để Trợ lý AI phân tích
                    vấn đề nghiên cứu, phương pháp luận và đóng góp thực tiễn trực
                    tiếp từ bài báo.
                  </p>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() => openPaperSummaryPdfModal(paper)}
                      className="paper-ai-cta-btn"
                    >
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "16px" }}
                      >
                        picture_as_pdf
                      </span>
                      <span>Tạo &amp; Xuất PDF Tóm tắt</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleAiSummarize}
                      className="paper-btn-secondary"
                      style={{ padding: "0.48rem 0.85rem", fontSize: "0.8125rem" }}
                    >
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "16px", color: "#5138d6" }}
                      >
                        auto_awesome
                      </span>
                      <span>Hỏi AI trong Chat</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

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
                  "Chưa có nội dung tóm tắt chi tiết cho bài báo này từ nguồn dữ liệu."}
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
                  {(paper.volume || paper.issue) && (
                    <div className="paper-dl-row">
                      <dt className="paper-dl-term">Tập / Số xuất bản</dt>
                      <dd className="paper-dl-desc">
                        {[paper.volume ? `Tập ${paper.volume}` : "", paper.issue ? `Số ${paper.issue}` : ""]
                          .filter(Boolean)
                          .join(" • ")}
                      </dd>
                    </div>
                  )}
                  {(paper.firstPage || paper.lastPage) && (
                    <div className="paper-dl-row">
                      <dt className="paper-dl-term">Trang tài liệu</dt>
                      <dd className="paper-dl-desc">
                        {paper.firstPage && paper.lastPage && paper.firstPage !== paper.lastPage
                          ? `${paper.firstPage}–${paper.lastPage}`
                          : paper.firstPage || paper.lastPage}
                      </dd>
                    </div>
                  )}
                  {paper.publisher && (
                    <div className="paper-dl-row">
                      <dt className="paper-dl-term">Nhà xuất bản</dt>
                      <dd className="paper-dl-desc">{paper.publisher}</dd>
                    </div>
                  )}
                  {paper.issn && (
                    <div className="paper-dl-row">
                      <dt className="paper-dl-term">Mã ISSN</dt>
                      <dd className="paper-dl-desc" style={{ fontFamily: "monospace" }}>
                        {paper.issn}
                      </dd>
                    </div>
                  )}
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
                    <dt className="paper-dl-term">Số lượt trích dẫn</dt>
                    <dd className="paper-dl-desc" style={{ fontWeight: 700, color: "#b45309" }}>
                      {(paper.citationCount || 0).toLocaleString("vi-VN")}
                    </dd>
                  </div>
                  <div className="paper-dl-row">
                    <dt className="paper-dl-term">Chế độ truy cập</dt>
                    <dd className="paper-dl-desc">
                      {paper.openAccess
                        ? `Truy cập mở${paper.oaStatus ? ` (${paper.oaStatus.toUpperCase()})` : ""}`
                        : "Tiêu chuẩn / Đóng phí"}
                    </dd>
                  </div>
                  <div className="paper-dl-row">
                    <dt className="paper-dl-term">File PDF toàn văn</dt>
                    <dd className="paper-dl-desc">
                      {hasPdf ? (
                        <a
                          href={paper.pdfUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: "#5138d6", fontWeight: 600 }}
                        >
                          Có sẵn (Mở PDF)
                        </a>
                      ) : (
                        <span style={{ color: "#64748b" }}>Không khả dụng</span>
                      )}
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
                        Đơn vị công tác / Tổ chức nghiên cứu:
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
                  onClick={() => handleCopyCitation(bibtexContent, "BibTeX")}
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

        {/* Tab 3: Hộp Trích dẫn 3 chuẩn (đọc useState citationStyle và chuỗi đã format từ useMemo activeCitationText) */}
        {activeTab === "citation" && (
          <div className="paper-tab-pane">
            <div className="paper-citation-styles-card">
              <div className="paper-citation-style-tabs">
                <div className="paper-citation-style-group" role="tablist">
                  {CITATION_STYLES.map((st) => (
                    <button
                      key={st.key}
                      type="button"
                      role="tab"
                      aria-selected={citationStyle === st.key}
                      onClick={() => setCitationStyle(st.key)}
                      className={`paper-citation-style-btn ${citationStyle === st.key ? "is-active" : ""}`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    handleCopyCitation(activeCitationText, citationStyle)
                  }
                  className="paper-btn-primary"
                  style={{ padding: "0.45rem 0.9rem", fontSize: "0.75rem" }}
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px" }}
                  >
                    content_copy
                  </span>
                  <span>Sao chép trích dẫn {citationStyle}</span>
                </button>
              </div>

              <p style={{ margin: 0, fontSize: "0.75rem", color: "#64748b" }}>
                {
                  CITATION_STYLES.find((st) => st.key === citationStyle)
                    ?.hint
                }
              </p>

              {/* Toán tử 3 ngôi ? : hiện thẻ <pre> code nếu chọn BibTeX, hoặc khung văn bản chuẩn cho IEEE / APA 7th */}
              {citationStyle === "BIBTEX" ? (
                <pre className="paper-bibtex-code">{activeCitationText}</pre>
              ) : (
                <div className="paper-citation-preview-box">
                  {activeCitationText}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export { PaperDetailPage };
