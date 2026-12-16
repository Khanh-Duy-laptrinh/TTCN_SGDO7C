import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useParams, useLocation, useNavigate, Link } from "react-router-dom";
import { useApp } from "../context/AppContext";
import {
  API_BASE,
  clearProjectListSession,
  readCachedProject,
  saveSelectedProject,
  syncProjectToSession,
  toProject,
} from "../context/features/useProjectFeature";
import {
  formatAcademicCitation,
  hasValidPdfUrl,
  normalizeDocumentRecord,
} from "../utils/academic";
import { PAPER_STATUS_OPTIONS } from "../context/features/useManuscriptFeature";
import {
  buildMemberColorMap,
  buildMemberDisplayNameMap,
} from "../utils/memberColors";
import { Badge } from "../components/common/Badge";
import { EditProjectModal } from "../components/modals/EditProjectModal";
import { ProjectMemberModal } from "../components/modals/ProjectMemberModal";
import {
  DocumentVisibilityModal,
  DocumentVisibilitySelector,
} from "../components/modals/DocumentVisibilityModal";
import { ProjectTaskKanban } from "../components/projects/ProjectTaskKanban";
import "../styles/pages/ProjectDetailPage.css";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lấy dữ liệu dự án ưu tiên từ Router State hoặc sessionStorage
// - Cách hoạt động : Kiểm tra location.state.project khớp với ID/Code trên URL trước,
//                    nếu không có mới tìm trong sessionStorage qua readCachedProject
// - Lưu ý          : Trả về null nếu người dùng mở thẳng URL trên tab mới
// --------------------------------------------------------------------------
const resolveCachedProject = (locationStateProject, routeId) => {
  if (
    locationStateProject &&
    routeId &&
    (String(locationStateProject.id) === String(routeId) ||
      String(locationStateProject.code) === String(routeId))
  ) {
    return locationStateProject;
  }
  return readCachedProject(routeId);
};

