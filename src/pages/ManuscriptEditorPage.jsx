import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { TableKit } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import { Placeholder } from "@tiptap/extensions";

import { useApp } from "../context/AppContext";
import { API_BASE } from "../context/features/useProjectFeature";
import { PAPER_STATUS_OPTIONS } from "../context/features/useManuscriptFeature";
import { normalizeDocumentRecord } from "../utils/academic";
import {
  CitationRuntimeContext,
  extractTipTapStructure,
} from "../components/editor/citationContext";
import { CitationNode } from "../components/editor/extensions/CitationNode";
import { FormulaNode } from "../components/editor/extensions/FormulaNode";
import { EditorToolbar } from "../components/editor/EditorToolbar";
import { ManuscriptBibliography } from "../components/editor/ManuscriptBibliography";
import "../styles/pages/ManuscriptEditorPage.css";

const MATH_SYMBOLS = [
  "∑",
  "∫",
  "√",
  "∞",
  "α",
  "β",
  "γ",
  "θ",
  "λ",
  "μ",
  "σ",
  "π",
  "≤",
  "≥",
  "≠",
  "≈",
  "∈",
  "→",
  "ᵀ",
  "²",
];

// Đếm số từ đơn giản phục vụ thống kê bài báo và Abstract
const countWords = (text) =>
  String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Danh sách Extension TipTap v3 cố định ở cấp module
