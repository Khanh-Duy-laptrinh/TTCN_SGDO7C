import "./Modal.css";
import "./AddPaperToProjectModal.css";
import { useApp } from "../../context/AppContext";
const AddPaperToProjectModal = () => {
  const {
    addPaperModalOpen,
    closeAddPaperModal,
    paperForProject,
    projects,
    addPaperToProject,
    setProjectModalOpen
  } = useApp();
  if (!addPaperModalOpen || !paperForProject) return null;
  const handleSelectProject = async (projectId) => {
    await addPaperToProject(paperForProject, projectId);
    closeAddPaperModal();
  };
  const handleCreateNewProject = () => {
    closeAddPaperModal();
    setProjectModalOpen(true);
  };
  return <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="modal-add-paper-title"
    className="modal-overlay"
  >
      <div className="modal-card add-paper-modal-card">
        {
    /* Header */
  }
        <div className="modal-header modal-header-md">
          <div className="modal-header-copy modal-header-copy-md">
            <div className="modal-header-icon modal-header-icon-md">
              <span className="material-symbols-outlined modal-header-icon-symbol">folder_special</span>
            </div>
            <div className="add-paper-title-wrap">
              <h3 id="modal-add-paper-title" className="modal-title modal-title-md">
                Thêm vào Dự án nghiên cứu
              </h3>
              <p className="modal-subtitle modal-subtitle-md" title={paperForProject.title}>
                {paperForProject.title}
              </p>
            </div>
          </div>
          <button
    type="button"
    onClick={closeAddPaperModal}
    className="modal-close modal-close-md"
    aria-label="Đóng"
  >
            <span className="material-symbols-outlined modal-close-symbol">close</span>
          </button>
        </div>

        {
    /* Content list */
  }
        <div className="add-paper-list">
          <div className="add-paper-list-title">
            Chọn dự án để lưu bài báo vào danh mục trích dẫn:
          </div>

          {projects.map((proj) => {
    const isAlreadyAdded = (paperForProject.projectIds || []).includes(proj.id) || proj.paperIds.includes(paperForProject.id);
    return <button
      key={proj.id}
      type="button"
      onClick={() => handleSelectProject(proj.id)}
      className="add-paper-option"
    >
                <div className="add-paper-option-copy">
                  <div className="add-paper-option-name">
                    {proj.code} - {proj.name}
                  </div>
                  <div className="add-paper-option-meta">
                    {proj.referencesCount} tài liệu tham khảo • {proj.category}
                  </div>
                </div>
                <div className="add-paper-status-wrap">
                  {isAlreadyAdded ? <span className="add-paper-added">
                      <span className="material-symbols-outlined add-paper-added-icon">check_circle</span>
                      Đã lưu
                    </span> : <span className="material-symbols-outlined add-paper-add-icon">
                      add_circle
                    </span>}
                </div>
              </button>;
  })}
        </div>

        {
    /* Footer with Create Project link */
  }
        <div className="add-paper-footer">
          <button
    type="button"
    onClick={handleCreateNewProject}
    className="add-paper-create"
  >
            <span className="material-symbols-outlined add-paper-create-icon">add_box</span>
            Tạo dự án nghiên cứu mới...
          </button>
          <button
    type="button"
    onClick={closeAddPaperModal}
    className="add-paper-close"
  >
            Đóng
          </button>
        </div>
      </div>
    </div>;
};
export {
  AddPaperToProjectModal
};