const ProjectDetailPage = () => {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const {
    user: currentUser,
    openManuscriptModal,
    fetchProjectPapers,
    updatePaperMeta,
    archivePaper,
    removePaperFromProject,
    setAiOpen,
    setAiContext,
    setAiScope,
    setAiSuggestions,
    sendAiMessage,
    syncProjectRag,
    openProjectMindmapModal,
    openPaperSummaryPdfModal,
    showToast,
  } = useApp();

  const initialProject = resolveCachedProject(location.state?.project, id);
  const initialTabParam = new URLSearchParams(location.search).get("tab");

  // State quản lý tab đang mở (references | manuscripts | tasks), chi tiết dự án & trạng thái tải
  const [activeTab, setActiveTab] = useState(
    initialTabParam === "tasks" || initialTabParam === "manuscripts"
      ? initialTabParam
      : "references",
  );
  const [project, setProject] = useState(initialProject);
  const [loading, setLoading] = useState(!initialProject);
  const [error, setError] = useState(null);

  // State bật/tắt Modal sửa dự án, Modal thành viên & dữ liệu danh sách tài liệu, bản thảo, task
  const [isEditModalOpen, setEditModalOpen] = useState(false);
  const [isMemberModalOpen, setMemberModalOpen] = useState(false);
  const [dbReferences, setDbReferences] = useState([]);
  const [refsLoaded, setRefsLoaded] = useState(false);
  const [projectPapersList, setProjectPapersList] = useState([]);
  const [loadingPapersList, setLoadingPapersList] = useState(true);
  const [showArchivedPapers, setShowArchivedPapers] = useState(false);
  const [taskRefreshKey, setTaskRefreshKey] = useState(0);
  const [refSearchTerm, setRefSearchTerm] = useState("");
  const [syncingRag, setSyncingRag] = useState(false);
  const [syncingDocId, setSyncingDocId] = useState(null);
  // State cho tính năng kéo-thả Upload PDF (tối đa 15MB) & phân quyền xem 3 cấp (PUBLIC / PROJECT / RESTRICTED)
  const [uploadPdfModalOpen, setUploadPdfModalOpen] = useState(false);
  const [uploadPdfQueue, setUploadPdfQueue] = useState([]);
  const [isPdfDragOver, setIsPdfDragOver] = useState(false);
  const [pdfOptionalOpen, setPdfOptionalOpen] = useState(false);
  const [uploadPdfForm, setUploadPdfForm] = useState({
    title: "",
    authors: "",
    publication_year: "",
    venue: "",
    doi: "",
    abstract: "",
  });
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [uploadVisibilityScope, setUploadVisibilityScope] = useState("PROJECT");
  const [uploadAllowedUserIds, setUploadAllowedUserIds] = useState([]);
  const [projectMembers, setProjectMembers] = useState([]);
  const [visibilityTargetDoc, setVisibilityTargetDoc] = useState(null);
  const pdfFileInputRef = useRef(null);

  const memberColorMap = useMemo(
    () => buildMemberColorMap(projectMembers),
    [projectMembers],
  );
  const memberDisplayNameMap = useMemo(
    () => buildMemberDisplayNameMap(projectMembers),
    [projectMembers],
  );

  const fetchProjectMembers = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetch(`${API_BASE}/api/projects/${id}/members`, {
        method: "GET",
        credentials: "include",
      });
      if (res.ok) {
        const list = await res.json().catch(() => []);
        if (Array.isArray(list)) {
          setProjectMembers(list);
        }
      }
    } catch {
      // Không chặn UI nếu tạm lỗi mạng khi lấy danh sách thành viên
    }
  }, [id]);

  const isPrimaryOwner = Boolean(
    project?.isPrimaryOwner ??
      (project?.ownerId &&
        currentUser?.id &&
        String(project.ownerId) === String(currentUser.id)),
  );

  const fetchProjectReferences = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetch(`${API_BASE}/api/projects/${id}/references`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json();
        const docs = (data.references || []).map((ref) => {
          const d = ref.document || {};
          return normalizeDocumentRecord({
            ...d,
            in_system: true,
            reference_id: ref.reference_id,
          });
        });
        setDbReferences(docs);
        setRefsLoaded(true);
      }
    } catch (err) {
      console.error("Lỗi khi tải references:", err);
    }
  }, [id]);

  // Làm mới thông tin chi tiết dự án từ GET /api/projects/:id (hỗ trợ silent=true khi đã có cache)
  const fetchProjectDetail = useCallback(async ({ silent = false } = {}) => {
    if (!id) return;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await fetch(`${API_BASE}/api/projects/${id}`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
      });
      if (!res.ok) {
        if (silent) return;
        if (res.status === 404) {
          throw new Error("Không tìm thấy thông tin dự án nghiên cứu.");
        }
        if (res.status === 403) {
          throw new Error(
            "Bạn không có quyền truy cập vào đề tài nghiên cứu này.",
          );
        }
        const errJson = await res.json().catch(() => ({}));
        throw new Error(
          errJson.message || `Lỗi tải thông tin dự án (${res.status})`,
        );
      }
      const p = await res.json();
      const proj = toProject(p);
      setProject(proj);
      saveSelectedProject(proj);
      if (!silent) {
        fetchProjectReferences();
        fetchProjectMembers();
      }
    } catch (err) {
      if (!silent) {
        if (err instanceof Error) {
          setError(err.message);
        } else {
          setError("Không thể tải thông tin dự án.");
        }
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [id, fetchProjectReferences, fetchProjectMembers]);

  useEffect(() => {
    const tabParam = new URLSearchParams(location.search).get("tab");
    if (tabParam === "tasks" || tabParam === "manuscripts" || tabParam === "references") {
      setActiveTab(tabParam);
    }
  }, [location.search]);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Chiến lược Cache-First + Làm mới ngầm (Stale-While-Revalidate)
  // - Cách hoạt động : Khi vừa điều hướng từ Danh sách/Dashboard, đọc ngay bản cache của dự án
  //                    để tắt spinner tức thì, đồng thời gọi silent=true phía sau cập nhật số liệu mới
  // - Lưu ý          : Nếu F5 trực tiếp (chưa có cache) thì mới bật loading toàn trang
  // --------------------------------------------------------------------------
  useEffect(() => {
    const cached = resolveCachedProject(location.state?.project, id);
    if (cached) {
      setProject(cached);
      saveSelectedProject(cached);
      setLoading(false);
      setError(null);
      fetchProjectReferences();
      fetchProjectDetail({ silent: true });
      return;
    }

    fetchProjectDetail();
  }, [id, location.state?.project, fetchProjectDetail, fetchProjectReferences]);

  useEffect(() => {
    if (project) {
      setAiContext(`Dự án: ${project.code} - ${project.name}`);
      setAiScope({
        projectId: Number(project.id),
        projectCode: project.code || `PRJ-${project.id}`,
        projectName: project.name || "",
        paperId: null,
      });
      setAiSuggestions([
        `Tổng hợp điểm chung và khác biệt của các tài liệu trong dự án ${project.code}`,
        "Kiểm tra công việc nào của tôi đang gấp và gợi ý tài liệu đọc phù hợp",
        "Tôi có nhận định nghiên cứu này, hãy phản biện bằng tài liệu trong dự án",
      ]);
    }
  }, [project?.id, project?.code, project?.name, setAiContext, setAiScope, setAiSuggestions]);

  // Đồng bộ toàn bộ tài liệu dự án lên Qdrant Vector DB phục vụ AI RAG
  const handleSyncProjectRag = async () => {
    if (!project?.id || syncingRag) return;
    setSyncingRag(true);
    try {
      await syncProjectRag(project.id);
      await fetchProjectReferences();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Không thể đồng bộ AI RAG",
        "error",
      );
    } finally {
      setSyncingRag(false);
    }
  };

  // Đồng bộ hoặc thử tải lại PDF cho một bài báo tham khảo cụ thể
  const handleSyncSingleDocRag = async (docId) => {
    if (!project?.id || !docId || syncingRag || syncingDocId !== null) return;
    setSyncingDocId(docId);
    try {
      await syncProjectRag(project.id, docId);
      await fetchProjectReferences();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Không thể đồng bộ tài liệu vào AI RAG",
        "error",
      );
    } finally {
      setSyncingDocId(null);
    }
  };

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Quản lý hàng đợi kéo-thả tệp PDF tài liệu tham khảo (<= 15MB/tệp)
  // - Cách hoạt động : Chấp nhận kéo thả hoặc chọn nhiều tệp .pdf; không bắt buộc
  //                    nhập tay metadata vì Backend tự bóc DOI/Title/Authors/Abstract
  // - Lưu ý          : Khác với Bản thảo soạn thảo (tạo ở tab Bản thảo & Bài viết)
  // --------------------------------------------------------------------------
  const resetUploadPdfState = () => {
    setUploadPdfQueue([]);
    setIsPdfDragOver(false);
    setPdfOptionalOpen(false);
    setUploadPdfForm({
      title: "",
      authors: "",
      publication_year: "",
      venue: "",
      doi: "",
      abstract: "",
    });
    setUploadVisibilityScope("PROJECT");
    setUploadAllowedUserIds([]);
    if (pdfFileInputRef.current) {
      pdfFileInputRef.current.value = "";
    }
  };

  const handleOpenUploadPdfModal = () => {
    resetUploadPdfState();
    fetchProjectMembers();
    setUploadPdfModalOpen(true);
  };

  const handleCloseUploadPdfModal = () => {
    if (uploadingPdf) return;
    setUploadPdfModalOpen(false);
    resetUploadPdfState();
  };

  const enqueuePdfFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    const accepted = [];
    let rejectedType = 0;
    let rejectedSize = 0;

    for (const file of incoming) {
      const isPdf =
        String(file.type || "").toLowerCase() === "application/pdf" ||
        /\.pdf$/i.test(file.name || "");
      if (!isPdf) {
        rejectedType += 1;
        continue;
      }
      if (file.size > 15 * 1024 * 1024) {
        rejectedSize += 1;
        continue;
      }
      accepted.push(file);
    }

    if (rejectedType > 0) {
      showToast(
        `Đã bỏ qua ${rejectedType} tệp không phải định dạng PDF (.pdf).`,
        "warning",
      );
    }
    if (rejectedSize > 0) {
      showToast(
        `Có ${rejectedSize} tệp vượt quá giới hạn tối đa 15MB/tệp.`,
        "warning",
      );
    }
    if (accepted.length === 0) return;

    setUploadPdfQueue((prev) => {
      const seen = new Set(prev.map((item) => `${item.name}::${item.sizeBytes}`));
      const next = [...prev];
      for (const file of accepted) {
        const key = `${file.name}::${file.size}`;
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({
          id: `${file.name}_${file.size}_${Math.random().toString(36).slice(2, 8)}`,
          file,
          name: file.name,
          sizeBytes: file.size,
          status: "pending",
          detectedTitle: "",
          detectedYear: 0,
          errorMsg: "",
        });
      }
      return next;
    });
  };

  const handleSelectUploadPdfFile = (e) => {
    enqueuePdfFiles(e.target.files);
    e.target.value = "";
  };

  const handlePdfDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsPdfDragOver(false);
    if (uploadingPdf) return;
    enqueuePdfFiles(e.dataTransfer?.files);
  };

  const handleRemovePdfQueueItem = (itemId) => {
    if (uploadingPdf) return;
    setUploadPdfQueue((prev) => prev.filter((item) => item.id !== itemId));
  };

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Nộp tuần tự hàng đợi nhiều PDF kèm Phân quyền 3 cấp (FormData)
  // - Cách hoạt động :
  //   1. Duyệt từng tệp đang pending/error trong uploadPdfQueue -> đổi trạng thái "uploading" từng tệp.
  //   2. Gửi multipart/form-data gồm file PDF, visibility_scope (PUBLIC/PROJECT/RESTRICTED) và
  //      allowed_user_ids (nếu RESTRICTED); chỉ gửi metadata thủ công nếu tải 1 tệp và user mở form.
  //   3. Sau khi xong ít nhất 1 tệp -> đồng bộ lại danh sách tài liệu & phát openresearch:reference-updated.
  // --------------------------------------------------------------------------
  const handleUploadPdfSubmit = async (e) => {
    e.preventDefault();
    if (!project?.id || uploadingPdf) return;

    const pendingItems = uploadPdfQueue.filter(
      (item) => item.status === "pending" || item.status === "error",
    );
    if (pendingItems.length === 0) {
      showToast(
        "Vui lòng kéo thả hoặc chọn ít nhất 1 tệp PDF tài liệu tham khảo.",
        "warning",
      );
      return;
    }

    const useSingleCustomFields = uploadPdfQueue.length === 1 && pdfOptionalOpen;
    if (useSingleCustomFields && uploadPdfForm.title.trim() && uploadPdfForm.title.trim().length < 3) {
      showToast("Tiêu đề tùy chỉnh phải có ít nhất 3 ký tự.", "warning");
      return;
    }

    setUploadingPdf(true);
    let successCount = 0;
    let errorCount = 0;

    try {
      for (const item of pendingItems) {
        setUploadPdfQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: "uploading", errorMsg: "" } : q,
          ),
        );

        try {
          const formData = new FormData();
          formData.append("file", item.file);
          formData.append("visibility_scope", uploadVisibilityScope || "PROJECT");
          if (
            uploadVisibilityScope === "RESTRICTED" &&
            uploadAllowedUserIds.length > 0
          ) {
            formData.append(
              "allowed_user_ids",
              JSON.stringify(uploadAllowedUserIds),
            );
          }

          if (useSingleCustomFields) {
            if (uploadPdfForm.title.trim()) {
              formData.append("title", uploadPdfForm.title.trim());
            }
            if (uploadPdfForm.authors.trim()) {
              formData.append("authors", uploadPdfForm.authors.trim());
            }
            if (String(uploadPdfForm.publication_year || "").trim()) {
              formData.append(
                "publication_year",
                String(uploadPdfForm.publication_year).trim(),
              );
            }
            if (uploadPdfForm.venue.trim()) {
              formData.append("venue", uploadPdfForm.venue.trim());
            }
            if (uploadPdfForm.doi.trim()) {
              formData.append("doi", uploadPdfForm.doi.trim());
            }
            if (uploadPdfForm.abstract.trim()) {
              formData.append("abstract", uploadPdfForm.abstract.trim());
            }
          }

          const res = await fetch(
            `${API_BASE}/api/projects/${project.id}/references/upload-pdf`,
            {
              method: "POST",
              credentials: "include",
              body: formData,
            },
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.message || "Không thể tải tệp PDF lên dự án.");
          }

          const docInfo = data?.data?.document || {};
          successCount += 1;
          setUploadPdfQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: "done",
                    detectedTitle: docInfo.title || item.name,
                    detectedYear: Number(docInfo.publication_year || 0),
                    errorMsg: "",
                  }
                : q,
            ),
          );
        } catch (err) {
          errorCount += 1;
          setUploadPdfQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: "error",
                    errorMsg:
                      err instanceof Error ? err.message : "Lỗi khi tải tệp PDF.",
                  }
                : q,
            ),
          );
        }
      }

      if (successCount > 0) {
        await fetchProjectReferences();
        await fetchProjectDetail({ silent: true });
        window.dispatchEvent(
          new CustomEvent("openresearch:reference-updated", {
            detail: { projectId: String(project.id) },
          }),
        );
      }

      if (errorCount === 0 && successCount > 0) {
        showToast(
          successCount === 1
            ? "Đã lưu PDF tài liệu tham khảo & tự động nhận diện thông tin!"
            : `Đã lưu ${successCount} tệp PDF tham khảo & tự động nhận diện thông tin!`,
          "success",
        );
        setUploadPdfModalOpen(false);
        resetUploadPdfState();
      } else if (successCount > 0 && errorCount > 0) {
        showToast(
          `Đã lưu ${successCount} tệp thành công, ${errorCount} tệp gặp lỗi.`,
          "warning",
        );
      } else if (errorCount > 0) {
        showToast("Không thể tải lên các tệp PDF vừa chọn.", "error");
      }
    } finally {
      setUploadingPdf(false);
    }
  };

  // Callback cập nhật ngay thẻ dự án sau khi sửa ở EditProjectModal
  const handleProjectUpdated = useCallback((updated) => {
    setProject(updated);
    syncProjectToSession(updated);
  }, []);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Xóa mềm dự án bằng cách chuyển trạng thái sang ARCHIVED (Đã ẩn) qua API DELETE
  // - Cách hoạt động : Hỏi xác nhận, gọi DELETE /api/projects/:id rồi cập nhật state + cache
  // - Lưu ý          : Chỉ Chủ nhiệm chính hiện tại mới được phép đóng & ẩn dự án
  // --------------------------------------------------------------------------
  const handleArchiveProject = useCallback(async () => {
    if (!project || !isPrimaryOwner || project.status === "ARCHIVED") return;
    const confirmed = window.confirm(
      `Bạn có chắc chắn muốn đóng & ẩn dự án "${project.name}" khỏi danh sách chính không?\n(Dữ liệu vẫn được bảo toàn; bạn có thể vào tab "Đã ẩn" để khôi phục bất cứ lúc nào.)`,
    );
    if (!confirmed) return;

    try {
      const res = await fetch(`${API_BASE}/api/projects/${project.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể đóng & ẩn dự án.");
      }
      if (data.project) {
        const updated = toProject(data.project);
        setProject(updated);
        syncProjectToSession(updated);
      }
      clearProjectListSession();
      window.dispatchEvent(new CustomEvent("openresearch:project-updated"));
      showToast(data.message || "Đã đóng & ẩn dự án.", "info");
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Lỗi khi đóng & ẩn dự án.",
        "error",
      );
    }
  }, [project, isPrimaryOwner, showToast]);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Chuyển nhanh trạng thái Tạm dừng (ON_HOLD) / Kích hoạt lại (ACTIVE)
  // - Cách hoạt động : Chỉ Chủ nhiệm chính thực hiện; gọi PUT /api/projects/:id cập nhật status
  // - Lưu ý          : Khi dự án sang ON_HOLD sẽ khóa toàn bộ thao tác Kanban sang Chỉ xem
  // --------------------------------------------------------------------------
  const handleToggleHoldProject = useCallback(async () => {
    if (!project || !isPrimaryOwner) return;
    if (project.status !== "ACTIVE" && project.status !== "ON_HOLD") return;

    const nextStatus = project.status === "ACTIVE" ? "ON_HOLD" : "ACTIVE";
    const confirmText =
      nextStatus === "ON_HOLD"
        ? `Bạn có chắc chắn muốn Tạm dừng dự án "${project.name}"? Bảng công việc sẽ chuyển sang chế độ Chỉ xem.`
        : `Bạn muốn kích hoạt lại dự án "${project.name}" sang trạng thái Đang tiến hành?`;
    if (!window.confirm(confirmText)) return;

    try {
      const res = await fetch(`${API_BASE}/api/projects/${project.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể đổi trạng thái dự án.");
      }
      const updated = toProject(data);
      setProject(updated);
      syncProjectToSession(updated);
      clearProjectListSession();
      window.dispatchEvent(new CustomEvent("openresearch:project-updated"));
      showToast(
        nextStatus === "ON_HOLD"
          ? "Đã tạm dừng dự án — bảng công việc chuyển sang Chỉ xem."
          : "Đã kích hoạt lại dự án sang Đang tiến hành!",
        nextStatus === "ON_HOLD" ? "info" : "success",
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Lỗi khi cập nhật trạng thái dự án.",
        "error",
      );
    }
  }, [project, isPrimaryOwner, showToast]);

  // Callback đồng bộ lại sĩ số thành viên và tải lại bảng Kanban khi có người rời/vào dự án
  const handleMemberCountChanged = useCallback((newCount) => {
    setProject((prev) => {
      if (!prev || prev.membersCount === newCount) return prev;
      const next = { ...prev, membersCount: newCount };
      syncProjectToSession(next);
      return next;
    });
    // Làm mới bảng công việc vì khi thành viên rời dự án sẽ tự động gỡ các task chưa kết toán
    setTaskRefreshKey((prev) => prev + 1);
  }, []);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Đồng bộ tiến độ % và số lượng task hoàn thành lên thẻ Hero và sessionStorage
  // - Cách hoạt động : Nhận thống kê mới từ bảng Kanban sau mỗi thao tác task và cập nhật project
  // - Lưu ý          : Chỉ cập nhật khi giá trị thực sự đổi để tránh re-render vòng lặp
  // --------------------------------------------------------------------------
  const handleTaskProgressSync = useCallback((summary) => {
    setProject((prev) => {
      if (!prev) return prev;
      if (
        prev.progress === summary.progress &&
        prev.totalTasks === summary.totalTasks &&
        prev.completedTasks === summary.doneTasks
      ) {
        return prev;
      }
      const next = {
        ...prev,
        progress: summary.progress,
        totalTasks: summary.totalTasks,
        completedTasks: summary.doneTasks,
      };
      syncProjectToSession(next);
      return next;
    });
  }, []);

  const loadProjectManuscripts = useCallback(async () => {
    if (!id) return;
    setLoadingPapersList(true);
    try {
      const list = await fetchProjectPapers(id, showArchivedPapers);
      setProjectPapersList(list);
    } catch (err) {
      console.error("Lỗi khi tải danh sách bản thảo:", err);
    } finally {
      setLoadingPapersList(false);
    }
  }, [id, showArchivedPapers, fetchProjectPapers]);

  useEffect(() => {
    loadProjectManuscripts();
  }, [loadProjectManuscripts]);

  useEffect(() => {
    const onPaperUpdated = (ev) => {
      if (!ev?.detail?.projectId || String(ev.detail.projectId) === String(id)) {
        loadProjectManuscripts();
      }
    };
    window.addEventListener("openresearch:paper-updated", onPaperUpdated);
    return () => window.removeEventListener("openresearch:paper-updated", onPaperUpdated);
  }, [id, loadProjectManuscripts]);

  // Đặt useMemo ở cấp cao nhất trước mọi câu lệnh return sớm để tuân thủ Rules of Hooks
  const projectPapers = useMemo(() => {
    if (!project) return [];
    return dbReferences;
  }, [project, dbReferences]);

  // Lọc nhanh danh sách tài liệu tham khảo ngay trong tab Dự án theo tiêu đề, tác giả, tạp chí, DOI, năm
  const filteredProjectPapers = useMemo(() => {
    const q = refSearchTerm.trim().toLowerCase();
    if (!q) return projectPapers;
    return projectPapers.filter((p) => {
      const authorStr = Array.isArray(p.authors)
        ? p.authors
            .map((a) => (typeof a === "string" ? a : a?.name || ""))
            .join(" ")
        : String(p.authors || "");
      return (
        String(p.title || "")
          .toLowerCase()
          .includes(q) ||
        authorStr.toLowerCase().includes(q) ||
        String(p.venue || "")
          .toLowerCase()
          .includes(q) ||
        String(p.doi || "")
          .toLowerCase()
          .includes(q) ||
        String(p.year || "").includes(q)
      );
    });
  }, [projectPapers, refSearchTerm]);

  const handleCopyReferenceCitation = (paperItem, style) => {
    const text = formatAcademicCitation(paperItem, style);
    navigator.clipboard.writeText(text);
    const label = style === "APA" ? "APA 7th" : style;
    showToast(`Đã sao chép trích dẫn chuẩn ${label}!`, "success");
  };

  const handleExportProjectBibtex = () => {
    if (filteredProjectPapers.length === 0) return;
    const bundle = filteredProjectPapers
      .map((p) => formatAcademicCitation(p, "BIBTEX"))
      .join("\n\n");
    navigator.clipboard.writeText(bundle);
    showToast(
      `Đã sao chép ${filteredProjectPapers.length} trích dẫn BibTeX của dự án!`,
      "success",
    );
  };

  if (loading) {
    return (
      <div style={{ padding: "4rem 2rem", textAlign: "center" }}>
        <span
          className="material-symbols-outlined dashboard-pulse"
          style={{ fontSize: "36px", color: "#5138D6" }}
        >
          progress_activity
        </span>
        <p
          style={{
            marginTop: "0.75rem",
            color: "#64748b",
            fontSize: "0.875rem",
          }}
        >
          Đang tải thông tin chi tiết dự án nghiên cứu...
        </p>
      </div>
    );
  }
  if (error || !project) {
    return (
      <div
        style={{
          padding: "3rem 2rem",
          maxWidth: "600px",
          margin: "3rem auto",
          textAlign: "center",
          background: "#fff",
          borderRadius: "16px",
          border: "1px solid #fee2e2",
        }}
      >
        <span
          className="material-symbols-outlined"
          style={{ fontSize: "40px", color: "#dc2626" }}
        >
          folder_off
        </span>
        <h2
          style={{
            fontSize: "1.25rem",
            fontWeight: 600,
            color: "#1f2937",
            marginTop: "0.75rem",
          }}
        >
          {error || "Không tìm thấy thông tin dự án nghiên cứu."}
        </h2>
        <div
          style={{
            marginTop: "1.5rem",
            display: "flex",
            gap: "1rem",
            justifyContent: "center",
          }}
        >
          <button
            type="button"
            onClick={fetchProjectDetail}
            className="project-btn-primary"
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "16px" }}
            >
              refresh
            </span>
            <span>Thử lại</span>
          </button>
          <button
            type="button"
            onClick={() => navigate("/projects")}
            className="project-btn-secondary"
          >
            Quay lại danh sách dự án
          </button>
        </div>
      </div>
    );
  }

  const handleViewPaper = (p) => {
    try {
      sessionStorage.setItem("research.selectedPaper", JSON.stringify(p));
    } catch (err) {
      console.error("Lỗi khi lưu selectedPaper:", err);
    }
    navigate(`/papers/${encodeURIComponent(p.id)}`, {
      state: { paper: p },
    });
  };

  const projectManuscripts = projectPapersList;
  return (
    <div className="project-detail-page">
      {/* Breadcrumb Navigation */}
      <nav aria-label="Breadcrumb" className="project-breadcrumb">
        <Link to="/dashboard" className="project-breadcrumb-link">
          <span
            className="material-symbols-outlined"
            style={{ fontSize: "16px" }}
          >
            home
          </span>
          <span>Trang chủ</span>
        </Link>
        <span className="project-breadcrumb-separator">/</span>
        <Link to="/projects" className="project-breadcrumb-link">
          Dự án nghiên cứu
        </Link>
        <span className="project-breadcrumb-separator">/</span>
        <span className="project-breadcrumb-current">{project.name}</span>
      </nav>

      {/* Thẻ Hero tổng quan dự án: mã PRJ, vai trò của bạn, % tiến độ, nút Chỉnh sửa / Tạm dừng / Ẩn */}
      <div className="project-hero-card">
        <div className="project-hero-content">
          <div className="project-hero-meta">
            <span className="project-hero-code">{project.code}</span>
            <span
              className={`project-hero-role-pill ${isPrimaryOwner ? "is-primary" : project.isOwner ? "is-co-owner" : "is-member"}`}
            >
              {isPrimaryOwner
                ? "Chủ nhiệm chính"
                : project.isOwner
                  ? "Đồng chủ nhiệm"
                  : "Thành viên"}
            </span>
            <Badge
              variant={
                project.status === "COMPLETED"
                  ? "success"
                  : project.status === "ON_HOLD"
                    ? "warning"
                    : project.status === "ARCHIVED"
                      ? "neutral"
                      : "processing"
              }
            >
              {project.statusLabel}
            </Badge>
            <span className="project-hero-dot">•</span>
            <span className="project-hero-meta-text">
              Lĩnh vực: {project.category}
            </span>
            <span className="project-hero-dot">•</span>
            <span className="project-hero-meta-text">
              Cập nhật: {project.updatedAt || "Vừa xong"}
            </span>
          </div>

          <h1 className="project-hero-title">{project.name}</h1>

          <p className="project-hero-desc">
            {project.description || "Chưa có mô tả chi tiết cho đề tài này."}
          </p>

          {/* Thanh tiến độ tổng (project.progress %): nhận đồng bộ ngược từ tab Kanban qua handleTaskProgressSync */}
          <div className="project-hero-progress">
            <div className="project-hero-progress-head">
              <span>Tiến độ hoàn thành công việc</span>
              <strong>
                {project.progress || 0}% ({project.completedTasks || 0}/
                {project.totalTasks || 0} việc đã nghiệm thu)
              </strong>
            </div>
            <div className="project-hero-progress-track">
              <div
                className="project-hero-progress-fill"
                style={{ width: `${project.progress || 0}%` }}
              />
            </div>
          </div>
        </div>

        {/* Progress & Metadata Bar: thống kê lấy từ useState project, dbReferences và projectPapersList; bấm thành viên/công việc để mở Modal hoặc nhảy Tab */}
        <div className="project-hero-footer">
          <div className="project-hero-stats">
            {/* Nút mở Modal Thành viên (đổi useState isMemberModalOpen = true) */}
            <button
              type="button"
              onClick={() => setMemberModalOpen(true)}
              className="project-hero-stat-btn"
              title="Bấm để xem danh sách thành viên tham gia"
            >
              <span className="project-hero-stat-label">Thành viên tham gia</span>
              <span className="project-hero-stat-value">
                {project.membersCount} thành viên
              </span>
            </button>
            <div className="project-hero-stat-item">
              <span className="project-hero-stat-label">
                Tài liệu tham khảo
              </span>
              <span className="project-hero-stat-value">
                {refsLoaded ? projectPapers.length : (project.referencesCount || projectPapers.length)} bài báo liên
                kết
              </span>
            </div>
            <div className="project-hero-stat-item">
              <span className="project-hero-stat-label">Bản thảo khoa học</span>
              <span className="project-hero-stat-value">
                  {/* Toán tử 3 ngôi ? : kiểm tra useState loadingPapersList; dùng projectManuscripts (useMemo) lặp thẻ bản thảo */}
            {loadingPapersList ? (project.manuscriptsCount || 0) : projectPapersList.filter((m) => m.status !== "ARCHIVED").length} bản thảo
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("tasks")}
              className="project-hero-stat-btn"
              title="Mở bảng Kanban công việc"
            >
              <span className="project-hero-stat-label">Công việc</span>
              <span className="project-hero-stat-value">
                {project.completedTasks || 0}/{project.totalTasks || 0} hoàn thành
              </span>
            </button>
          </div>

          {/* Action Toolbar */}
          <div className="project-hero-actions">
            <button
              type="button"
              onClick={() => navigate("/search")}
              className="project-btn-primary"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "16px" }}
              >
                search
              </span>
              <span>Tìm thêm tài liệu</span>
            </button>
            {project.status === "ACTIVE" && (
              <button
                type="button"
                onClick={() => openManuscriptModal(project)}
                className="project-btn-secondary"
              >
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "16px" }}
                >
                  draw
                </span>
                <span>Viết bản thảo mới</span>
              </button>
            )}
            {project.isOwner && (
              <>
                <button
                  type="button"
                  onClick={() => setEditModalOpen(true)}
                  className="project-btn-secondary"
                  title="Chỉnh sửa thông tin đề tài"
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px" }}
                  >
                    edit_square
                  </span>
                  <span>Chỉnh sửa</span>
                </button>
                {isPrimaryOwner && (project.status === "ACTIVE" || project.status === "ON_HOLD") && (
                  <button
                    type="button"
                    onClick={handleToggleHoldProject}
                    className="project-btn-secondary"
                    title={
                      project.status === "ACTIVE"
                        ? "Tạm dừng dự án (khóa chỉnh sửa bảng công việc)"
                        : "Kích hoạt lại dự án về Đang tiến hành"
                    }
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      {project.status === "ACTIVE"
                        ? "pause_circle"
                        : "play_circle"}
                    </span>
                    <span>
                      {project.status === "ACTIVE" ? "Tạm dừng" : "Mở lại"}
                    </span>
                  </button>
                )}
                {isPrimaryOwner && project.status !== "ARCHIVED" && (
                  <button
                    type="button"
                    onClick={handleArchiveProject}
                    className="project-btn-secondary"
                    title="Xóa mềm: đóng & ẩn dự án khỏi danh sách chính (vẫn có thể khôi phục tại tab Đã ẩn)"
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "16px" }}
                    >
                      visibility_off
                    </span>
                    <span>Đóng &amp; Ẩn</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => setMemberModalOpen(true)}
              className="project-btn-secondary"
              title="Xem hoặc quản lý thành viên nhóm nghiên cứu"
            >
              <span
                className="material-symbols-outlined"
                style={{ fontSize: "16px" }}
              >
                group
              </span>
              <span>{project.isOwner ? "Quản lý thành viên" : "Thành viên"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Tabs Navigation: 3 nút gọi setActiveTab (useState) để chuyển đổi giữa Tài liệu / Bản thảo / Kanban */}
      <div className="project-tabs-container">
        <div className="project-tab-nav">
          <button
            type="button"
            onClick={() => setActiveTab("references")}
            className={`project-tab-btn ${activeTab === "references" ? "active" : ""}`}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              menu_book
            </span>
            <span>
              Tài liệu tham khảo (
              {refsLoaded ? projectPapers.length : (project.referencesCount || projectPapers.length)})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("manuscripts")}
            className={`project-tab-btn ${activeTab === "manuscripts" ? "active" : ""}`}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              edit_note
            </span>
            <span>
              Bản thảo &amp; Bài viết (
                {/* Toán tử 3 ngôi ? : kiểm tra useState loadingPapersList; dùng projectManuscripts (useMemo) lặp thẻ bản thảo */}
            {loadingPapersList ? (project.manuscriptsCount || 0) : projectPapersList.filter((m) => m.status !== "ARCHIVED").length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("tasks")}
            className={`project-tab-btn ${activeTab === "tasks" ? "active" : ""}`}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: "18px" }}
            >
              view_kanban
            </span>
            <span>
              Công việc &amp; Tiến độ ({project.totalTasks || 0})
            </span>
          </button>
        </div>

        {/* Tab 1: Tài liệu tham khảo (Upload PDF, phân quyền 3 cấp, Mindmap AI, Đồng bộ Qdrant RAG) */}
        {activeTab === "references" && (
          <div className="project-tab-pane">
            <div className="project-tab-pane-header">
              <span className="project-pane-title">
                Danh mục bài báo đã liên kết vào dự án
              </span>
              <div className="project-ref-toolbar">
                {projectPapers.length > 0 && (
                  <div className="project-ref-search-wrap">
                    <span className="material-symbols-outlined project-ref-search-icon">
                      search
                    </span>
                    <input
                      type="text"
                      value={refSearchTerm}
                      onChange={(e) => setRefSearchTerm(e.target.value)}
                      placeholder="Lọc nhanh bài báo, tác giả, DOI..."
                      className="project-ref-search-input"
                    />
                    {refSearchTerm && (
                      <button
                        type="button"
                        onClick={() => setRefSearchTerm("")}
                        className="project-ref-search-clear"
                        aria-label="Xóa từ khóa lọc"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "15px" }}
                        >
                          close
                        </span>
                      </button>
                    )}
                  </div>
                )}
                {filteredProjectPapers.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportProjectBibtex}
                    className="project-btn-bibtex"
                    title="Sao chép toàn bộ BibTeX của các tài liệu đang hiển thị"
                  >
                    <span
                      className="material-symbols-outlined"
                      style={{ fontSize: "15px" }}
                    >
                      code
                    </span>
                    <span>Xuất BibTeX ({filteredProjectPapers.length})</span>
                  </button>
                )}
                {projectPapers.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => openProjectMindmapModal(project)}
                      className="project-btn-ai"
                      title="Phân cụm AI & vẽ Sơ đồ Mindmap trực quan kho tài liệu dự án"
                    >
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px" }}
                      >
                        account_tree
                      </span>
                      <span>Sơ đồ Mindmap AI</span>
                    </button>
                    <button
                      type="button"
                      disabled={syncingRag}
                      onClick={handleSyncProjectRag}
                      className="project-btn-ai"
                      title="Bóc tách PDF Open Access và đồng bộ vào Qdrant Vector DB cho Trợ lý AI"
                    >
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px" }}
                      >
                        {syncingRag ? "progress_activity" : "neurology"}
                      </span>
                      <span>{syncingRag ? "Đang đồng bộ AI..." : "Đồng bộ AI / RAG"}</span>
                    </button>
                  </>
                )}
                {project.status === "ACTIVE" ? (
                  <>
                    <button
                      type="button"
                      onClick={handleOpenUploadPdfModal}
                      className="project-btn-upload-pdf"
                      title="Kéo thả tệp PDF tài liệu tham khảo (tối đa 15MB/tệp) để AI RAG đọc hiểu và chèn trích dẫn [1]"
                    >
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "16px" }}
                      >
                        upload_file
                      </span>
                      <span>Tải PDF tham khảo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate("/search")}
                      className="project-pane-add-btn"
                    >
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "16px" }}
                      >
                        add
                      </span>
                      <span>Thêm tài liệu từ kho lưu trữ</span>
                    </button>
                  </>
                ) : (
                  <span
                    className="project-pane-readonly-note"
                    style={{
                      fontSize: "0.85rem",
                      color: "#64748b",
                      fontWeight: 500,
                    }}
                  >
                    Chế độ chỉ xem (dự án không hoạt động)
                  </span>
                )}
              </div>
            </div>

            <div className="project-references-list">
              {filteredProjectPapers.map((paper) => (
                <div key={paper.id} className="project-reference-item">
                  <div className="project-reference-info">
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "0.5rem",
                      }}
                    >
                      {paper.openAccess && (
                        <Badge variant="open-access">Open Access</Badge>
                      )}
                      {paper.visibilityScope === "RESTRICTED" ? (
                        <span
                          className="project-vis-badge is-restricted"
                          title="Chỉ Người tải lên, Chủ nhiệm chính và thành viên được chọn mới xem được"
                        >
                          <span className="material-symbols-outlined">lock_person</span>
                          <span>
                            Giới hạn ({Math.max(1, (paper.allowedUserIds || []).length)} người)
                          </span>
                        </span>
                      ) : paper.visibilityScope === "PROJECT" ? (
                        <span
                          className="project-vis-badge is-project"
                          title="Mọi thành viên đang hoạt động trong dự án đều xem được; ẩn khỏi Kho toàn hệ thống"
                        >
                          <span className="material-symbols-outlined">groups</span>
                          <span>Nội bộ dự án</span>
                        </span>
                      ) : paper.source === "upload" ? (
                        <span
                          className="project-vis-badge is-public"
                          title="Công khai trong Kho Học liệu toàn hệ thống"
                        >
                          <span className="material-symbols-outlined">public</span>
                          <span>Công khai</span>
                        </span>
                      ) : null}
                      <span
                        className={`project-rag-badge ${
                          paper.processingStatus === "COMPLETED"
                            ? paper.hasFullText
                              ? "ready"
                              : "abstract-only"
                            : paper.processingStatus === "FAILED"
                              ? "failed"
                              : "pending"
                        }`}
                        title={
                          paper.processingError ||
                          (paper.processingStatus === "COMPLETED"
                            ? paper.hasFullText
                              ? "Đã bóc tách toàn văn PDF và nạp vào Vector DB Qdrant"
                              : "Đã nạp Tóm tắt (Abstract) vào Vector DB Qdrant"
                            : "Bấm 'Đồng bộ AI / RAG' để nạp vào bộ nhớ AI")
                        }
                      >
                        {paper.processingStatus === "COMPLETED"
                          ? paper.hasFullText
                            ? "RAG: Toàn văn PDF"
                            : "RAG: Chỉ Abstract"
                          : paper.processingStatus === "PROCESSING"
                            ? "Đang nạp RAG"
                            : paper.processingStatus === "FAILED"
                              ? "RAG: Lỗi"
                              : "Chưa nạp RAG"}
                      </span>
                      {Number(paper.citationCount) > 0 && (
                        <span
                          style={{
                            fontSize: "11px",
                            fontWeight: 600,
                            color: "#b45309",
                            background: "#fffbeb",
                            border: "1px solid #fde68a",
                            padding: "1px 6px",
                            borderRadius: "9999px",
                          }}
                        >
                          Trích dẫn: {paper.citationCount}
                        </span>
                      )}
                      {paper.doi && (
                        <span
                          style={{
                            fontSize: "11px",
                            fontFamily: "monospace",
                            color: "#94a3b8",
                          }}
                        >
                          {paper.doi}
                        </span>
                      )}
                      {paper.venue && (
                        <>
                          <span style={{ color: "#cbd5e1" }}>•</span>
                          <span style={{ fontSize: "11px", color: "#64748b" }}>
                            {paper.venue}
                          </span>
                        </>
                      )}
                    </div>
                    <h4
                      onClick={() => handleViewPaper(paper)}
                      className="project-reference-title"
                      style={{ cursor: "pointer" }}
                    >
                      {paper.title}
                    </h4>
                    <p className="project-reference-authors">
                      {Array.isArray(paper.authors)
                        ? paper.authors
                            .map((a) => (typeof a === "string" ? a : a.name))
                            .join(", ")
                        : paper.authors}{" "}
                      {paper.year ? `(${paper.year})` : ""}
                    </p>
                  </div>

                  <div className="project-reference-actions">
                    <button
                      type="button"
                      onClick={() => handleCopyReferenceCitation(paper, "IEEE")}
                      className="project-btn-cite"
                      title="Sao chép trích dẫn chuẩn IEEE"
                    >
                      IEEE
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyReferenceCitation(paper, "APA")}
                      className="project-btn-cite"
                      title="Sao chép trích dẫn chuẩn APA 7th"
                    >
                      APA
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAiOpen(true);
                        sendAiMessage(
                          `Tóm tắt các phát hiện và đóng góp cốt lõi của bài báo "${paper.title}" trong ngữ cảnh dự án "${project.name}"`,
                          {
                            mode: "PAPER_SUMMARY",
                            projectId: Number(project.id),
                            docId: paper.researchDocumentId || Number(paper.id),
                          },
                        );
                      }}
                      className="project-btn-ai"
                      title="Tóm tắt bài báo bằng Trợ lý AI"
                    >
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px" }}
                      >
                        auto_awesome
                      </span>
                      <span>Tóm tắt AI</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openPaperSummaryPdfModal(paper, { projectId: project.id })
                      }
                      className="project-btn-secondary"
                      title="Tạo Phiếu Tóm tắt Học thuật có cấu trúc & xuất PDF A4 đọc offline"
                    >
                      <span
                        className="material-symbols-outlined"
                        style={{ fontSize: "15px", color: "#5138d6" }}
                      >
                        picture_as_pdf
                      </span>
                      <span>PDF Tóm tắt</span>
                    </button>
                    {paper.canManageVisibility && Boolean(paper.researchDocumentId) && (
                      <button
                        type="button"
                        onClick={() => {
                          fetchProjectMembers();
                          setVisibilityTargetDoc(paper);
                        }}
                        className="project-btn-secondary"
                        title="Thiết lập phạm vi hiển thị (Công khai / Nội bộ dự án / Giới hạn người xem)"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "15px", color: "#0f766e" }}
                        >
                          admin_panel_settings
                        </span>
                        <span>Phân quyền</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleViewPaper(paper)}
                      className="project-btn-secondary"
                    >
                      Xem chi tiết
                    </button>
                    {(paper.processingStatus !== "COMPLETED" ||
                      (hasValidPdfUrl(paper.pdfUrl) && !paper.hasFullText)) &&
                      Boolean(paper.researchDocumentId) && (
                        <button
                          type="button"
                          disabled={syncingRag || syncingDocId !== null}
                          onClick={() =>
                            handleSyncSingleDocRag(paper.researchDocumentId)
                          }
                          className="project-btn-secondary"
                          style={{ padding: "0.375rem" }}
                          title={
                            paper.processingStatus === "COMPLETED" &&
                            !paper.hasFullText
                              ? "Thử bóc tách lại toàn văn PDF cho AI RAG"
                              : "Nạp tài liệu này vào bộ nhớ AI / RAG"
                          }
                        >
                          <span
                            className="material-symbols-outlined"
                            style={{ fontSize: "16px", color: "#5138d6" }}
                          >
                            {syncingDocId === paper.researchDocumentId
                              ? "hourglass_top"
                              : "sync"}
                          </span>
                        </button>
                      )}
                    {hasValidPdfUrl(paper.pdfUrl) && (
                      <a
                        href={paper.pdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="project-btn-secondary"
                        style={{ padding: "0.375rem" }}
                        title="Mở PDF toàn văn"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "16px", color: "#dc2626" }}
                        >
                          picture_as_pdf
                        </span>
                      </a>
                    )}
                    {project.status === "ACTIVE" && Boolean(paper.researchDocumentId) && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (
                            !window.confirm(
                              `Gỡ tài liệu "${paper.title}" khỏi dự án này?`,
                            )
                          ) {
                            return;
                          }
                          const ok = await removePaperFromProject(
                            project.id,
                            paper.researchDocumentId,
                          );
                          if (ok) {
                            setDbReferences((prev) =>
                              prev.filter(
                                (item) =>
                                  item.researchDocumentId !==
                                  paper.researchDocumentId,
                              ),
                            );
                            setProject((prev) => {
                              if (!prev) return prev;
                              const next = {
                                ...prev,
                                referencesCount: Math.max(
                                  0,
                                  (prev.referencesCount || 0) - 1,
                                ),
                              };
                              syncProjectToSession(next);
                              return next;
                            });
                          }
                        }}
                        className="project-btn-secondary"
                        style={{
                          padding: "0.375rem",
                          color: "#dc2626",
                          borderColor: "#fecaca",
                        }}
                        title="Gỡ tài liệu khỏi dự án"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "16px" }}
                        >
                          link_off
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {filteredProjectPapers.length === 0 && (
                <div className="project-pane-empty">
                  <div>
                    {projectPapers.length === 0
                      ? "Chưa có tài liệu tham khảo nào trong dự án này."
                      : "Không tìm thấy tài liệu nào khớp với từ khóa lọc."}
                  </div>
                  {projectPapers.length === 0 && project.status === "ACTIVE" && (
                    <div className="pdf-empty-actions">
                      <button
                        type="button"
                        onClick={handleOpenUploadPdfModal}
                        className="project-btn-upload-pdf"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "16px" }}
                        >
                          upload_file
                        </span>
                        <span>Kéo thả PDF tham khảo từ máy</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate("/search")}
                        className="project-pane-add-btn"
                      >
                        <span
                          className="material-symbols-outlined"
                          style={{ fontSize: "16px" }}
                        >
                          search
                        </span>
                        <span>Tìm bài báo trên OpenAlex</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 2: Bản thảo & Bài viết khoa học (mở trình soạn thảo TipTap hoặc xem bản đã ẩn) */}
        {activeTab === "manuscripts" && (
          <div className="project-tab-pane">
            <div className="project-tab-pane-header">
              <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
                <span className="project-pane-title">
                  Bản thảo khoa học của dự án
                </span>
                {/* Checkbox bật/tắt useState showArchivedPapers -> kích hoạt useEffect gọi lại fetchProjectPapers */}
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    fontSize: "0.75rem",
                    color: "#64748b",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={showArchivedPapers}
                    onChange={(e) => setShowArchivedPapers(e.target.checked)}
                  />
                  <span>Hiện bản thảo đã ẩn</span>
                </label>
              </div>
              {project.status === "ACTIVE" ? (
                <button
                  type="button"
                  onClick={() => openManuscriptModal(project)}
                  className="project-pane-add-btn"
                >
                  <span
                    className="material-symbols-outlined"
                    style={{ fontSize: "16px" }}
                  >
                    add
                  </span>
                  <span>Tạo bản thảo mới</span>
                </button>
              ) : (
                <span style={{ fontSize: "0.75rem", color: "#b45309", fontWeight: 500 }}>
                  Dự án không ACTIVE — đang ở chế độ Chỉ xem &amp; Xuất PDF
                </span>
              )}
            </div>

              {/* Toán tử 3 ngôi ? : kiểm tra useState loadingPapersList; dùng projectManuscripts (useMemo) lặp thẻ bản thảo */}
            {loadingPapersList ? (
              <div className="project-pane-empty">Đang tải danh sách bản thảo...</div>
            ) : (
              <div className="project-manuscripts-grid">
                {projectManuscripts.map((ms) => {
                  const statusMeta = PAPER_STATUS_OPTIONS.find(
                    (opt) => opt.value === ms.status,
                  ) || PAPER_STATUS_OPTIONS[0];
                  const editorUrl = `/projects/${project.id}/manuscripts/${ms.id}`;
                  return (
                    <div key={ms.id} className="project-manuscript-card">
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "0.5rem",
                          flexWrap: "wrap",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                          <span className="project-manuscript-tag">
                            {ms.template_name || "Soạn thảo tự do"}
                          </span>
                          <Badge variant={statusMeta.badgeVariant} size="sm">
                            {ms.status_label || statusMeta.label}
                          </Badge>
                        </div>
                        <span className="project-manuscript-status">
                          <span
                            className="material-symbols-outlined"
                            style={{ fontSize: "14px" }}
                          >
                            history_toggle_off
                          </span>
                          v{ms.latest_version_number || 1} • {ms.citation_style || "IEEE"}
                        </span>
                      </div>

                      <h4
                        onClick={() => navigate(editorUrl)}
                        className="project-manuscript-title"
                      >
                        {ms.title}
                      </h4>

                      <div style={{ fontSize: "11px", color: "#64748b" }}>
                        Khởi tạo bởi: <strong>{ms.created_by_name}</strong> • Cập nhật: {ms.updated_at}
                      </div>

                      <div className="project-manuscript-footer">
                        <span>
                          {ms.word_count || 0} từ • {ms.citations_count || 0} trích dẫn
                        </span>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                          {project.status === "ACTIVE" &&
                            ms.can_delete &&
                            ms.status !== "ARCHIVED" && (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (
                                    !window.confirm(
                                      `Đóng & ẩn bản thảo "${ms.title}"? (Bạn có thể tích "Hiện bản thảo đã ẩn" để khôi phục bất cứ lúc nào.)`,
                                    )
                                  ) {
                                    return;
                                  }
                                  try {
                                    await archivePaper(project.id, ms.id);
                                    loadProjectManuscripts();
                                  } catch (err) {
                                    showToast(err.message || "Lỗi khi đóng & ẩn bản thảo", "error");
                                  }
                                }}
                                className="project-btn-secondary"
                                style={{ padding: "0.25rem 0.5rem", color: "#dc2626", borderColor: "#fecaca" }}
                                title="Đóng & ẩn bản thảo (xóa mềm)"
                              >
                                Đóng &amp; Ẩn
                              </button>
                            )}
                          {project.status === "ACTIVE" &&
                            ms.can_delete &&
                            ms.status === "ARCHIVED" && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await updatePaperMeta(
                                      project.id,
                                      ms.id,
                                      { status: "DRAFT" },
                                      { deltaManuscriptCount: 1 },
                                    );
                                    showToast("Đã khôi phục bản thảo!", "success");
                                    loadProjectManuscripts();
                                  } catch (err) {
                                    showToast(err.message || "Lỗi khi khôi phục bản thảo", "error");
                                  }
                                }}
                                className="project-btn-secondary"
                                style={{ padding: "0.25rem 0.5rem", color: "#059669", borderColor: "#a7f3d0" }}
                              >
                                Khôi phục
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => navigate(editorUrl)}
                            className="project-btn-editor"
                          >
                            {project.status === "ACTIVE" && ms.status !== "ARCHIVED"
                              ? "Mở trình soạn thảo"
                              : "Xem & Xuất PDF"}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {projectManuscripts.length === 0 && (
                  <div className="project-pane-empty">
                    Chưa có bản thảo nào trong dự án này. Hãy bấm &ldquo;Tạo bản thảo mới&rdquo; để bắt đầu viết bài báo khoa học!
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Bảng Công việc Kanban 4 cột (ProjectTaskKanban) */}
        {activeTab === "tasks" && (
          <ProjectTaskKanban
            project={project}
            refreshSignal={taskRefreshKey}
            onProgressSync={handleTaskProgressSync}
          />
        )}
      </div>

      {/* Modal Chỉnh sửa đề tài: render có điều kiện && khi là Owner; đóng mở bằng useState isEditModalOpen */}
      {project && project.isOwner && (
        <EditProjectModal
          isOpen={isEditModalOpen}
          onClose={() => setEditModalOpen(false)}
          project={project}
          onProjectUpdated={handleProjectUpdated}
        />
      )}

      {/* Modal Quản lý thành viên: đóng mở bằng useState isMemberModalOpen; callback onMemberCountChanged tự làm mới Kanban */}
      {project && (
        <ProjectMemberModal
          isOpen={isMemberModalOpen}
          onClose={() => setMemberModalOpen(false)}
          project={project}
          onMemberCountChanged={handleMemberCountChanged}
        />
      )}

      {/* Modal Phân quyền tài liệu 3 cấp: mở khi useState visibilityTargetDoc khác null; lưu xong gọi lại API + bắn openresearch:reference-updated */}
      {project && (
        <DocumentVisibilityModal
          isOpen={Boolean(visibilityTargetDoc)}
          onClose={() => setVisibilityTargetDoc(null)}
          projectId={project.id}
          documentItem={visibilityTargetDoc}
          members={projectMembers}
          currentUserId={currentUser?.id}
          memberColorMap={memberColorMap}
          memberDisplayNameMap={memberDisplayNameMap}
          isProjectActive={project.status === "ACTIVE"}
          showToast={showToast}
          onUpdated={async () => {
            await fetchProjectReferences();
            await fetchProjectDetail({ silent: true });
            window.dispatchEvent(
              new CustomEvent("openresearch:reference-updated", {
                detail: { projectId: String(project.id) },
              }),
            );
          }}
        />
      )}

      {/* Modal Kéo-Thả Tải trực tiếp tệp PDF Tài liệu Tham khảo (<= 15MB/tệp) */}
      {uploadPdfModalOpen && project && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-pdf-modal-title"
          onClick={handleCloseUploadPdfModal}
        >
          <div
            className="modal-card modal-card-xl-tall"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div className="modal-header-copy">
                <div
                  className="modal-header-icon"
                  style={{ background: "#ecfdf5", color: "#047857" }}
                >
                  <span className="material-symbols-outlined modal-header-icon-symbol">
                    upload_file
                  </span>
                </div>
                <div className="modal-title-wrap">
                  <h3 id="upload-pdf-modal-title" className="modal-title">
                    Tải PDF Tài liệu tham khảo vào dự án
                  </h3>
                  <p className="modal-subtitle">
                    {project.code} • Dùng cho AI RAG và chèn trích dẫn [1] / (Tác giả, Năm)
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={uploadingPdf}
                onClick={handleCloseUploadPdfModal}
                className="modal-close"
                aria-label="Đóng hộp thoại"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form
              onSubmit={handleUploadPdfSubmit}
              style={{ display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden" }}
            >
              <div className="modal-body modal-form" style={{ overflowY: "auto" }}>
                <div className="pdf-upload-role-notice">
                  <span className="material-symbols-outlined">info</span>
                  <span>
                    Chỉ tải lên các bài báo hoặc tài liệu tham khảo dạng PDF (tối đa 15MB/tệp).
                    Hệ thống tự động bóc mã DOI, tiêu đề, tác giả và tóm tắt từ tệp PDF mà không
                    cần bạn nhập tay.{" "}
                    <em>
                      (Bài viết của nhóm được soạn trực tiếp ở tab &ldquo;Bản thảo &amp; Bài viết&rdquo;).
                    </em>
                  </span>
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => !uploadingPdf && pdfFileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if ((e.key === "Enter" || e.key === " ") && !uploadingPdf) {
                      e.preventDefault();
                      pdfFileInputRef.current?.click();
                    }
                  }}
                  onDragEnter={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!uploadingPdf) setIsPdfDragOver(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!uploadingPdf && !isPdfDragOver) setIsPdfDragOver(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsPdfDragOver(false);
                  }}
                  onDrop={handlePdfDrop}
                  className={`pdf-dropzone ${isPdfDragOver ? "is-dragover" : ""} ${
                    uploadingPdf ? "is-disabled" : ""
                  }`}
                >
                  <input
                    ref={pdfFileInputRef}
                    id="upload-pdf-file-input"
                    type="file"
                    accept=".pdf,application/pdf"
                    multiple
                    disabled={uploadingPdf}
                    onChange={handleSelectUploadPdfFile}
                    className="pdf-dropzone-input"
                  />
                  <div className="pdf-dropzone-icon">
                    <span className="material-symbols-outlined">cloud_upload</span>
                  </div>
                  <p className="pdf-dropzone-title">
                    Kéo &amp; thả 1 hoặc nhiều tệp PDF tham khảo vào đây
                  </p>
                  <p className="pdf-dropzone-sub">
                    hoặc nhấn để chọn tệp từ máy tính • Hỗ trợ PDF văn bản &amp; PDF ảnh scan OCR AI (≤ 15MB/tệp)
                  </p>
                </div>

                {uploadPdfQueue.length > 0 && (
                  <div className="pdf-queue-list">
                    {uploadPdfQueue.map((item) => (
                      <div
                        key={item.id}
                        className={`pdf-queue-item ${
                          item.status === "done"
                            ? "is-done"
                            : item.status === "error"
                              ? "is-error"
                              : item.status === "uploading"
                                ? "is-uploading"
                                : ""
                        }`}
                      >
                        <div className="pdf-queue-left">
                          <span className="material-symbols-outlined pdf-queue-file-icon">
                            {item.status === "done" ? "check_circle" : "picture_as_pdf"}
                          </span>
                          <div className="pdf-queue-meta">
                            <span className="pdf-queue-name" title={item.name}>
                              {item.name}
                            </span>
                            <span className="pdf-queue-sub">
                              {item.status === "uploading"
                                ? "Đang tải lên & tự nhận diện thông tin bài báo..."
                                : item.status === "done"
                                  ? `Đã nhận diện: ${item.detectedTitle}${
                                      item.detectedYear > 0 ? ` (${item.detectedYear})` : ""
                                    }`
                                  : item.status === "error"
                                    ? item.errorMsg
                                    : `${(item.sizeBytes / (1024 * 1024)).toFixed(2)} MB • Sẵn sàng tải lên`}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={uploadingPdf || item.status === "done"}
                          onClick={() => handleRemovePdfQueueItem(item.id)}
                          className="pdf-queue-remove"
                          aria-label={`Xóa ${item.name} khỏi danh sách`}
                          title="Xóa khỏi hàng đợi"
                        >
                          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
                            close
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {uploadPdfQueue.length === 1 && uploadPdfQueue[0].status !== "done" && (
                  <>
                    <button
                      type="button"
                      disabled={uploadingPdf}
                      onClick={() => setPdfOptionalOpen((prev) => !prev)}
                      className="pdf-optional-toggle"
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
                        {pdfOptionalOpen ? "expand_less" : "tune"}
                      </span>
                      <span>
                        {pdfOptionalOpen
                          ? "Ẩn phần tùy chỉnh thông tin thủ công"
                          : "Tùy chỉnh thông tin trích dẫn thủ công (không bắt buộc)"}
                      </span>
                    </button>

                    {pdfOptionalOpen && (
                      <div className="pdf-optional-box">
                        <div>
                          <label className="modal-field-label" htmlFor="upload-pdf-title-input">
                            Tiêu đề bài báo (để trống để hệ thống tự đọc từ PDF)
                          </label>
                          <input
                            id="upload-pdf-title-input"
                            type="text"
                            value={uploadPdfForm.title}
                            onChange={(e) =>
                              setUploadPdfForm((prev) => ({ ...prev, title: e.target.value }))
                            }
                            placeholder="Để trống nếu muốn tự động nhận diện từ tệp PDF..."
                            className="modal-input"
                          />
                        </div>

                        <div>
                          <label className="modal-field-label" htmlFor="upload-pdf-authors-input">
                            Nhóm tác giả (phân cách bằng dấu phẩy)
                          </label>
                          <input
                            id="upload-pdf-authors-input"
                            type="text"
                            value={uploadPdfForm.authors}
                            onChange={(e) =>
                              setUploadPdfForm((prev) => ({ ...prev, authors: e.target.value }))
                            }
                            placeholder="VD: Nguyễn Văn A, Trần Thị B"
                            className="modal-input"
                          />
                        </div>

                        <div className="modal-edit-grid">
                          <div>
                            <label className="modal-field-label" htmlFor="upload-pdf-year-input">
                              Năm xuất bản
                            </label>
                            <input
                              id="upload-pdf-year-input"
                              type="number"
                              min="1950"
                              max="2100"
                              value={uploadPdfForm.publication_year}
                              onChange={(e) =>
                                setUploadPdfForm((prev) => ({
                                  ...prev,
                                  publication_year: e.target.value,
                                }))
                              }
                              placeholder="Tự nhận diện"
                              className="modal-input"
                            />
                          </div>
                          <div>
                            <label className="modal-field-label" htmlFor="upload-pdf-venue-input">
                              Tạp chí / Hội nghị
                            </label>
                            <input
                              id="upload-pdf-venue-input"
                              type="text"
                              value={uploadPdfForm.venue}
                              onChange={(e) =>
                                setUploadPdfForm((prev) => ({ ...prev, venue: e.target.value }))
                              }
                              placeholder="VD: IEEE Access..."
                              className="modal-input"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="modal-field-label" htmlFor="upload-pdf-doi-input">
                            Mã DOI (nếu có)
                          </label>
                          <input
                            id="upload-pdf-doi-input"
                            type="text"
                            value={uploadPdfForm.doi}
                            onChange={(e) =>
                              setUploadPdfForm((prev) => ({ ...prev, doi: e.target.value }))
                            }
                            placeholder="VD: 10.1109/ACCESS.2024.123456"
                            className="modal-input"
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="pdf-visibility-box">
                  <label className="modal-field-label" style={{ marginBottom: "0.4rem", display: "block" }}>
                    Phạm vi quyền xem tài liệu sau khi tải lên
                  </label>
                  <DocumentVisibilitySelector
                    visibilityScope={uploadVisibilityScope}
                    onChangeVisibilityScope={setUploadVisibilityScope}
                    allowedUserIds={uploadAllowedUserIds}
                    onChangeAllowedUserIds={setUploadAllowedUserIds}
                    members={projectMembers}
                    addedByUserId={currentUser?.id}
                    currentUserId={currentUser?.id}
                    memberColorMap={memberColorMap}
                    memberDisplayNameMap={memberDisplayNameMap}
                    disabled={uploadingPdf}
                  />
                </div>
              </div>

              <div className="modal-footer pdf-upload-modal-footer">
                  <button
                    type="button"
                    disabled={uploadingPdf}
                    onClick={handleCloseUploadPdfModal}
                    className="modal-btn modal-btn-secondary"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={
                      uploadingPdf ||
                      uploadPdfQueue.filter((q) => q.status === "pending" || q.status === "error")
                        .length === 0
                    }
                    className="modal-btn modal-btn-primary"
                  >
                    <span className="material-symbols-outlined modal-btn-symbol">
                      {uploadingPdf ? "progress_activity" : "cloud_upload"}
                    </span>
                    <span>
                      {uploadingPdf
                        ? "Đang tải & nhận diện..."
                        : uploadPdfQueue.filter((q) => q.status === "pending" || q.status === "error")
                              .length > 1
                          ? `Tải lên (${
                              uploadPdfQueue.filter(
                                (q) => q.status === "pending" || q.status === "error",
                              ).length
                            } tệp PDF)`
                          : "Tải PDF tham khảo"}
                    </span>
                  </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
export { ProjectDetailPage };

// 💡 [IDEA - 23/11]: Bibtex cần phải thêm vào nếu muốn trích dẫn Còn AIsummary sẽ tìm hiểu thêm
// - Chi tiết : Bibtex để định dạng trích dẫn dùng để trích dẫn và copy
// - Tác động : trang paper cần nó
