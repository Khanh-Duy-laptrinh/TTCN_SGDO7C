import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { AIResearchAssistant } from "../ai/AIResearchAssistant";
import { ProjectModal } from "../modals/ProjectModal";
import { ManuscriptModal } from "../modals/ManuscriptModal";
import { AddPaperToProjectModal } from "../modals/AddPaperToProjectModal";
import { CitationModal } from "../modals/CitationModal";
import { Toast } from "../common/Toast";
import "./AppLayout.css";
const AppLayout = () => {
  return <div className="app-layout">
      {
    /* 1. Shared Left Sidebar (Fixed 248px, #191735) */
  }
      <Sidebar />

      {
    /* 2. Shared Top Header (Fixed 64px, left 248px) */
  }
      <Header />

      {
    /* 3. Main Outlet Container (Offset sidebar 248px, offset header 64px) */
  }
      <div className="app-layout-content">
        <main className="app-layout-main">
          <Outlet />
        </main>
      </div>

      {
    /* 4. Unified Shared AI Research Assistant (Shared across all screens) */
  }
      <AIResearchAssistant />

      {
    /* 5. Shared Modals */
  }
      <ProjectModal />
      <ManuscriptModal />
      <AddPaperToProjectModal />
      <CitationModal />

      {
    /* 6. Global Notifications Toast */
  }
      <Toast />
    </div>;
};
export {
  AppLayout
};
