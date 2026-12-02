import { createContext, useContext, useState } from "react";
import { useAuthFeature } from "./features/useAuthFeature";
import { useProjectFeature } from "./features/useProjectFeature";
import { usePaperFeature } from "./features/usePaperFeature";
import { useManuscriptFeature } from "./features/useManuscriptFeature";
import { useModalFeature } from "./features/useModalFeature";
import { useAiFeature } from "./features/useAiFeature";

const AppContext = createContext(undefined);

export const AppProvider = ({ children }) => {
  const [toast, setToast] = useState(null);

  const showToast = (message, type = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3200);
  };

  const auth = useAuthFeature(showToast);
  const project = useProjectFeature(showToast, auth.user);
  const paper = usePaperFeature(project.setProjects, showToast);
  const manuscript = useManuscriptFeature(
    auth.user,
    project.projects,
    project.setProjects,
    showToast,
  );
  const modal = useModalFeature();
  const ai = useAiFeature(showToast, auth.user);

  const value = {
    ...auth,
    ...project,
    ...paper,
    ...manuscript,
    ...modal,
    ...ai,
    toast,
    showToast,
  };

  return (
    <AppContext.Provider value={value}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);

  if (!context) {
    throw new Error("useApp must be used within an AppProvider");
  }

  return context;
};