// - Cách hoạt động : Khai báo tĩnh bên ngoài component để giữ nguyên tham chiếu mảng
//                    giữa các lần render, tránh EditorInstanceManager gọi setOptions()
//                    lặp lại mỗi lần gõ phím hoặc chuyển route trên React 19
// - Lưu ý          : StarterKit v3 đã bao gồm Underline, Link, UndoRedo, List, Heading
// --------------------------------------------------------------------------
const EDITOR_EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
  }),
  TextAlign.configure({
    types: ["heading", "paragraph"],
  }),
  Highlight.configure({ multicolor: false }),
  Subscript,
  Superscript,
  TableKit.configure({
    table: { resizable: false },
  }),
  Image.configure({
    inline: false,
    allowBase64: false,
  }),
  Placeholder.configure({
    placeholder: "Nhập nội dung nghiên cứu khoa học tại đây...",
  }),
  CitationNode,
  FormulaNode,
];

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Trang Soạn thảo Bản thảo Khoa học 3 Cột sử dụng TipTap + Trích dẫn Động
// - Cách hoạt động :
//   1. Tải đầy đủ bối cảnh từ GET /api/projects/:projectId/papers/:paperId
//      (nội dung TipTap JSON, phiên bản, lịch sử sửa, danh sách tài liệu dự án).
//   2. Dựng instance TipTap với StarterKit v3 + TableKit + Image + Sub/Superscript +
//      2 node học thuật tự định nghĩa là CitationNode (docId) và FormulaNode.
//   3. Lưu nội dung dạng ProseMirror JSON lên version.content để Backend duyệt lại
//      và đồng bộ chuẩn xác bảng version_citation mà không phụ thuộc DOM HTML.
// - Lưu ý          : Tự khóa sang chế độ Chỉ xem nếu dự án không ở trạng thái ACTIVE
// --------------------------------------------------------------------------
const ManuscriptEditorPage = () => {
  const { projectId, paperId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const {
    showToast,
    setCitationModalOpen,
    registerEditorCitationBridge,
    clearEditorCitationBridge,
    updatePaperMeta,
    setAiOpen,
    setAiMaximized,
    setAiContext,
    setAiScope,
    setAiSuggestions,
    sendAiMessage,
  } = useApp();

  const [detail, setDetail] = useState(location.state?.initialDetail || null);
  const [loading, setLoading] = useState(!location.state?.initialDetail);
  const [loadError, setLoadError] = useState("");

  // State điều khiển bố cục, xem bản in & panel hai bên (tự gọn hơn trên màn hình laptop <= 1366px)
  const [outlineOpen, setOutlineOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1400 : true,
  );
  const [rightPanelOpen, setRightPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1100 : true,
  );
  const [rightTab, setRightTab] = useState("references"); // "references" | "versions"
  const [printPreview, setPrintPreview] = useState(false);
  const [referenceFilter, setReferenceFilter] = useState("all"); // "all" | "cited" | "uncited"
  const [refSearchTerm, setRefSearchTerm] = useState("");
  const [highlightedDocId, setHighlightedDocId] = useState(null);

  // Metadata học thuật của bản thảo (được lưu chung trong version.content JSON)
  const [paperTitle, setPaperTitle] = useState("");
  const [paperStatus, setPaperStatus] = useState("DRAFT");
  const [layoutMode, setLayoutMode] = useState("single-column"); // "single-column" | "two-column"
  const [citationStyle, setCitationStyle] = useState("IEEE"); // "IEEE" | "APA"
  const [headerMeta, setHeaderMeta] = useState({
    tagline: "Bản thảo khoa học • OpenResearch",
    authors_text: "",
    affiliations_text: "Trường Đại học Công nghệ Sài Gòn (STU)",
    abstract: "",
    keywords: "",
  });

  // Trạng thái lưu & đồng bộ
  const [activeVersionId, setActiveVersionId] = useState(0);
  const [activeVersionNumber, setActiveVersionNumber] = useState(1);
  const [saveState, setSaveState] = useState("saved"); // "saved" | "dirty" | "saving" | "error"
  const [saveErrorMsg, setSaveErrorMsg] = useState("");
  const [dirtySeq, setDirtySeq] = useState(0);
  const [lastSavedTime, setLastSavedTime] = useState("");

  // State theo dõi cấu trúc TipTap (cập nhật mượt mỗi lần editor thay đổi nội dung / con trỏ)
  const [docStructure, setDocStructure] = useState({
    headings: [],
    orderedDocIds: [],
    totalOccurrences: 0,
  });
  const [bodyWordCount, setBodyWordCount] = useState(0);
  const [, setToolbarTick] = useState(0);

  // State cho các dialog phụ nhẹ (chèn ảnh, công thức, liên kết, tạo mốc phiên bản)
  const [versionModalOpen, setVersionModalOpen] = useState(false);
  const [versionSummary, setVersionSummary] = useState("");
  const [creatingVersion, setCreatingVersion] = useState(false);

  const [imageDialogOpen, setImageDialogOpen] = useState(false);
  const [imageForm, setImageForm] = useState({ url: "", caption: "" });

  const [formulaDialogOpen, setFormulaDialogOpen] = useState(false);
  const [formulaForm, setFormulaForm] = useState({ expression: "", label: "" });

  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState("");

  // State cho modal xem trước & tải gói dự án LaTeX (.zip tương thích Overleaf)
  const [latexModalOpen, setLatexModalOpen] = useState(false);
  const [latexLoading, setLatexLoading] = useState(false);
  const [latexDownloading, setLatexDownloading] = useState(false);
  const [latexActiveTab, setLatexActiveTab] = useState("main");
  const [latexPreviewData, setLatexPreviewData] = useState(null);

  // Cờ ngăn vòng lặp auto-save khi vừa nạp nội dung từ server vào editor
  const isHydratingRef = useRef(false);
  const isSavingRef = useRef(false);
  const dirtySeqRef = useRef(0);
  const appliedEditorKeyRef = useRef("");
  const autoSaveTimerRef = useRef(null);
  const latestPayloadRef = useRef(null);
  const persistVersionContentRef = useRef(null);
  const abstractTextareaRef = useRef(null);
  const exportPdfHandlerRef = useRef(null);
  const printPreviewRef = useRef(false);
  printPreviewRef.current = printPreview;

  // Đánh dấu có chỉnh sửa mới (tăng dirtySeq để luôn đặt lại debounce chính xác sau lần gõ cuối)
  const markDirty = useCallback(() => {
    dirtySeqRef.current += 1;
    setDirtySeq(dirtySeqRef.current);
    setSaveErrorMsg("");
    setSaveState((prev) => (prev === "saving" ? "saving" : "dirty"));
  }, []);

  const latestVersionNum = detail?.versions?.[0]?.version_number || activeVersionNumber;
  const isViewingOldVersion = Boolean(detail && activeVersionNumber > 0 && activeVersionNumber < latestVersionNum);
  const canEdit = Boolean(detail?.can_edit) && !isViewingOldVersion;
  const isSheetEditable = canEdit && !printPreview;

  // Khởi tạo TipTap Editor với bộ Extension cố định chuẩn Word / Google Docs + CitationNode
  const editor = useEditor({
    extensions: EDITOR_EXTENSIONS,
    editable: isSheetEditable,
    editorProps: {
      attributes: {
        class: "editor-tiptap-prosemirror",
      },
    },
    onUpdate: ({ editor: ed }) => {
      // Bỏ qua sự kiện onUpdate phát sinh ngay lúc vừa setContent từ API
      if (isHydratingRef.current) return;
      const structure = extractTipTapStructure(ed);
      setDocStructure(structure);
      setBodyWordCount(countWords(ed.getText()));
      markDirty();
    },
    onSelectionUpdate: () => {
      // Tăng tick để thanh Toolbar cập nhật chính xác trạng thái Bold/Heading/Table tại con trỏ
      setToolbarTick((t) => (t + 1) % 100000);
    },
  });

  // Đồng bộ danh sách tài liệu tham khảo của dự án từ response API sang Map để tra cứu nhanh O(1)
  const normalizedProjectRefs = useMemo(() => {
    const rawRefs = detail?.project_references || [];
    return rawRefs.map((ref) =>
      normalizeDocumentRecord({
        ...(ref.document || ref),
        in_system: true,
        reference_id: ref.reference_id,
      }),
    );
  }, [detail?.project_references]);

  const refDocMap = useMemo(() => {
    const map = new Map();
    normalizedProjectRefs.forEach((item) => {
      const docId = Number(item.researchDocumentId || item.id);
      if (docId > 0) map.set(docId, item);
    });
    return map;
  }, [normalizedProjectRefs]);

  // Nạp cấu hình + nội dung của 1 phiên bản cụ thể vào State & TipTap Editor
  const applyDetailToEditor = useCallback(
    (payloadDetail) => {
      if (!payloadDetail) return;
      const p = payloadDetail.paper || {};
      const ver = payloadDetail.active_version || {};
      const contentObj =
        ver.content && typeof ver.content === "object" ? ver.content : {};
      const meta = contentObj.metadata || {};

      setPaperTitle(p.title || "");
      setPaperStatus(p.status || "DRAFT");
      setLayoutMode(
        contentObj.layout === "two-column" ? "two-column" : "single-column",
      );
      setCitationStyle(
        String(contentObj.citation_style || "IEEE").toUpperCase() === "APA"
          ? "APA"
          : "IEEE",
      );
      setHeaderMeta({
        tagline: meta.tagline || "Bản thảo khoa học • OpenResearch",
        authors_text: meta.authors_text || "",
        affiliations_text:
          meta.affiliations_text || "Trường Đại học Công nghệ Sài Gòn (STU)",
        abstract: meta.abstract || "",
        keywords: meta.keywords || "",
      });
      setActiveVersionId(Number(ver.id || 0));
      setActiveVersionNumber(Number(ver.version_number || 1));
      dirtySeqRef.current = 0;
      setDirtySeq(0);
      setSaveErrorMsg("");
      setSaveState("saved");

      if (editor) {
        isHydratingRef.current = true;
        appliedEditorKeyRef.current = `${Number(ver.id || 0)}:${String(ver.updated_at || "")}`;
        const proseDoc =
          contentObj.doc && contentObj.doc.type === "doc"
            ? contentObj.doc
            : {
                type: "doc",
                content: [
                  {
                    type: "heading",
                    attrs: { level: 2 },
                    content: [{ type: "text", text: "1. Giới thiệu" }],
                  },
                  {
                    type: "paragraph",
                    content: [
                      {
                        type: "text",
                        text: "Bắt đầu nhập nội dung nghiên cứu khoa học tại đây...",
                      },
                    ],
                  },
                ],
              };
        const isOld =
          payloadDetail?.versions?.[0]?.version_number &&
          Number(ver.version_number || 1) < Number(payloadDetail.versions[0].version_number);
        editor.commands.setContent(proseDoc, { emitUpdate: false });
        editor.setEditable(
          Boolean(payloadDetail.can_edit) && !isOld && !printPreviewRef.current,
          false,
        );
        setDocStructure(extractTipTapStructure(editor));
        setBodyWordCount(countWords(editor.getText()));
        // Mở lại cờ sau một microtask để đảm bảo các giao dịch TipTap khởi tạo đã xong
        setTimeout(() => {
          isHydratingRef.current = false;
        }, 50);
      }
    },
    [editor],
  );

  // Gọi API tải toàn bộ bản thảo + danh sách tài liệu tham khảo + phiên bản từ Backend
  const fetchPaperWorkspace = useCallback(
    async (targetVersionId = 0) => {
      if (!projectId || !paperId) return;
      if (!detail) setLoading(true);
      setLoadError("");
      try {
        const verQuery =
          targetVersionId > 0 ? `?version_id=${targetVersionId}` : "";
        const res = await fetch(
          `${API_BASE}/api/projects/${projectId}/papers/${paperId}${verQuery}`,
          { credentials: "include" },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            data.message || "Không thể tải không gian soạn thảo bản thảo.",
          );
        }
        setDetail(data);
        applyDetailToEditor(data);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Lỗi kết nối máy chủ.";
        setLoadError(msg);
      } finally {
        setLoading(false);
      }
    },
    [projectId, paperId, applyDetailToEditor],
  );

  useEffect(() => {
    setPrintPreview(false);
    setActiveVersionId(0);
    appliedEditorKeyRef.current = "";
    setDetail(location.state?.initialDetail || null);
    fetchPaperWorkspace();
  }, [projectId, paperId]);

  // Nếu editor khởi tạo sau khi đã có state detail (từ Router state) -> nạp ngay vào TipTap
  useEffect(() => {
    const ver = detail?.active_version;
    const expectedKey = ver
      ? `${Number(ver.id || 0)}:${String(ver.updated_at || "")}`
      : "";
    if (
      editor &&
      detail &&
      ver?.id &&
      appliedEditorKeyRef.current !== expectedKey
    ) {
      applyDetailToEditor(detail);
    }
  }, [editor, detail, applyDetailToEditor]);

  // Cập nhật chế độ editable khi quyền sửa hoặc Xem bản in thay đổi (truyền emitUpdate=false tránh kích hoạt onUpdate nhầm)
  useEffect(() => {
    if (editor) {
      editor.setEditable(isSheetEditable, false);
    }
  }, [editor, isSheetEditable]);

  // Tự động co giãn chiều cao ô Tóm tắt (Abstract) theo nội dung thực tế trên màn hình
  useEffect(() => {
    const el = abstractTextareaRef.current;
    if (!el || printPreview) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 76)}px`;
  }, [headerMeta.abstract, layoutMode, citationStyle, printPreview]);

  // Đồng bộ ngữ cảnh cho Trợ lý AI khi mở bản thảo
  useEffect(() => {
    if (!paperTitle) return;
    const projectCode = detail?.project_code || `PRJ-${projectId}`;
    setAiContext(`Bản thảo: ${paperTitle} (${projectCode})`);
    setAiScope({
      projectId: Number(projectId),
      projectCode,
      projectName: detail?.project_name || "",
      paperId: Number(paperId),
    });
    setAiSuggestions([
      "Đánh giá bản thảo hiện tại đã đạt chuẩn bài báo khoa học chưa",
      "Gợi ý bài báo trong dự án phù hợp nhất để chèn thêm trích dẫn",
      "Nhận xét bố cục và kiểm tra độ dài Abstract hiện tại",
    ]);
  }, [
    paperTitle,
    detail?.project_code,
    detail?.project_name,
    projectId,
    paperId,
    setAiContext,
    setAiScope,
    setAiSuggestions,
  ]);

  // Đóng gói JSON payload chuẩn khớp với struct Backend paperContentPayload
  const buildContentPayload = useCallback(() => {
    if (!editor) return null;
    return {
      schema_version: 2,
      layout: layoutMode,
      citation_style: citationStyle,
      metadata: headerMeta,
      doc: editor.getJSON(),
    };
  }, [editor, layoutMode, citationStyle, headerMeta]);

  latestPayloadRef.current = buildContentPayload();

  // Gọi API PUT lưu nội dung TipTap + đồng bộ version_citation
  const persistVersionContent = useCallback(
    async ({ isAutoSave = false, customSummary = "", showFeedback = false } = {}) => {
      if (!canEdit || !activeVersionId || !editor) return false;
      if (isSavingRef.current) return false;

      const contentObj = latestPayloadRef.current || buildContentPayload();
      if (!contentObj) return false;

      const savingSeq = dirtySeqRef.current;
      isSavingRef.current = true;
      setSaveState("saving");
      try {
        const res = await fetch(
          `${API_BASE}/api/projects/${projectId}/papers/${paperId}/versions/${activeVersionId}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              content: contentObj,
              change_summary: customSummary,
              is_auto_save: isAutoSave,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.message || "Không thể lưu nội dung bản thảo.");
        }
        setSaveErrorMsg("");
        const now = new Date();
        setLastSavedTime(
          `${String(now.getHours()).padStart(2, "0")}:${String(
            now.getMinutes(),
          ).padStart(2, "0")}`,
        );
        // Nếu trong lúc request đang gửi mà người dùng tiếp tục gõ, giữ trạng thái dirty để lưu nhịp tiếp theo
        if (dirtySeqRef.current === savingSeq) {
          setSaveState("saved");
        } else {
          setSaveState("dirty");
          setDirtySeq(dirtySeqRef.current);
        }

        // Đồng bộ lại số từ, số trích dẫn ở thẻ phiên bản hiện tại và lịch sử chỉnh sửa cột phải
        const currentWords =
          countWords(editor.getText()) +
          countWords(contentObj?.metadata?.abstract);
        const currentCitations =
          extractTipTapStructure(editor).orderedDocIds.length;
        setDetail((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            versions: (prev.versions || []).map((v) =>
              v.id === activeVersionId
                ? {
                    ...v,
                    word_count: currentWords,
                    citations_count: currentCitations,
                  }
                : v,
            ),
          };
        });
        fetch(
          `${API_BASE}/api/projects/${projectId}/papers/${paperId}/history`,
          { credentials: "include" },
        )
          .then((hRes) => (hRes.ok ? hRes.json() : null))
          .then((hData) => {
            if (Array.isArray(hData?.history)) {
              setDetail((prev) =>
                prev ? { ...prev, history: hData.history } : prev,
              );
            }
          })
          .catch(() => {});

        window.dispatchEvent(
          new CustomEvent("openresearch:paper-updated", {
            detail: { projectId: String(projectId), paperId: String(paperId) },
          }),
        );
        if (showFeedback) {
          showToast("Đã lưu bản thảo và đồng bộ trích dẫn!", "success");
        }
        return true;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Lỗi khi lưu bản thảo.";
        setSaveErrorMsg(msg);
        setSaveState("error");
        if (!isAutoSave || showFeedback) {
          showToast(msg, "error");
        }
        return false;
      } finally {
        isSavingRef.current = false;
      }
    },
    [canEdit, activeVersionId, editor, buildContentPayload, projectId, paperId, showToast],
  );

  persistVersionContentRef.current = persistVersionContent;

  // Tự động lưu nháp sau 1.5 giây kể từ lần gõ cuối cùng (Debounce ổn định, không bị reset bởi re-render)
  useEffect(() => {
    if (dirtySeq === 0 || !canEdit || !activeVersionId) return undefined;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);

    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      persistVersionContentRef.current?.({ isAutoSave: true });
    }, 1500);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [dirtySeq, canEdit, activeVersionId]);

  // Hỗ trợ phím tắt Ctrl+S / Cmd+S (lưu) và Ctrl+P / Cmd+P (xuất PDF chuẩn A4)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === "s") {
        e.preventDefault();
        if (canEdit) {
          persistVersionContent({ isAutoSave: false, showFeedback: true });
        }
      } else if (key === "p") {
        e.preventDefault();
        exportPdfHandlerRef.current?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [canEdit, persistVersionContent]);

  // Chèn CitationNode ngay tại vị trí con trỏ TipTap hiện tại
  const handleInsertCitationAtCursor = useCallback(
    (paperItem) => {
      if (!editor || !canEdit || !paperItem) return;
      const docId = Number(paperItem.researchDocumentId || paperItem.id || 0);
      if (!docId) {
        showToast("Không xác định được mã tài liệu tham khảo.", "error");
        return;
      }
      editor
        .chain()
        .focus()
        .insertContent([
          {
            type: "citation",
            attrs: {
              docId,
              title: paperItem.title || "",
            },
          },
          { type: "text", text: " " },
        ])
        .run();

      setHighlightedDocId(docId);
      setTimeout(() => setHighlightedDocId(null), 2000);
      showToast("Đã chèn trích dẫn vào bản thảo!", "success");
    },
    [editor, canEdit, showToast],
  );

  // Đăng ký cầu nối để CitationModal dùng chung từ AppLayout chèn đúng vào TipTap hiện tại
  const citedDocIdsKey = docStructure.orderedDocIds.join(",");
  useEffect(() => {
    registerEditorCitationBridge(
      {
        projectId: String(projectId || ""),
        projectName: detail?.project_name || "",
        paperId: String(paperId || ""),
        citationStyle,
        projectReferences: detail?.project_references || [],
        citedDocIds: docStructure.orderedDocIds,
      },
      handleInsertCitationAtCursor,
    );
  }, [
    projectId,
    paperId,
    detail?.project_name,
    detail?.project_references,
    citationStyle,
    citedDocIdsKey,
    registerEditorCitationBridge,
    handleInsertCitationAtCursor,
  ]);

  useEffect(() => {
    return () => clearEditorCitationBridge();
  }, [clearEditorCitationBridge]);

  // Chuyển về Dự án (dừng auto-save chờ, lưu nhanh nếu còn thay đổi chưa lưu rồi luôn điều hướng)
  const handleBackToProject = async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    try {
      if (canEdit) {
        const cleanTitle = paperTitle.trim();
        if (cleanTitle.length >= 3 && cleanTitle !== (detail?.paper?.title || "")) {
          await updatePaperMeta(projectId, paperId, { title: cleanTitle }).catch(() => {});
        }
        if (saveState === "dirty") {
          await persistVersionContent({ isAutoSave: true });
        }
      }
    } finally {
      navigate(`/projects/${projectId}?tab=manuscripts`);
    }
  };

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Chuyển đổi chuẩn định dạng bài báo khoa học (Phương án 1)
  // - Cách hoạt động :
  //   + Chọn IEEE    : tự gợi ý bố cục "two-column" (2 cột) + trích dẫn [1], [2].
  //   + Chọn APA 7th : tự gợi ý bố cục "single-column" (1 cột) + trích dẫn (Tác giả, Năm).
  // - Lưu ý          : Vẫn giữ nút "1 cột / 2 cột" độc lập để bài IMRaD 1 cột hoặc
  //                    Báo cáo STU có thể giữ 1 cột kèm trích dẫn đánh số [1]
  // --------------------------------------------------------------------------
  const handleStyleToggle = (nextStyle) => {
    const suggestedLayout = nextStyle === "IEEE" ? "two-column" : "single-column";
    const changed = citationStyle !== nextStyle || layoutMode !== suggestedLayout;
    setCitationStyle(nextStyle);
    setLayoutMode(suggestedLayout);
    if (canEdit && changed) markDirty();
    showToast(
      nextStyle === "APA"
        ? "Đã áp dụng chuẩn bài báo APA 7th (1 cột, trích dẫn (Tác giả, Năm))."
        : "Đã áp dụng chuẩn bài báo IEEE (2 cột, trích dẫn [1]). Bạn vẫn có thể đổi 1 cột nếu viết báo cáo.",
      "info",
    );
  };

  const handleLayoutToggle = (nextLayout) => {
    setLayoutMode(nextLayout);
    if (canEdit) markDirty();
  };

  // Lưu tiêu đề hoặc trạng thái bản thảo lên bảng paper
  const handleSaveTitleBlur = async () => {
    const clean = paperTitle.trim();
    if (!canEdit || !clean || clean === detail?.paper?.title) return;
    if (clean.length < 3) {
      showToast("Tiêu đề bản thảo phải từ 3 ký tự trở lên.", "error");
      setPaperTitle(detail?.paper?.title || "");
      return;
    }
    try {
      const updated = await updatePaperMeta(projectId, paperId, { title: clean });
      setDetail((prev) => (prev ? { ...prev, paper: updated } : prev));
      showToast("Đã cập nhật tiêu đề bản thảo.", "success");
    } catch (err) {
      showToast(err.message || "Không thể đổi tiêu đề bản thảo.", "error");
    }
  };

  const handleStatusChange = async (e) => {
    const nextStatus = e.target.value;
    if (!canEdit || nextStatus === paperStatus) return;
    setPaperStatus(nextStatus);
    try {
      const updated = await updatePaperMeta(projectId, paperId, {
        status: nextStatus,
      });
      setDetail((prev) => (prev ? { ...prev, paper: updated } : prev));
      showToast("Đã cập nhật trạng thái bản thảo!", "success");
    } catch (err) {
      setPaperStatus(detail?.paper?.status || "DRAFT");
      showToast(err.message || "Không thể đổi trạng thái bản thảo.", "error");
    }
  };

  // Điền nhanh tên tất cả thành viên ACTIVE của dự án vào dòng Tác giả
  const handleFillAuthorsFromMembers = () => {
    if (!canEdit) return;
    const members = detail?.project_members || [];
    if (members.length === 0) return;
    const names = members.map((m) => m.user_name).filter(Boolean).join(", ");
    setHeaderMeta((prev) => ({ ...prev, authors_text: names }));
    markDirty();
    showToast("Đã điền tên các thành viên dự án vào danh sách tác giả!", "info");
  };

  // Nhảy con trỏ đến đề mục khi bấm vào Cây Mục lục bên trái
  const handleJumpToHeading = (headingPos) => {
    if (!editor) return;
    editor.chain().focus(headingPos + 1).run();
    const domAtPos = editor.view.domAtPos(headingPos + 1);
    const el =
      domAtPos?.node instanceof HTMLElement
        ? domAtPos.node
        : domAtPos?.node?.parentElement;
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const handleAddNewSection = () => {
    if (!editor || !canEdit) return;
    const nextIdx = docStructure.headings.length + 1;
    editor
      .chain()
      .focus("end")
      .insertContent([
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: `${nextIdx}. Mục nội dung mới` }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "Nhập nội dung phần này..." }],
        },
      ])
      .run();
  };

  // Đóng gói mốc phiên bản mới (v2, v3...) trong bảng version
  const handleCreateSnapshot = async (e) => {
    e.preventDefault();
    const summary = versionSummary.trim();
    if (summary.length < 2) {
      showToast("Vui lòng nhập mô tả ngắn gọn cho phiên bản mới.", "error");
      return;
    }
    setCreatingVersion(true);
    try {
      const res = await fetch(
        `${API_BASE}/api/projects/${projectId}/papers/${paperId}/versions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            content: latestPayloadRef.current || buildContentPayload(),
            change_summary: summary,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể tạo phiên bản mới.");
      }
      setDetail(data);
      applyDetailToEditor(data);
      setVersionModalOpen(false);
      setVersionSummary("");
      window.dispatchEvent(
        new CustomEvent("openresearch:paper-updated", {
          detail: { projectId: String(projectId), paperId: String(paperId) },
        }),
      );
      showToast(
        `Đã lưu mốc phiên bản v${data?.active_version?.version_number || ""}!`,
        "success",
      );
    } catch (err) {
      showToast(err.message || "Lỗi khi tạo phiên bản mới.", "error");
    } finally {
      setCreatingVersion(false);
    }
  };

  // Khôi phục một phiên bản cũ: tải nội dung phiên bản đó và tạo bản mới hoặc nạp vào bản nháp hiện tại
  const handleSwitchVersion = async (verItem) => {
    if (!verItem?.id) return;
    if (saveState === "dirty" && canEdit) {
      await persistVersionContent({ isAutoSave: true });
    }
    await fetchPaperWorkspace(verItem.id);
    showToast(`Đang xem phiên bản v${verItem.version_number}`, "info");
  };

  // Khôi phục phiên bản cũ đang xem thành một mốc phiên bản mới nhất
  const handleRestoreViewedVersion = async () => {
    if (!detail?.can_edit || !activeVersionId) return;
    setCreatingVersion(true);
    try {
      const res = await fetch(
        `${API_BASE}/api/projects/${projectId}/papers/${paperId}/versions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            source_version_id: activeVersionId,
            change_summary: `Khôi phục nội dung từ phiên bản v${activeVersionNumber}`,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể khôi phục phiên bản.");
      }
      setDetail(data);
      applyDetailToEditor(data);
      showToast(
        `Đã khôi phục v${activeVersionNumber} thành phiên bản v${data?.active_version?.version_number || ""}!`,
        "success",
      );
    } catch (err) {
      showToast(err.message || "Lỗi khi khôi phục phiên bản.", "error");
    } finally {
      setCreatingVersion(false);
    }
  };

  // Chèn Hình minh họa + chú thích đánh số tự động
  const handleConfirmInsertImage = (e) => {
    e.preventDefault();
    const url = imageForm.url.trim();
    if (!url || !editor) return;
    const caption = imageForm.caption.trim();

    const nodes = [
      {
        type: "image",
        attrs: { src: url, alt: caption || "Hình minh họa nghiên cứu" },
      },
    ];
    if (caption) {
      nodes.push({
        type: "paragraph",
        attrs: { textAlign: "center" },
        content: [
          { type: "text", marks: [{ type: "italic" }], text: caption },
        ],
      });
    }
    editor.chain().focus().insertContent(nodes).run();
    setImageDialogOpen(false);
    setImageForm({ url: "", caption: "" });
  };

  // Chèn Công thức toán học FormulaNode
  const handleConfirmInsertFormula = (e) => {
    e.preventDefault();
    const expr = formulaForm.expression.trim();
    if (!expr || !editor) return;
    editor
      .chain()
      .focus()
      .insertContent([
        {
          type: "formula",
          attrs: { expression: expr, label: formulaForm.label.trim() },
        },
        { type: "text", text: " " },
      ])
      .run();
    setFormulaDialogOpen(false);
    setFormulaForm({ expression: "", label: "" });
  };

  // Chèn hoặc gỡ Liên kết URL
  const handleOpenLinkDialog = () => {
    if (!editor) return;
    const currentHref = editor.getAttributes("link")?.href || "";
    setLinkUrlInput(currentHref);
    setLinkDialogOpen(true);
  };

  const handleConfirmLink = (e) => {
    e.preventDefault();
    if (!editor) return;
    const clean = linkUrlInput.trim();
    if (!clean) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      editor
        .chain()
        .focus()
        .extendMarkRange("link")
        .setLink({ href: clean })
        .run();
    }
    setLinkDialogOpen(false);
    setLinkUrlInput("");
  };

  // Gửi đoạn văn đang chọn hoặc đoạn hiện tại sang Trợ lý AI
  const handleAiRewriteSelection = () => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    let snippet = editor.state.doc.textBetween(from, to, " ").trim();
    if (!snippet) {
      snippet = editor.getText().slice(0, 800).trim();
    }
    setAiOpen(true);
    sendAiMessage(
      `Hãy gợi ý chỉnh sửa đoạn văn bản sau của bản thảo "${paperTitle}" theo văn phong khoa học mạch lạc hơn:\n\n"${snippet}"`,
      {
        mode: "PROJECT_RAG",
        projectId: Number(projectId),
        paperId: Number(paperId),
      },
    );
  };

  const handleAiSuggestCitation = () => {
    setAiOpen(true);
    sendAiMessage(
      `Dựa trên ${normalizedProjectRefs.length} tài liệu đã lưu trong dự án, hãy gợi ý những tài liệu phù hợp nhất để chèn trích dẫn vào bản thảo "${paperTitle}".`,
      {
        mode: "PROJECT_RAG",
        projectId: Number(projectId),
        paperId: Number(paperId),
      },
    );
  };

  // Tự động lưu nháp hiện tại rồi gửi AI đánh giá toàn diện mức độ đạt chuẩn bài báo khoa học
  const handleAiReviewManuscript = async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (saveState === "dirty" && canEdit) {
      await persistVersionContent({ isAutoSave: true });
    }
    setAiOpen(true);
    setAiMaximized(true);
    sendAiMessage(
      `Hãy đánh giá toàn diện bản thảo "${paperTitle}": đã đạt chuẩn bài báo khoa học ở những điểm nào, còn thiếu hoặc chưa đạt chỗ nào, và gợi ý chi tiết cách cải thiện cùng tài liệu dự án nên trích dẫn thêm.`,
      {
        mode: "MANUSCRIPT_REVIEW",
        projectId: Number(projectId),
        paperId: Number(paperId),
      },
    );
  };

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Xuất file PDF & In bản thảo chuẩn A4 (@media print)
  // - Cách hoạt động :
  //   1. Dọn hẹn giờ auto-save đang chờ và lưu ngay phần thay đổi (nếu có).
  //   2. Tạm đổi document.title sang "<Tên bản thảo> (IEEE|APA7)" để hộp thoại Lưu PDF
  //      của trình duyệt tự động gợi ý đúng tên file bài báo.
  //   3. Gọi window.print() và khôi phục lại document.title gốc sau khi đóng hộp thoại in.
  // --------------------------------------------------------------------------
  const handleExportPDF = async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (saveState === "dirty" && canEdit) {
      await persistVersionContent({ isAutoSave: true });
    }

    const prevTitle = document.title;
    const cleanPaperTitle = String(paperTitle || "Ban_thao_khoa_hoc")
      .replace(/[\\/:*?"<>|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const styleTag = citationStyle === "APA" ? "APA7" : "IEEE";
    document.title = `${cleanPaperTitle || "Ban_thao_khoa_hoc"} (${styleTag})`;

    let restored = false;
    const restoreDocumentTitle = () => {
      if (restored) return;
      restored = true;
      document.title = prevTitle;
      window.removeEventListener("afterprint", restoreDocumentTitle);
    };

    window.addEventListener("afterprint", restoreDocumentTitle);
    try {
      window.print();
    } finally {
      // Dự phòng khôi phục tiêu đề cho trình duyệt không phát sự kiện afterprint
      setTimeout(restoreDocumentTitle, 400);
    }
  };
  exportPdfHandlerRef.current = handleExportPDF;

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Xây dựng URL xuất LaTeX & đồng bộ auto-save trước khi tải/xem trước
  // - Cách hoạt động :
  //   1. Dọn hẹn giờ auto-save và ghi ngay phần chỉnh sửa đang chờ (nếu được phép sửa)
  //      để mã nguồn main.tex và references.bib khớp 100% nội dung trên trình soạn thảo.
  //   2. Truyền version_id, layout và citation_style hiện tại qua query params để
  //      cho phép xuất & thử đổi chuẩn IEEE / APA kể cả trên phiên bản lịch sử Chỉ xem.
  // --------------------------------------------------------------------------
  const buildLatexExportUrl = async (mode = "zip") => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (saveState === "dirty" && canEdit) {
      await persistVersionContent({ isAutoSave: true });
    }
    const params = new URLSearchParams();
    if (activeVersionId > 0) {
      params.set("version_id", String(activeVersionId));
    }
    params.set("layout", layoutMode === "two-column" ? "two-column" : "single-column");
    params.set("citation_style", citationStyle === "APA" ? "APA" : "IEEE");
    if (mode === "preview") {
      params.set("mode", "preview");
    }
    return `${API_BASE}/api/projects/${projectId}/papers/${paperId}/export-latex?${params.toString()}`;
  };

  const handleOpenLatexModal = async () => {
    setLatexModalOpen(true);
    setLatexActiveTab("main");
    setLatexLoading(true);
    try {
      const url = await buildLatexExportUrl("preview");
      const res = await fetch(url, { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể tạo mã nguồn LaTeX");
      }
      setLatexPreviewData(data);
    } catch (err) {
      setLatexModalOpen(false);
      showToast(err.message || "Lỗi khi xem trước mã nguồn LaTeX", "error");
    } finally {
      setLatexLoading(false);
    }
  };

  const handleDownloadLatexZip = async () => {
    if (latexDownloading) return;
    setLatexDownloading(true);
    try {
      const url = await buildLatexExportUrl("zip");
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || "Không thể tải gói dự án LaTeX (.zip)");
      }
      const blob = await res.blob();
      const disp = res.headers.get("Content-Disposition") || "";
      let filename = latexPreviewData?.filename || "ban_thao_LaTeX.zip";
      const matchUtf8 = disp.match(/filename\*=UTF-8''([^;]+)/i);
      const matchAscii = disp.match(/filename="([^"]+)"/i);
      if (matchUtf8?.[1]) {
        filename = decodeURIComponent(matchUtf8[1]);
      } else if (matchAscii?.[1]) {
        filename = matchAscii[1];
      }
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      showToast(`Đã tải xuống gói LaTeX "${filename}" (sẵn sàng mở trên Overleaf)!`, "success");
    } catch (err) {
      showToast(err.message || "Lỗi khi tải file .zip LaTeX", "error");
    } finally {
      setLatexDownloading(false);
    }
  };

  const handleCopyLatexCode = async () => {
    if (!latexPreviewData) return;
    const content =
      latexActiveTab === "bib"
        ? latexPreviewData.references_bib || ""
        : latexPreviewData.main_tex || "";
    const label = latexActiveTab === "bib" ? "references.bib" : "main.tex";
    try {
      await navigator.clipboard.writeText(content);
      showToast(`Đã sao chép toàn bộ nội dung ${label}!`, "success");
    } catch {
      showToast("Trình duyệt chặn ghi clipboard tự động; vui lòng bôi đen trong khung mã để sao chép.", "info");
    }
  };

  // Tính tổng từ & thời gian đọc + lọc danh sách tài liệu dự án cột phải
  const abstractWords = countWords(headerMeta.abstract);
  const totalWords = bodyWordCount + abstractWords;
  const readingMinutes = Math.max(1, Math.ceil(totalWords / 220));
  const citedSet = useMemo(
    () => new Set(docStructure.orderedDocIds),
    [docStructure.orderedDocIds],
  );

  const filteredReferences = useMemo(() => {
    return normalizedProjectRefs.filter((p) => {
      const docId = Number(p.researchDocumentId || p.id);
      const isCited = citedSet.has(docId);
      if (referenceFilter === "cited" && !isCited) return false;
      if (referenceFilter === "uncited" && isCited) return false;
      if (refSearchTerm.trim()) {
        const term = refSearchTerm.toLowerCase();
        const authorsText = (p.authors || []).map((a) => a.name).join(" ").toLowerCase();
        return (
          String(p.title || "").toLowerCase().includes(term) ||
          String(p.venue || "").toLowerCase().includes(term) ||
          String(p.doi || "").toLowerCase().includes(term) ||
          authorsText.includes(term)
        );
      }
      return true;
    });
  }, [normalizedProjectRefs, citedSet, referenceFilter, refSearchTerm]);

  if (loading) {
    return (
      <div className="editor-loading-screen">
        <span
          className="material-symbols-outlined editor-save-spin"
          style={{ fontSize: "36px", color: "#5138d6" }}
        >
          progress_activity
        </span>
        <p>Đang khởi tạo không gian soạn thảo bản thảo...</p>
      </div>
    );
  }

  if (loadError || !detail) {
    return (
      <div className="editor-error-screen">
        <div className="editor-error-card">
          <span
            className="material-symbols-outlined"
            style={{ fontSize: "40px", color: "#dc2626" }}
          >
            description
          </span>
          <h2>{loadError || "Không tìm thấy bản thảo yêu cầu."}</h2>
          <button
            type="button"
            onClick={() => navigate(`/projects/${projectId || ""}`)}
            className="editor-insert-citation-btn"
          >
            Quay lại dự án nghiên cứu
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`editor-page ${printPreview ? "is-print-preview" : ""}`}>
      {/* 1. DOCUMENT TOPBAR */}
      <section className="editor-topbar">
        <div className="editor-topbar-left">
          <button
            type="button"
            onClick={handleBackToProject}
            className="editor-back-btn"
            title="Quay lại dự án nghiên cứu"
          >
            <span className="material-symbols-outlined" style={{ fontSize: "17px" }}>
              arrow_back
            </span>
            <span>Dự án</span>
          </button>

          <div className="editor-project-chip" title={detail.project_name}>
            <span className="editor-project-code">{detail.project_code}</span>
            <span className="editor-project-name">{detail.project_name}</span>
          </div>

          <span className="editor-divider">/</span>

          <div className="editor-title-group">
            <input
              type="text"
              size={Math.min(26, Math.max(8, (paperTitle || "").length + 1))}
              value={paperTitle}
              onChange={(e) => setPaperTitle(e.target.value)}
              onBlur={handleSaveTitleBlur}
              disabled={!isSheetEditable}
              className="editor-title-input"
              title="Nhấp để chỉnh sửa tiêu đề bản thảo"
              aria-label="Tiêu đề bản thảo"
            />
          </div>

          <select
            value={paperStatus}
            onChange={handleStatusChange}
            disabled={!isSheetEditable}
            className={`editor-status-select status-${paperStatus}`}
            aria-label="Trạng thái bản thảo"
          >
            {PAPER_STATUS_OPTIONS.filter((opt) => opt.value !== "ARCHIVED").map(
              (opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ),
            )}
          </select>

          <button
            type="button"
            onClick={() => {
              setRightPanelOpen(true);
              setRightTab("versions");
            }}
            className={`editor-version-pill ${isViewingOldVersion ? "is-historical" : ""}`}
            title="Xem danh sách phiên bản & lịch sử chỉnh sửa"
          >
            <span className="material-symbols-outlined" style={{ fontSize: "13px" }}>
              history_toggle_off
            </span>
            <span>v{activeVersionNumber}</span>
          </button>

          <div className="editor-save-indicator" title={saveErrorMsg || undefined}>
            <span
              className={`material-symbols-outlined ${saveState === "saving" ? "editor-save-spin" : ""}`}
              style={{
                fontSize: "13px",
                color:
                  saveState === "error"
                    ? "#dc2626"
                    : saveState === "dirty"
                      ? "#d97706"
                      : saveState === "saving"
                        ? "#5138d6"
                        : "#10b981",
              }}
            >
              {saveState === "saving"
                ? "sync"
                : saveState === "dirty"
                  ? "edit"
                  : saveState === "error"
                    ? "error"
                    : "check_circle"}
            </span>
            <span>
              {saveState === "saving"
                ? "Đang lưu..."
                : saveState === "dirty"
                  ? "Chưa lưu..."
                  : saveState === "error"
                    ? "Lỗi lưu"
                    : lastSavedTime
                      ? `Đã lưu (${lastSavedTime})`
                      : "Đã lưu"}
            </span>
          </div>
        </div>

        <div className="editor-topbar-right">
          {/* Chuyển đổi chuẩn trích dẫn IEEE <-> APA 7th */}
          <div className="editor-format-toggle" title="Định dạng trích dẫn & mục References">
            <span className="editor-format-label">Trích dẫn:</span>
            <button
              type="button"
              onClick={() => handleStyleToggle("IEEE")}
              className={`editor-format-btn ${citationStyle === "IEEE" ? "active" : ""}`}
            >
              IEEE
            </button>
            <button
              type="button"
              onClick={() => handleStyleToggle("APA")}
              className={`editor-format-btn ${citationStyle === "APA" ? "active" : ""}`}
            >
              APA 7th
            </button>
          </div>

          {/* Chuyển đổi bố cục 1 cột / 2 cột IEEE */}
          <div className="editor-format-toggle" title="Bố cục trang giấy khi soạn & xuất PDF">
            <button
              type="button"
              onClick={() => handleLayoutToggle("single-column")}
              className={`editor-format-btn ${layoutMode === "single-column" ? "active" : ""}`}
            >
              1 cột
            </button>
            <button
              type="button"
              onClick={() => handleLayoutToggle("two-column")}
              className={`editor-format-btn ${layoutMode === "two-column" ? "active" : ""}`}
            >
              2 cột
            </button>
          </div>

          {canEdit && !printPreview && (
            <>
              <button
                type="button"
                onClick={() =>
                  persistVersionContent({ isAutoSave: false, showFeedback: true })
                }
                disabled={saveState === "saving"}
                className="editor-top-action-btn"
                title="Lưu ngay (Ctrl+S)"
              >
                <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
                  save
                </span>
                <span>Lưu</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setVersionSummary("");
                  setVersionModalOpen(true);
                }}
                className="editor-top-action-btn"
                title="Đóng gói một mốc phiên bản mới để theo dõi vòng chỉnh sửa"
              >
                <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
                  bookmark_add
                </span>
                <span>Lưu mốc v{latestVersionNum + 1}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setPrintPreview((prev) => !prev)}
            className={`editor-top-action-btn ${printPreview ? "is-preview-active" : ""}`}
            title="Xem trước bố cục trang giấy A4 sạch như bản in thật"
          >
            <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
              {printPreview ? "edit_document" : "preview"}
            </span>
            <span>{printPreview ? "Quay lại soạn thảo" : "Xem bản in"}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenLatexModal}
            className="editor-export-latex-btn"
            title="Xem mã nguồn và xuất gói dự án LaTeX (.zip tương thích Overleaf)"
          >
            <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
              code
            </span>
            <span>Xuất LaTeX</span>
          </button>

          <button
            type="button"
            onClick={handleExportPDF}
            className="editor-export-pdf-btn"
            title="Xuất bản thảo thành file PDF chuẩn in ấn A4 (Ctrl+P)"
          >
            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
              picture_as_pdf
            </span>
            <span>Xuất PDF</span>
          </button>
        </div>
      </section>

      {printPreview && (
        <div className="editor-preview-banner">
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            visibility
          </span>
          <span>
            Đang xem trước <strong>trang in A4</strong> ({citationStyle === "APA" ? "Chuẩn APA 7th" : "Chuẩn IEEE"} •{" "}
            {layoutMode === "two-column" ? "2 cột" : "1 cột"}). Mọi viền nhập liệu và phần trống đã được ẩn tự động.
          </span>
          <div style={{ display: "inline-flex", gap: "0.45rem", marginLeft: "auto" }}>
            <button
              type="button"
              onClick={() => setPrintPreview(false)}
              className="editor-historical-btn"
            >
              Quay lại soạn thảo
            </button>
            <button
              type="button"
              onClick={handleExportPDF}
              className="editor-historical-btn primary"
            >
              Xuất PDF ngay
            </button>
          </div>
        </div>
      )}

      {/* Cảnh báo chế độ Chỉ xem nếu dự án tạm dừng / hoàn thành / đã ẩn hoặc đang xem bản cũ */}
      {!detail?.can_edit && (
        <div className="editor-readonly-banner">
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            lock
          </span>
          <span>
            Dự án đang ở trạng thái <strong>{detail.project_status}</strong> (hoặc bản thảo đang Đã ẩn) — Trình soạn thảo đang ở chế độ{" "}
            <strong>Chỉ xem &amp; Xuất PDF</strong>.
          </span>
        </div>
      )}
      {isViewingOldVersion && (
        <div className="editor-historical-banner">
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            history
          </span>
          <span>
            Đang xem lại mốc lịch sử <strong>v{activeVersionNumber}</strong> (chế độ chỉ xem để bảo toàn lịch sử).
          </span>
          <div style={{ display: "inline-flex", gap: "0.45rem", marginLeft: "auto" }}>
            {detail?.versions?.[0] && (
              <button
                type="button"
                onClick={() => handleSwitchVersion(detail.versions[0])}
                className="editor-historical-btn"
              >
                Về bản mới nhất (v{latestVersionNum})
              </button>
            )}
            {detail?.can_edit && (
              <button
                type="button"
                disabled={creatingVersion}
                onClick={handleRestoreViewedVersion}
                className="editor-historical-btn primary"
              >
                {creatingVersion
                  ? "Đang khôi phục..."
                  : `Khôi phục thành v${latestVersionNum + 1}`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 2. THREE-COLUMN ACADEMIC WORKSPACE */}
      <div className="editor-workspace">
        {/* COLUMN A: MỤC LỤC TỰ ĐỘNG & THỐNG KÊ */}
        <aside
          className={`editor-outline-aside ${outlineOpen ? "open" : "collapsed"}`}
          aria-label="Cấu trúc bản thảo"
        >
          {outlineOpen ? (
            <div className="editor-outline-open">
              <div className="editor-outline-header">
                <div className="editor-outline-header-title">
                  <span className="material-symbols-outlined" style={{ color: "#5138d6", fontSize: "18px" }}>
                    toc
                  </span>
                  <span className="editor-panel-heading">Cấu trúc bản thảo</span>
                </div>
                <button
                  type="button"
                  onClick={() => setOutlineOpen(false)}
                  className="editor-sidebar-close-btn"
                  title="Thu gọn"
                >
                  <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>
                    chevron_left
                  </span>
                </button>
              </div>

              <div className="editor-sections-list">
                <button
                  type="button"
                  onClick={() =>
                    document
                      .getElementById("editor-abstract-anchor")
                      ?.scrollIntoView({ behavior: "smooth", block: "center" })
                  }
                  className="editor-section-btn"
                >
                  <span className="editor-section-text">Tóm tắt (Abstract)</span>
                </button>

                {docStructure.headings.map((h) => (
                  <button
                    key={h.key}
                    type="button"
                    onClick={() => handleJumpToHeading(h.pos)}
                    className={`editor-section-btn ${
                      h.level === 3
                        ? "editor-section-sub3"
                        : h.level === 2
                          ? ""
                          : "editor-section-h1"
                    }`}
                    title={h.text}
                  >
                    <span className="editor-section-text">{h.text}</span>
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() =>
                    document
                      .getElementById("editor-bibliography-section")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" })
                  }
                  className="editor-ref-section-btn"
                >
                  <span className="editor-section-text" style={{ fontWeight: 600 }}>
                    Tài liệu tham khảo
                  </span>
                  <span className="editor-paper-tag">
                    {docStructure.orderedDocIds.length}
                  </span>
                </button>

                {canEdit && (
                  <button
                    type="button"
                    onClick={handleAddNewSection}
                    className="editor-add-section-btn"
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
                      add
                    </span>
                    <span>Thêm mục mới</span>
                  </button>
                )}
              </div>

              <div className="editor-outline-stats">
                <div className="editor-stat-line">
                  <span>Tổng số từ:</span>
                  <strong>{totalWords.toLocaleString("vi-VN")} từ</strong>
                </div>
                <div className="editor-stat-line">
                  <span>Từ Abstract:</span>
                  <strong>{abstractWords} / 250 từ</strong>
                </div>
                <div className="editor-stat-line">
                  <span>Tài liệu trích dẫn:</span>
                  <strong>
                    {docStructure.orderedDocIds.length}/{normalizedProjectRefs.length} bài
                  </strong>
                </div>
                <div className="editor-stat-line">
                  <span>Thời gian đọc:</span>
                  <strong>~{readingMinutes} phút</strong>
                </div>
              </div>
            </div>
          ) : (
            <div
              onClick={() => setOutlineOpen(true)}
              className="editor-outline-collapsed"
              title="Mở rộng Cấu trúc bản thảo"
            >
              <button type="button" className="editor-sidebar-close-btn">
                <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>
                  chevron_right
                </span>
              </button>
              <span className="editor-vertical-label">MỤC LỤC BẢN THẢO</span>
              <span className="material-symbols-outlined" style={{ color: "#94a3b8", fontSize: "18px" }}>
                toc
              </span>
            </div>
          )}
        </aside>

        {/* COLUMN B: THANH CÔNG CỤ WORD/DOCS + TỜ GIẤY A4 TIPTAP */}
        <section className="editor-canvas-panel">
          <EditorToolbar
            editor={editor}
            canEdit={isSheetEditable}
            onOpenCitationModal={() => setCitationModalOpen(true)}
            onOpenImageDialog={() => setImageDialogOpen(true)}
            onOpenFormulaDialog={() => setFormulaDialogOpen(true)}
            onOpenLinkDialog={handleOpenLinkDialog}
          />

          {/* Thanh trợ giúp AI ngữ cảnh (ẩn tự động khi xuất PDF) */}
          <div className="editor-ai-context-strip">
            <div className="editor-ai-context-info">
              <span className="material-symbols-outlined" style={{ fontSize: "15px", color: "#5138d6" }}>
                auto_awesome
              </span>
              <span>Trợ lý AI học thuật:</span>
            </div>
            <div className="editor-ai-context-actions">
              <button
                type="button"
                onClick={handleAiReviewManuscript}
                className="editor-ai-chip-btn primary"
              >
                Đánh giá chuẩn bài báo
              </button>
              <button
                type="button"
                onClick={handleAiRewriteSelection}
                className="editor-ai-chip-btn"
              >
                Viết lại đoạn đang chọn
              </button>
              <button
                type="button"
                onClick={handleAiSuggestCitation}
                className="editor-ai-chip-btn"
              >
                Gợi ý trích dẫn từ tài liệu dự án
              </button>
            </div>
          </div>

          <div className="editor-viewport">
            <div
              className={`editor-paper-sheet ${
                layoutMode === "two-column" ? "is-two-column" : "is-single-column"
              } ${citationStyle === "APA" ? "is-style-apa" : "is-style-ieee"}`}
            >
              {/* Phần đầu bài báo chuẩn học thuật */}
              <header className="editor-sheet-header">
                <input
                  type="text"
                  value={headerMeta.tagline}
                  disabled={!isSheetEditable}
                  onChange={(e) => {
                    setHeaderMeta((prev) => ({ ...prev, tagline: e.target.value }));
                    markDirty();
                  }}
                  className="editor-sheet-tagline-input editor-interactive-only"
                  aria-label="Nhãn bản thảo"
                />

                <h1 className="editor-sheet-title">{paperTitle}</h1>

                <div className="editor-sheet-authors-row editor-interactive-only">
                  <input
                    type="text"
                    value={headerMeta.authors_text}
                    disabled={!isSheetEditable}
                    onChange={(e) => {
                      setHeaderMeta((prev) => ({ ...prev, authors_text: e.target.value }));
                      markDirty();
                    }}
                    placeholder="Tên tác giả 1*, Tên tác giả 2..."
                    className="editor-sheet-authors-input"
                    aria-label="Danh sách tác giả bài báo"
                  />
                  {isSheetEditable && (detail.project_members || []).length > 0 && (
                    <button
                      type="button"
                      onClick={handleFillAuthorsFromMembers}
                      className="editor-fill-authors-btn"
                      title="Điền tự động tên thành viên đang tham gia dự án"
                    >
                      + Thành viên dự án
                    </button>
                  )}
                </div>
                {headerMeta.authors_text?.trim() && (
                  <p className="editor-print-only editor-print-authors">
                    {headerMeta.authors_text}
                  </p>
                )}

                <input
                  type="text"
                  value={headerMeta.affiliations_text}
                  disabled={!isSheetEditable}
                  onChange={(e) => {
                    setHeaderMeta((prev) => ({ ...prev, affiliations_text: e.target.value }));
                    markDirty();
                  }}
                  placeholder="Đơn vị công tác / Trường / Khoa..."
                  className="editor-sheet-affil-input editor-interactive-only"
                  aria-label="Đơn vị công tác"
                />
                {headerMeta.affiliations_text?.trim() && (
                  <p className="editor-print-only editor-print-affil">
                    {headerMeta.affiliations_text}
                  </p>
                )}
              </header>

              {/* Khối Tóm tắt (Abstract) & Từ khóa (Keywords) bản nhập liệu */}
              <div
                id="editor-abstract-anchor"
                className="editor-abstract-box editor-interactive-only"
              >
                <div className="editor-abstract-label-row">
                  <strong>Tóm tắt (Abstract)</strong>
                  <span className="editor-abstract-wordcount">
                    {abstractWords} từ
                  </span>
                </div>
                <textarea
                  ref={abstractTextareaRef}
                  rows={3}
                  value={headerMeta.abstract}
                  disabled={!isSheetEditable}
                  onChange={(e) => {
                    setHeaderMeta((prev) => ({ ...prev, abstract: e.target.value }));
                    markDirty();
                  }}
                  placeholder="Tóm tắt ngắn gọn mục tiêu, phương pháp đề xuất và kết quả nổi bật (khuyến nghị 150–250 từ)..."
                  className="editor-abstract-textarea"
                />
                <div className="editor-keywords-row">
                  <span className="editor-keywords-label">Từ khóa (Keywords):</span>
                  <input
                    type="text"
                    value={headerMeta.keywords}
                    disabled={!isSheetEditable}
                    onChange={(e) => {
                      setHeaderMeta((prev) => ({ ...prev, keywords: e.target.value }));
                      markDirty();
                    }}
                    placeholder="Ví dụ: Transformer, Truy xuất tri thức, Trích dẫn khoa học"
                    className="editor-keywords-input"
                  />
                </div>
              </div>

              {/* Khối Tóm tắt & Từ khóa dạng tĩnh cho Xem bản in & Xuất PDF (không cắt chữ, tự ẩn nếu trống) */}
              {(headerMeta.abstract?.trim() || headerMeta.keywords?.trim()) && (
                <div className="editor-abstract-print editor-print-only">
                  {headerMeta.abstract?.trim() &&
                    (citationStyle === "IEEE" ? (
                      <p className="editor-print-abstract-text">
                        <strong className="editor-abstract-lead">Abstract—</strong>
                        {headerMeta.abstract}
                      </p>
                    ) : (
                      <div className="editor-print-abstract-apa">
                        <h2 className="editor-print-abstract-title">Tóm tắt (Abstract)</h2>
                        <p className="editor-print-abstract-text">{headerMeta.abstract}</p>
                      </div>
                    ))}
                  {headerMeta.keywords?.trim() && (
                    <p className="editor-print-keywords-text">
                      {citationStyle === "IEEE" ? (
                        <>
                          <strong className="editor-abstract-lead">Index Terms—</strong>
                          {headerMeta.keywords}
                        </>
                      ) : (
                        <>
                          <em>Từ khóa: </em>
                          {headerMeta.keywords}
                        </>
                      )}
                    </p>
                  )}
                </div>
              )}

              {/* Luồng nội dung chính + Tài liệu tham khảo chia cột đồng bộ (2 cột cho IEEE, 1 cột cho APA/báo cáo) */}
              <div
                className={`editor-columns-flow ${
                  layoutMode === "two-column" ? "is-two-column-body" : "is-single-column-body"
                }`}
              >
                <div className="editor-sheet-body">
                  <CitationRuntimeContext.Provider
                    value={{
                      style: citationStyle,
                      orderedDocIds: docStructure.orderedDocIds,
                      refDocMap,
                      onSelectCitation: (docId) => {
                        setRightPanelOpen(true);
                        setRightTab("references");
                        setHighlightedDocId(docId);
                        setTimeout(() => setHighlightedDocId(null), 2500);
                      },
                    }}
                  >
                    <EditorContent editor={editor} />
                  </CitationRuntimeContext.Provider>
                </div>

                {/* Mục Tài liệu tham khảo (References) tự động đánh số & đồng bộ */}
                <ManuscriptBibliography
                  orderedDocIds={docStructure.orderedDocIds}
                  refDocMap={refDocMap}
                  citationStyle={citationStyle}
                />
              </div>
            </div>
          </div>
        </section>

        {/* COLUMN C: TÀI LIỆU DỰ ÁN & LỊCH SỬ PHIÊN BẢN */}
        <aside
          className={`editor-ref-aside ${rightPanelOpen ? "open" : "collapsed"}`}
          aria-label="Tài liệu tham khảo và Phiên bản"
        >
          {rightPanelOpen ? (
            <div className="editor-ref-open">
              <div className="editor-ref-header">
                <div className="editor-right-tabs">
                  <button
                    type="button"
                    onClick={() => setRightTab("references")}
                    className={`editor-right-tab-btn ${rightTab === "references" ? "active" : ""}`}
                  >
                    Tài liệu ({normalizedProjectRefs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightTab("versions")}
                    className={`editor-right-tab-btn ${rightTab === "versions" ? "active" : ""}`}
                  >
                    Phiên bản ({(detail.versions || []).length})
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setRightPanelOpen(false)}
                  className="editor-sidebar-close-btn"
                  title="Thu gọn"
                >
                  <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>
                    chevron_right
                  </span>
                </button>
              </div>

              {rightTab === "references" ? (
                <>
                  <div className="editor-ref-filter-wrap">
                    <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => setReferenceFilter("all")}
                        className={`editor-ref-filter-btn ${referenceFilter === "all" ? "active" : ""}`}
                      >
                        Tất cả ({normalizedProjectRefs.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setReferenceFilter("cited")}
                        className={`editor-ref-filter-btn ${referenceFilter === "cited" ? "active" : ""}`}
                      >
                        Đã trích dẫn ({docStructure.orderedDocIds.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setReferenceFilter("uncited")}
                        className={`editor-ref-filter-btn ${referenceFilter === "uncited" ? "active" : ""}`}
                      >
                        Chưa chèn
                      </button>
                    </div>

                    <div style={{ position: "relative" }}>
                      <span
                        className="material-symbols-outlined"
                        style={{
                          position: "absolute",
                          left: "0.625rem",
                          top: "50%",
                          transform: "translateY(-50%)",
                          color: "#94a3b8",
                          fontSize: "16px",
                          pointerEvents: "none",
                        }}
                      >
                        search
                      </span>
                      <input
                        type="text"
                        value={refSearchTerm}
                        onChange={(e) => setRefSearchTerm(e.target.value)}
                        placeholder="Tìm theo tên bài báo, tác giả, DOI..."
                        className="editor-ref-search-input"
                      />
                    </div>
                  </div>

                  <div className="editor-ref-cards-list">
                    {filteredReferences.map((paper) => {
                      const docId = Number(paper.researchDocumentId || paper.id);
                      const citedIdx = docStructure.orderedDocIds.indexOf(docId);
                      const isCited = citedIdx >= 0;
                      const isHighlighted = highlightedDocId === docId;

                      return (
                        <div
                          key={docId}
                          className={`editor-ref-card ${isCited ? "cited" : ""} ${
                            isHighlighted ? "is-highlighted" : ""
                          }`}
                        >
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.4rem" }}>
                            {isCited ? (
                              <span className="editor-ref-badge-cited">
                                <span className="editor-ref-badge-dot" />
                                {citationStyle === "IEEE"
                                  ? `ĐÃ TRÍCH DẪN [${citedIdx + 1}]`
                                  : "ĐÃ TRÍCH DẪN"}
                              </span>
                            ) : (
                              <span className="editor-ref-badge-uncited">Chưa chèn</span>
                            )}

                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleInsertCitationAtCursor(paper)}
                                className="editor-ref-quick-insert-btn"
                                title="Chèn trích dẫn ngay tại vị trí con trỏ"
                              >
                                <span className="material-symbols-outlined" style={{ fontSize: "13px" }}>
                                  format_quote
                                </span>
                                <span>+ Chèn</span>
                              </button>
                            )}
                          </div>

                          <h4
                            className="editor-ref-card-title"
                            onClick={() => navigate(`/papers/${docId}`)}
                            title="Mở trang chi tiết bài báo"
                          >
                            {paper.title}
                          </h4>
                          <p className="editor-ref-card-authors">
                            {(paper.authors || []).map((a) => a.name).join(", ") || "Tác giả"}
                            {paper.year ? ` (${paper.year})` : ""}
                          </p>
                          <div className="editor-ref-card-footer">
                            <span>{paper.doi || "Chưa có DOI"}</span>
                            <span style={{ color: "#5138d6", fontFamily: "sans-serif", fontWeight: 500 }}>
                              {paper.venue || "OpenResearch"}
                            </span>
                          </div>
                        </div>
                      );
                    })}

                    {filteredReferences.length === 0 && (
                      <div className="editor-ref-empty-box">
                        <p>
                          {normalizedProjectRefs.length === 0
                            ? "Dự án chưa lưu tài liệu tham khảo nào."
                            : "Không tìm thấy tài liệu khớp bộ lọc."}
                        </p>
                        <button
                          type="button"
                          onClick={() => navigate("/search")}
                          className="editor-ref-go-search-btn"
                        >
                          Tìm &amp; Lưu tài liệu ngay
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="editor-versions-panel">
                  <div className="editor-versions-section">
                    <div className="editor-versions-subhead">
                      <span>Danh sách phiên bản</span>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setVersionSummary("");
                            setVersionModalOpen(true);
                          }}
                          className="editor-ref-quick-insert-btn"
                        >
                          + Tạo mốc mới
                        </button>
                      )}
                    </div>
                    <div className="editor-versions-list">
                      {(detail.versions || []).map((ver) => {
                        const isActiveVer = ver.id === activeVersionId;
                        return (
                          <div
                            key={ver.id}
                            className={`editor-version-item ${isActiveVer ? "is-active" : ""}`}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                              <strong>
                                v{ver.version_number} {isActiveVer ? "(Đang mở)" : ""}
                              </strong>
                              <span style={{ fontSize: "10px", color: "#64748b" }}>
                                {ver.created_at}
                              </span>
                            </div>
                            <div style={{ fontSize: "11px", color: "#475569" }}>
                              Tạo bởi: {ver.created_by_name} • {ver.word_count} từ • {ver.citations_count} trích dẫn
                            </div>
                            {!isActiveVer && (
                              <button
                                type="button"
                                onClick={() => handleSwitchVersion(ver)}
                                className="editor-version-open-btn"
                              >
                                Mở phiên bản này
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="editor-versions-section">
                    <div className="editor-versions-subhead">
                      <span>Nhật ký chỉnh sửa gần đây</span>
                    </div>
                    <div className="editor-history-list">
                      {(detail.history || []).map((h) => (
                        <div key={h.id} className="editor-history-item">
                          <div className="editor-history-head">
                            <span className="editor-history-ver">v{h.version_number}</span>
                            <span className="editor-history-user">{h.edited_by_name}</span>
                            <span className="editor-history-time">{h.edited_at}</span>
                          </div>
                          <p className="editor-history-summary">{h.change_summary}</p>
                        </div>
                      ))}
                      {(detail.history || []).length === 0 && (
                        <p style={{ fontSize: "11px", color: "#94a3b8", margin: 0 }}>
                          Chưa có nhật ký chỉnh sửa.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div
              onClick={() => setRightPanelOpen(true)}
              className="editor-ref-collapsed"
              title="Mở rộng Tài liệu tham khảo & Phiên bản"
            >
              <button type="button" className="editor-sidebar-close-btn">
                <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>
                  chevron_left
                </span>
              </button>
              <span className="editor-vertical-label">TÀI LIỆU &amp; PHIÊN BẢN</span>
              <span className="material-symbols-outlined" style={{ color: "#94a3b8", fontSize: "18px" }}>
                library_books
              </span>
            </div>
          )}
        </aside>
      </div>

      {/* Dialog Đóng gói Mốc Phiên bản Mới */}
      {versionModalOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card modal-card-md">
            <div className="modal-header">
              <h3 className="modal-title">Lưu mốc phiên bản mới (v{latestVersionNum + 1})</h3>
              <button
                type="button"
                onClick={() => setVersionModalOpen(false)}
                className="modal-close"
              >
                <span className="material-symbols-outlined modal-close-symbol">close</span>
              </button>
            </div>
            <form onSubmit={handleCreateSnapshot} className="modal-body modal-form">
              <div>
                <label className="modal-field-label">
                  Tóm tắt thay đổi trong phiên bản này <span className="modal-required">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={versionSummary}
                  onChange={(e) => setVersionSummary(e.target.value)}
                  placeholder="Ví dụ: Hoàn thiện chương Phương pháp nghiên cứu và chèn trích dẫn chuẩn IEEE"
                  className="modal-textarea"
                />
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setVersionModalOpen(false)}
                  className="modal-btn modal-btn-secondary"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={creatingVersion}
                  className="modal-btn modal-btn-primary"
                >
                  {creatingVersion ? "Đang tạo..." : `Lưu mốc v${latestVersionNum + 1}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dialog Chèn Hình ảnh + Chú thích */}
      {imageDialogOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card modal-card-md">
            <div className="modal-header">
              <h3 className="modal-title">Chèn hình ảnh minh họa</h3>
              <button
                type="button"
                onClick={() => setImageDialogOpen(false)}
                className="modal-close"
              >
                <span className="material-symbols-outlined modal-close-symbol">close</span>
              </button>
            </div>
            <form onSubmit={handleConfirmInsertImage} className="modal-body modal-form">
              <div>
                <label className="modal-field-label">
                  Đường dẫn ảnh (URL) <span className="modal-required">*</span>
                </label>
                <input
                  type="url"
                  required
                  value={imageForm.url}
                  onChange={(e) => setImageForm((p) => ({ ...p, url: e.target.value }))}
                  placeholder="https://..."
                  className="modal-input"
                />
              </div>
              <div>
                <label className="modal-field-label">Chú thích hình (Caption)</label>
                <input
                  type="text"
                  value={imageForm.caption}
                  onChange={(e) => setImageForm((p) => ({ ...p, caption: e.target.value }))}
                  placeholder="Ví dụ: Hình 1. Kiến trúc tổng thể hệ thống OpenResearch"
                  className="modal-input"
                />
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setImageDialogOpen(false)}
                  className="modal-btn modal-btn-secondary"
                >
                  Hủy
                </button>
                <button type="submit" className="modal-btn modal-btn-primary">
                  Chèn vào bản thảo
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dialog Chèn Công thức Toán học */}
      {formulaDialogOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card modal-card-lg">
            <div className="modal-header">
              <h3 className="modal-title">Chèn công thức toán học / ký hiệu</h3>
              <button
                type="button"
                onClick={() => setFormulaDialogOpen(false)}
                className="modal-close"
              >
                <span className="material-symbols-outlined modal-close-symbol">close</span>
              </button>
            </div>
            <form onSubmit={handleConfirmInsertFormula} className="modal-body modal-form">
              <div>
                <label className="modal-field-label">
                  Biểu thức công thức <span className="modal-required">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={formulaForm.expression}
                  onChange={(e) =>
                    setFormulaForm((p) => ({ ...p, expression: e.target.value }))
                  }
                  placeholder="Ví dụ: Score(q, d) = ∑ αᵢ · sim(q, dᵢ)"
                  className="modal-input"
                  style={{ fontFamily: "serif", fontSize: "14px" }}
                />
                <div className="editor-math-palette">
                  {MATH_SYMBOLS.map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() =>
                        setFormulaForm((p) => ({
                          ...p,
                          expression: `${p.expression}${sym}`,
                        }))
                      }
                      className="editor-math-symbol-btn"
                    >
                      {sym}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="modal-field-label">Số hiệu công thức (tùy chọn)</label>
                <input
                  type="text"
                  value={formulaForm.label}
                  onChange={(e) => setFormulaForm((p) => ({ ...p, label: e.target.value }))}
                  placeholder="Ví dụ: (1)"
                  className="modal-input"
                />
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setFormulaDialogOpen(false)}
                  className="modal-btn modal-btn-secondary"
                >
                  Hủy
                </button>
                <button type="submit" className="modal-btn modal-btn-primary">
                  Chèn công thức
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dialog Chèn / Sửa Liên kết URL */}
      {linkDialogOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card modal-card-md">
            <div className="modal-header">
              <h3 className="modal-title">Chèn liên kết URL</h3>
              <button
                type="button"
                onClick={() => setLinkDialogOpen(false)}
                className="modal-close"
              >
                <span className="material-symbols-outlined modal-close-symbol">close</span>
              </button>
            </div>
            <form onSubmit={handleConfirmLink} className="modal-body modal-form">
              <div>
                <label className="modal-field-label">Địa chỉ URL (để trống để gỡ liên kết)</label>
                <input
                  type="text"
                  value={linkUrlInput}
                  onChange={(e) => setLinkUrlInput(e.target.value)}
                  placeholder="https://..."
                  className="modal-input"
                />
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setLinkDialogOpen(false)}
                  className="modal-btn modal-btn-secondary"
                >
                  Hủy
                </button>
                <button type="submit" className="modal-btn modal-btn-primary">
                  Áp dụng
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Xem trước & Xuất gói dự án LaTeX (Overleaf-ready .zip) */}
      {latexModalOpen && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Xuất dự án LaTeX (Overleaf)"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLatexModalOpen(false);
          }}
        >
          <div className="modal-card editor-latex-modal-card">
            <div className="modal-header">
              <div className="editor-latex-modal-title-wrap">
                <h3 className="modal-title">Xuất dự án LaTeX (Overleaf)</h3>
                <span className="editor-latex-format-pill">
                  {citationStyle === "APA" ? "Chuẩn APA 7th" : "Chuẩn IEEE"} •{" "}
                  {layoutMode === "two-column" ? "2 cột" : "1 cột"} • v{activeVersionNumber || 1}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLatexModalOpen(false)}
                className="modal-close"
                aria-label="Đóng hộp thoại xuất LaTeX"
              >
                <span className="material-symbols-outlined modal-close-symbol">close</span>
              </button>
            </div>

            <div className="modal-body editor-latex-modal-body">
              {latexLoading ? (
                <div className="editor-latex-loading">
                  <span className="material-symbols-outlined" style={{ fontSize: "24px" }}>
                    hourglass_top
                  </span>
                  <span>Đang biên dịch cây văn bản sang LaTeX và đóng gói ảnh...</span>
                </div>
              ) : (
                <>
                  <div className="editor-latex-meta-row">
                    <span>
                      Gói xuất: <strong>{latexPreviewData?.filename || "ban_thao_LaTeX.zip"}</strong>
                    </span>
                    <span>
                      Ảnh nhúng vào <code>figures/</code>:{" "}
                      <strong>{latexPreviewData?.figures_count || 0}</strong> tệp
                    </span>
                  </div>

                  {Array.isArray(latexPreviewData?.warnings) && latexPreviewData.warnings.length > 0 && (
                    <div className="editor-latex-warning-box" role="status">
                      <strong>Lưu ý hình ảnh ngoài ({latexPreviewData.warnings.length}):</strong>
                      <ul>
                        {latexPreviewData.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                      <span>
                        Hệ thống đã chèn khung giữ chỗ biên dịch an toàn vào <code>main.tex</code> để Overleaf không bị lỗi khi thiếu file ảnh.
                      </span>
                    </div>
                  )}

                  <div className="editor-latex-tabs-bar">
                    <div className="editor-latex-tabs">
                      <button
                        type="button"
                        onClick={() => setLatexActiveTab("main")}
                        className={`editor-latex-tab-btn ${latexActiveTab === "main" ? "is-active" : ""}`}
                      >
                        main.tex
                      </button>
                      <button
                        type="button"
                        onClick={() => setLatexActiveTab("bib")}
                        className={`editor-latex-tab-btn ${latexActiveTab === "bib" ? "is-active" : ""}`}
                      >
                        references.bib
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyLatexCode}
                      className="editor-top-action-btn"
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
                        content_copy
                      </span>
                      <span>Sao chép {latexActiveTab === "bib" ? ".bib" : ".tex"}</span>
                    </button>
                  </div>

                  <pre className="editor-latex-code-view" aria-label="Mã nguồn LaTeX xem trước">
                    {latexActiveTab === "bib"
                      ? latexPreviewData?.references_bib || ""
                      : latexPreviewData?.main_tex || ""}
                  </pre>

                  <p className="editor-latex-hint">
                    Mẹo Overleaf: Nhấn <strong>Tải gói .zip Overleaf</strong> rồi vào Overleaf chọn{" "}
                    <em>New Project → Upload Project</em> (khuyến nghị trình biên dịch mặc định <code>pdfLaTeX</code>).
                  </p>
                </>
              )}
            </div>

            <div className="modal-footer">
              <button
                type="button"
                onClick={() => setLatexModalOpen(false)}
                className="modal-btn modal-btn-secondary"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={latexLoading || latexDownloading}
                onClick={handleDownloadLatexZip}
                className="modal-btn modal-btn-primary editor-latex-download-cta"
              >
                <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
                  folder_zip
                </span>
                <span>{latexDownloading ? "Đang tải..." : "Tải gói .zip Overleaf"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export { ManuscriptEditorPage };
