import { useState, useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { Badge } from "../components/common/Badge";
import { API_BASE } from "../context/features/useProjectFeature";
import "../styles/pages/PaperSearchPage.css";

const SEARCH_SESSION_KEY = "research.paperSearch";
const SELECTED_PAPER_KEY = "research.selectedPaper";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: tạo đối tượng chứ các thuộc tính của filter
// - Cách hoạt động : dùng để gom các điều kiện lọc vào query
// - Lưu ý          : Không có
// --------------------------------------------------------------------------

const EMPTY_FILTERS = {
  keyword: "",
  doi: "",
  author_name: "",
  venue: "",
  year_from: "",
  year_to: "",
  min_citations: "",
  is_open_access: "",
  page: 1,
  page_size: 20,
  sort_by: "year",
  order: "desc",
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: chuẩn hóa dữ liệu
// - Cách hoạt động : Chuyển đổi dữ liệu tới từ backend sang dữ liệu object thống nhất trên giao diện
// - Lưu ý          : Không có
// --------------------------------------------------------------------------

const normalizeSearchResult = (item = {}) => {
  let rawAuthors = [];

  if (Array.isArray(item.authors)) {
    rawAuthors = item.authors;
  } else if (typeof item.authors === "string" && item.authors.trim()) {
    // chuỗi dạng [{"name": "Nguyễn Văn A", "affiliation": "ĐH Bách Khoa"}]
    try {
      const parsed = JSON.parse(item.authors);
      rawAuthors = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    } catch {
      // nếu như dữ liệu vào chỉ là chuỗi thường như "Nguyễn Văn A, Trần Thị B" thì sẽ vào catch
      const separator = item.authors.includes(";") ? ";" : ","; // tìm dấu phân cách giữa các tác giả
      rawAuthors = item.authors.split(separator); // tách chuỗi thành mảng các tác giả bằng dấu separator vừa tìm được
    }
  }

  const authors = rawAuthors
    .filter(Boolean) // loại bỏ các giá trị null, undefined, rỗng
    .map((author) => {
      if (typeof author === "string") {
        return { name: author.trim(), affiliation: "" };
      }

      if (typeof author === "object") {
        const name = String(author.name || author.display_name || "").trim();

        return {
          name,
          affiliation: author.affiliation || "",
        };
      }

      return null;
    })
    .filter((author) => author?.name); // lọc lần cuối chỉ giữ lại các tác giả có tên

  const publicationYear = Number(item.publication_year);

  return {
    id: item.id || item.doi || item.document_url || "",
    title: item.title?.trim() || "Untitled",
    authors,
    doi: item.doi || "",
    venue: item.venue || "",
    year:
      Number.isInteger(publicationYear) && publicationYear > 0
        ? publicationYear
        : null,
    openAccess:
      typeof item.is_open_access === "boolean"
        ? item.is_open_access
        : item.is_open_access === "true",
    abstract: item.abstract || "",
    pdfUrl: item.file_url || item.document_url || "",
  };
};

const PaperSearchPage = () => {
  const {
    openAddPaperModal, // Mở cửa sổ popup để lưu bài báo này vào một dự án.
    setAiContext, // Cập nhật ngữ cảnh hiện tại và gợi ý câu hỏi cho chatbot AI bên khung phải.
    setAiSuggestions,
    sendAiMessage, // Gửi trực tiếp một câu lệnh phân tích sang Chatbot AI.
    showToast, // Bật thông báo Toast (thành công/lỗi) ở góc màn hình.
  } = useApp();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const initialQuery = searchParams.get("q") || "";
  const [query, setQuery] = useState(initialQuery); //Chuỗi ký tự nhập trên ô tìm kiếm to ở đầu trang
  const [showFilters, setShowFilters] = useState(false); // Bật (true) / tắt (false) panel bộ lọc nâng cao.
  const [filters, setFilters] = useState(EMPTY_FILTERS); // Chứa toàn bộ tiêu chí lọc chi tiết đang chọn.
  const [searchResults, setSearchResults] = useState([]); // Mảng danh sách bài báo hiển thị.
  const [totalResults, setTotalResults] = useState(0); //Tổng số bài báo tìm được từ API.
  const [isLoading, setIsLoading] = useState(false);
  const filterLauncherRef = useRef(null); //Gắn vào nút và panel bộ lọc để phát hiện khi người dùng bấm chuột ra ngoài thì tự đóng bộ lọc.

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: useEffect lắng nghe sự kiện toàn màn hình line 77 - 97
  // - Cách hoạt động : thay đổi các state và ui hiển thị khi có sự kiện sảy ra
  // - Lưu ý          : Không có
  // --------------------------------------------------------------------------

  useEffect(() => {
    /* Khi showFilters đang mở: Nếu người dùng click chuột ra ngoài vùng bộ lọc (pointerdown) 
    hoặc bấm phím Escape, bộ lọc nâng cao sẽ tự động đóng lại.*/
    if (!showFilters) return undefined;

    const handlePointerDown = (event) => {
      if (!filterLauncherRef.current?.contains(event.target)) {
        setShowFilters(false); // Nếu click ra ngoài vùng bộ lọc, đóng bộ lọc.
      }
    };

    // nhấn phím Escape để đóng bộ lọc
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setShowFilters(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      // clean up cái event listener khi component unmount hoặc showFilters thay đổi
      // nếu đóng bộ lọc hoặc unmount component thì remove event listener để tránh rò rỉ bộ nhớ
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showFilters]);

  const searchDocuments = async (filterValues, currentQuery = "") => {
    setIsLoading(true);
    const params = new URLSearchParams();
    Object.entries(filterValues).forEach(([key, value]) => {
      // chuyển object của các filter thành các cặp key - value để
      // dùng trong query string gửi lên API
      if (value !== "" && value !== null && value !== undefined) {
        params.set(key, String(value));
      }
    });

    try {
      const response = await fetch(`${API_BASE}/api/research?${params}`, {
        credentials: "include",
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "Tìm kiếm tài liệu thất bại");
      }
      const normalized = (data.results || []).map(normalizeSearchResult); // lấy danh sách kết quả
      // nếu không có thì dùng mảng rỗng, sau đó chuẩn hóa từng kết quả về dạng object thống nhất.
      setSearchResults(normalized); //cập nhật danh sách bài báo hiển thị.
      const total = data.total !== undefined ? data.total : normalized.length;
      setTotalResults(total);

      // Lưu nguyên kết quả vào sessionStorage
      try {
        const sessionPayload = {
          query: currentQuery || filterValues.keyword || "",
          filters: filterValues,
          results: normalized,
          total: total,
        };
        sessionStorage.setItem(SEARCH_SESSION_KEY, JSON.stringify(sessionPayload));
      } catch (err) {
        console.error("Lỗi khi lưu sessionStorage:", err);
      }
    } catch (error) {
      showToast(
        error.message || "Không thể kết nối máy chủ tìm kiếm.",
        "error",
      );
      setSearchResults([]);
      setTotalResults(0);
    } finally {
      setIsLoading(false);
    }
  };

  // đồng bộ cái q trên url thành query để hiển thị trên ô tìm kiếm to ở đầu trang
  useEffect(() => {
    const q = searchParams.get("q");
    if (q) setQuery(q);
  }, [searchParams]);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Kiểm tra sessionStorage trước khi gọi API
  // 1. Kiểm tra research.paperSearch trong sessionStorage.
  // 2. Nếu không có: Gọi API kéo danh sách mới và lưu vào session.
  // 3. Nếu đã có: Lấy dữ liệu trong session ra hiển thị, không gọi API.
  // --------------------------------------------------------------------------

  useEffect(() => {
    try {
      const cached = sessionStorage.getItem(SEARCH_SESSION_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && Array.isArray(parsed.results) && parsed.results.length > 0) {
          setQuery(parsed.query || "");
          setFilters(parsed.filters || EMPTY_FILTERS);
          setSearchResults(parsed.results);
          setTotalResults(
            parsed.total !== undefined ? parsed.total : parsed.results.length,
          );
          return;
        }
      }
    } catch (err) {
      console.error("Lỗi khi đọc sessionStorage:", err);
    }

    const initialFilters = {
      ...EMPTY_FILTERS,
      keyword: initialQuery,
    };
    setFilters(initialFilters);
    searchDocuments(initialFilters, initialQuery);
  }, []);

  useEffect(() => {
    setAiContext("Tìm kiếm bài báo khoa học");
    setAiSuggestions([
      "Tìm bài báo mới nhất về RAG trong y tế",
      "Đề xuất các nghiên cứu nền tảng về Transformer",
      "Giải thích sự khác biệt giữa BERT và GPT",
    ]);
  }, [setAiContext, setAiSuggestions]);

  const handleSearchSubmit = (e) => {
    e.preventDefault(); // Ngăn chặn reload trang khi submit form
    const newFilters = { ...EMPTY_FILTERS, keyword: query.trim() };
    setFilters(newFilters);
    searchDocuments(newFilters, query.trim());
  };

  const handleFilterChange = (key, value) => {
    // Cập nhật giá trị filter khi người dùng thay đổi input trong panel bộ lọc
    // gắn vào onChange của từng input/select trong panel bộ lọc
    setFilters((current) => ({ ...current, [key]: value }));
  };

  // hàm xử lý khi người dùng submit form bộ lọc nâng cao
  const handleFilterSubmit = (e) => {
    e.preventDefault();
    searchDocuments(filters, query.trim());
    setShowFilters(false);
  };

  const handleResetFilters = () => setFilters(EMPTY_FILTERS);

  // Điều hướng sang trang chi tiết bài báo kèm lưu sessionStorage và location.state
  const handleViewDetail = (paper) => {
    try {
      sessionStorage.setItem(SELECTED_PAPER_KEY, JSON.stringify(paper));
    } catch (err) {
      console.error("Lỗi khi lưu bài báo vào sessionStorage:", err);
    }
    navigate(`/papers/${encodeURIComponent(paper.id)}`, {
      state: { paper },
    });
  };

  const filtered = searchResults;
  return (
    <div className="paper-search-page">
      {/* Title */}
      <div className="paper-search-header">
        <h1 className="paper-search-title">Tìm kiếm bài báo khoa học</h1>
        <p className="paper-search-subtitle">
          Tra cứu tài liệu học thuật chuẩn mực
        </p>
      </div>

      {/* Prominent Search Bar */}
      <form onSubmit={handleSearchSubmit} className="paper-search-form">
        <div className="paper-search-input-wrap">
          <span className="material-symbols-outlined paper-search-input-icon">
            search
          </span>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Nhập tên bài báo, tác giả, từ khóa (ví dụ: Attention Is All You Need...)"
            aria-label="Nhập từ khóa tìm kiếm bài báo"
            className="paper-search-input"
          />
          <button type="submit" className="paper-search-submit-btn">
            Tìm kiếm
          </button>
        </div>
      </form>

      <div className="paper-filter-launcher" ref={filterLauncherRef}>
        <button
          type="button"
          className={`paper-filter-button ${showFilters ? "active" : ""}`}
          onClick={() => setShowFilters((current) => !current)}
          aria-expanded={showFilters}
        >
          <span className="material-symbols-outlined">tune</span>
          <span>Bộ lọc nâng cao</span>
        </button>

        {showFilters && (
          <form className="paper-filter-panel" onSubmit={handleFilterSubmit}>
            <div className="paper-filter-heading">
              <div>
                <span className="paper-filter-title">Bộ lọc tài liệu</span>
                <p className="paper-filter-description">
                  Kết hợp nhiều tiêu chí để thu hẹp kết quả tìm kiếm.
                </p>
              </div>
              <button
                type="button"
                className="paper-filter-close"
                onClick={() => setShowFilters(false)}
                aria-label="Đóng bộ lọc"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div className="paper-filter-content">
              <div className="paper-filter-section">
                <span className="paper-filter-section-title">
                  Từ khóa &amp; định danh
                </span>
                <div className="paper-filter-grid">
                  <label className="paper-filter-field paper-filter-field-wide">
                    <span>Từ khóa</span>
                    <input
                      value={filters.keyword}
                      onChange={(e) =>
                        handleFilterChange("keyword", e.target.value)
                      }
                      placeholder="Tên bài báo, nội dung, tác giả..."
                    />
                  </label>
                  <label className="paper-filter-field">
                    <span>DOI</span>
                    <input
                      value={filters.doi}
                      onChange={(e) =>
                        handleFilterChange("doi", e.target.value)
                      }
                      placeholder="10.xxxx/xxxx"
                    />
                  </label>
                </div>
              </div>

              <div className="paper-filter-section">
                <span className="paper-filter-section-title">
                  Thông tin học thuật
                </span>
                <div className="paper-filter-grid">
                  <label className="paper-filter-field">
                    <span>Tác giả</span>
                    <input
                      value={filters.author_name}
                      onChange={(e) =>
                        handleFilterChange("author_name", e.target.value)
                      }
                      placeholder="Tên tác giả"
                    />
                  </label>
                  <label className="paper-filter-field">
                    <span>Tạp chí / Hội nghị</span>
                    <input
                      value={filters.venue}
                      onChange={(e) =>
                        handleFilterChange("venue", e.target.value)
                      }
                      placeholder="Venue"
                    />
                  </label>
                  <div className="paper-filter-field paper-year-range">
                    <span>Khoảng năm công bố</span>
                    <div className="paper-year-range-inputs">
                      <input
                        type="number"
                        min="1900"
                        max="2100"
                        value={filters.year_from}
                        onChange={(e) =>
                          handleFilterChange("year_from", e.target.value)
                        }
                        placeholder="Từ"
                        aria-label="Năm từ"
                      />
                      <span>—</span>
                      <input
                        type="number"
                        min="1900"
                        max="2100"
                        value={filters.year_to}
                        onChange={(e) =>
                          handleFilterChange("year_to", e.target.value)
                        }
                        placeholder="Đến"
                        aria-label="Năm đến"
                      />
                    </div>
                  </div>
                  <label className="paper-filter-field">
                    <span>Số trích dẫn tối thiểu</span>
                    <input
                      type="number"
                      min="0"
                      value={filters.min_citations}
                      onChange={(e) =>
                        handleFilterChange("min_citations", e.target.value)
                      }
                      placeholder="0"
                    />
                  </label>
                  <label className="paper-filter-field">
                    <span>Chế độ truy cập</span>
                    <select
                      value={filters.is_open_access}
                      onChange={(e) =>
                        handleFilterChange("is_open_access", e.target.value)
                      }
                    >
                      <option value="">Tất cả</option>
                      <option value="true">Chỉ Open Access</option>
                      <option value="false">Không Open Access</option>
                    </select>
                  </label>
                </div>
              </div>

              <div className="paper-filter-section">
                <span className="paper-filter-section-title">
                  Hiển thị &amp; sắp xếp
                </span>
                <div className="paper-filter-grid paper-filter-grid-compact">
                  <label className="paper-filter-field">
                    <span>Sắp xếp theo</span>
                    <select
                      value={filters.sort_by}
                      onChange={(e) =>
                        handleFilterChange("sort_by", e.target.value)
                      }
                    >
                      <option value="">Mới nhất / liên quan</option>
                      <option value="year">Năm công bố</option>
                      <option value="citations">Số trích dẫn</option>
                      <option value="title">Tên tài liệu</option>
                    </select>
                  </label>
                  <label className="paper-filter-field">
                    <span>Thứ tự</span>
                    <select
                      value={filters.order}
                      onChange={(e) =>
                        handleFilterChange("order", e.target.value)
                      }
                    >
                      <option value="desc">Giảm dần</option>
                      <option value="asc">Tăng dần</option>
                    </select>
                  </label>
                  <label className="paper-filter-field">
                    <span>Số kết quả</span>
                    <select
                      value={filters.page_size}
                      onChange={(e) =>
                        handleFilterChange("page_size", Number(e.target.value))
                      }
                    >
                      <option value={10}>10 bài</option>
                      <option value={20}>20 bài</option>
                      <option value={50}>50 bài</option>
                    </select>
                  </label>
                </div>
              </div>
            </div>

            <div className="paper-filter-actions">
              <button
                type="button"
                className="paper-filter-reset"
                onClick={handleResetFilters}
              >
                Xóa bộ lọc
              </button>
              <button
                type="submit"
                className="paper-filter-submit"
                disabled={isLoading}
              >
                <span className="material-symbols-outlined">search</span>
                {isLoading ? "Đang tìm..." : "Tìm kiếm"}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Results Header */}
      <div className="paper-search-results-header">
        <div>
          {isLoading ? (
            "Đang tải dữ liệu"
          ) : (
            <>
              Tìm thấy{" "}
              <strong className="paper-results-count">{totalResults}</strong>{" "}
              bài báo khoa học phù hợp
            </>
          )}
        </div>
        <div className="paper-results-sort">
          <span>Sắp xếp theo:</span>
          <span className="paper-results-sort-value">
            Độ liên quan cao nhất
          </span>
        </div>
      </div>

      {/* Papers Results List */}
      <div className="paper-search-results-list">
        {isLoading ? (
          <div
            className="paper-search-loading"
            role="status"
            aria-live="polite"
          >
            <span className="paper-search-spinner" aria-hidden="true" />
            <div className="paper-search-loading-copy">
              <strong>Đang tải bài báo</strong>
              <span>Hệ thống đang truy vấn tài liệu học thuật...</span>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="paper-search-empty" role="status">
            <span className="material-symbols-outlined">search_off</span>
            <div>
              <strong>Không tìm thấy bài báo phù hợp</strong>
              <p>Thử thay đổi từ khóa hoặc mở rộng bộ lọc nâng cao.</p>
            </div>
          </div>
        ) : (
          filtered.map((paper) => (
            <div key={paper.id} className="paper-search-card">
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.5rem",
                }}
              >
                <div className="paper-card-meta">
                  {paper.openAccess && (
                    <Badge variant="open-access">Open Access</Badge>
                  )}
                  <span className="paper-card-doi">{paper.doi}</span>
                  <span className="paper-meta-dot">•</span>
                  <span className="paper-card-venue">{paper.venue}</span>
                  <span className="paper-meta-dot">•</span>
                  <span className="paper-card-year">{paper.year}</span>
                </div>

                <h3
                  onClick={() => handleViewDetail(paper)}
                  className="paper-card-title"
                  style={{ cursor: "pointer" }}
                >
                  {paper.title}
                </h3>

                <div className="paper-card-authors">
                  {paper.authors.map((a, i) => (
                    <span key={i} className="paper-author-link">
                      {a.name}
                      {a.affiliation ? ` (${a.affiliation})` : ""}
                      {i < paper.authors.length - 1 ? ", " : ""}
                    </span>
                  ))}
                </div>

                <p className="paper-card-abstract">{paper.abstract}</p>
              </div>

              {/* Action Bar */}
              <div className="paper-card-actions-bar">
                <div className="paper-card-btn-group">
                  <button
                    type="button"
                    onClick={() => openAddPaperModal(paper)}
                    className="paper-btn-primary"
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      folder_special
                    </span>
                    <span>Thêm vào Dự án nghiên cứu</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleViewDetail(paper)}
                    className="paper-btn-secondary"
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      visibility
                    </span>
                    <span>Xem chi tiết</span>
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
                        style={{ fontSize: "16px" }}
                      >
                        picture_as_pdf
                      </span>
                      <span>PDF</span>
                    </a>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    sendAiMessage(
                      `Tóm tắt các phát hiện và đóng góp cốt lõi của bài báo "${paper.title}"`,
                    )
                  }
                  className="paper-btn-ai"
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px" }}
                  >
                    auto_awesome
                  </span>
                  <span>Tóm tắt nhanh với AI</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
export { PaperSearchPage };
