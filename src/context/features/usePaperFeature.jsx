import { useState } from "react";
import { hasValidPdfUrl } from "../../utils/academic";
import {
  API_BASE,
  clearProjectListSession,
  readCachedProject,
  syncProjectToSession,
} from "./useProjectFeature";

export const usePaperFeature = (setProjects, showToast) => {
  const [papers, setPapers] = useState([]);

  const getPaperById = (id) => papers.find((paper) => paper.id === id);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Lưu bài báo vào danh mục tham khảo của một dự án nghiên cứu
  // - Cách hoạt động : Chuẩn hóa đầy đủ metadata (bao gồm citation_count, oa_status,
  //                    chỉ gửi file_url nếu là URL PDF thật) rồi gọi POST /references
  // - Lưu ý          : Hỗ trợ options.silentToast = true khi lưu hàng loạt nhiều bài báo
  // --------------------------------------------------------------------------
  const addPaperToProject = async (paperOrId, projectId, options = {}) => {
    const { silentToast = false } = options;
    const paperObj =
      typeof paperOrId === "object" ? paperOrId : getPaperById(paperOrId);
    const paperId = paperObj?.id || paperOrId;
    let savedData = null;
    let alreadyExists = false;

    if (paperObj) {
      const validPdfUrl = hasValidPdfUrl(paperObj.pdfUrl)
        ? paperObj.pdfUrl
        : "";
      const payload = {
        project_id: Number(projectId),
        research_document_id: Number(paperObj.researchDocumentId) || 0,
        openalex_id: String(paperObj.openalexId || ""),
        arxiv_id: String(paperObj.arxivId || ""),
        doi: paperObj.doi || "",
        title: paperObj.title || "",
        authors: paperObj.authors || [],
        publication_year: Number(paperObj.year) || 0,
        venue: paperObj.venue || "",
        volume: paperObj.volume || "",
        issue: paperObj.issue || "",
        first_page: paperObj.firstPage || "",
        last_page: paperObj.lastPage || "",
        publisher: paperObj.publisher || "",
        issn: paperObj.issn || "",
        language: paperObj.language || "",
        document_type: paperObj.documentType || "",
        abstract: paperObj.abstract || "",
        citation_count: Number(paperObj.citationCount) || 0,
        is_open_access: Boolean(paperObj.openAccess),
        oa_status: paperObj.oaStatus || "",
        open_access_url: paperObj.openAccessURL || "",
        file_url: validPdfUrl,
        document_url:
          paperObj.documentUrl ||
          (paperObj.doi ? `https://doi.org/${paperObj.doi}` : ""),
        source: paperObj.source || "openalex",
      };

      try {
        const res = await fetch(
          `${API_BASE}/api/projects/${projectId}/references`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            credentials: "include",
            body: JSON.stringify(payload),
          },
        );

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.message || "Lỗi khi lưu bài báo vào dự án");
        }

        alreadyExists = Boolean(data.already_exists);
        savedData = data.data || null;

        if (!silentToast) {
          showToast(
            data.message ||
              "Đã lưu bài báo vào danh sách tài liệu tham khảo của dự án thành công!",
            alreadyExists ? "info" : "success",
          );
        }

        if (!alreadyExists) {
          const cachedProject = readCachedProject(projectId);
          if (cachedProject) {
            syncProjectToSession({
              ...cachedProject,
              referencesCount: (cachedProject.referencesCount || 0) + 1,
              updatedAt: new Date().toISOString().split("T")[0],
            });
          } else {
            clearProjectListSession();
          }

          setProjects((current) =>
            current.map((project) => {
              if (
                String(project.id) !== String(projectId) &&
                project.code !== String(projectId)
              ) {
                return project;
              }
              return {
                ...project,
                paperIds: (project.paperIds || []).includes(paperId)
                  ? project.paperIds
                  : [...(project.paperIds || []), paperId],
                referencesCount: (project.referencesCount || 0) + 1,
                updatedAt: new Date().toISOString().split("T")[0],
              };
            }),
          );
        }

        window.dispatchEvent(
          new CustomEvent("openresearch:reference-updated", {
            detail: {
              action: "added",
              projectId: Number(projectId),
              docId: Number(savedData?.research_document_id || 0),
              paperId,
              alreadyExists,
              savedData,
            },
          }),
        );
        try {
          const searchCacheRaw = sessionStorage.getItem("research.paperSearch");
          if (searchCacheRaw) {
            const parsedSearch = JSON.parse(searchCacheRaw);
            sessionStorage.setItem(
              "research.paperSearch",
              JSON.stringify({ ...parsedSearch, stale: true }),
            );
          }
        } catch {
          // Bỏ qua lỗi đọc/ghi sessionStorage
        }
      } catch (err) {
        console.error("Lỗi khi gọi API lưu reference:", err);
        if (!silentToast) {
          showToast(
            err.message || "Không thể kết nối máy chủ để lưu bài báo.",
            "error",
          );
        }
        return null;
      }
    }

    setPapers((current) =>
      current.map((paper) => {
        if (
          paper.id !== paperId ||
          (paper.projectIds || []).includes(projectId)
        ) {
          return paper;
        }
        return {
          ...paper,
          projectIds: [...(paper.projectIds || []), projectId],
        };
      }),
    );

    if (savedData && typeof savedData === "object") {
      return { ...savedData, __alreadyExists: alreadyExists };
    }
    return savedData;
  };

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Gỡ bỏ một tài liệu tham khảo khỏi dự án nghiên cứu
  // - Cách hoạt động : Gọi DELETE /api/projects/:projectId/references/:docId và đồng bộ cache
  // - Lưu ý          : Không xóa bản ghi gốc trong research_document (chỉ gỡ liên kết dự án)
  // --------------------------------------------------------------------------
  const removePaperFromProject = async (projectId, docId) => {
    try {
      const res = await fetch(
        `${API_BASE}/api/projects/${projectId}/references/${docId}`,
        {
          method: "DELETE",
          credentials: "include",
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể gỡ tài liệu khỏi dự án.");
      }

      showToast(
        data.message || "Đã gỡ tài liệu khỏi dự án thành công.",
        "info",
      );

      const cachedProject = readCachedProject(projectId);
      if (cachedProject) {
        syncProjectToSession({
          ...cachedProject,
          referencesCount: Math.max(0, (cachedProject.referencesCount || 0) - 1),
        });
      } else {
        clearProjectListSession();
      }

      setProjects((current) =>
        current.map((project) => {
          if (
            String(project.id) !== String(projectId) &&
            project.code !== String(projectId)
          ) {
            return project;
          }
          return {
            ...project,
            referencesCount: Math.max(0, (project.referencesCount || 0) - 1),
          };
        }),
      );

      window.dispatchEvent(
        new CustomEvent("openresearch:reference-updated", {
          detail: {
            action: "removed",
            projectId: Number(projectId),
            docId: Number(docId),
          },
        }),
      );
      try {
        const searchCacheRaw = sessionStorage.getItem("research.paperSearch");
        if (searchCacheRaw) {
          const parsedSearch = JSON.parse(searchCacheRaw);
          sessionStorage.setItem(
            "research.paperSearch",
            JSON.stringify({ ...parsedSearch, stale: true }),
          );
        }
      } catch {
        // Bỏ qua lỗi đọc/ghi sessionStorage
      }
      return true;
    } catch (err) {
      showToast(
        err.message || "Lỗi khi gỡ tài liệu khỏi dự án.",
        "error",
      );
      return false;
    }
  };

  return {
    papers,
    setPapers,
    getPaperById,
    addPaperToProject,
    removePaperFromProject,
  };
};

