import { useState } from "react";
import { initialPapers } from "../../data/mockData";
import {
  API_BASE,
  readCachedProject,
  syncProjectToSession,
} from "./useProjectFeature";

export const usePaperFeature = (
  setProjects,
  showToast,
) => {
  const [papers, setPapers] = useState(initialPapers);

  const getPaperById = (id) => papers.find((paper) => paper.id === id);

  const addPaperToProject = async (paperOrId, projectId) => {
    let paperObj =
      typeof paperOrId === "object" ? paperOrId : getPaperById(paperOrId);
    const paperId = paperObj?.id || paperOrId;

    // Gọi API lưu tài liệu vào database qua endpoint backend
    if (paperObj) {
      const payload = {
        project_id: Number(projectId),
        openalex_id: String(paperObj.id || ""),
        doi: paperObj.doi || "",
        title: paperObj.title || "",
        authors: paperObj.authors || [],
        publication_year: Number(paperObj.year) || 0,
        venue: paperObj.venue || "",
        abstract: paperObj.abstract || "",
        is_open_access: Boolean(paperObj.openAccess),
        file_url: paperObj.pdfUrl || "",
        document_url: paperObj.doi || paperObj.id || "",
        source: "openalex",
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

        showToast(
          data.message ||
            "Đã lưu bài báo vào danh sách tài liệu tham khảo của dự án thành công!",
          "success",
        );

        // Đồng bộ lại số lượng tài liệu tham khảo nếu dự án đang được cache trong sessionStorage
        const cachedProject = readCachedProject(projectId);
        if (cachedProject) {
          syncProjectToSession({
            ...cachedProject,
            referencesCount: (cachedProject.referencesCount || 0) + 1,
            updatedAt: new Date().toISOString().split("T")[0],
          });
        }
      } catch (err) {
        console.error("Lỗi khi gọi API lưu reference:", err);
        showToast(
          err.message || "Không thể kết nối máy chủ để lưu bài báo.",
          "error",
        );
      }
    }

    setProjects((current) =>
      current.map((project) => {
        if (
          (String(project.id) !== String(projectId) &&
            project.code !== String(projectId)) ||
          (project.paperIds || []).includes(paperId)
        ) {
          return project;
        }

        return {
          ...project,
          paperIds: [...(project.paperIds || []), paperId],
          referencesCount: (project.referencesCount || 0) + 1,
          updatedAt: new Date().toISOString().split("T")[0],
        };
      }),
    );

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
  };

  return { papers, setPapers, getPaperById, addPaperToProject };
};

