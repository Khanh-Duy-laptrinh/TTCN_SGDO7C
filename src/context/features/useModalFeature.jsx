import { useState } from "react";

export const useModalFeature = () => {
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [manuscriptModalOpen, setManuscriptModalOpen] = useState(false);
  const [manuscriptTargetProject, setManuscriptTargetProject] = useState(null);
  const [addPaperModalOpen, setAddPaperModalOpen] = useState(false);
  const [paperForProject, setPaperForProject] = useState(null);
  const [citationModalOpen, setCitationModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  // Mở modal tạo bản thảo mới: nếu truyền targetProject thì khóa cứng vào đúng dự án đó
  const openManuscriptModal = (targetProject = null) => {
    setManuscriptTargetProject(targetProject || null);
    setManuscriptModalOpen(true);
  };

  const closeManuscriptModal = () => {
    setManuscriptModalOpen(false);
    setManuscriptTargetProject(null);
  };

  const openAddPaperModal = (paperOrList) => {
    setPaperForProject(paperOrList || null);
    setAddPaperModalOpen(Boolean(paperOrList));
  };

  const closeAddPaperModal = () => {
    setAddPaperModalOpen(false);
    setPaperForProject(null);
  };

  return {
    projectModalOpen,
    setProjectModalOpen,
    manuscriptModalOpen,
    setManuscriptModalOpen,
    manuscriptTargetProject,
    openManuscriptModal,
    closeManuscriptModal,
    addPaperModalOpen,
    paperForProject,
    openAddPaperModal,
    closeAddPaperModal,
    citationModalOpen,
    setCitationModalOpen,
    profileModalOpen,
    setProfileModalOpen,
  };
};
