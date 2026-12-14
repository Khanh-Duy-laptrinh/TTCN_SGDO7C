import { Outlet, useMatch } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { AIResearchAssistant } from "../ai/AIResearchAssistant";
import { ProjectModal } from "../modals/ProjectModal";
import { ManuscriptModal } from "../modals/ManuscriptModal";
import { AddPaperToProjectModal } from "../modals/AddPaperToProjectModal";
import { CitationModal } from "../modals/CitationModal";
import { UserProfileModal } from "../modals/UserProfileModal";
import { ForceChangePasswordModal } from "../modals/ForceChangePasswordModal";
import { ProjectReferenceMindmapModal } from "../modals/ProjectReferenceMindmapModal";
import { PaperSummaryPdfModal } from "../modals/PaperSummaryPdfModal";
import { Toast } from "../common/Toast";
import "./AppLayout.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Khung bố cục dùng chung + Chế độ Tập trung cho Trình soạn thảo
// - Cách hoạt động : Kiểm tra route /projects/:projectId/manuscripts/:paperId;
//                    khi đang soạn thảo sẽ ẩn Sidebar cố định để
//                    dành 100% chiều ngang cho không gian 3 cột của TipTap
// - Lưu ý          : Đã gỡ thanh Header trống để tận dụng tối đa chiều cao hiển thị
// --------------------------------------------------------------------------
const AppLayout = () => {
  const isManuscriptEditor = Boolean(
    useMatch("/projects/:projectId/manuscripts/:paperId"),
  );

  return (
    <div className="app-layout">
      {!isManuscriptEditor && <Sidebar />}

      <div
        className={`app-layout-content ${isManuscriptEditor ? "app-layout-focus" : ""}`}
      >
        <main className="app-layout-main">
          <Outlet />
        </main>
      </div>

      {/* 4. Unified Shared AI Research Assistant (Shared across all screens) */}
      <AIResearchAssistant />

      {/* 5. Shared Modals */}
      <ProjectModal />
      <ManuscriptModal />
      <AddPaperToProjectModal />
      <CitationModal />
      <UserProfileModal />
      <ForceChangePasswordModal />
      <ProjectReferenceMindmapModal />
      <PaperSummaryPdfModal />

      {/* 6. Global Notifications Toast */}
      <Toast />
    </div>
  );
};
export { AppLayout };
