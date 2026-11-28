import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../../context/AppContext";
import "./Modal.css";
const ManuscriptModal = () => {
  const { manuscriptModalOpen, setManuscriptModalOpen, projects, addManuscript } = useApp();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState(projects[0]?.id || "");
  const [type, setType] = useState("Working Paper");
  const [errorMsg, setErrorMsg] = useState(null);
  if (!manuscriptModalOpen) return null;
  const handleSubmit = (e) => {
    e.preventDefault();
    if (!title.trim()) {
      setErrorMsg("Vui lòng nhập tên bài báo hoặc bản thảo.");
      return;
    }
    setErrorMsg(null);
    const newMs = addManuscript({
      title: title.trim(),
      projectId: projectId || projects[0]?.id || "PRJ-2024-001",
      type
    });
    setTitle("");
    setType("Working Paper");
    setManuscriptModalOpen(false);
    navigate(`/editor?id=${newMs.id}`);
  };
  const handleClose = () => {
    setErrorMsg(null);
    setManuscriptModalOpen(false);
  };
  return <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="modal-manuscript-title"
    className="modal-overlay"
  >
      <div className="modal-card modal-card-lg">
        {
    /* Modal Header */
  }
        <div className="modal-header">
          <div className="modal-header-copy">
            <div className="modal-header-icon">
              <span className="material-symbols-outlined modal-header-icon-symbol">edit_note</span>
            </div>
            <div>
              <h3 id="modal-manuscript-title" className="modal-title">
                Khởi tạo bản thảo mới
              </h3>
              <p className="modal-subtitle">
                Mở rộng dự án nghiên cứu với bài viết học thuật và danh mục trích dẫn
              </p>
            </div>
          </div>
          <button
    type="button"
    onClick={handleClose}
    className="modal-close"
    aria-label="Đóng"
  >
            <span className="material-symbols-outlined modal-close-symbol">close</span>
          </button>
        </div>

        {
    /* Modal Body Form */
  }
        <form onSubmit={handleSubmit} className="modal-body modal-form">
          {errorMsg && <div className="modal-error">
              <span className="material-symbols-outlined modal-error-symbol">error</span>
              <span>{errorMsg}</span>
            </div>}

          {
    /* Manuscript Title */
  }
          <div>
            <label htmlFor="ms-title-input" className="modal-field-label">
              Tiêu đề bài báo / Bản thảo <span className="modal-required">*</span>
            </label>
            <input
    id="ms-title-input"
    type="text"
    value={title}
    onChange={(e) => {
      setTitle(e.target.value);
      if (errorMsg) setErrorMsg(null);
    }}
    placeholder="ví dụ: Đánh giá hiệu năng mạng nơ-ron Transformer trong dịch máy"
    required
    className="modal-input"
  />
          </div>

          {
    /* Target Project */
  }
          <div>
            <label htmlFor="ms-project-select" className="modal-field-label">
              Thuộc dự án nghiên cứu
            </label>
            <select
    id="ms-project-select"
    value={projectId}
    onChange={(e) => setProjectId(e.target.value)}
    className="modal-select"
  >
              {projects.map((p) => <option key={p.id} value={p.id}>
                  {p.code} - {p.name}
                </option>)}
            </select>
          </div>

          {
    /* Paper Type */
  }
          <div>
            <label htmlFor="ms-type-select" className="modal-field-label">
              Định dạng bài báo
            </label>
            <select
    id="ms-type-select"
    value={type}
    onChange={(e) => setType(e.target.value)}
    className="modal-select"
  >
              <option value="Working Paper">Working Paper (Bản thảo làm việc)</option>
              <option value="Conference Paper">Conference Paper (Bài báo hội nghị)</option>
              <option value="Journal Article">Journal Article (Bài báo tạp chí)</option>
              <option value="Survey / Review">Survey / Literature Review (Tổng quan tài liệu)</option>
            </select>
          </div>

          {
    /* Footer Controls */
  }
          <div className="modal-footer">
            <button
    type="button"
    onClick={handleClose}
    className="modal-btn modal-btn-secondary"
  >
              Hủy
            </button>
            <button
    type="submit"
    className="modal-btn modal-btn-primary modal-btn-wide"
  >
              <span className="material-symbols-outlined modal-btn-symbol">draw</span>
              <span>Bắt đầu viết</span>
            </button>
          </div>
        </form>
      </div>
    </div>;
};
export {
  ManuscriptModal
};
