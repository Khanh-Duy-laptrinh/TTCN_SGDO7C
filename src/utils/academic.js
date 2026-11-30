function formatCitation(authorShort, year, index, format) {
  if (format === "IEEE") {
    return `[${index}]`;
  }
  return `(${authorShort}, ${year})`;
}
function validateProjectInput(name, _description) {
  const trimmed = name.trim();
  if (!trimmed) {
    return { isValid: false, error: "Tên dự án là bắt buộc và không được để trống." };
  }
  if (trimmed.length < 3) {
    return { isValid: false, error: "Tên dự án phải có ít nhất 3 ký tự." };
  }
  if (trimmed.length > 200) {
    return { isValid: false, error: "Tên dự án không được vượt quá 200 ký tự." };
  }
  return { isValid: true };
}
function generateBibtex(paper) {
  const firstAuthorLastName = paper.authors[0]?.name.split(" ").slice(-1)[0].toLowerCase() || "unknown";
  const citeKey = `${firstAuthorLastName}${paper.year}${paper.title.split(" ")[0].toLowerCase().replace(/[^a-z0-9]/g, "")}`;
  const authorList = paper.authors.map((a) => a.name).join(" and ");
  return `@inproceedings{${citeKey},
  author    = {${authorList}},
  title     = {${paper.title}},
  booktitle = {${paper.venue}},
  year      = {${paper.year}}${paper.doi ? `,
  doi       = {${paper.doi}}` : ""}${paper.arxivId ? `,
  eprint    = {${paper.arxivId}}` : ""}
}`;
}
function filterTasks(tasks, statusFilter, keyword, taskType = "") {
  return tasks.filter((task) => {
    if (statusFilter !== "all" && statusFilter !== "" && task.status !== statusFilter) {
      return false;
    }
    if (taskType && taskType !== "" && task.type !== taskType) {
      return false;
    }
    if (keyword.trim()) {
      const term = keyword.toLowerCase().trim();
      const matchName = task.name.toLowerCase().includes(term);
      const matchProject = (task.relatedProject || "").toLowerCase().includes(term);
      const matchType = task.typeLabel.toLowerCase().includes(term);
      if (!matchName && !matchProject && !matchType) {
        return false;
      }
    }
    return true;
  });
}
function filterPapers(papers, query, categoryFilter = "") {
  return papers.filter((p) => {
    if (categoryFilter && categoryFilter !== "all") {
      const tags = p.tags || [];
      const matchTag = tags.some((t) => t.toLowerCase().includes(categoryFilter.toLowerCase()));
      const matchVenue = p.venue.toLowerCase().includes(categoryFilter.toLowerCase());
      if (!matchTag && !matchVenue) {
        return false;
      }
    }
    if (query.trim()) {
      const term = query.toLowerCase().trim();
      const matchTitle = p.title.toLowerCase().includes(term);
      const matchDoi = p.doi.toLowerCase().includes(term);
      const matchAbstract = p.abstract.toLowerCase().includes(term);
      const matchAuthors = p.authors.some((a) => a.name.toLowerCase().includes(term));
      if (!matchTitle && !matchDoi && !matchAbstract && !matchAuthors) {
        return false;
      }
    }
    return true;
  });
}
// --------------------------------------------------------------------------
// [CƠ CHẾ]: Kiểm tra nghiêm ngặt đường dẫn PDF truy cập được ở phía Frontend
// - Cách hoạt động : Chỉ chấp nhận URL http(s) hoặc đường dẫn nội bộ / hợp lệ,
//                    từ chối tuyệt đối link DOI trần (doi.org) hoặc openalex.org
//                    không kết thúc bằng .pdf để ẩn nút PDF khi không có file thật
// - Lưu ý          : Đồng bộ quy tắc với SanitizePDFURL phía Go Backend
// --------------------------------------------------------------------------
function hasValidPdfUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("/") && !lower.startsWith("//")) {
    return true;
  }
  if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const pathLower = parsed.pathname.toLowerCase();
    const isExplicitPdf = pathLower.endsWith(".pdf");
    if (
      !isExplicitPdf &&
      (host === "doi.org" ||
        host === "dx.doi.org" ||
        host === "www.doi.org" ||
        host === "handle.handle.net" ||
        host === "openalex.org" ||
        host === "www.openalex.org")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa danh sách tác giả đa định dạng về [{ name, affiliation, orcid }]
// - Cách hoạt động : Xử lý an toàn cả mảng object, chuỗi JSON và chuỗi phân tách "," / ";"
// - Lưu ý          : Dùng chung tại PaperSearchPage, PaperDetailPage, DashboardPage, ProjectDetailPage
// --------------------------------------------------------------------------
function parseAuthorsList(rawAuthors) {
  let list = [];
  if (Array.isArray(rawAuthors)) {
    list = rawAuthors;
  } else if (typeof rawAuthors === "string" && rawAuthors.trim()) {
    try {
      const parsed = JSON.parse(rawAuthors);
      list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    } catch {
      const separator = rawAuthors.includes(";") ? ";" : ",";
      list = rawAuthors.split(separator);
    }
  }

  return list
    .filter(Boolean)
    .map((author) => {
      if (typeof author === "string") {
        return { name: author.trim(), affiliation: "", orcid: "" };
      }
      if (typeof author === "object") {
        return {
          name: String(author.name || author.display_name || "").trim(),
          affiliation: String(author.affiliation || "").trim(),
          orcid: String(author.orcid || "").trim(),
        };
      }
      return null;
    })
    .filter((author) => author?.name);
}

// Lấy danh sách đơn vị công tác duy nhất từ danh sách tác giả đã chuẩn hóa
function extractUniqueAffiliations(authors = []) {
  const list = (Array.isArray(authors) ? authors : [])
    .map((a) => String(a?.affiliation || "").trim())
    .filter(Boolean);
  return [...new Set(list)];
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa bản ghi tài liệu khoa học từ API Backend sang object thống nhất
// - Cách hoạt động : Tách bạch rõ pdfUrl (file_url hợp lệ) và documentUrl (DOI/landing page),
//                    bảo toàn đầy đủ abstract, citationCount, oaStatus, projects liên kết
// - Lưu ý          : Không bao giờ fallback pdfUrl sang document_url
// --------------------------------------------------------------------------
function normalizeDocumentRecord(item = {}) {
  const numericId = Number(item.id);
  const researchDocumentId =
    Number.isInteger(numericId) && numericId > 0 ? numericId : null;
  const rawDoi = String(item.doi || "")
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
  const publicationYear = Number(item.publication_year || item.year);
  const candidatePdf = item.file_url || item.pdfUrl || "";
  const pdfUrl = hasValidPdfUrl(candidatePdf) ? String(candidatePdf).trim() : "";
  const documentUrl = String(
    item.document_url ||
      item.documentUrl ||
      (rawDoi ? `https://doi.org/${rawDoi}` : "") ||
      item.openalex_id ||
      "",
  ).trim();

  const stableId =
    researchDocumentId !== null
      ? String(researchDocumentId)
      : item.openalex_id || rawDoi || documentUrl || item.title || "";

  return {
    id: String(stableId),
    researchDocumentId:
      researchDocumentId ??
      (Number.isInteger(Number(item.researchDocumentId)) &&
      Number(item.researchDocumentId) > 0
        ? Number(item.researchDocumentId)
        : null),
    inSystem: Boolean(
      item.in_system ?? item.inSystem ?? researchDocumentId !== null,
    ),
    source: String(item.source || "openalex").trim(),
    openalexId: String(item.openalex_id || item.openalexId || "").trim(),
    arxivId: String(item.arxiv_id || item.arxivId || "").trim(),
    title: String(item.title || "").trim() || "Untitled",
    authors: parseAuthorsList(item.authors),
    abstract: String(item.abstract || "").trim(),
    year:
      Number.isInteger(publicationYear) && publicationYear > 0
        ? publicationYear
        : null,
    venue: String(item.venue || "").trim(),
    doi: rawDoi,
    citationCount:
      Number(item.citation_count ?? item.citationCount ?? item.citationsCount) ||
      0,
    openAccess:
      typeof item.is_open_access === "boolean"
        ? item.is_open_access
        : item.is_open_access === "true" || Boolean(item.openAccess),
    oaStatus: String(item.oa_status || item.oaStatus || "")
      .trim()
      .toLowerCase(),
    openAccessURL: String(
      item.open_access_url || item.openAccessURL || "",
    ).trim(),
    documentUrl,
    pdfUrl,
    hasPdf: Boolean(pdfUrl),
    projects: Array.isArray(item.projects) ? item.projects : [],
    referenceId: item.reference_id || item.referenceId || null,
  };
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Sinh chuỗi trích dẫn học thuật chuẩn IEEE, APA 7th và BibTeX
// - Cách hoạt động : Tách họ/tên tác giả thông minh để định dạng chuẩn xuất bản quốc tế
// - Lưu ý          : Dùng trực tiếp cho Hộp Trích dẫn 1 chạm trên PaperDetailPage
// --------------------------------------------------------------------------
function formatAcademicCitation(paper = {}, style = "IEEE") {
  const authors = Array.isArray(paper.authors)
    ? paper.authors
    : parseAuthorsList(paper.authors);
  const title = String(paper.title || "Untitled").trim();
  const venue = String(paper.venue || "OpenResearch").trim();
  const year = paper.year || "n.d.";
  const cleanDoi = String(paper.doi || "")
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
  const doiLink = cleanDoi ? `https://doi.org/${cleanDoi}` : "";

  const formatIeeeAuthor = (fullName) => {
    const parts = String(fullName || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length <= 1) return parts[0] || "Unknown";
    const last = parts[parts.length - 1];
    const initials = parts
      .slice(0, -1)
      .map((p) => `${p[0].toUpperCase()}.`)
      .join(" ");
    return `${initials} ${last}`;
  };

  const formatApaAuthor = (fullName) => {
    const parts = String(fullName || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length <= 1) return parts[0] || "Unknown";
    const last = parts[parts.length - 1];
    const initials = parts
      .slice(0, -1)
      .map((p) => `${p[0].toUpperCase()}.`)
      .join(" ");
    return `${last}, ${initials}`;
  };

  const upperStyle = String(style || "IEEE").toUpperCase();
  if (upperStyle === "BIBTEX") {
    if (paper.bibtex) return paper.bibtex;
    const firstAuthor = authors[0]?.name || "Author";
    const authorLast =
      firstAuthor
        .split(/\s+/)
        .pop()
        ?.toLowerCase()
        .replace(/[^a-z0-9]/g, "") || "paper";
    const firstWord =
      title
        .split(/\s+/)[0]
        ?.toLowerCase()
        .replace(/[^a-z0-9]/g, "") || "ref";
    const citeKey = `${authorLast}${year === "n.d." ? "" : year}${firstWord}`;
    const authorStr = authors.map((a) => a.name).join(" and ") || "Unknown";
    return `@article{${citeKey},\n  author  = {${authorStr}},\n  title   = {${title}},\n  journal = {${venue}},\n  year    = {${year}}${cleanDoi ? `,\n  doi     = {${cleanDoi}}` : ""}\n}`;
  }

  if (upperStyle === "APA") {
    const formatted = authors.map((a) => formatApaAuthor(a.name));
    let authorPart = "Unknown Author";
    if (formatted.length === 1) {
      authorPart = formatted[0];
    } else if (formatted.length > 1 && formatted.length <= 20) {
      authorPart = `${formatted.slice(0, -1).join(", ")}, & ${formatted[formatted.length - 1]}`;
    } else if (formatted.length > 20) {
      authorPart = `${formatted.slice(0, 19).join(", ")}, ... ${formatted[formatted.length - 1]}`;
    }
    return `${authorPart} (${year}). ${title}. ${venue}.${doiLink ? ` ${doiLink}` : ""}`;
  }

  // Mặc định chuẩn IEEE
  const ieeeFormatted = authors.map((a) => formatIeeeAuthor(a.name));
  let ieeeAuthorPart = "Unknown Author";
  if (ieeeFormatted.length === 1) {
    ieeeAuthorPart = ieeeFormatted[0];
  } else if (ieeeFormatted.length === 2) {
    ieeeAuthorPart = `${ieeeFormatted[0]} and ${ieeeFormatted[1]}`;
  } else if (ieeeFormatted.length > 2 && ieeeFormatted.length <= 6) {
    ieeeAuthorPart = `${ieeeFormatted.slice(0, -1).join(", ")}, and ${ieeeFormatted[ieeeFormatted.length - 1]}`;
  } else if (ieeeFormatted.length > 6) {
    ieeeAuthorPart = `${ieeeFormatted[0]} et al.`;
  }
  return `[1] ${ieeeAuthorPart}, "${title}," ${venue}, ${year}${cleanDoi ? `, doi: ${cleanDoi}` : ""}.`;
}

export {
  extractUniqueAffiliations,
  filterPapers,
  filterTasks,
  formatAcademicCitation,
  formatCitation,
  generateBibtex,
  hasValidPdfUrl,
  normalizeDocumentRecord,
  parseAuthorsList,
  validateProjectInput
};
