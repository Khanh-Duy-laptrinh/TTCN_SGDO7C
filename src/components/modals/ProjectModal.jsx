import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../../context/AppContext";
import { validateProjectInput } from "../../utils/academic";
import "./Modal.css";
const ProjectModal = () => {
  const { projectModalOpen, setProjectModalOpen, addProject } = useApp();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Trí tuệ nhân tạo (AI)");
  const [categories, setCategories] = useState([
    "Trí tuệ nhân tạo (AI)",
    "Xử lý ngôn ngữ tự nhiên (NLP)",
    "Y sinh & Tin sinh học",
    "An toàn dữ liệu & Blockchain",
    "Khoa học máy tính"
  ]);
  const [errorMsg, setErrorMsg] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  useEffect(() => {
    if (projectModalOpen) {
      fetch("http://localhost:8080/api/categories").then((res) => res.ok ? res.json() : []).then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          const catNames = data.map((c) => c.name).filter(Boolean);
          setCategories(catNames);
          if (catNames.length > 0 && !catNames.includes(category)) {
            setCategory(catNames[0]);
          }
        }
      }).catch(() => {
      });
    }
  }, [projectModalOpen]);
  if (!projectModalOpen) return null;
  const handleSubmit = async (e) => {
    e.preventDefault();
    const validation = validateProjectInput(name, description);
    if (!validation.isValid) {
      setErrorMsg(validation.error || "Dữ liệu không hợp lệ.");
      return;
    }
    try {
      setIsSubmitting(true);
      setErrorMsg(null);
      const newProj = await addProject({
        name: name.trim(),
        description: description.trim(),
        category
      });
      setName("");
      setDescription("");
      setCategory(categories[0] || "Trí tuệ nhân tạo (AI)");
      setProjectModalOpen(false);
      navigate(`/projects/${newProj.id}`, { state: { project: newProj } });
    } catch (err) {
      if (err instanceof Error) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Không thể tạo dự án nghiên cứu.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };
  const handleClose = () => {
    if (isSubmitting) return;
    setErrorMsg(null);
    setProjectModalOpen(false);
  };
  return <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="modal-project-title"
    className="modal-overlay"
  >
      <div className="modal-card modal-card-lg">
        {
    /* Modal Header */
  }
        <div className="modal-header">
          <div className="modal-header-copy">
            <div className="modal-header-icon">
              <span className="material-symbols-outlined modal-header-icon-symbol">create_new_folder</span>
            </div>
            <div>
              <h3 id="modal-project-title" className="modal-title">
                Tạo dự án nghiên cứu mới
              </h3>
              <p className="modal-subtitle">
                Khởi tạo không gian lưu trữ tài liệu tham khảo và bản thảo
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
    /* Project Name (Required) */
  }
          <div>
            <label htmlFor="proj-name-input" className="modal-field-label">
              Tên dự án nghiên cứu <span className="modal-required">*</span>
            </label>
            <input
    id="proj-name-input"
    type="text"
    value={name}
    onChange={(e) => {
      setName(e.target.value);
      if (errorMsg) setErrorMsg(null);
    }}
    placeholder="ví dụ: Mô hình ngôn ngữ lớn trong Y tế"
    required
    disabled={isSubmitting}
    className="modal-input"
  />
          </div>

          {
    /* Category */
  }
          <div>
            <label htmlFor="proj-category-select" className="modal-field-label">
              Lĩnh vực nghiên cứu
            </label>
            <select
    id="proj-category-select"
    value={category}
    onChange={(e) => setCategory(e.target.value)}
    disabled={isSubmitting}
    className="modal-select"
  >
              {categories.map((catName) => <option key={catName} value={catName}>
                  {catName}
                </option>)}
            </select>
          </div>

          {
    /* Description (Optional) */
  }
          <div>
            <label htmlFor="proj-desc-input" className="modal-field-label">
              Mô tả mục tiêu dự án (Tùy chọn)
            </label>
            <textarea
    id="proj-desc-input"
    rows={3}
    value={description}
    onChange={(e) => setDescription(e.target.value)}
    placeholder="Tóm lược bối cảnh, phương pháp tiếp cận và kết quả kỳ vọng..."
    disabled={isSubmitting}
    className="modal-textarea"
  />
          </div>

          {
    /* Footer Controls */
  }
          <div className="modal-footer">
            <button
    type="button"
    onClick={handleClose}
    disabled={isSubmitting}
    className="modal-btn modal-btn-secondary"
  >
              Hủy
            </button>
            <button
    type="submit"
    disabled={isSubmitting}
    className="modal-btn modal-btn-primary modal-btn-wide"
  >
              {isSubmitting ? <>
                  <span className="material-symbols-outlined modal-loading-symbol">progress_activity</span>
                  <span>Đang tạo...</span>
                </> : <span>Tạo dự án</span>}
            </button>
          </div>
        </form>
      </div>
    </div>;
};
export {
  ProjectModal
};
