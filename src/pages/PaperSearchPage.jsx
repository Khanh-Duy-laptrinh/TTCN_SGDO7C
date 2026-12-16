import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { API_BASE } from "../context/features/useProjectFeature";
import { Badge } from "../components/common/Badge";
import {
  formatAcademicCitation,
  hasValidPdfUrl,
  normalizeDocumentRecord,
} from "../utils/academic";
import "../styles/pages/PaperSearchPage.css";

const SEARCH_SESSION_KEY = "research.paperSearch";
const SELECTED_PAPER_KEY = "research.selectedPaper";

const getPaperSelectionKey = (paper) => {
  if (!paper) return "";
  return String(
    paper.id ||
      paper.researchDocumentId ||
      paper.openalexId ||
      paper.doi ||
      paper.title ||
      "",
  ).trim();
};

const SCOPE_TABS = [
  {
    key: "all",
    icon: "public",
    label: "Tra cứu Học thuật Toàn cầu",
    desc: "OpenAlex + Kho hệ thống (khử trùng tự động)",
  },
  {
    key: "system",
    icon: "library_books",
    label: "Kho Học liệu Hệ thống",
    desc: "Tất cả bài báo đã lưu trong CSDL nội bộ",
  },
  {
    key: "project",
    icon: "folder_special",
    label: "Tài liệu thuộc Dự án",
    desc: "Danh mục tham khảo gắn với dự án của tôi",
  },
];

const FIELD_OPTIONS = [
  { value: "all", label: "Tất cả trường (All)" },
  { value: "title", label: "Tiêu đề (Title)" },
  { value: "author", label: "Tác giả (Author)" },
  { value: "abstract", label: "Tóm tắt (Abstract)" },
  { value: "venue", label: "Tạp chí / Hội nghị" },
  { value: "doi", label: "Mã DOI" },
];

const OPERATOR_OPTIONS = [
  { value: "AND", label: "AND" },
  { value: "OR", label: "OR" },
  { value: "NOT", label: "NOT" },
];

const EMPTY_REFINE = {
  project_id: "",
  doi: "",
  author_name: "",
  venue: "",
  year_from: "",
  year_to: "",
  min_citations: "",
  is_open_access: "",
  oa_status: "",
  has_pdf: "",
  page: 1,
  page_size: 20,
  sort_by: "relevance",
  order: "desc",
};

const createRuleRow = (field = "all", operator = "AND", value = "") => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  operator,
  field,
  value,
});

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Sinh chuỗi công thức Boolean trực quan từ danh sách QueryRule
// - Cách hoạt động : Ánh xạ tên trường sang nhãn chuẩn (Title, Author...) và ghép
//                    toán tử AND / OR / NOT giữa các điều kiện có nhập từ khóa
// - Lưu ý          : Hỗ trợ sinh viên/giảng viên kiểm chứng và sao chép vào báo cáo PRISMA
// --------------------------------------------------------------------------
const buildBooleanFormulaPreview = (rules = []) => {
  const fieldLabels = {
    all: "All",
    title: "Title",
    author: "Author",
    abstract: "Abstract",
    venue: "Venue",
    doi: "DOI",
  };
  const valid = rules.filter((r) => String(r.value || "").trim() !== "");
  if (valid.length === 0) return "";

  return valid
    .map((rule, index) => {
      const label = fieldLabels[rule.field] || "All";
      const segment = `(${label}: ${String(rule.value).trim()})`;
      if (index === 0) {
        return rule.operator === "NOT" ? `NOT ${segment}` : segment;
      }
      return `${rule.operator || "AND"} ${segment}`;
    })
    .join(" ");
};

