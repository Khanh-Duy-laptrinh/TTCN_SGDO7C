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
export {
  filterPapers,
  filterTasks,
  formatCitation,
  generateBibtex,
  validateProjectInput
};
