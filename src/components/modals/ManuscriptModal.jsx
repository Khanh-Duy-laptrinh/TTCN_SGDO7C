import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../../context/AppContext";
import { API_BASE, toProject } from "../../context/features/useProjectFeature";
import "./Modal.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal Khởi tạo Bản thảo Khoa học mới gắn chặt với một Dự án cụ thể
// - Cách hoạt động :
//   1. Tải kho mẫu bài báo thật từ GET /api/templates (kèm tùy chọn Soạn thảo tự do).
//   2. Nếu mở từ Dự án (manuscriptTargetProject != null), khóa cứng đúng dự án đó;
//      ngược lại nạp danh sách các dự án đang ACTIVE để người dùng chọn.
//   3. Gửi POST /api/projects/:id/papers để tạo paper + version v1 rồi điều hướng
//      thẳng sang /projects/:projectId/manuscripts/:paperId.
// - Lưu ý          : Chỉ cho phép tạo bản thảo trong các dự án đang ở trạng thái ACTIVE
// --------------------------------------------------------------------------
const ManuscriptModal = () => {
  const {
    manuscriptModalOpen,
    manuscriptTargetProject,
    closeManuscriptModal,
    projects,
    templates,
    loadingTemplates,
    fetchTemplates,
    createPaper,
    showToast,
  } = useApp();
  const navigate = useNavigate();

  const [title, setTitle] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [activeProjects, setActiveProjects] = useState([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState("free");
  const [citationStyle, setCitationStyle] = useState("IEEE");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  useEffect(() => {
    if (!manuscriptModalOpen) return;
    let cancelled = false;

    setTitle("");
    setErrorMsg(null);
    setSubmitting(false);

    const loadContext = async () => {
      const loadedTemplates = await fetchTemplates();
      if (!cancelled && loadedTemplates.length > 0) {
        setSelectedTemplateId(String(loadedTemplates[0].id));
        const defaultStyle = String(
          loadedTemplates[0]?.template_config?.citation_style || "IEEE",
        ).toUpperCase();
        setCitationStyle(defaultStyle === "APA" ? "APA" : "IEEE");
      } else if (!cancelled) {
        setSelectedTemplateId("free");
        setCitationStyle("IEEE");
      }

      if (manuscriptTargetProject?.id) {
        setSelectedProjectId(String(manuscriptTargetProject.id));
        return;
      }

      setLoadingProjects(true);
      try {
        const res = await fetch(`${API_BASE}/api/projects?limit=50`, {
          credentials: "include",
        });
        if (!cancelled && res.ok) {
          const data = await res.json();
          const list = (data?.projects || [])
            .map((p) => toProject(p))
            .filter((p) => p.status === "ACTIVE");
          setActiveProjects(list);
          setSelectedProjectId(list[0]?.id ? String(list[0].id) : "");
        }
      } catch (err) {
        console.error("Lỗi khi tải danh sách dự án ACTIVE:", err);
      } finally {
        if (!cancelled) setLoadingProjects(false);
      }
    };

    loadContext();
    return () => {
      cancelled = true;
    };
  }, [manuscriptModalOpen, manuscriptTargetProject, fetchTemplates]);

  const selectableProjects = useMemo(() => {
    if (manuscriptTargetProject?.id) return [manuscriptTargetProject];
    if (activeProjects.length > 0) return activeProjects;
    return (projects || []).filter((p) => p.status === "ACTIVE");
  }, [manuscriptTargetProject, activeProjects, projects]);

  const handleSelectTemplate = (tplIdStr) => {
    setSelectedTemplateId(tplIdStr);
    if (tplIdStr === "free") return;
    const found = templates.find((t) => String(t.id) === tplIdStr);
    const tplStyle = String(found?.template_config?.citation_style || "").toUpperCase();
    if (tplStyle === "APA" || tplStyle === "IEEE") {
      setCitationStyle(tplStyle);
    }
  };

  if (!manuscriptModalOpen) return null;

  const targetProjectObj =
    manuscriptTargetProject ||
    selectableProjects.find((p) => String(p.id) === String(selectedProjectId));

  const targetIsInactive =
    targetProjectObj && targetProjectObj.status && targetProjectObj.status !== "ACTIVE";

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (cleanTitle.length < 3) {
      setErrorMsg("Tiêu đề bản thảo phải có ít nhất 3 ký tự.");
      return;
    }
    const targetId = manuscriptTargetProject?.id || selectedProjectId;
    if (!targetId) {
      setErrorMsg("Vui lòng tạo hoặc chọn một dự án đang tiến hành (ACTIVE) trước.");
      return;
    }
    if (targetIsInactive) {
      setErrorMsg("Dự án hiện không ở trạng thái Đang tiến hành nên không thể tạo bản thảo mới.");
      return;
    }

    setErrorMsg(null);
    setSubmitting(true);
    try {
      const createdDetail = await createPaper(targetId, {
        title: cleanTitle,
        template_id:
          selectedTemplateId !== "free" ? Number(selectedTemplateId) : null,
        citation_style: citationStyle,
      });
      const newPaperId = createdDetail?.paper?.id;
      closeManuscriptModal();
      if (newPaperId) {
        navigate(`/projects/${targetId}/manuscripts/${newPaperId}`, {
          state: { initialDetail: createdDetail },
        });
      }
    } catch (err) {
      const msg = err?.message || "Không thể khởi tạo bản thảo mới.";
      setErrorMsg(msg);
      showToast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-manuscript-title"
      className="modal-overlay"
    >
      <div className="modal-card modal-card-xl">
        <div className="modal-header">
          <div className="modal-header-copy">
            <div className="modal-header-icon">
              <span className="material-symbols-outlined modal-header-icon-symbol">
                edit_note
              </span>
            </div>
            <div>
              <h3 id="modal-manuscript-title" className="modal-title">
                Khởi tạo bản thảo khoa học mới
              </h3>
              <p className="modal-subtitle">
                Chọn mẫu bố cục chuẩn học thuật (templates) và liên kết tài liệu tham khảo của dự án
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeManuscriptModal}
            className="modal-close"
            aria-label="Đóng"
          >
            <span className="material-symbols-outlined modal-close-symbol">
              close
            </span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body modal-form">
          {errorMsg && (
            <div className="modal-error">
              <span className="material-symbols-outlined modal-error-symbol">
                error
              </span>
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Dự án nghiên cứu mục tiêu */}
          <div>
            <label htmlFor="ms-project-select" className="modal-field-label">
              Thuộc dự án nghiên cứu <span className="modal-required">*</span>
            </label>
            {manuscriptTargetProject?.id ? (
              <div className="modal-project-lock-chip">
                <span>
                  <span className="modal-project-lock-code">
                    {manuscriptTargetProject.code}
                  </span>{" "}
                  — {manuscriptTargetProject.name}
                </span>
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "16px", color: "#5138d6" }}
                  title="Đã gắn cố định vào dự án đang mở"
                >
                  lock
                </span>
              </div>
            ) : (
              <select
                id="ms-project-select"
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                disabled={loadingProjects || selectableProjects.length === 0}
                className="modal-select"
              >
                {loadingProjects && <option value="">Đang tải danh sách dự án...</option>}
                {!loadingProjects && selectableProjects.length === 0 && (
                  <option value="">Bạn chưa có dự án Đang tiến hành (ACTIVE) nào</option>
                )}
                {selectableProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} - {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Tiêu đề bản thảo */}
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
              placeholder="Ví dụ: Đánh giá hiệu năng mô hình Transformer trong phân tích bài báo khoa học"
              required
              className="modal-input"
            />
          </div>

          {/* Chọn Mẫu cấu trúc bài báo từ bảng templates */}
          <div>
            <div className="modal-field-head">
              <label className="modal-field-label" style={{ marginBottom: 0 }}>
                Mẫu cấu trúc bản thảo (Templates)
              </label>
              <span style={{ fontSize: "11px", color: "#64748b" }}>
                Chuẩn trích dẫn:{" "}
                <button
                  type="button"
                  onClick={() =>
                    setCitationStyle((prev) => (prev === "IEEE" ? "APA" : "IEEE"))
                  }
                  className="modal-inline-action"
                >
                  {citationStyle === "IEEE" ? "IEEE [1]" : "APA 7th"} (Đổi)
                </button>
              </span>
            </div>

            {loadingTemplates ? (
              <p className="modal-field-hint">Đang tải kho mẫu bài báo...</p>
            ) : (
              <div className="template-picker-grid">
                {templates.map((tpl) => {
                  const isSelected = selectedTemplateId === String(tpl.id);
                  const layoutLabel =
                    tpl?.template_config?.layout === "two-column" ? "2 cột" : "1 cột";
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleSelectTemplate(String(tpl.id))}
                      className={`template-option-card ${isSelected ? "is-selected" : ""}`}
                    >
                      <div className="template-option-head">
                        <span className="template-option-title">
                          {tpl.template_name}
                        </span>
                        <span className="template-option-badge">
                          {layoutLabel}
                        </span>
                      </div>
                      <p className="template-option-desc">
                        {tpl.description || "Bố cục bài báo chuẩn học thuật"}
                      </p>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => handleSelectTemplate("free")}
                  className={`template-option-card ${selectedTemplateId === "free" ? "is-selected" : ""}`}
                >
                  <div className="template-option-head">
                    <span className="template-option-title">
                      Soạn thảo tự do (Trang trắng)
                    </span>
                    <span className="template-option-badge">Tự do</span>
                  </div>
                  <p className="template-option-desc">
                    Không áp khuôn mẫu cố định, tự do thêm và sắp xếp các đề mục theo ý muốn.
                  </p>
                </button>
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              onClick={closeManuscriptModal}
              className="modal-btn modal-btn-secondary"
              disabled={submitting}
            >
              Hủy
            </button>
            <button
              type="submit"
              className="modal-btn modal-btn-primary modal-btn-wide"
              disabled={submitting || (!manuscriptTargetProject?.id && !selectedProjectId) || Boolean(targetIsInactive)}
            >
              <span className="material-symbols-outlined modal-btn-symbol">
                draw
              </span>
              <span>{submitting ? "Đang khởi tạo..." : "Khởi tạo & Mở trình soạn thảo"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export { ManuscriptModal };