const PaperSearchPage = () => {
  const {
    projects,
    fetchProjects,
    openAddPaperModal,
    removePaperFromProject,
    setAiOpen,
    setAiContext,
    setAiScope,
    setAiSuggestions,
    sendAiMessage,
    openPaperSummaryPdfModal,
    showToast,
  } = useApp();

  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const currentYear = new Date().getFullYear();

  const urlScopeParam = searchParams.get("scope");
  const initialScope =
    urlScopeParam === "system" || urlScopeParam === "project"
      ? urlScopeParam
      : "all";
  const initialQ = searchParams.get("q") || "";
  const initialProjectId = searchParams.get("project_id") || "";

  // State quản lý phạm vi tìm kiếm (all/system/project), bộ quy tắc Boolean, bộ lọc refine, danh sách kết quả và các bài chọn hàng loạt
  const [scope, setScope] = useState(initialScope);
  const [rules, setRules] = useState(() => [
    createRuleRow("all", "AND", initialQ),
  ]);
  const [filters, setFilters] = useState(() => ({
    ...EMPTY_REFINE,
    project_id: initialProjectId,
  }));
  const [showDateRow, setShowDateRow] = useState(false);

  const [searchResults, setSearchResults] = useState([]);
  const [totalResults, setTotalResults] = useState(0);
  const [facets, setFacets] = useState({ venues: [], oa_statuses: [] });
  const [externalWarning, setExternalWarning] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [expandedAbstracts, setExpandedAbstracts] = useState({});
  const [removingKey, setRemovingKey] = useState(null);
  const [selectedPapersMap, setSelectedPapersMap] = useState({});
  const selectAllCheckboxRef = useRef(null);

  // Giữ bản sao state mới nhất để listener sự kiện reference-updated gọi re-fetch chính xác
  const latestSearchStateRef = useRef({ scope, rules, filters });
  useEffect(() => {
    latestSearchStateRef.current = { scope, rules, filters };
  }, [scope, rules, filters]);

  // Nạp danh sách dự án thật của người dùng cho bộ lọc Tab "Tài liệu thuộc Dự án"
  useEffect(() => {
    fetchProjects({ limit: 50 });
  }, []);

  useEffect(() => {
    setAiContext("Trung tâm Tìm kiếm & Học liệu Khoa học");
    setAiScope({
      projectId: null,
      projectCode: "",
      projectName: "",
      paperId: null,
    });
    setAiSuggestions([
      "Hướng dẫn đặt truy vấn Boolean (AND/OR/NOT) tìm tài liệu hiệu quả",
      "Cách đánh giá độ tin cậy của một bài báo khoa học trước khi trích dẫn",
      "Tôi đang có nhiệm vụ nào gấp cần ưu tiên tìm tài liệu?",
    ]);
  }, [setAiContext, setAiScope, setAiSuggestions]);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Gọi API GET /api/research với Query Builder Boolean + Scope + Refine Filters
  // - Cách hoạt động : Đóng gói rules thành chuỗi JSON hợp lệ cùng toàn bộ tham số lọc,
  //                    chuẩn hóa kết quả trả về qua normalizeDocumentRecord và cache session
  // - Lưu ý          : Chế độ silent = true dùng khi tự làm mới sau thao tác Lưu/Gỡ tài liệu
  // --------------------------------------------------------------------------
  const executeSearch = useCallback(
    async (
      targetScope,
      targetRules,
      targetFilters,
      { silent = false } = {},
    ) => {
      if (!silent) {
        setIsLoading(true);
        setExternalWarning("");
      }

      const params = new URLSearchParams();
      params.set("scope", targetScope || "all");

      const activeRules = (targetRules || [])
        .map((r, idx) => ({
          operator: idx === 0 && r.operator !== "NOT" ? "AND" : r.operator || "AND",
          field: r.field || "all",
          value: String(r.value || "").trim(),
        }))
        .filter((r) => r.value !== "");

      if (activeRules.length > 0) {
        params.set("rules", JSON.stringify(activeRules));
      }

      Object.entries(targetFilters || {}).forEach(([key, value]) => {
        if (key === "project_id" && targetScope !== "project") {
          return;
        }
        if (value !== "" && value !== null && value !== undefined) {
          params.set(key, String(value));
        }
      });

      try {
        const response = await fetch(
          `${API_BASE}/api/research?${params.toString()}`,
          {
            credentials: "include",
          },
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data.message || "Tìm kiếm tài liệu thất bại");
        }

        const normalized = (data.results || []).map(normalizeDocumentRecord);
        const total =
          data.total !== undefined ? Number(data.total) : normalized.length;

        setSearchResults(normalized);
        setTotalResults(total);
        setSelectedPapersMap((prev) => {
          const prevKeys = Object.keys(prev);
          if (prevKeys.length === 0) return prev;
          const next = { ...prev };
          let changed = false;
          normalized.forEach((doc) => {
            const k = getPaperSelectionKey(doc);
            if (k && next[k]) {
              next[k] = doc;
              changed = true;
            }
          });
          return changed ? next : prev;
        });
        setExternalWarning(String(data.external_warning || ""));
        setFacets({
          venues: Array.isArray(data.facets?.venues) ? data.facets.venues : [],
          oa_statuses: Array.isArray(data.facets?.oa_statuses)
            ? data.facets.oa_statuses
            : [],
        });

        try {
          sessionStorage.setItem(
            SEARCH_SESSION_KEY,
            JSON.stringify({
              scope: targetScope,
              rules: targetRules,
              filters: targetFilters,
              results: normalized,
              total,
              facets: data.facets || { venues: [], oa_statuses: [] },
            }),
          );
        } catch (err) {
          console.error("Lỗi khi lưu sessionStorage tìm kiếm:", err);
        }
      } catch (error) {
        if (!silent) {
          showToast(
            error.message || "Không thể kết nối máy chủ tìm kiếm.",
            "error",
          );
          setSearchResults([]);
          setTotalResults(0);
        }
      } finally {
        if (!silent) {
          setIsLoading(false);
        }
      }
    },
    [showToast],
  );

  // Khởi tạo dữ liệu ban đầu: ưu tiên tham số URL (?scope=..., ?q=...) hoặc sessionStorage
  useEffect(() => {
    const hasExplicitParams =
      Boolean(urlScopeParam) || Boolean(initialQ) || Boolean(initialProjectId);

    if (!hasExplicitParams) {
      try {
        const cached = sessionStorage.getItem(SEARCH_SESSION_KEY);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed && Array.isArray(parsed.results)) {
            setScope(parsed.scope || "all");
            setRules(
              Array.isArray(parsed.rules) && parsed.rules.length > 0
                ? parsed.rules
                : [createRuleRow("all", "AND", "")],
            );
            const restoredFilters = { ...EMPTY_REFINE, ...(parsed.filters || {}) };
            setFilters(restoredFilters);
            if (restoredFilters.year_from || restoredFilters.year_to) {
              setShowDateRow(true);
            }
            setSearchResults(parsed.results);
            setTotalResults(
              parsed.total !== undefined ? parsed.total : parsed.results.length,
            );
            setFacets(parsed.facets || { venues: [], oa_statuses: [] });
            // Nếu người dùng vừa Lưu/Gỡ tài liệu từ trang Chi tiết rồi bấm Quay lại, làm mới ngầm
            if (parsed.stale) {
              executeSearch(
                parsed.scope || "all",
                Array.isArray(parsed.rules) && parsed.rules.length > 0
                  ? parsed.rules
                  : [createRuleRow("all", "AND", "")],
                restoredFilters,
                { silent: true },
              );
            }
            return;
          }
        }
      } catch (err) {
        console.error("Lỗi đọc cache tìm kiếm:", err);
      }
    }

    const startRules = [createRuleRow("all", "AND", initialQ)];
    const startFilters = { ...EMPTY_REFINE, project_id: initialProjectId };
    setScope(initialScope);
    setRules(startRules);
    setFilters(startFilters);
    executeSearch(initialScope, startRules, startFilters);
  }, []);

  // Đồng bộ tab nguồn khi điều hướng Back/Forward trên trình duyệt hoặc bấm link ?scope=...
  useEffect(() => {
    const paramScope = searchParams.get("scope");
    if (
      (paramScope === "all" ||
        paramScope === "system" ||
        paramScope === "project") &&
      paramScope !== scope
    ) {
      const nextFilters = {
        ...filters,
        page: 1,
        project_id: paramScope === "project" ? filters.project_id : "",
      };
      setScope(paramScope);
      setFilters(nextFilters);
      executeSearch(paramScope, rules, nextFilters);
    }
  }, [searchParams]);

  // Tự động làm mới ngầm danh sách khi user thêm hoặc gỡ bài báo ở bất kỳ đâu
  useEffect(() => {
    const handleRefUpdated = () => {
      const { scope: curScope, rules: curRules, filters: curFilters } =
        latestSearchStateRef.current;
      executeSearch(curScope, curRules, curFilters, { silent: true });
    };
    window.addEventListener("openresearch:reference-updated", handleRefUpdated);
    return () =>
      window.removeEventListener(
        "openresearch:reference-updated",
        handleRefUpdated,
      );
  }, [executeSearch]);

  const formulaPreview = useMemo(
    () => buildBooleanFormulaPreview(rules),
    [rules],
  );

  // Điều khiển Query Builder
  const handleRuleChange = (ruleId, key, value) => {
    setRules((prev) =>
      prev.map((r) => (r.id === ruleId ? { ...r, [key]: value } : r)),
    );
  };

  const handleAddRuleRow = () => {
    if (rules.length >= 6) return;
    setRules((prev) => [...prev, createRuleRow("title", "AND", "")]);
  };

  const handleRemoveRuleRow = (ruleId) => {
    if (rules.length <= 1) return;
    setRules((prev) => {
      const next = prev.filter((r) => r.id !== ruleId);
      if (next.length > 0 && next[0].operator !== "AND") {
        next[0] = { ...next[0], operator: "AND" };
      }
      return next;
    });
  };

  const handleClearQueryBuilder = () => {
    const emptyRules = [createRuleRow("all", "AND", "")];
    const cleanFilters = {
      ...EMPTY_REFINE,
      project_id: scope === "project" ? filters.project_id : "",
    };
    setRules(emptyRules);
    setFilters(cleanFilters);
    setShowDateRow(false);
    setSelectedPapersMap({});
    executeSearch(scope, emptyRules, cleanFilters);
  };

  // Gửi form truy vấn tìm kiếm (reset về trang 1)
  const handleQuerySubmit = (e) => {
    e.preventDefault();
    const nextFilters = { ...filters, page: 1 };
    setFilters(nextFilters);
    executeSearch(scope, rules, nextFilters);
  };

  // Chuyển Tab Nguồn (Toàn cầu / Hệ thống / Dự án)
  const handleScopeChange = (nextScope) => {
    if (nextScope === scope) return;
    const nextFilters = {
      ...filters,
      page: 1,
      project_id: nextScope === "project" ? filters.project_id : "",
    };
    setScope(nextScope);
    setFilters(nextFilters);
    setSelectedPapersMap({});

    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("scope", nextScope);
    if (nextScope !== "project") {
      nextParams.delete("project_id");
    }
    setSearchParams(nextParams, { replace: true });
    executeSearch(nextScope, rules, nextFilters);
  };

  const handleProjectScopeSelect = (projectId) => {
    const nextFilters = { ...filters, project_id: projectId, page: 1 };
    setFilters(nextFilters);
    executeSearch("project", rules, nextFilters);
  };

  // Điều khiển Refine panel (BÊN PHẢI)
  const handleFilterChange = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  // Áp dụng nhanh 1 bộ lọc trên thanh công cụ hoặc Refine Panel (reset về trang 1)
  const handleApplyImmediateFilter = (patch) => {
    const nextFilters = { ...filters, ...patch, page: 1 };
    setFilters(nextFilters);
    executeSearch(scope, rules, nextFilters);
  };

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Mở hồ sơ bài báo của Tác giả hoặc Tạp chí/Hội nghị độc lập (Phương án B)
  // - Cách hoạt động : Xóa sạch điều kiện Query Builder & bộ lọc refine cũ, chỉ giữ lại
  //                    tên tác giả hoặc tạp chí vừa bấm (cùng scope/project_id hiện tại)
  // - Lưu ý          : Cuộn mượt lên đầu danh sách kết quả để người dùng thấy ngay hồ sơ
  // --------------------------------------------------------------------------
  const handleOpenAuthorProfile = (authorName) => {
    const clean = String(authorName || "").trim();
    if (!clean) return;
    const resetRules = [createRuleRow("all", "AND", "")];
    const nextFilters = {
      ...EMPTY_REFINE,
      project_id: scope === "project" ? filters.project_id : "",
      page_size: filters.page_size,
      author_name: clean,
    };
    setRules(resetRules);
    setFilters(nextFilters);
    setShowDateRow(false);
    executeSearch(scope, resetRules, nextFilters);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleOpenVenueProfile = (venueName) => {
    const clean = String(venueName || "").trim();
    if (!clean) return;
    const resetRules = [createRuleRow("all", "AND", "")];
    const nextFilters = {
      ...EMPTY_REFINE,
      project_id: scope === "project" ? filters.project_id : "",
      page_size: filters.page_size,
      venue: clean,
    };
    setRules(resetRules);
    setFilters(nextFilters);
    setShowDateRow(false);
    executeSearch(scope, resetRules, nextFilters);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleClearProfileFilter = () => {
    const nextFilters = {
      ...filters,
      author_name: "",
      venue: "",
      page: 1,
    };
    setFilters(nextFilters);
    executeSearch(scope, rules, nextFilters);
  };

  const handleRefineSubmit = (e) => {
    e.preventDefault();
    const nextFilters = { ...filters, page: 1 };
    setFilters(nextFilters);
    executeSearch(scope, rules, nextFilters);
  };

  const handleResetRefine = () => {
    const nextFilters = {
      ...EMPTY_REFINE,
      project_id: scope === "project" ? filters.project_id : "",
      page_size: filters.page_size,
      sort_by: filters.sort_by,
      order: filters.order,
    };
    setFilters(nextFilters);
    setShowDateRow(false);
    executeSearch(scope, rules, nextFilters);
  };

  // Chuyển trang kết quả tìm kiếm và cuộn lên đầu danh sách
  const handlePageChange = (nextPage) => {
    const nextFilters = { ...filters, page: nextPage };
    setFilters(nextFilters);
    executeSearch(scope, rules, nextFilters);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Lưu tạm thông tin bài báo vào sessionStorage và điều hướng sang trang Chi tiết & Trích dẫn
  const handleViewDetail = (paper) => {
    try {
      sessionStorage.setItem(SELECTED_PAPER_KEY, JSON.stringify(paper));
    } catch (err) {
      console.error("Lỗi lưu bài báo vào sessionStorage:", err);
    }
    navigate(`/papers/${encodeURIComponent(paper.id)}`, {
      state: { paper },
    });
  };

  const handleCopyFormula = () => {
    if (!formulaPreview) return;
    navigator.clipboard.writeText(formulaPreview);
    showToast("Đã sao chép công thức truy vấn Boolean!", "success");
  };

  const handleCopyPageBibtex = () => {
    if (searchResults.length === 0) return;
    const bundle = searchResults
      .map((p) => formatAcademicCitation(p, "BIBTEX"))
      .join("\n\n");
    navigator.clipboard.writeText(bundle);
    showToast(
      `Đã sao chép ${searchResults.length} trích dẫn BibTeX của trang hiện tại!`,
      "success",
    );
  };

  const selectedPapersList = useMemo(
    () => Object.values(selectedPapersMap),
    [selectedPapersMap],
  );

  const selectedOnPageCount = useMemo(
    () =>
      searchResults.filter((p) =>
        Boolean(selectedPapersMap[getPaperSelectionKey(p)]),
      ).length,
    [searchResults, selectedPapersMap],
  );

  const allOnPageSelected =
    searchResults.length > 0 && selectedOnPageCount === searchResults.length;
  const someOnPageSelected =
    selectedOnPageCount > 0 && selectedOnPageCount < searchResults.length;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someOnPageSelected;
    }
  }, [someOnPageSelected]);

  // Bật/tắt tích chọn 1 bài báo vào danh sách thao tác hàng loạt
  const handleToggleSelectPaper = (paper) => {
    const key = getPaperSelectionKey(paper);
    if (!key) return;
    setSelectedPapersMap((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = paper;
      }
      return next;
    });
  };

  const handleToggleSelectAllPage = () => {
    if (searchResults.length === 0) return;
    setSelectedPapersMap((prev) => {
      const next = { ...prev };
      if (allOnPageSelected) {
        searchResults.forEach((p) => {
          const k = getPaperSelectionKey(p);
          if (k) delete next[k];
        });
      } else {
        searchResults.forEach((p) => {
          const k = getPaperSelectionKey(p);
          if (k) next[k] = p;
        });
      }
      return next;
    });
  };

  const handleCopySelectedBibtex = () => {
    if (selectedPapersList.length === 0) return;
    const bundle = selectedPapersList
      .map((p) => formatAcademicCitation(p, "BIBTEX"))
      .join("\n\n");
    navigator.clipboard.writeText(bundle);
    showToast(
      `Đã sao chép ${selectedPapersList.length} trích dẫn BibTeX đã chọn!`,
      "success",
    );
  };

  // Mở Modal checklist để lưu nhiều bài báo đang chọn cùng lúc vào dự án
  const handleOpenBatchSaveModal = () => {
    if (selectedPapersList.length === 0) return;
    openAddPaperModal(selectedPapersList);
  };

  // Gỡ nhanh bài báo khỏi dự án đang lọc (có hộp thoại xác nhận)
  const handleRemoveFromProject = async (paper, targetProjectId) => {
    const docId = paper.researchDocumentId || Number(paper.id);
    if (!docId || !targetProjectId) return;
    const proj = projects.find((p) => String(p.id) === String(targetProjectId));
    const projLabel = proj ? `${proj.code} (${proj.name})` : `#${targetProjectId}`;
    if (
      !window.confirm(
        `Gỡ tài liệu "${paper.title}" khỏi dự án ${projLabel}?`,
      )
    ) {
      return;
    }

    const key = `${targetProjectId}-${docId}`;
    setRemovingKey(key);
    try {
      await removePaperFromProject(targetProjectId, docId);
    } finally {
      setRemovingKey(null);
    }
  };

  const toggleAbstractExpand = (paperId) => {
    setExpandedAbstracts((prev) => ({ ...prev, [paperId]: !prev[paperId] }));
  };

  const totalPages = Math.max(
    1,
    Math.ceil(totalResults / (Number(filters.page_size) || 20)),
  );
  const pageNumbers = useMemo(() => {
    const current = Number(filters.page) || 1;
    const list = [];
    for (let i = 1; i <= totalPages; i++) {
      if (
        i === 1 ||
        i === totalPages ||
        (i >= current - 1 && i <= current + 1)
      ) {
        list.push(i);
      } else if (list[list.length - 1] !== "...") {
        list.push("...");
      }
    }
    return list;
  }, [filters.page, totalPages]);

  const activeScopeMeta =
    SCOPE_TABS.find((t) => t.key === scope) || SCOPE_TABS[0];

  return (
    <div className="paper-search-page">
      {/* Header */}
      <div className="paper-search-header">
        <div>
          <h1 className="paper-search-title">
            Trung tâm Tìm kiếm &amp; Học liệu Khoa học
          </h1>
          <p className="paper-search-subtitle">
            Tra cứu bài báo học thuật bằng toán tử Boolean (AND / OR / NOT) trên
            OpenAlex, kho hệ thống và tài liệu thuộc dự án.
          </p>
        </div>
      </div>

      {/* 3 Scope Tabs (Gộp Tìm kiếm + Kho hệ thống + Tài liệu dự án) */}
      <div className="paper-scope-tabs" role="tablist" aria-label="Phạm vi tìm kiếm">
        {SCOPE_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={scope === tab.key}
            onClick={() => handleScopeChange(tab.key)}
            className={`paper-scope-tab ${scope === tab.key ? "is-active" : ""}`}
          >
            <div className="paper-scope-tab-icon">
              <span className="material-symbols-outlined">{tab.icon}</span>
            </div>
            <div className="paper-scope-tab-copy">
              <span className="paper-scope-tab-title">{tab.label}</span>
              <span className="paper-scope-tab-desc">{tab.desc}</span>
            </div>
          </button>
        ))}
      </div>

      {/* Bộ chọn Dự án khi đang đứng ở Tab "Tài liệu thuộc Dự án" */}
      {scope === "project" && (
        <div className="paper-project-scope-bar">
          <div className="paper-project-scope-left">
            <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>
              folder_managed
            </span>
            <span>Lọc tài liệu theo dự án bạn đang tham gia:</span>
          </div>
          <select
            value={filters.project_id}
            onChange={(e) => handleProjectScopeSelect(e.target.value)}
            className="paper-project-scope-select"
            aria-label="Chọn dự án lọc tài liệu"
          >
            <option value="">Tất cả dự án của tôi ({projects.length})</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name} ({p.referencesCount} tài liệu)
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Web of Science Query Builder */}
      <form onSubmit={handleQuerySubmit} className="paper-query-builder">
        <div className="paper-qb-header">
          <span className="paper-qb-title">
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px", color: "#5138d6" }}
            >
              manage_search
            </span>
            Bộ dựng Truy vấn Học thuật (Query Builder)
          </span>
          <span className="paper-qb-hint">
            Mẹo: Đặt cụm từ chính xác trong dấu ngoặc kép (VD:{" "}
            <code>&quot;retrieval augmented generation&quot;</code>)
          </span>
        </div>

        {/* Lặp mảng useState rules tối đa 6 dòng: dòng >= 2 hiện select toán tử AND/OR/NOT, mọi dòng có select trường & ô nhập */}
        <div className="paper-qb-rows">
          {rules.map((rule, index) => (
            <div
              key={rule.id}
              className={`paper-qb-row ${index === 0 ? "is-first" : ""}`}
            >
              {index > 0 && (
                <select
                  value={rule.operator}
                  onChange={(e) =>
                    handleRuleChange(rule.id, "operator", e.target.value)
                  }
                  className="paper-qb-op-select"
                  aria-label={`Toán tử logic dòng ${index + 1}`}
                >
                  {OPERATOR_OPTIONS.map((op) => (
                    <option key={op.value} value={op.value}>
                      {op.label}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={rule.field}
                onChange={(e) =>
                  handleRuleChange(rule.id, "field", e.target.value)
                }
                className="paper-qb-field-select"
                aria-label={`Trường tìm kiếm dòng ${index + 1}`}
              >
                {FIELD_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={rule.value}
                onChange={(e) =>
                  handleRuleChange(rule.id, "value", e.target.value)
                }
                placeholder={
                  index === 0
                    ? "Nhập từ khóa nghiên cứu, tên bài báo, tác giả hoặc mã DOI..."
                    : "Nhập từ khóa kết hợp..."
                }
                className="paper-qb-input"
                aria-label={`Từ khóa dòng ${index + 1}`}
              />

              {index > 0 && (
                <button
                  type="button"
                  onClick={() => handleRemoveRuleRow(rule.id)}
                  className="paper-qb-remove-btn"
                  title="Xóa dòng điều kiện"
                  aria-label={`Xóa dòng điều kiện ${index + 1}`}
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "17px" }}
                  >
                    close
                  </span>
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Khoảng năm nhanh gắn cùng Query Builder */}
        {showDateRow && (
          <div className="paper-qb-date-row">
            <span style={{ fontWeight: 600, color: "#334155" }}>
              Khoảng năm xuất bản:
            </span>
            <input
              type="number"
              min="1900"
              max={currentYear + 1}
              value={filters.year_from}
              onChange={(e) => handleFilterChange("year_from", e.target.value)}
              placeholder="Từ năm (VD: 2020)"
              className="paper-qb-date-input"
              aria-label="Từ năm xuất bản"
            />
            <span>—</span>
            <input
              type="number"
              min="1900"
              max={currentYear + 1}
              value={filters.year_to}
              onChange={(e) => handleFilterChange("year_to", e.target.value)}
              placeholder={`Đến năm (${currentYear})`}
              className="paper-qb-date-input"
              aria-label="Đến năm xuất bản"
            />
          </div>
        )}

        {/* Live Boolean Formula Preview: dùng biến useMemo formulaPreview từ state rules; chỉ hiện khi đã nhập từ khóa */}
        {formulaPreview && (
          <div className="paper-formula-bar">
            <div className="paper-formula-code">
              <span className="paper-formula-label">Công thức truy vấn:</span>
              {formulaPreview}
            </div>
            <button
              type="button"
              onClick={handleCopyFormula}
              className="paper-formula-copy"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "14px" }}
              >
                content_copy
              </span>
              Sao chép
            </button>
          </div>
        )}

        <div className="paper-qb-actions">
          <div className="paper-qb-actions-left">
            <button
              type="button"
              onClick={handleAddRuleRow}
              disabled={rules.length >= 6}
              className="paper-qb-tool-btn"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "16px" }}
              >
                add
              </span>
              <span>Thêm dòng điều kiện ({rules.length}/6)</span>
            </button>
            <button
              type="button"
              onClick={() => setShowDateRow((prev) => !prev)}
              className="paper-qb-tool-btn"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "16px" }}
              >
                date_range
              </span>
              <span>
                {showDateRow ? "Ẩn khoảng năm" : "+ Khoảng năm xuất bản"}
              </span>
            </button>
            <button
              type="button"
              onClick={handleClearQueryBuilder}
              className="paper-qb-tool-btn"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "16px" }}
              >
                restart_alt
              </span>
              <span>Xóa tất cả</span>
            </button>
          </div>

          <div className="paper-qb-actions-right">
            <button
              type="submit"
              disabled={isLoading}
              className="paper-search-submit-btn"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "18px" }}
              >
                search
              </span>
              <span>{isLoading ? "Đang truy vấn..." : "Tìm kiếm học thuật"}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Bố cục 2 Cột: Kết quả Bên Trái (72%) — Khung Refine Results BÊN PHẢI (28%) */}
      <div className="paper-search-workspace">
        {/* Cột Trái: Danh sách kết quả & Phân trang */}
        <div className="paper-results-main">
          {/* Header kết quả + Sắp xếp thật */}
          <div className="paper-search-results-header">
            <div className="paper-results-summary">
              {isLoading ? (
                <span>Đang truy vấn cơ sở dữ liệu học thuật...</span>
              ) : (
                <>
                  <span>
                    Tìm thấy{" "}
                    <strong className="paper-results-count">
                      {totalResults}
                    </strong>{" "}
                    bài báo
                  </span>
                  <span className="paper-pill paper-pill-external">
                    {activeScopeMeta.label}
                  </span>
                  {searchResults.length > 0 && (
                    <>
                      <label
                        className="paper-select-all-label"
                        title="Chọn hoặc bỏ chọn toàn bộ bài báo trên trang này"
                      >
                        <input
                          ref={selectAllCheckboxRef}
                          type="checkbox"
                          checked={allOnPageSelected}
                          onChange={handleToggleSelectAllPage}
                          className="paper-select-checkbox"
                        />
                        <span>Chọn tất cả trang ({searchResults.length})</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleCopyPageBibtex}
                        className="paper-export-bibtex-btn"
                        title="Sao chép toàn bộ trích dẫn BibTeX của các bài trên trang này"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "14px" }}
                        >
                          code
                        </span>
                        Xuất BibTeX ({searchResults.length})
                      </button>
                    </>
                  )}
                </>
              )}
            </div>

            {/* Bộ điều khiển sắp xếp & số bài/trang: onChange gọi handleApplyImmediateFilter() cập nhật useState filters & gọi lại API */}
            <div className="paper-results-sort-controls">
              <select
                value={filters.sort_by}
                onChange={(e) =>
                  handleApplyImmediateFilter({ sort_by: e.target.value })
                }
                className="paper-toolbar-select"
                aria-label="Sắp xếp theo"
              >
                <option value="relevance">Sắp xếp: Độ liên quan</option>
                <option value="year">Sắp xếp: Năm xuất bản</option>
                <option value="citations">Sắp xếp: Số trích dẫn</option>
                <option value="title">Sắp xếp: Tên bài báo</option>
              </select>

              <select
                value={filters.order}
                onChange={(e) =>
                  handleApplyImmediateFilter({ order: e.target.value })
                }
                disabled={filters.sort_by === "relevance"}
                className="paper-toolbar-select"
                aria-label="Thứ tự sắp xếp"
              >
                <option value="desc">Giảm dần</option>
                <option value="asc">Tăng dần</option>
              </select>

              <select
                value={filters.page_size}
                onChange={(e) =>
                  handleApplyImmediateFilter({
                    page_size: Number(e.target.value),
                  })
                }
                className="paper-toolbar-select"
                aria-label="Số bài mỗi trang"
              >
                <option value={10}>10 / trang</option>
                <option value={20}>20 / trang</option>
                <option value={50}>50 / trang</option>
              </select>
            </div>
          </div>

          {/* Banner cảnh báo mềm: hiện khi useState externalWarning có nội dung (API OpenAlex lỗi nhưng MySQL vẫn chạy) */}
          {externalWarning && !isLoading && (
            <div className="paper-external-warning" role="alert">
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "18px" }}
              >
                cloud_off
              </span>
              <span>{externalWarning}</span>
            </div>
          )}

          {/* Điều kiện &&: banner ngữ cảnh khi bấm vào tên Tác giả/Tạp chí (useState filters.author_name hoặc venue) */}
          {(filters.author_name || filters.venue) && (
            <div className="paper-profile-banner">
              <div className="paper-profile-banner-copy">
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "18px", color: "#5138d6" }}
                >
                  person_search
                </span>
                <span>Đang xem bài báo theo hồ sơ:</span>
                {filters.author_name && (
                  <span className="paper-profile-tag">
                    Tác giả: <strong>{filters.author_name}</strong>
                  </span>
                )}
                {filters.venue && (
                  <span className="paper-profile-tag">
                    Nguồn: <strong>{filters.venue}</strong>
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={handleClearProfileFilter}
                className="paper-profile-clear"
              >
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "15px" }}
                >
                  close
                </span>
                <span>Xóa lọc hồ sơ</span>
              </button>
            </div>
          )}

          {/* Thanh thao tác hàng loạt: điều kiện && hiện khi có >= 1 bài được tích (từ useState selectedPapersMap) */}
          {selectedPapersList.length > 0 && (
            <div
              className="paper-bulk-bar"
              role="region"
              aria-label="Thao tác hàng loạt bài báo đã chọn"
            >
              <div className="paper-bulk-info">
                <span className="paper-bulk-count-badge">
                  {selectedPapersList.length}
                </span>
                <span>bài báo đang được chọn</span>
              </div>
              <div className="paper-bulk-actions">
                <button
                  type="button"
                  onClick={handleOpenBatchSaveModal}
                  className="paper-btn-primary"
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px" }}
                  >
                    library_add
                  </span>
                  <span>Lưu {selectedPapersList.length} bài vào Dự án</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopySelectedBibtex}
                  className="paper-export-bibtex-btn"
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "14px" }}
                  >
                    code
                  </span>
                  <span>BibTeX đã chọn ({selectedPapersList.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPapersMap({})}
                  className="paper-bulk-clear-btn"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>
          )}

          {/* Danh sách thẻ bài báo */}
          <div className="paper-search-results-list">
            {isLoading ? (
              <div
                className="paper-search-loading"
                role="status"
                aria-live="polite"
              >
                <span className="paper-search-spinner" aria-hidden="true" />
                <div className="paper-search-loading-copy">
                  <strong>Đang tải bài báo khoa học</strong>
                  <span>
                    Hệ thống đang đối chiếu chỉ mục và tổng hợp kết quả...
                  </span>
                </div>
              </div>
            ) : searchResults.length === 0 ? (
              <div className="paper-search-empty" role="status">
                <span className="material-symbols-outlined">search_off</span>
                <div>
                  <strong>Không tìm thấy tài liệu phù hợp</strong>
                  <p>
                    {scope === "project"
                      ? "Dự án hiện tại chưa lưu tài liệu phù hợp với điều kiện lọc."
                      : "Thử thay đổi toán tử logic, mở rộng từ khóa hoặc đặt lại bộ lọc bên phải."}
                  </p>
                </div>
              </div>
            ) : (
              searchResults.map((paper) => {
                const isExpanded = Boolean(expandedAbstracts[paper.id]);
                const hasPdf = hasValidPdfUrl(paper.pdfUrl);
                const displayAuthors = paper.authors.slice(0, 4);
                const extraAuthorsCount = Math.max(
                  0,
                  paper.authors.length - displayAuthors.length,
                );
                const rawRemovableProjectId =
                  scope === "project" && filters.project_id
                    ? filters.project_id
                    : scope === "project" && paper.projects.length === 1
                      ? paper.projects[0].project_id
                      : "";
                const removableProjectObj = projects.find(
                  (p) => String(p.id) === String(rawRemovableProjectId),
                );
                // Chỉ cho phép gỡ nhanh khỏi dự án khi dự án đang ở trạng thái ACTIVE
                const removableProjectId =
                  rawRemovableProjectId &&
                  (!removableProjectObj ||
                    String(removableProjectObj.status || "").toUpperCase() ===
                      "ACTIVE")
                    ? rawRemovableProjectId
                    : "";

                const selectionKey = getPaperSelectionKey(paper);
                const isCardSelected = Boolean(selectedPapersMap[selectionKey]);

                return (
                  <article
                    key={paper.id}
                    className={`paper-search-card ${isCardSelected ? "is-selected" : ""}`}
                  >
                    {/* Hàng 1: Ô tích chọn + Huy hiệu định danh học thuật */}
                    <div className="paper-card-top-row">
                      <label
                        className="paper-card-checkbox-label"
                        title={
                          isCardSelected
                            ? "Bỏ chọn bài báo này"
                            : "Tích chọn bài báo để lưu hàng loạt"
                        }
                      >
                        <input
                          type="checkbox"
                          checked={isCardSelected}
                          onChange={() => handleToggleSelectPaper(paper)}
                          className="paper-select-checkbox"
                          aria-label={`Chọn bài báo ${paper.title}`}
                        />
                      </label>
                      <div className="paper-card-badges">
                        {paper.openAccess && (
                          <Badge variant="open-access">
                            Open Access
                            {paper.oaStatus
                              ? ` • ${paper.oaStatus.toUpperCase()}`
                              : ""}
                          </Badge>
                        )}
                        <span
                          className="paper-pill paper-pill-citations"
                          title="Tổng số lượt trích dẫn ghi nhận"
                        >
                          <span
                            className="material-symbols-outlined"
                            style={{ fontSize: "13px" }}
                          >
                            format_quote
                          </span>
                          Trích dẫn: {paper.citationCount.toLocaleString("vi-VN")}
                        </span>
                        {paper.visibilityScope === "RESTRICTED" && (
                          <span
                            className="paper-pill paper-pill-vis-restricted"
                            title="Tài liệu giới hạn người xem trong dự án"
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: "13px" }}>
                              lock_person
                            </span>
                            Giới hạn
                          </span>
                        )}
                        {paper.visibilityScope === "PROJECT" && (
                          <span
                            className="paper-pill paper-pill-vis-project"
                            title="Tài liệu lưu hành nội bộ dự án"
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: "13px" }}>
                              groups
                            </span>
                            Nội bộ dự án
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Hàng 2: Tiêu đề bài báo */}
                    <h3
                      onClick={() => handleViewDetail(paper)}
                      className="paper-card-title"
                    >
                      {paper.title}
                    </h3>

                    {/* Hàng 3: Tác giả, Hội nghị/Tạp chí, Năm, DOI */}
                    <div className="paper-card-submeta">
                      <span className="paper-card-authors">
                        {displayAuthors.length > 0 ? (
                          <>
                            {displayAuthors.map((a, idx) => (
                              <span key={`${a.name}-${idx}`}>
                                <button
                                  type="button"
                                  onClick={() => handleOpenAuthorProfile(a.name)}
                                  title={
                                    a.affiliation
                                      ? `${a.name} — ${a.affiliation} (Bấm để xem toàn bộ bài của tác giả)`
                                      : `Bấm để xem toàn bộ bài của tác giả ${a.name}`
                                  }
                                  className="paper-author-chip-btn"
                                >
                                  {a.name}
                                </button>
                                {idx < displayAuthors.length - 1 ? ", " : ""}
                              </span>
                            ))}
                            {extraAuthorsCount > 0 && (
                              <span style={{ color: "#64748b" }}>
                                {" "}
                                et al. (+{extraAuthorsCount})
                              </span>
                            )}
                          </>
                        ) : (
                          "Chưa rõ tác giả"
                        )}
                      </span>

                      {paper.venue && (
                        <>
                          <span className="paper-meta-dot">•</span>
                          <button
                            type="button"
                            onClick={() => handleOpenVenueProfile(paper.venue)}
                            title={`Bấm để xem toàn bộ bài thuộc nguồn: ${paper.venue}`}
                            className="paper-card-venue-btn"
                          >
                            {paper.venue}
                          </button>
                        </>
                      )}
                      <span className="paper-meta-dot">•</span>
                      <span className="paper-card-source-label">
                        Nguồn: {paper.inSystem ? "Hệ thống" : "OpenAlex"}
                      </span>

                      {paper.year && (
                        <>
                          <span className="paper-meta-dot">•</span>
                          <span className="paper-card-year">{paper.year}</span>
                        </>
                      )}

                      {paper.doi && (
                        <>
                          <span className="paper-meta-dot">•</span>
                          <a
                            href={`https://doi.org/${paper.doi}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="paper-card-doi-link"
                            title="Mở trang gốc nhà xuất bản qua DOI"
                          >
                            DOI: {paper.doi}
                            <span
                              className="material-symbols-outlined"
                              style={{ fontSize: "12px" }}
                            >
                              open_in_new
                            </span>
                          </a>
                        </>
                      )}
                    </div>

                    {/* Hàng 4: Abstract (có nút Xem thêm / Thu gọn) */}
                    <div className="paper-card-abstract-wrap">
                      {paper.abstract ? (
                        <>
                          <p
                            className={`paper-card-abstract ${isExpanded ? "is-expanded" : ""}`}
                          >
                            {paper.abstract}
                          </p>
                          {paper.abstract.length > 260 && (
                            <button
                              type="button"
                              onClick={() => toggleAbstractExpand(paper.id)}
                              className="paper-abstract-toggle"
                            >
                              {isExpanded ? "Thu gọn tóm tắt" : "Xem thêm tóm tắt"}
                            </button>
                          )}
                        </>
                      ) : (
                        <p className="paper-card-abstract-empty">
                          Bài báo này chưa có đoạn tóm tắt (abstract) từ nguồn cung
                          cấp.
                        </p>
                      )}
                    </div>

                    {/* Hàng 5: Thanh thao tác */}
                    <div className="paper-card-actions-bar">
                      <div className="paper-card-btn-group">
                        {(() => {
                          const savedProjects = Array.isArray(paper.projects)
                            ? paper.projects
                            : [];
                          const isSaved = savedProjects.length > 0;
                          const firstCode =
                            savedProjects[0]?.project_code ||
                            savedProjects[0]?.project_name ||
                            "Dự án";
                          const saveLabel = isSaved
                            ? savedProjects.length > 1
                              ? `Đã lưu (${firstCode} +${savedProjects.length - 1})`
                              : `Đã lưu: ${firstCode}`
                            : "Lưu vào Dự án";
                          // Đổi nhãn nút theo số dự án đã lưu bài báo này
                          return (
                            <button
                              type="button"
                              onClick={() => openAddPaperModal(paper)}
                              className={
                                isSaved ? "paper-btn-saved" : "paper-btn-primary"
                              }
                              title={
                                isSaved
                                  ? `Đang lưu tại ${savedProjects.length} dự án — bấm để quản lý`
                                  : "Lưu bài báo vào dự án nghiên cứu"
                              }
                            >
                              <span
                                className="material-symbols-outlined"
                                style={{ fontSize: "16px" }}
                              >
                                {isSaved ? "bookmark_added" : "folder_special"}
                              </span>
                              <span>{saveLabel}</span>
                            </button>
                          );
                        })()}

                        {removableProjectId && (
                          <button
                            type="button"
                            disabled={
                              removingKey ===
                              `${removableProjectId}-${paper.researchDocumentId || paper.id}`
                            }
                            onClick={() =>
                              handleRemoveFromProject(paper, removableProjectId)
                            }
                            className="paper-btn-danger-outline"
                            title="Gỡ liên kết bài báo khỏi dự án đang lọc"
                          >
                            <span
                              className="material-symbols-outlined"
                              style={{ fontSize: "16px" }}
                            >
                              link_off
                            </span>
                            <span>Gỡ khỏi dự án</span>
                          </button>
                        )}

                        {/* Nút mở trang Chi tiết & Trích dẫn bài báo */}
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
                          <span>Chi tiết &amp; Trích dẫn</span>
                        </button>

                        {/* CHỈ hiển thị nút PDF khi URL PDF thực sự hợp lệ */}
                        {hasPdf && (
                          <a
                            href={paper.pdfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="paper-btn-secondary"
                            title="Mở file PDF toàn văn"
                          >
                            <span
                              className="material-symbols-outlined"
                              style={{ fontSize: "16px", color: "#dc2626" }}
                            >
                              picture_as_pdf
                            </span>
                            <span>PDF</span>
                          </a>
                        )}
                      </div>

                      <div style={{ display: "inline-flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
                        {/* Nút tạo Phiếu Tóm tắt Học thuật và xuất PDF A4 */}
                        <button
                          type="button"
                          onClick={() =>
                            openPaperSummaryPdfModal(paper, {
                              projectId:
                                filters.scope === "project" && Number(filters.projectId) > 0
                                  ? Number(filters.projectId)
                                  : null,
                            })
                          }
                          className="paper-btn-ai"
                          title="Tạo Phiếu Tóm tắt Học thuật & xuất file PDF A4 đọc offline"
                        >
                          <span
                            className="material-symbols-outlined"
                            style={{ fontSize: "16px" }}
                          >
                            picture_as_pdf
                          </span>
                          <span>PDF Tóm tắt</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAiOpen(true);
                            sendAiMessage(
                              `Tóm tắt các phát hiện và đóng góp cốt lõi của bài báo "${paper.title}"`,
                              {
                                mode: "PAPER_SUMMARY",
                                projectId: null,
                                docId: paper.researchDocumentId || null,
                                paperSnapshot: {
                                  id: paper.researchDocumentId || 0,
                                  title: paper.title || "",
                                  authors_text: (paper.authors || [])
                                    .map((a) => (typeof a === "string" ? a : a?.name || ""))
                                    .filter(Boolean)
                                    .join(", "),
                                  publication_year: Number(paper.year) || 0,
                                  venue: paper.venue || "",
                                  doi: paper.doi || "",
                                  abstract: paper.abstract || "",
                                },
                              },
                            );
                          }}
                          className="paper-btn-ai"
                        >
                          <span
                            className="material-symbols-outlined"
                            style={{ fontSize: "16px" }}
                          >
                            auto_awesome
                          </span>
                          <span>Tóm tắt nhanh AI</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {/* Thanh phân trang */}
          {totalResults > 0 && totalPages > 1 && (
            <div className="paper-pagination">
              <span>
                Trang <strong>{filters.page}</strong> / {totalPages} (Tổng{" "}
                {totalResults} kết quả)
              </span>
              <div className="paper-pagination-buttons">
                <button
                  type="button"
                  disabled={Number(filters.page) <= 1 || isLoading}
                  onClick={() => handlePageChange(Number(filters.page) - 1)}
                  className="paper-page-btn"
                >
                  Trước
                </button>
                {pageNumbers.map((num, idx) =>
                  num === "..." ? (
                    <span
                      key={`ellipsis-${idx}`}
                      style={{ padding: "0 0.25rem", color: "#94a3b8" }}
                    >
                      ...
                    </span>
                  ) : (
                    <button
                      key={num}
                      type="button"
                      disabled={isLoading}
                      onClick={() => handlePageChange(num)}
                      className={`paper-page-btn ${Number(filters.page) === num ? "is-active" : ""}`}
                    >
                      {num}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  disabled={Number(filters.page) >= totalPages || isLoading}
                  onClick={() => handlePageChange(Number(filters.page) + 1)}
                  className="paper-page-btn"
                >
                  Sau
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Cột Phải (28% — BẮT BUỘC BÊN PHẢI): Khung Tinh chỉnh Kết quả (Refine Results) */}
        <aside
          className="paper-refine-sidebar"
          aria-label="Tinh chỉnh kết quả tìm kiếm"
        >
          <div className="paper-refine-header">
            <span className="paper-refine-title">
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "18px", color: "#5138d6" }}
              >
                filter_alt
              </span>
              Tinh chỉnh kết quả
            </span>
            <button
              type="button"
              onClick={handleResetRefine}
              className="paper-refine-reset-link"
            >
              Đặt lại
            </button>
          </div>

          {/* Form bộ lọc Refine bên phải (useState filters): bấm checkbox/chip gọi handleApplyImmediateFilter() về trang 1 */}
          <form onSubmit={handleRefineSubmit} className="paper-refine-body">
            {/* 1. Quyền truy cập & Toàn văn PDF */}
            <div className="paper-refine-group">
              <span className="paper-refine-group-title">
                Quyền truy cập &amp; Toàn văn
              </span>
              <label className="paper-refine-check">
                <input
                  type="checkbox"
                  checked={filters.is_open_access === "true"}
                  onChange={(e) =>
                    handleApplyImmediateFilter({
                      is_open_access: e.target.checked ? "true" : "",
                    })
                  }
                />
                <span>Chỉ bài Truy cập mở (Open Access)</span>
              </label>
              <label className="paper-refine-check">
                <input
                  type="checkbox"
                  checked={filters.has_pdf === "true"}
                  onChange={(e) =>
                    handleApplyImmediateFilter({
                      has_pdf: e.target.checked ? "true" : "",
                    })
                  }
                />
                <span>Chỉ bài có sẵn file PDF</span>
              </label>
            </div>

            {/* 2. Khoảng năm công bố */}
            <div className="paper-refine-group">
              <span className="paper-refine-group-title">Năm công bố</span>
              <div className="paper-refine-chips">
                {[
                  {
                    label: `${currentYear - 1}–${currentYear}`,
                    from: String(currentYear - 1),
                    to: String(currentYear),
                  },
                  {
                    label: "5 năm gần đây",
                    from: String(currentYear - 4),
                    to: String(currentYear),
                  },
                  {
                    label: "10 năm gần đây",
                    from: String(currentYear - 9),
                    to: String(currentYear),
                  },
                ].map((preset) => {
                  const isActive =
                    String(filters.year_from) === preset.from &&
                    String(filters.year_to) === preset.to;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        handleApplyImmediateFilter(
                          isActive
                            ? { year_from: "", year_to: "" }
                            : { year_from: preset.from, year_to: preset.to },
                        )
                      }
                      className={`paper-refine-chip ${isActive ? "is-active" : ""}`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <div className="paper-refine-year-grid">
                <input
                  type="number"
                  min="1900"
                  max={currentYear + 1}
                  value={filters.year_from}
                  onChange={(e) =>
                    handleFilterChange("year_from", e.target.value)
                  }
                  placeholder="Từ năm"
                  className="paper-refine-input"
                  aria-label="Lọc từ năm"
                />
                <span style={{ color: "#94a3b8" }}>—</span>
                <input
                  type="number"
                  min="1900"
                  max={currentYear + 1}
                  value={filters.year_to}
                  onChange={(e) => handleFilterChange("year_to", e.target.value)}
                  placeholder="Đến năm"
                  className="paper-refine-input"
                  aria-label="Lọc đến năm"
                />
              </div>
            </div>

            {/* 3. Độ ảnh hưởng (Trích dẫn tối thiểu) */}
            <div className="paper-refine-group">
              <span className="paper-refine-group-title">
                Độ ảnh hưởng (Số trích dẫn)
              </span>
              <div className="paper-refine-chips">
                {[
                  { label: "Tất cả", val: "" },
                  { label: "≥ 10", val: "10" },
                  { label: "≥ 50", val: "50" },
                  { label: "≥ 100", val: "100" },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() =>
                      handleApplyImmediateFilter({ min_citations: opt.val })
                    }
                    className={`paper-refine-chip ${String(filters.min_citations) === opt.val ? "is-active" : ""}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min="0"
                value={filters.min_citations}
                onChange={(e) =>
                  handleFilterChange("min_citations", e.target.value)
                }
                placeholder="Nhập số trích dẫn tối thiểu..."
                className="paper-refine-input"
                aria-label="Số trích dẫn tối thiểu"
              />
            </div>

            {/* 4. Bộ lọc tinh chỉnh bổ sung theo tác giả / venue */}
            <div className="paper-refine-group">
              <span className="paper-refine-group-title">
                Lọc nhanh Tác giả &amp; Tạp chí
              </span>
              <input
                type="text"
                value={filters.author_name}
                onChange={(e) =>
                  handleFilterChange("author_name", e.target.value)
                }
                placeholder="Lọc theo tên tác giả..."
                className="paper-refine-input"
                aria-label="Lọc theo tác giả"
              />
              <input
                type="text"
                value={filters.venue}
                onChange={(e) => handleFilterChange("venue", e.target.value)}
                placeholder="Lọc theo tạp chí / hội nghị..."
                className="paper-refine-input"
                aria-label="Lọc theo tạp chí hoặc hội nghị"
              />
            </div>

            {/* 5. Facets động từ dữ liệu kết quả */}
            {facets.oa_statuses.length > 0 && (
              <div className="paper-refine-group">
                <span className="paper-refine-group-title">
                  Hạng Open Access
                </span>
                <div className="paper-refine-chips">
                  {facets.oa_statuses.map((item) => {
                    const active =
                      String(filters.oa_status).toLowerCase() ===
                      item.value.toLowerCase();
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() =>
                          handleApplyImmediateFilter({
                            oa_status: active ? "" : item.value,
                          })
                        }
                        className={`paper-refine-chip ${active ? "is-active" : ""}`}
                      >
                        {item.value.toUpperCase()} ({item.count})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {facets.venues.length > 0 && (
              <div className="paper-refine-group">
                <span className="paper-refine-group-title">
                  Tạp chí / Hội nghị nổi bật
                </span>
                <div className="paper-facet-list">
                  {facets.venues.map((v) => {
                    const active =
                      String(filters.venue).toLowerCase() ===
                      v.value.toLowerCase();
                    return (
                      <button
                        key={v.value}
                        type="button"
                        onClick={() =>
                          handleApplyImmediateFilter({
                            venue: active ? "" : v.value,
                          })
                        }
                        className={`paper-facet-item ${active ? "is-active" : ""}`}
                        title={v.value}
                      >
                        <span className="paper-facet-name">{v.value}</span>
                        <span className="paper-facet-count">{v.count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="paper-refine-footer">
              <button
                type="button"
                onClick={handleResetRefine}
                className="paper-refine-clear-btn"
              >
                Đặt lại
              </button>
              <button
                type="submit"
                disabled={isLoading}
                className="paper-refine-apply-btn"
              >
                Áp dụng
              </button>
            </div>
          </form>
        </aside>
      </div>
    </div>
  );
};
export { PaperSearchPage };
