import { useState } from "react";
import { initialManuscripts } from "../../data/mockData";

export const useManuscriptFeature = (
  user,
  projects,
  setProjects,
  showToast,
) => {
  const [manuscripts, setManuscripts] =
    useState(initialManuscripts);
  const [currentManuscript, setCurrentManuscript] = useState(
    initialManuscripts[0],
  );

  const updateManuscriptContent = (content) => {
    setCurrentManuscript((current) => ({
      ...current,
      content,
      wordCount: content.split(/\s+/).filter(Boolean).length,
      lastSaved: "Đã lưu tự động",
    }));
  };

  const addManuscript = (data) => {
    const targetProject = projects.find(
      (project) =>
        project.id === data.projectId || project.code === data.projectId,
    );
    const manuscript = {
      id: `ms-${Date.now()}`,
      title: data.title,
      projectId: data.projectId,
      projectName: targetProject ? targetProject.name : "Dự án nghiên cứu",
      version: "v1.0",
      type: data.type || "Working Paper",
      wordCount: 0,
      readingTime: "~1 phút",
      lastSaved: "Đã lưu tự động",
      content: `BẢN THẢO KHOA HỌC • OPENRESEARCH WORKING PAPER

${data.title}
${user?.name || "Tác giả"}

1. Giới thiệu
Bắt đầu nhập nội dung nghiên cứu tại đây...`,
      citedPaperIds: [],
    };

    setManuscripts((current) => [manuscript, ...current]);
    setCurrentManuscript(manuscript);

    if (targetProject) {
      setProjects((current) =>
        current.map((project) =>
          project.id === targetProject.id
            ? {
                ...project,
                manuscriptsCount: project.manuscriptsCount + 1,
              }
            : project,
        ),
      );
    }

    showToast(
      `Đã tạo bản thảo "${manuscript.title}" thành công!`,
      "success",
    );
    return manuscript;
  };

  const insertCitationToCurrentManuscript = (
    citationText,
    paperId,
  ) => {
    setCurrentManuscript((current) => {
      const citedPaperIds = current.citedPaperIds.includes(paperId)
        ? current.citedPaperIds
        : [...current.citedPaperIds, paperId];

      return {
        ...current,
        content: `${current.content} ${citationText}`,
        citedPaperIds,
        lastSaved: "Đã lưu tự động",
      };
    });

    showToast(
      `Đã chèn trích dẫn ${citationText} thành công!`,
      "success",
    );
  };

  return {
    manuscripts,
    setManuscripts,
    currentManuscript,
    setCurrentManuscript,
    updateManuscriptContent,
    addManuscript,
    insertCitationToCurrentManuscript,
  };
};
