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
  buildMemberColorMap,
  buildMemberDisplayNameMap,
  getMemberColor,
  getMemberDisplayName,
  getMemberInitials,
} from "../utils/memberColors";
import {
  CitationRuntimeContext,
  extractTipTapStructure,
} from "../components/editor/citationContext";
import { CitationNode } from "../components/editor/extensions/CitationNode";
import { FormulaNode } from "../components/editor/extensions/FormulaNode";
import {
  AiSuggestionNode,
  buildInlineNodesFromSuggestion,
  extractTextWithCitationMarkers,
  findParagraphMatchRange,
} from "../components/editor/extensions/AiSuggestionNode";
import {
  IntegrityHighlightExtension,
  applyIntegrityHighlights,
  findIntegrityMatchPosition,
  normalizeIntegrityNeedle,
} from "../components/editor/extensions/IntegrityHighlightPlugin";
import { EditorToolbar } from "../components/editor/EditorToolbar";
import { ManuscriptBibliography } from "../components/editor/ManuscriptBibliography";
import {
  isInternalProseMirrorHTML,
  normalizeAcademicUnicode,
  sanitizePastedHTML,
  sanitizePastedSlice,
} from "../components/editor/pasteSanitizer";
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
  AiSuggestionNode,
  IntegrityHighlightExtension,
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
    registerEditorAiBridge,
    clearEditorAiBridge,
    startIntegrityCheck,
    fetchIntegrityChecks,
    fetchIntegrityCheckDetail,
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
  // State chuyển tab panel phải (tài liệu / phiên bản / tương đồng) và bộ lọc kiểm tra tương đồng
  const [rightTab, setRightTab] = useState("references"); // "references" | "versions" | "integrity"
  const [integrityChecks, setIntegrityChecks] = useState([]);
  const [selectedIntegrityCheckId, setSelectedIntegrityCheckId] = useState(null);
  const [integrityLoading, setIntegrityLoading] = useState(false);
  const [integrityRunning, setIntegrityRunning] = useState(false);
  const [integrityError, setIntegrityError] = useState("");
  const [integrityScope, setIntegrityScope] = useState("PROJECT"); // "PROJECT" | "PROJECT_AND_SYSTEM"
  const [integritySourceFilter, setIntegritySourceFilter] = useState("ALL"); // "ALL" | "UNCITED" | "PAPER" | "REFERENCE"
  const [integrityShowAllSources, setIntegrityShowAllSources] = useState(false);
  const [integrityHighlightEnabled, setIntegrityHighlightEnabled] = useState(true);
  const [activeIntegrityExcerpt, setActiveIntegrityExcerpt] = useState("");
  const [expandedSourceCompare, setExpandedSourceCompare] = useState({});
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

  // Cộng tác an toàn (Phương án B1 + 1A): Khóa phiên bản lạc quan (409) & Floating Avatar Presence Dock
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [conflictMessage, setConflictMessage] = useState("");
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const [presencePeers, setPresencePeers] = useState([]);
  const [presenceDockExpanded, setPresenceDockExpanded] = useState(false);
  const [presenceDockCorner, setPresenceDockCorner] = useState("bottom-left");
  const activeVersionIdRef = useRef(0);
  activeVersionIdRef.current = Number(activeVersionId) || 0;
  const baseRevisionRef = useRef("");

  const integrityPollingRef = useRef(null);
  const activeIntegrityCtxRef = useRef("");
  activeIntegrityCtxRef.current = `${projectId}:${paperId}:${activeVersionId}`;

  const clearIntegrityPolling = useCallback(() => {
    if (integrityPollingRef.current) {
      clearTimeout(integrityPollingRef.current);
      integrityPollingRef.current = null;
    }
  }, []);

  const upsertIntegrityCheck = useCallback((nextCheck) => {
    if (!nextCheck?.id) return;
    setIntegrityChecks((prev) => {
      const filtered = prev.filter((item) => item.id !== nextCheck.id);
      return [nextCheck, ...filtered].slice(0, 20);
    });
    setSelectedIntegrityCheckId(nextCheck.id);
  }, []);

  const pollIntegrityCheckUntilDone = useCallback(
    (targetProjectId, targetPaperId, targetVersionId, checkId, attempt = 0) => {
      clearIntegrityPolling();
      const expectedCtx = `${targetProjectId}:${targetPaperId}:${targetVersionId}`;
      if (activeIntegrityCtxRef.current !== expectedCtx) return;
      if (attempt >= 45) {
        setIntegrityRunning(false);
        showToast("Quá trình kiểm tra kéo dài hơn dự kiến, vui lòng bấm tải lại báo cáo.", "info");
        return;
      }
      integrityPollingRef.current = setTimeout(async () => {
        if (activeIntegrityCtxRef.current !== expectedCtx) return;
        try {
          const item = await fetchIntegrityCheckDetail(targetProjectId, targetPaperId, checkId);
          if (activeIntegrityCtxRef.current !== expectedCtx) return;
          upsertIntegrityCheck(item);
          if (item.status === "COMPLETED") {
            setIntegrityRunning(false);
            setIntegrityHighlightEnabled(true);
            showToast(
              `Hoàn tất kiểm tra tương đồng: ${Number(item.result?.overall_score ?? item.score ?? 0).toFixed(2)}% toàn bài.`,
              "success",
            );
            return;
          }
          if (item.status === "FAILED") {
            setIntegrityRunning(false);
            const errMsg = item.error_text || "Kiểm tra tương đồng thất bại.";
            setIntegrityError(errMsg);
            showToast(errMsg, "error");
            return;
          }
          pollIntegrityCheckUntilDone(targetProjectId, targetPaperId, targetVersionId, checkId, attempt + 1);
        } catch (err) {
          if (activeIntegrityCtxRef.current !== expectedCtx) return;
          setIntegrityRunning(false);
          const message = err instanceof Error ? err.message : "Không thể theo dõi tiến trình kiểm tra tương đồng.";
          setIntegrityError(message);
        }
      }, 700);
    },
    [clearIntegrityPolling, fetchIntegrityCheckDetail, showToast, upsertIntegrityCheck],
  );

  const loadIntegrityChecks = useCallback(
    async (versionId = activeVersionId) => {
      if (!projectId || !paperId || !versionId) return;
      const expectedCtx = `${projectId}:${paperId}:${versionId}`;
      clearIntegrityPolling();
      setIntegrityRunning(false);
      setIntegrityLoading(true);
      setIntegrityError("");
      setActiveIntegrityExcerpt("");
      setIntegritySourceFilter("ALL");
      setIntegrityShowAllSources(false);
      try {
        const list = await fetchIntegrityChecks(projectId, paperId, versionId);
        if (activeIntegrityCtxRef.current !== expectedCtx) return;
        setIntegrityChecks(list);
        if (list.length > 0) {
          setSelectedIntegrityCheckId((prevId) =>
            list.some((item) => item.id === prevId) ? prevId : list[0].id,
          );
          const pendingItem = list.find(
            (item) => item.status === "PENDING" || item.status === "PROCESSING",
          );
          if (pendingItem) {
            setIntegrityRunning(true);
            pollIntegrityCheckUntilDone(projectId, paperId, versionId, pendingItem.id, 0);
          }
        } else {
          setSelectedIntegrityCheckId(null);
        }
      } catch (err) {
        if (activeIntegrityCtxRef.current !== expectedCtx) return;
        setIntegrityError(err instanceof Error ? err.message : "Không thể tải báo cáo tương đồng.");
      } finally {
        if (activeIntegrityCtxRef.current === expectedCtx) {
          setIntegrityLoading(false);
        }
      }
    },
    [activeVersionId, clearIntegrityPolling, fetchIntegrityChecks, paperId, pollIntegrityCheckUntilDone, projectId],
  );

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
  const lastPasteInternalRef = useRef(false);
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
      // Đánh dấu nguồn paste nội bộ TipTap (data-pm-slice) trước khi pipeline chuyển đổi HTML/Slice chạy
      handleDOMEvents: {
        paste: (_view, event) => {
          const html = event.clipboardData?.getData("text/html") || "";
          lastPasteInternalRef.current = isInternalProseMirrorHTML(html);
          return false;
        },
      },
      // Smart Academic Paste (Phương án 2A): chuẩn hóa font/cỡ chữ web, bỏ code/codeBlock/heading/layout table ngoài
      transformPastedHTML: (html) => sanitizePastedHTML(html, { mode: "smart" }),
      transformPastedText: (text) => normalizeAcademicUnicode(text),
      transformPasted: (slice, view) => {
        const isInternal = lastPasteInternalRef.current;
        lastPasteInternalRef.current = false;
        return sanitizePastedSlice(slice, view.state.schema, { isInternal });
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
  // Lưu ý: refDocMap giữ cả tài liệu đã trích dẫn bị RESTRICTED (dạng masked) để không vỡ Bibliography [1],
  // còn selectableProjectRefs ẩn chúng khỏi danh sách chọn chèn trích dẫn mới.
  const normalizedProjectRefs = useMemo(() => {
    const rawRefs = detail?.project_references || [];
    return rawRefs.map((ref) =>
      normalizeDocumentRecord({
        ...(ref.document || ref),
        in_system: true,
        reference_id: ref.reference_id,
        restricted_mask: Boolean(ref.restricted_mask ?? ref.document?.restricted_mask),
      }),
    );
  }, [detail?.project_references]);

  const selectableProjectRefs = useMemo(
    () => normalizedProjectRefs.filter((p) => !p.restrictedMask),
    [normalizedProjectRefs],
  );

  const presenceRoster = useMemo(() => {
    const members = Array.isArray(detail?.project_members)
      ? detail.project_members
      : [];
    const seen = new Set(members.map((m) => String(m?.user_id ?? m?.id)));
    const extraPeers = (presencePeers || []).filter(
      (p) => !seen.has(String(p.user_id)),
    );
    return [...members, ...extraPeers];
  }, [detail?.project_members, presencePeers]);

  const presenceColorMap = useMemo(
    () => buildMemberColorMap(presenceRoster),
    [presenceRoster],
  );
  const presenceDisplayNameMap = useMemo(
    () => buildMemberDisplayNameMap(presenceRoster),
    [presenceRoster],
  );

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
      baseRevisionRef.current = String(ver.revision_token || "");
      setConflictModalOpen(false);
      setConflictMessage("");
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
    clearIntegrityPolling();
    setIntegrityRunning(false);
    setIntegrityChecks([]);
    setSelectedIntegrityCheckId(null);
    setIntegrityError("");
    setActiveIntegrityExcerpt("");
    setPrintPreview(false);
    setActiveVersionId(0);
    appliedEditorKeyRef.current = "";
    setDetail(location.state?.initialDetail || null);
    fetchPaperWorkspace();
    return () => clearIntegrityPolling();
  }, [projectId, paperId, clearIntegrityPolling]);

  useEffect(() => {
    if (activeVersionId > 0) {
      loadIntegrityChecks(activeVersionId);
    }
  }, [activeVersionId, loadIntegrityChecks]);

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
      versionId: activeVersionId > 0 ? Number(activeVersionId) : null,
    });
    setAiSuggestions([
      "Đánh giá bản thảo hiện tại đã đạt chuẩn bài báo khoa học chưa",
      "Gợi ý viết lại đoạn mở đầu sao cho mạch lạc và học thuật hơn",
      "Gợi ý bài báo trong dự án phù hợp nhất để chèn thêm trích dẫn",
    ]);
  }, [
    paperTitle,
    detail?.project_code,
    detail?.project_name,
    projectId,
    paperId,
    activeVersionId,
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
      if (docStructure.pendingAiCount > 0) {
        if (!isAutoSave || showFeedback) {
          document.querySelector(".editor-ai-sug-box")?.scrollIntoView({ behavior: "smooth", block: "center" });
          showToast(
            `Còn ${docStructure.pendingAiCount} đoạn gợi ý AI đang bôi vàng — hãy bấm ✓ hoặc ✕ trước khi lưu.`,
            "info",
          );
        }
        return false;
      }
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
              base_revision: baseRevisionRef.current,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        // Khóa lạc quan phát hiện xung đột 409 (có đồng tác giả vừa lưu trước đó) -> mở modal chọn hướng xử lý
        if (res.status === 409) {
          if (autoSaveTimerRef.current) {
            clearTimeout(autoSaveTimerRef.current);
            autoSaveTimerRef.current = null;
          }
          const conflictText =
            data.message ||
            "Phiên bản này vừa được thành viên khác cập nhật. Vui lòng chọn Lưu tách mốc mới hoặc Tải lại bản mới nhất.";
          setSaveErrorMsg(conflictText);
          setSaveState("error");
          setConflictMessage(conflictText);
          setConflictModalOpen(true);
          return false;
        }
        if (!res.ok) {
          throw new Error(data.message || "Không thể lưu nội dung bản thảo.");
        }
        if (data?.revision_token) {
          baseRevisionRef.current = String(data.revision_token);
        }
        setConflictModalOpen(false);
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
    [canEdit, activeVersionId, editor, docStructure.pendingAiCount, buildContentPayload, projectId, paperId, showToast],
  );

  persistVersionContentRef.current = persistVersionContent;

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Kiểm tra tương đồng nội bộ đúng với nội dung trên trình soạn thảo
  // - Cách hoạt động : Chặn khi còn đề xuất AI bôi vàng (Rule 10), lưu phần dirty nếu
  //                    đang được phép sửa, khởi chạy job bất đồng bộ & polling trạng thái
  // - Lưu ý          : Giữ nguyên lịch sử kiểm tra cũ và không gửi bài ra Internet
  // --------------------------------------------------------------------------
  const handleIntegrityCheck = useCallback(
    async ({ force = false, scopeOverride } = {}) => {
      if (!activeVersionId || integrityRunning) return;
      if (docStructure.pendingAiCount > 0) {
        document.querySelector(".editor-ai-sug-box")?.scrollIntoView({ behavior: "smooth", block: "center" });
        showToast(
          `Còn ${docStructure.pendingAiCount} đoạn gợi ý AI đang bôi vàng — hãy bấm ✓ hoặc ✕ trước khi kiểm tra tương đồng.`,
          "info",
        );
        return;
      }

      clearIntegrityPolling();
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      setIntegrityRunning(true);
      setIntegrityError("");
      setActiveIntegrityExcerpt("");
      setIntegrityShowAllSources(false);

      try {
        if (canEdit && saveState === "dirty") {
          const saved = await persistVersionContent({
            isAutoSave: false,
            customSummary: "Lưu trước khi kiểm tra tương đồng",
          });
          if (!saved) {
            throw new Error("Không thể lưu nội dung trước khi kiểm tra tương đồng.");
          }
        }
        const targetScope = scopeOverride || integrityScope;
        const result = await startIntegrityCheck(projectId, paperId, {
          versionId: activeVersionId,
          scope: targetScope,
          force,
        });
        upsertIntegrityCheck(result);
        setRightPanelOpen(true);
        setRightTab("integrity");

        if (result.status === "COMPLETED") {
          setIntegrityRunning(false);
          setIntegrityHighlightEnabled(true);
          showToast(
            force
              ? "Đã hoàn tất kiểm tra tương đồng nội bộ."
              : `Báo cáo tương đồng sẵn sàng (${Number(result.result?.overall_score ?? result.score ?? 0).toFixed(2)}%).`,
            "success",
          );
        } else if (result.status === "FAILED") {
          setIntegrityRunning(false);
          const errMsg = result.error_text || "Kiểm tra tương đồng thất bại.";
          setIntegrityError(errMsg);
          showToast(errMsg, "error");
        } else {
          pollIntegrityCheckUntilDone(projectId, paperId, activeVersionId, result.id, 0);
        }
      } catch (err) {
        setIntegrityRunning(false);
        const message = err instanceof Error ? err.message : "Kiểm tra tương đồng thất bại.";
        setIntegrityError(message);
        showToast(message, "error");
      }
    },
    [
      activeVersionId,
      canEdit,
      clearIntegrityPolling,
      docStructure.pendingAiCount,
      integrityRunning,
      integrityScope,
      paperId,
      persistVersionContent,
      pollIntegrityCheckUntilDone,
      projectId,
      saveState,
      showToast,
      startIntegrityCheck,
      upsertIntegrityCheck,
    ],
  );

  const activeIntegrityCheck = useMemo(() => {
    if (!integrityChecks.length) return null;
    return integrityChecks.find((c) => c.id === selectedIntegrityCheckId) || integrityChecks[0];
  }, [integrityChecks, selectedIntegrityCheckId]);

  const activeIntegritySources = useMemo(() => {
    const rawSources = activeIntegrityCheck?.result?.sources || [];
    if (integritySourceFilter === "ALL") return rawSources;
    if (integritySourceFilter === "UNCITED") {
      return rawSources.filter((src) => src.type !== "PAPER" && !src.is_cited);
    }
    if (integritySourceFilter === "PAPER") {
      return rawSources.filter((src) => src.type === "PAPER");
    }
    return rawSources.filter((src) => src.type !== "PAPER");
  }, [activeIntegrityCheck, integritySourceFilter]);

  const visibleIntegritySources = useMemo(() => {
    if (integrityShowAllSources) return activeIntegritySources;
    return activeIntegritySources.slice(0, 8);
  }, [activeIntegritySources, integrityShowAllSources]);

  const activeIntegritySnippets = useMemo(() => {
    const snippets = [];
    visibleIntegritySources.forEach((src) => {
      if (Array.isArray(src.matches) && src.matches.length > 0) {
        src.matches.forEach((m) => {
          if (m?.draft_excerpt) snippets.push(m.draft_excerpt);
        });
      } else if (Array.isArray(src.excerpts)) {
        src.excerpts.forEach((ex) => {
          if (ex) snippets.push(ex);
        });
      }
    });
    return snippets;
  }, [visibleIntegritySources]);

  // Đồng bộ lớp tô sáng ProseMirror Decoration (tạm thời, không biến đổi JSON lưu trữ hay PDF)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const shouldShow =
      rightPanelOpen &&
      rightTab === "integrity" &&
      !printPreview &&
      integrityHighlightEnabled &&
      activeIntegrityCheck?.status === "COMPLETED";

    if (!shouldShow) {
      applyIntegrityHighlights(editor, [], "");
      return;
    }

    applyIntegrityHighlights(editor, activeIntegritySnippets, activeIntegrityExcerpt);
  }, [
    editor,
    rightPanelOpen,
    rightTab,
    printPreview,
    integrityHighlightEnabled,
    activeIntegrityCheck,
    activeIntegritySnippets,
    activeIntegrityExcerpt,
  ]);

  // Cuộn tới và tô sáng đoạn văn bản tương đồng ngay trong trang soạn thảo hoặc mục Tóm tắt
  const handleLocateIntegrityMatch = useCallback(
    (draftExcerpt) => {
      if (!draftExcerpt) return;
      setIntegrityHighlightEnabled(true);
      setActiveIntegrityExcerpt(draftExcerpt);

      if (editor && !editor.isDestroyed) {
        const foundPos = findIntegrityMatchPosition(editor.state.doc, draftExcerpt);
        if (foundPos !== null) {
          const nextSnippets = activeIntegritySnippets.includes(draftExcerpt)
            ? activeIntegritySnippets
            : [draftExcerpt, ...activeIntegritySnippets];
          applyIntegrityHighlights(editor, nextSnippets, draftExcerpt);
          requestAnimationFrame(() => {
            const focusedEl = document.querySelector(".editor-paper-sheet .editor-integrity-match-hl.is-focused");
            if (focusedEl) {
              focusedEl.scrollIntoView({ behavior: "smooth", block: "center" });
              return;
            }
            const domAt = editor.view.domAtPos(foundPos);
            const targetEl = domAt?.node instanceof HTMLElement ? domAt.node : domAt?.node?.parentElement;
            targetEl?.scrollIntoView({ behavior: "smooth", block: "center" });
          });
          return;
        }
      }

      const normAbs = normalizeIntegrityNeedle(headerMeta.abstract);
      const normEx = normalizeIntegrityNeedle(draftExcerpt);
      if (normAbs && normEx && normAbs.includes(normEx)) {
        abstractTextareaRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        abstractTextareaRef.current?.focus();
        showToast("Đoạn tương đồng nằm trong mục Tóm tắt (Abstract).", "info");
        return;
      }

      showToast("Đoạn văn này vừa thay đổi so với báo cáo. Hãy bấm Kiểm tra lại để cập nhật vị trí.", "info");
    },
    [activeIntegritySnippets, editor, headerMeta.abstract, showToast],
  );

  // Tự động lưu nháp sau 1.5 giây kể từ lần gõ cuối cùng (tạm dừng khi còn khối AI chờ duyệt ✓/✕ hoặc đang có xung đột phiên bản)
  useEffect(() => {
    if (dirtySeq === 0 || !canEdit || !activeVersionId) return undefined;
    if (docStructure.pendingAiCount > 0 || conflictModalOpen) return undefined;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);

    // Trì hoãn 1.5s sau khi ngừng gõ mới tự động gọi API lưu nháp lên server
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
  }, [dirtySeq, canEdit, activeVersionId, docStructure.pendingAiCount, conflictModalOpen]);

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Heartbeat nhận diện đồng tác giả đang cùng mở bản thảo (12 giây/lần)
  // - Cách hoạt động : Chỉ gửi khi tab đang hiển thị; cập nhật Floating Avatar Dock,
  //                    đồng thời gửi tín hiệu action="leave" với keepalive khi rời trang
  // - Lưu ý          : Hoạt động trên RAM server (TTL 35s), tự dọn tức thì khi unmount
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!projectId || !paperId) return undefined;
    let cancelled = false;

    const sendLeave = () => {
      try {
        fetch(
          `${API_BASE}/api/projects/${projectId}/papers/${paperId}/presence`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            keepalive: true,
            body: JSON.stringify({
              version_id: activeVersionIdRef.current,
              action: "leave",
            }),
          },
        ).catch(() => {});
      } catch {
        // Bỏ qua lỗi mạng khi trình duyệt đang đóng tab
      }
    };

    const pingPresence = async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      try {
        const res = await fetch(
          `${API_BASE}/api/projects/${projectId}/papers/${paperId}/presence`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              version_id: activeVersionIdRef.current,
            }),
          },
        );
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => ({}));
        if (!cancelled && Array.isArray(data?.peers)) {
          setPresencePeers(data.peers);
        }
      } catch {
        // Không làm phiền người dùng nếu mất mạng tạm thời
      }
    };

    pingPresence();
    const intervalId = setInterval(pingPresence, 12000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        pingPresence();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", sendLeave);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", sendLeave);
      sendLeave();
    };
  }, [projectId, paperId]);

  useEffect(() => {
    if (!projectId || !paperId || !activeVersionId) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") {
      return;
    }
    fetch(
      `${API_BASE}/api/projects/${projectId}/papers/${paperId}/presence`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ version_id: Number(activeVersionId) || 0 }),
      },
    )
      .then((res) => (res.ok ? res.json().catch(() => ({})) : null))
      .then((data) => {
        if (Array.isArray(data?.peers)) {
          setPresencePeers(data.peers);
        }
      })
      .catch(() => {});
  }, [projectId, paperId, activeVersionId]);

  const handleResolveConflictSaveAsNewVersion = async () => {
    if (resolvingConflict || !activeVersionId) return;
    const contentObj = latestPayloadRef.current || buildContentPayload();
    if (!contentObj) return;
    setResolvingConflict(true);
    try {
      const res = await fetch(
        `${API_BASE}/api/projects/${projectId}/papers/${paperId}/versions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            source_version_id: activeVersionId,
            content: contentObj,
            change_summary: `Tách từ v${activeVersionNumber} do chỉnh sửa đồng thời với đồng tác giả`,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Không thể tách mốc phiên bản mới.");
      }
      setDetail(data);
      appliedEditorKeyRef.current = "";
      applyDetailToEditor(data);
      setConflictModalOpen(false);
      showToast(
        `Đã lưu toàn bộ nội dung của bạn thành phiên bản mới v${data?.active_version?.version_number || ""}!`,
        "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi khi tách phiên bản mới.", "error");
    } finally {
      setResolvingConflict(false);
    }
  };

  const handleResolveConflictReloadLatest = async () => {
    setConflictModalOpen(false);
    appliedEditorKeyRef.current = "";
    await fetchPaperWorkspace(0);
    showToast("Đã tải lại nội dung mới nhất từ máy chủ.", "info");
  };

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

  // Chuyển về Dự án (dừng auto-save chờ, lưu nhanh nếu không còn đề xuất AI chưa duyệt rồi điều hướng)
  const handleBackToProject = async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    try {
      if (canEdit && docStructure.pendingAiCount === 0) {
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

  // Chuyển đổi thủ công bố cục 1 cột hoặc 2 cột trên trang soạn thảo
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
    if (docStructure.pendingAiCount > 0) {
      document.querySelector(".editor-ai-sug-box")?.scrollIntoView({ behavior: "smooth", block: "center" });
      showToast("Vui lòng duyệt hết các đoạn gợi ý AI (✓ hoặc ✕) trước khi đóng gói mốc phiên bản.", "info");
      return;
    }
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
      let parsedProtocol = "";
      try {
        parsedProtocol = new URL(clean).protocol;
      } catch {
        parsedProtocol = "";
      }
      if (parsedProtocol !== "http:" && parsedProtocol !== "https:") {
        showToast("Liên kết phải bắt đầu bằng http:// hoặc https:// hợp lệ", "warning");
        return;
      }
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

  // --------------------------------------------------------------------------
  // [CƠ CHẾ]: Duyệt Chấp nhận (✓) / Từ chối (✕) từng đoạn đề xuất AI bôi vàng (Git Merge)
  // - Cách hoạt động :
  //   + Accept (✓): chuyển suggestedText (kèm marker [[REF:docID]]) thành các node TipTap mới
  //                 có giữ CitationNode thực sự thông qua buildInlineNodesFromSuggestion().
  //   + Reject (✕): đọc originalNodesJSON (AST gốc lưu bên trong attr) để khôi phục nguyên
  //                 vẹn cả định dạng bold/italic và trích dẫn cũ như chưa từng sửa.
  // - Lưu ý          : Khi còn node aiSuggestion chưa duyệt, Auto-save/Export bị tạm khóa (Rule 10)
  // --------------------------------------------------------------------------
  const applySingleSuggestionDecisionInTr = useCallback(
    (tr, schema, pos, action) => {
      const currentDoc = tr.doc;
      const node = currentDoc.nodeAt(pos);
      if (!node || node.type?.name !== "aiSuggestion") return false;

      const $pos = currentDoc.resolve(pos);
      const hasParentDepth = $pos.depth >= 1;
      const parentPos = hasParentDepth ? $pos.before($pos.depth) : 0;
      const parentNode = hasParentDepth ? currentDoc.nodeAt(parentPos) : null;
      const isIsolatedWrapper =
        Boolean(parentNode) &&
        parentNode.type?.name === "paragraph" &&
        parentNode.childCount === 1;
      const isFullBlockMode = Boolean(node.attrs?.replacedFullBlocks);

      if (action === "accept") {
        const rawSugg = String(node.attrs?.suggestedText || "").trim();
        if (isFullBlockMode && isIsolatedWrapper && /\n{2,}/.test(rawSugg) && schema.nodes.paragraph) {
          const blocks = rawSugg
            .split(/\n+/)
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) =>
              schema.nodes.paragraph.create(
                parentNode.attrs || null,
                buildInlineNodesFromSuggestion(schema, line, refDocMap),
              ),
            );
          if (blocks.length > 0) {
            tr.replaceWith(parentPos, parentPos + parentNode.nodeSize, blocks);
            return true;
          }
        }
        const inlineText = rawSugg.replace(/\n+/g, " ").trim();
        const inlineNodes = buildInlineNodesFromSuggestion(schema, inlineText, refDocMap);
        tr.replaceWith(pos, pos + node.nodeSize, inlineNodes);
        return true;
      }

      // Reject (✕): khôi phục nguyên văn bản gốc (kèm marks & CitationNode) từ originalNodesJSON
      let parsedOrig = null;
      try {
        parsedOrig = JSON.parse(node.attrs?.originalNodesJSON || "[]");
      } catch {
        parsedOrig = null;
      }

      if (
        isFullBlockMode &&
        isIsolatedWrapper &&
        Array.isArray(parsedOrig) &&
        parsedOrig.length > 0 &&
        parsedOrig[0]?.type === "paragraph"
      ) {
        try {
          const restoredBlocks = parsedOrig.map((item) => schema.nodeFromJSON(item));
          if (restoredBlocks.length > 0) {
            tr.replaceWith(parentPos, parentPos + parentNode.nodeSize, restoredBlocks);
            return true;
          }
        } catch {
          // Dự phòng dùng chuỗi plain nếu nodeFromJSON lỗi schema
        }
      }

      if (Array.isArray(parsedOrig) && parsedOrig.length > 0) {
        try {
          const restoredInlines = parsedOrig.map((item) => schema.nodeFromJSON(item));
          if (restoredInlines.length > 0) {
            tr.replaceWith(pos, pos + node.nodeSize, restoredInlines);
            return true;
          }
        } catch {
          // Dự phòng dùng originalText
        }
      }

      const fallbackText = String(node.attrs?.originalText || "").trim() || " ";
      tr.replaceWith(pos, pos + node.nodeSize, schema.text(fallbackText));
      return true;
    },
    [refDocMap],
  );

  const resolveSingleSuggestionPos = useCallback(
    (pos, targetNode) => {
      if (!editor) return null;
      if (typeof pos === "number" && pos >= 0) return pos;
      const targetId = targetNode?.attrs?.suggestionId;
      let foundPos = null;
      editor.state.doc.descendants((n, p) => {
        if (n.type?.name === "aiSuggestion" && (!targetId || n.attrs?.suggestionId === targetId)) {
          foundPos = p;
          return false;
        }
        return true;
      });
      return foundPos;
    },
    [editor],
  );

  const handleAcceptAiSuggestion = useCallback(
    (pos, targetNode) => {
      if (!editor || !canEdit) return;
      const targetPos = resolveSingleSuggestionPos(pos, targetNode);
      if (targetPos === null) return;
      const tr = editor.state.tr;
      if (applySingleSuggestionDecisionInTr(tr, editor.state.schema, targetPos, "accept")) {
        editor.view.dispatch(tr);
        showToast("Đã cập nhật đoạn đề xuất AI vào bản thảo!", "success");
      }
    },
    [editor, canEdit, resolveSingleSuggestionPos, applySingleSuggestionDecisionInTr, showToast],
  );

  const handleRejectAiSuggestion = useCallback(
    (pos, targetNode) => {
      if (!editor || !canEdit) return;
      const targetPos = resolveSingleSuggestionPos(pos, targetNode);
      if (targetPos === null) return;
      const tr = editor.state.tr;
      if (applySingleSuggestionDecisionInTr(tr, editor.state.schema, targetPos, "reject")) {
        editor.view.dispatch(tr);
        showToast("Đã khôi phục nguyên văn đoạn bản thảo gốc.", "info");
      }
    },
    [editor, canEdit, resolveSingleSuggestionPos, applySingleSuggestionDecisionInTr, showToast],
  );

  const resolveAllAiSuggestions = useCallback(
    (action) => {
      if (!editor || !canEdit) return;
      const positions = [];
      editor.state.doc.descendants((n, p) => {
        if (n.type?.name === "aiSuggestion") {
          positions.push(p);
          return false;
        }
        return true;
      });
      if (positions.length === 0) return;

      // Duyệt từ dưới lên trên để tránh lệch vị trí node phía trước
      positions.sort((a, b) => b - a);
      const tr = editor.state.tr;
      let resolved = 0;
      for (const p of positions) {
        if (applySingleSuggestionDecisionInTr(tr, editor.state.schema, p, action)) {
          resolved += 1;
        }
      }
      if (resolved > 0) {
        editor.view.dispatch(tr);
        showToast(
          action === "accept"
            ? `Đã chấp nhận tất cả ${resolved} đề xuất AI!`
            : `Đã hoàn tác tất cả ${resolved} đoạn về bản gốc.`,
          action === "accept" ? "success" : "info",
        );
      }
    },
    [editor, canEdit, applySingleSuggestionDecisionInTr, showToast],
  );

  // Chèn các đoạn gợi ý từ phản hồi AI vào đúng vị trí tương ứng dưới dạng bôi vàng Git Merge
  const applySuggestionsToEditor = useCallback(
    (suggestions, selectionBounds = null) => {
      if (!editor || !canEdit || printPreview) {
        if (!canEdit && Array.isArray(suggestions) && suggestions.length > 0) {
          showToast("Bản thảo đang ở chế độ Chỉ xem — gợi ý vẫn hiển thị trong khung chat AI.", "info");
        }
        return { appliedCount: 0 };
      }
      if (!Array.isArray(suggestions) || suggestions.length === 0) {
        return { appliedCount: 0 };
      }

      const doc = editor.state.doc;
      const schema = editor.state.schema;
      const aiSugType = schema.nodes.aiSuggestion;
      if (!aiSugType) return { appliedCount: 0 };

      const planned = [];
      for (const sug of suggestions) {
        if (!sug?.original_text || !sug?.suggested_text) continue;
        let matched = findParagraphMatchRange(doc, sug.original_text, selectionBounds);

        // Nếu chỉ có 1 đề xuất và người dùng bôi đen rõ phạm vi -> bám theo chính vùng bôi đen
        if (!matched && suggestions.length === 1 && selectionBounds && selectionBounds.to > selectionBounds.from) {
          const sFrom = Math.max(0, Math.min(selectionBounds.from, doc.content.size));
          const sTo = Math.max(sFrom, Math.min(selectionBounds.to, doc.content.size));
          if (sTo > sFrom) {
            const $f = doc.resolve(sFrom);
            const $t = doc.resolve(sTo);
            if ($f.sameParent($t) && $f.parent.type?.name === "paragraph") {
              let hasPending = false;
              $f.parent.forEach((ch) => {
                if (ch.type?.name === "aiSuggestion") hasPending = true;
              });
              if (!hasPending) {
                const paraPos = $f.before($f.depth);
                const paraEnd = paraPos + $f.parent.nodeSize;
                matched = {
                  from: sFrom,
                  to: sTo,
                  paraPos,
                  paraEnd,
                  coversWholePara: sFrom <= paraPos + 1 && sTo >= paraEnd - 1,
                };
              }
            } else if ($f.depth >= 1 && $t.depth >= 1) {
              const startBlock = $f.before(1);
              const endBlock = $t.after(1);
              let safeMulti = endBlock > startBlock;
              doc.nodesBetween(startBlock, endBlock, (n) => {
                if (["table", "heading", "image", "aiSuggestion"].includes(n.type?.name)) {
                  safeMulti = false;
                }
              });
              if (safeMulti) {
                matched = {
                  from: startBlock,
                  to: endBlock,
                  paraPos: startBlock,
                  paraEnd: endBlock,
                  coversWholePara: true,
                  isMultiBlockSpan: true,
                };
              }
            }
          }
        }

        if (!matched) continue;
        const overlaps = planned.some(
          (item) => !(matched.to <= item.from || matched.from >= item.to),
        );
        if (!overlaps) {
          planned.push({ ...matched, sug });
        }
      }

      if (planned.length === 0) {
        showToast(
          "Không tìm thấy đoạn khớp nguyên văn trên bản thảo — bạn vẫn xem được nội dung gợi ý trong khung chat.",
          "info",
        );
        return { appliedCount: 0 };
      }

      // Chèn từ dưới lên trên để các offset phía trên giữ nguyên chính xác
      planned.sort((a, b) => b.from - a.from);
      const tr = editor.state.tr;
      for (const item of planned) {
        const replaceFullBlocks = Boolean(item.isMultiBlockSpan || item.coversWholePara);
        const sliceFrom = item.isMultiBlockSpan
          ? item.from
          : replaceFullBlocks
            ? item.paraPos
            : item.from;
        const sliceTo = item.isMultiBlockSpan
          ? item.to
          : replaceFullBlocks
            ? item.paraEnd
            : item.to;

        let origNodesArr = [];
        let origParaAttrs = null;
        if (item.isMultiBlockSpan) {
          origNodesArr = doc.slice(sliceFrom, sliceTo).content.toJSON() || [];
        } else if (replaceFullBlocks) {
          const pNode = doc.nodeAt(item.paraPos);
          if (pNode) {
            origNodesArr = [pNode.toJSON()];
            origParaAttrs = pNode.attrs || null;
          }
        } else {
          origNodesArr = doc.slice(sliceFrom, sliceTo).content.toJSON() || [];
        }

        const aiNode = aiSugType.create({
          suggestionId: String(item.sug.id || `sug-${Date.now()}`),
          originalText: String(item.sug.original_text || ""),
          suggestedText: String(item.sug.suggested_text || ""),
          reason: String(item.sug.reason || ""),
          originalNodesJSON: JSON.stringify(origNodesArr),
          replacedFullBlocks: replaceFullBlocks,
        });

        if (replaceFullBlocks && schema.nodes.paragraph) {
          const wrapperPara = schema.nodes.paragraph.create(origParaAttrs, [aiNode]);
          tr.replaceWith(sliceFrom, sliceTo, wrapperPara);
        } else {
          tr.replaceWith(sliceFrom, sliceTo, aiNode);
        }
      }

      editor.view.dispatch(tr);
      setTimeout(() => {
        document.querySelector(".editor-ai-sug-box")?.scrollIntoView({ behavior: "auto", block: "nearest" });
      }, 60);

      showToast(
        `AI đã bôi vàng ${planned.length} đoạn đề xuất trên bài viết — bấm ✓ để nhận hoặc ✕ để hoàn tác.`,
        "info",
      );
      return { appliedCount: planned.length };
    },
    [editor, canEdit, printPreview, showToast],
  );

  // Đăng ký cầu nối Editor <-> Khung chat AI để hỗ trợ gợi ý sửa bài kiểu Git Merge
  useEffect(() => {
    registerEditorAiBridge({
      paperId: String(paperId || ""),
      getContextSnapshot: ({ selectionOverride = null } = {}) => {
        if (!editor) return null;
        const doc = editor.state.doc;
        let selFrom = editor.state.selection.from;
        let selTo = editor.state.selection.to;
        let selectedText = "";
        if (selectionOverride && selectionOverride.to > selectionOverride.from) {
          selFrom = selectionOverride.from;
          selTo = selectionOverride.to;
          selectedText =
            selectionOverride.text || extractTextWithCitationMarkers(doc, selFrom, selTo);
        } else if (selTo > selFrom) {
          selectedText = extractTextWithCitationMarkers(doc, selFrom, selTo);
        }
        const draftBody = extractTextWithCitationMarkers(doc, 0, doc.content.size).slice(0, 12000);
        return {
          paperId: String(paperId || ""),
          selectedText,
          selectionBounds: selTo > selFrom ? { from: selFrom, to: selTo } : null,
          draftBody,
        };
      },
      applySuggestions: applySuggestionsToEditor,
    });
    return () => clearEditorAiBridge();
  }, [paperId, editor, registerEditorAiBridge, clearEditorAiBridge, applySuggestionsToEditor]);

  // Gửi đoạn văn đang chọn hoặc toàn bản thảo sang Trợ lý AI để gợi ý sửa trực tiếp kiểu Git Merge
  const handleAiRewriteSelection = () => {
    if (!editor) return;
    if (!canEdit) {
      showToast("Bản thảo đang ở chế độ Chỉ xem nên không thể áp dụng sửa bài trực tiếp.", "info");
      return;
    }
    const { from, to } = editor.state.selection;
    const snippet = to > from ? extractTextWithCitationMarkers(editor.state.doc, from, to) : "";
    const promptMsg = snippet
      ? `Hãy gợi ý viết lại đoạn văn bản đang chọn của bản thảo "${paperTitle}" theo văn phong khoa học mạch lạc hơn:\n\n"${snippet}"`
      : `Hãy rà soát bản thảo "${paperTitle}" và gợi ý chỉnh sửa 1–3 câu/đoạn còn lủng củng hoặc thiếu mạch lạc để bôi vàng trực tiếp trên bài.`;

    setAiOpen(true);
    sendAiMessage(promptMsg, {
      mode: "MANUSCRIPT_SUGGEST",
      projectId: Number(projectId),
      paperId: Number(paperId),
      versionId: activeVersionId > 0 ? Number(activeVersionId) : undefined,
      selectionOverride: to > from ? { from, to, text: snippet } : null,
    });
  };

  // Hỏi Trợ lý AI gợi ý các tài liệu trong dự án phù hợp để trích dẫn thêm
  const handleAiSuggestCitation = () => {
    setAiOpen(true);
    sendAiMessage(
      `Dựa trên ${normalizedProjectRefs.length} tài liệu đã lưu trong dự án, hãy gợi ý những tài liệu phù hợp nhất để chèn trích dẫn vào bản thảo "${paperTitle}".`,
      {
        mode: "PROJECT_RAG",
        projectId: Number(projectId),
        paperId: Number(paperId),
        versionId: activeVersionId > 0 ? Number(activeVersionId) : undefined,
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
        versionId: activeVersionId > 0 ? Number(activeVersionId) : undefined,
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
    if (docStructure.pendingAiCount > 0) {
      document.querySelector(".editor-ai-sug-box")?.scrollIntoView({ behavior: "smooth", block: "center" });
      showToast("Còn đoạn đề xuất AI đang bôi vàng — hãy bấm ✓ hoặc ✕ trước khi xuất PDF.", "info");
      return;
    }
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

  // Mở modal xem trước mã nguồn LaTeX (main.tex & references.bib)
  const handleOpenLatexModal = async () => {
    if (docStructure.pendingAiCount > 0) {
      document.querySelector(".editor-ai-sug-box")?.scrollIntoView({ behavior: "smooth", block: "center" });
      showToast("Còn đoạn đề xuất AI đang bôi vàng — hãy bấm ✓ hoặc ✕ trước khi xuất LaTeX.", "info");
      return;
    }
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

  // Tải về gói dự án LaTeX dạng file .zip (Overleaf-ready)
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
    return selectableProjectRefs.filter((p) => {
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
  }, [selectableProjectRefs, citedSet, referenceFilter, refSearchTerm]);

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

          {/* Dropdown cập nhật trạng thái bản thảo */}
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

          {/* Nút lưu thủ công nội dung bản thảo hiện tại */}
          {canEdit && !printPreview ? (
            <button
              type="button"
              onClick={() =>
                persistVersionContent({ isAutoSave: false, showFeedback: true })
              }
              disabled={saveState === "saving"}
              className={`editor-save-indicator is-clickable state-${saveState}`}
              title={
                saveErrorMsg ||
                "Tự động lưu sau 1,5 giây • Bấm hoặc nhấn Ctrl+S để lưu ngay"
              }
            >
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
                      ? "Thử lưu lại"
                      : lastSavedTime
                        ? `Đã lưu (${lastSavedTime})`
                        : "Đã lưu"}
              </span>
              <kbd className="editor-save-kbd">Ctrl+S</kbd>
            </button>
          ) : (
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
          )}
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

          {/* Điều kiện &&: nút Lưu mốc phiên bản mới (chỉ hiện khi được sửa & không ở chế độ Xem bản in), bấm mở useState versionModalOpen */}
          {canEdit && !printPreview && (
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
          )}

          <button
            type="button"
            onClick={() => handleIntegrityCheck({ force: false })}
            disabled={integrityRunning || !activeVersionId}
            className="editor-top-action-btn editor-integrity-top-action-btn"
            title="Kiểm tra tương đồng nội bộ với bản thảo & tài liệu dự án (không gửi ra Internet)"
          >
            <span
              className={`material-symbols-outlined ${integrityRunning ? "editor-save-spin" : ""}`}
              style={{ fontSize: "15px" }}
            >
              {integrityRunning ? "progress_activity" : "plagiarism"}
            </span>
            <span>{integrityRunning ? "Đang quét..." : "Tương đồng"}</span>
            {!integrityRunning &&
              activeIntegrityCheck?.status === "COMPLETED" &&
              activeIntegrityCheck?.is_current && (
                <span
                  className={`editor-integrity-top-pill ${
                    Number(activeIntegrityCheck.score || 0) > 30
                      ? "is-high"
                      : Number(activeIntegrityCheck.score || 0) > 10
                        ? "is-warn"
                        : "is-low"
                  }`}
                >
                  {Number(activeIntegrityCheck.score || 0).toFixed(0)}%
                </span>
              )}
          </button>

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
          {/* Toán tử 3 ngôi ? : dựa theo useState outlineOpen để mở rộng hoặc thu gọn cột Mục lục bên trái */}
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

                {/* Lặp mảng headings từ useState docStructure (tự cập nhật khi gõ TipTap); bấm gọi handleJumpToHeading() cuộn tới mục */}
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
                    {docStructure.orderedDocIds.length}/{selectableProjectRefs.length} bài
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
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleAiRewriteSelection}
                className="editor-ai-chip-btn"
              >
                Gợi ý sửa đoạn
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

          {canEdit && docStructure.pendingAiCount > 0 && !printPreview && (
            <div className="editor-ai-merge-banner" role="status">
              <span className="editor-ai-merge-banner-info">
                <span className="material-symbols-outlined" style={{ fontSize: "17px" }}>
                  difference
                </span>
                <span>
                  Đang có <strong>{docStructure.pendingAiCount}</strong> đoạn đề xuất chỉnh sửa từ AI (được bôi vàng) — Auto-save tạm dừng cho tới khi bạn duyệt xong.
                </span>
              </span>
              <div className="editor-ai-merge-banner-actions">
                <button
                  type="button"
                  onClick={() => resolveAllAiSuggestions("accept")}
                  className="editor-ai-merge-banner-btn accept"
                >
                  ✓ Chấp nhận tất cả
                </button>
                <button
                  type="button"
                  onClick={() => resolveAllAiSuggestions("reject")}
                  className="editor-ai-merge-banner-btn reject"
                >
                  ✕ Từ chối tất cả
                </button>
              </div>
            </div>
          )}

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
                  onPaste={(e) => {
                    // Chỉ chuẩn hóa Unicode NFC khi dán để không phá bộ gõ Telex/VNI lúc đang gõ phím
                    const raw = e.clipboardData?.getData("text/plain");
                    if (!raw) return;
                    const normalized = normalizeAcademicUnicode(raw);
                    if (normalized === raw) return;
                    e.preventDefault();
                    const el = e.currentTarget;
                    const start = el.selectionStart ?? el.value.length;
                    const end = el.selectionEnd ?? el.value.length;
                    const nextVal = el.value.slice(0, start) + normalized + el.value.slice(end);
                    setHeaderMeta((prev) => ({ ...prev, abstract: nextVal }));
                    markDirty();
                    requestAnimationFrame(() => {
                      const cursor = start + normalized.length;
                      el.selectionStart = cursor;
                      el.selectionEnd = cursor;
                    });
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
                      onAcceptAiSuggestion: handleAcceptAiSuggestion,
                      onRejectAiSuggestion: handleRejectAiSuggestion,
                    }}
                  >
                    <EditorContent editor={editor} />
                  </CitationRuntimeContext.Provider>
                </div>

                {/* Danh mục Tài liệu tham khảo cuối bài: tự đánh số từ useState docStructure.orderedDocIds & citationStyle ("IEEE" | "APA") */}
                <ManuscriptBibliography
                  orderedDocIds={docStructure.orderedDocIds}
                  refDocMap={refDocMap}
                  citationStyle={citationStyle}
                />
              </div>
            </div>
          </div>

          {/* Floating Avatar Presence Dock: điều kiện && dùng useState presencePeers (polling 12s RAM server) & ẩn khi useState printPreview = true */}
          {presencePeers.length > 0 && !printPreview && (
            <div
              className={`editor-presence-dock ${
                presenceDockCorner === "top-right" ? "corner-top-right" : "corner-bottom-left"
              }`}
              role="region"
              aria-label="Đồng tác giả đang mở bản thảo"
            >
              {/* Điều kiện && từ useState presenceDockExpanded: bấm nút pill ở dưới để bật/tắt popover danh sách đồng tác giả */}
              {presenceDockExpanded && (
                <div className="editor-presence-popover">
                  <div className="editor-presence-popover-head">
                    <div className="editor-presence-popover-title">
                      <span className="editor-presence-dot" />
                      <span>
                        {presencePeers.length} đồng tác giả đang mở
                      </span>
                    </div>
                    <div className="editor-presence-popover-actions">
                      <button
                        type="button"
                        className="editor-presence-icon-btn"
                        onClick={() =>
                          setPresenceDockCorner((prev) =>
                            prev === "bottom-left" ? "top-right" : "bottom-left",
                          )
                        }
                        title={
                          presenceDockCorner === "bottom-left"
                            ? "Chuyển lên góc trên phải"
                            : "Chuyển xuống góc dưới trái"
                        }
                        aria-label="Chuyển góc hiển thị"
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
                          swap_horiz
                        </span>
                      </button>
                      <button
                        type="button"
                        className="editor-presence-icon-btn"
                        onClick={() => setPresenceDockExpanded(false)}
                        title="Thu gọn"
                        aria-label="Thu gọn danh sách đồng tác giả"
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
                          close
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="editor-presence-peer-list">
                    {presencePeers.map((peer) => {
                      const color = getMemberColor(peer.user_id, presenceColorMap);
                      const displayName = getMemberDisplayName(
                        peer,
                        presenceDisplayNameMap,
                        peer.user_name,
                      );
                      const initials = getMemberInitials(displayName);
                      const roleCode =
                        peer.member_role === "PRIMARY_OWNER"
                          ? "CN"
                          : peer.member_role === "OWNER"
                            ? "ĐCN"
                            : "TV";
                      const peerVer = Number(peer.version_number || 0);
                      const sameVersion =
                        peerVer > 0 && peerVer === Number(activeVersionNumber || 0);

                      return (
                        <div key={peer.user_id} className="editor-presence-peer-item">
                          <span
                            className="editor-presence-avatar-lg"
                            style={{
                              backgroundColor: color.avatarBg,
                              color: color.avatarText,
                            }}
                          >
                            {initials}
                          </span>
                          <div className="editor-presence-peer-info">
                            <div className="editor-presence-peer-name-row">
                              <span className="editor-presence-peer-name" title={displayName}>
                                {displayName}
                              </span>
                              <span
                                className="editor-presence-role-badge"
                                style={{
                                  backgroundColor: color.bg,
                                  color: color.text,
                                  borderColor: color.border,
                                }}
                              >
                                {roleCode}
                              </span>
                            </div>
                            <div className="editor-presence-peer-meta">
                              <span className={`editor-presence-ver-tag ${sameVersion ? "same" : "diff"}`}>
                                {peerVer > 0
                                  ? sameVersion
                                    ? `Cùng xem v${peerVer}`
                                    : `Đang mở v${peerVer}`
                                  : "Đang mở bản thảo"}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="editor-presence-safety-note">
                    <span className="material-symbols-outlined" style={{ fontSize: "14px", color: "#5138d6", flexShrink: 0 }}>
                      verified_user
                    </span>
                    <span>
                      Khóa lạc quan (409) đang bật: nếu cùng sửa v{activeVersionNumber || 1}, hệ thống sẽ nhắc tách mốc mới, không ghi đè mất chữ.
                    </span>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setPresenceDockExpanded((prev) => !prev)}
                className="editor-presence-dock-pill"
                aria-expanded={presenceDockExpanded}
                title="Xem chi tiết đồng tác giả đang cùng mở bản thảo"
              >
                <span className="editor-presence-dot" />
                <div className="editor-presence-avatar-stack">
                  {presencePeers.slice(0, 3).map((peer) => {
                    const color = getMemberColor(peer.user_id, presenceColorMap);
                    const displayName = getMemberDisplayName(
                      peer,
                      presenceDisplayNameMap,
                      peer.user_name,
                    );
                    return (
                      <span
                        key={peer.user_id}
                        className="editor-presence-avatar-sm"
                        style={{
                          backgroundColor: color.avatarBg,
                          color: color.avatarText,
                        }}
                      >
                        {getMemberInitials(displayName)}
                      </span>
                    );
                  })}
                  {presencePeers.length > 3 && (
                    <span className="editor-presence-avatar-more">
                      +{presencePeers.length - 3}
                    </span>
                  )}
                </div>
                <span className="editor-presence-dock-label">
                  {presencePeers.length === 1
                    ? `${getMemberDisplayName(presencePeers[0], presenceDisplayNameMap, presencePeers[0].user_name)} đang xem`
                    : `${presencePeers.length} đồng tác giả`}
                </span>
                <span className="material-symbols-outlined editor-presence-chevron">
                  {presenceDockExpanded ? "expand_more" : "expand_less"}
                </span>
              </button>
            </div>
          )}
        </section>

        {/* COLUMN C: TÀI LIỆU DỰ ÁN & LỊCH SỬ PHIÊN BẢN */}
        <aside
          className={`editor-ref-aside ${rightPanelOpen ? "open" : "collapsed"}`}
          aria-label="Tài liệu tham khảo và Phiên bản"
        >
          {rightPanelOpen ? (
            <div className="editor-ref-open">
              <div className="editor-ref-header">
                {/* 3 tab panel phải: Tài liệu tham khảo / Lịch sử phiên bản / Kiểm tra tương đồng */}
                <div className="editor-right-tabs">
                  <button
                    type="button"
                    onClick={() => setRightTab("references")}
                    className={`editor-right-tab-btn ${rightTab === "references" ? "active" : ""}`}
                  >
                    Tài liệu ({selectableProjectRefs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightTab("versions")}
                    className={`editor-right-tab-btn ${rightTab === "versions" ? "active" : ""}`}
                  >
                    Phiên bản ({(detail.versions || []).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightTab("integrity")}
                    className={`editor-right-tab-btn ${rightTab === "integrity" ? "active" : ""}`}
                  >
                    Tương đồng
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

              {/* Toán tử 3 ngôi ? : chuyển đổi nội dung Panel phải theo useState rightTab ("references" | "versions" | "integrity") */}
              {rightTab === "references" ? (
                <>
                  <div className="editor-ref-filter-wrap">
                    <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => setReferenceFilter("all")}
                        className={`editor-ref-filter-btn ${referenceFilter === "all" ? "active" : ""}`}
                      >
                        Tất cả ({selectableProjectRefs.length})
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
                          {selectableProjectRefs.length === 0
                            ? "Dự án chưa lưu tài liệu tham khảo khả dụng."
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
              ) : rightTab === "versions" ? (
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
              ) : (
                <div className="editor-integrity-panel">
                  <div className="editor-integrity-head">
                    <div>
                      <strong>Kiểm tra tương đồng nội bộ</strong>
                      <p>Đo độ phủ câu chữ với nguồn nội bộ — không phải kết luận đạo văn.</p>
                    </div>
                    {activeIntegrityCheck && (
                      <button
                        type="button"
                        className="editor-integrity-run-btn"
                        onClick={() => handleIntegrityCheck({ force: true })}
                        disabled={integrityRunning || !activeVersionId}
                        title="Quét lại ngay từ đầu (bỏ qua kết quả lưu tạm)"
                      >
                        <span
                          className={`material-symbols-outlined ${integrityRunning ? "editor-save-spin" : ""}`}
                          style={{ fontSize: "15px" }}
                        >
                          {integrityRunning ? "progress_activity" : "refresh"}
                        </span>
                        {integrityRunning ? "Đang quét..." : "Quét lại"}
                      </button>
                    )}
                  </div>

                  {/* Chọn phạm vi dữ liệu nội bộ trước khi chạy */}
                  <div className="editor-integrity-scope-box">
                    <div className="editor-integrity-scope-label">Phạm vi đối chiếu nội bộ:</div>
                    <div className="editor-integrity-scope-pills">
                      <button
                        type="button"
                        className={`editor-integrity-scope-btn ${integrityScope === "PROJECT" ? "active" : ""}`}
                        onClick={() => setIntegrityScope("PROJECT")}
                        disabled={integrityRunning}
                      >
                        Trong dự án
                      </button>
                      <button
                        type="button"
                        className={`editor-integrity-scope-btn ${integrityScope === "PROJECT_AND_SYSTEM" ? "active" : ""}`}
                        onClick={() => setIntegrityScope("PROJECT_AND_SYSTEM")}
                        disabled={integrityRunning}
                        title="Đối chiếu thêm Kho học liệu dùng chung toàn hệ thống (research_document)"
                      >
                        + Kho học liệu hệ thống
                      </button>
                    </div>
                    <p className="editor-integrity-note">
                      Đối chiếu trực tiếp văn bản nguyên gốc nội bộ (Abstract &amp; Toàn văn PDF tài liệu, bản thảo cùng dự án) bằng 5-word shingle theo quyền truy cập; không gửi bài ra Internet, không quét nội dung do AI diễn giải/dịch lại và không phải kết luận đạo văn.
                    </p>
                  </div>

                  {integrityError && (
                    <div className="editor-integrity-error" role="alert">
                      {integrityError}
                    </div>
                  )}

                  {/* Thanh chọn lịch sử các lần kiểm tra của phiên bản hiện tại */}
                  {integrityChecks.length > 1 && (
                    <div className="editor-integrity-history-row">
                      <label htmlFor="integrity-history-select">Lần quét:</label>
                      <select
                        id="integrity-history-select"
                        className="editor-integrity-history-select"
                        value={activeIntegrityCheck?.id || ""}
                        onChange={(e) => {
                          setSelectedIntegrityCheckId(Number(e.target.value));
                          setActiveIntegrityExcerpt("");
                          setIntegrityShowAllSources(false);
                        }}
                      >
                        {integrityChecks.map((item) => (
                          <option key={item.id} value={item.id}>
                            #{item.id} • {item.created_at} •{" "}
                            {item.status === "COMPLETED"
                              ? `${Number(item.result?.overall_score ?? item.score ?? 0).toFixed(1)}%`
                              : item.status}{" "}
                            ({item.scope === "PROJECT_AND_SYSTEM" ? "Dự án+Hệ thống" : "Dự án"})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {integrityLoading && !activeIntegrityCheck ? (
                    <div className="editor-integrity-empty" aria-live="polite">
                      <span className="material-symbols-outlined editor-save-spin">progress_activity</span>
                      <p>Đang tải báo cáo tương đồng...</p>
                    </div>
                  ) : !activeIntegrityCheck ? (
                    <div className="editor-integrity-empty">
                      <span className="material-symbols-outlined">fact_check</span>
                      <p>Chưa có báo cáo cho phiên bản v{activeVersionNumber}.</p>
                      <button
                        type="button"
                        className="editor-integrity-run-btn is-primary"
                        onClick={() => handleIntegrityCheck({ force: false })}
                        disabled={integrityRunning || !activeVersionId}
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
                          fact_check
                        </span>
                        Chạy kiểm tra lần đầu
                      </button>
                    </div>
                  ) : (
                    (() => {
                      const check = activeIntegrityCheck;
                      const res = check.result || {};
                      const overallScore = Number(res.overall_score ?? check.score ?? 0);
                      const maxSourceScore = Number(res.max_source_score ?? overallScore);
                      const tierClass =
                        overallScore > 30 ? "is-high" : overallScore > 10 ? "is-warn" : "is-low";
                      const tierLabel =
                        overallScore > 30
                          ? "Tương đồng cao — cần rà soát"
                          : overallScore > 10
                            ? "Cần rà soát trích dẫn"
                            : "Ít tương đồng";

                      if (check.status === "PENDING" || check.status === "PROCESSING") {
                        return (
                          <div className="editor-integrity-status-card" aria-live="polite">
                            <span className="material-symbols-outlined editor-save-spin">progress_activity</span>
                            <div>
                              <strong>
                                {check.status === "PENDING"
                                  ? "Đang xếp hàng phân tích..."
                                  : "Đang đối chiếu dữ liệu nội bộ..."}
                              </strong>
                              <p>Đang quét bản thảo v{activeVersionNumber} với phạm vi đã chọn.</p>
                            </div>
                          </div>
                        );
                      }

                      if (check.status === "FAILED") {
                        return (
                          <div className="editor-integrity-failed-card" role="alert">
                            <div className="editor-integrity-failed-head">
                              <span className="material-symbols-outlined">error</span>
                              <strong>Kiểm tra thất bại — không thể dùng làm kết luận</strong>
                            </div>
                            <p>{check.error_text || "Đã xảy ra lỗi trong quá trình đối chiếu dữ liệu."}</p>
                            <button
                              type="button"
                              className="editor-integrity-run-btn"
                              onClick={() => handleIntegrityCheck({ force: true })}
                              disabled={integrityRunning}
                            >
                              Thử lại ngay
                            </button>
                          </div>
                        );
                      }

                      const allSources = res.sources || [];
                      const uncitedCount = allSources.filter(
                        (s) => s.type !== "PAPER" && !s.is_cited,
                      ).length;
                      const refSourcesCount = allSources.filter((s) => s.type !== "PAPER").length;
                      const paperSourcesCount = allSources.filter((s) => s.type === "PAPER").length;

                      return (
                        <div className="editor-integrity-report">
                          {(!check.is_current || !check.is_corpus_current) && (
                            <div className="editor-integrity-stale-banner">
                              <div>
                                <strong>Báo cáo cũ:</strong>{" "}
                                {!check.is_current
                                  ? "Nội dung bản thảo đã thay đổi."
                                  : "Kho tài liệu / bản thảo dự án vừa cập nhật."}
                              </div>
                              <button
                                type="button"
                                className="editor-integrity-stale-btn"
                                onClick={() => handleIntegrityCheck({ force: true })}
                                disabled={integrityRunning}
                              >
                                Kiểm tra lại
                              </button>
                            </div>
                          )}

                          {res.warning && (
                            <div className="editor-integrity-warn-box">{res.warning}</div>
                          )}

                          <div className={`editor-integrity-score-card ${tierClass}`}>
                            <div className="editor-integrity-score-row">
                              <div>
                                <span className="editor-integrity-score-label">Độ phủ toàn bài</span>
                                <span className={`editor-integrity-tier-badge ${tierClass}`}>
                                  {tierLabel}
                                </span>
                              </div>
                              <strong className="editor-integrity-score-val">
                                {overallScore.toFixed(2)}%
                              </strong>
                            </div>

                            <div
                              className="editor-integrity-meter"
                              role="progressbar"
                              aria-valuenow={Math.round(overallScore)}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-label="Tỷ lệ độ phủ tương đồng nội bộ"
                            >
                              <span
                                className={`editor-integrity-meter-fill ${tierClass}`}
                                style={{ width: `${Math.min(100, Math.max(0, overallScore))}%` }}
                              />
                            </div>

                            <div className="editor-integrity-stats-grid">
                              <div className="editor-integrity-stat-item">
                                <span>Nguồn cao nhất</span>
                                <strong>{maxSourceScore.toFixed(1)}%</strong>
                              </div>
                              <div className="editor-integrity-stat-item">
                                <span>Từ trùng / Tổng</span>
                                <strong>
                                  {res.matched_words_count || 0}/{res.draft_words_count || check.word_count || 0}
                                </strong>
                              </div>
                              <div className="editor-integrity-stat-item">
                                <span>Nguồn đã quét</span>
                                <strong>
                                  {(res.papers_scanned || 0) + (res.refs_scanned || 0) + (res.system_docs_scanned || 0)}
                                </strong>
                              </div>
                            </div>

                            <p className="editor-integrity-meta">
                              v{activeVersionNumber} •{" "}
                              {check.scope === "PROJECT_AND_SYSTEM" ? "Dự án + Hệ thống" : "Trong dự án"} •{" "}
                              {check.completed_at || check.created_at}
                            </p>
                          </div>

                          {/* Thanh lọc nguồn & bật/tắt tô sáng trực tiếp trên bài */}
                          <div className="editor-integrity-controls-row">
                            <div className="editor-integrity-filter-pills">
                              <button
                                type="button"
                                className={`editor-ref-filter-btn ${integritySourceFilter === "ALL" ? "active" : ""}`}
                                onClick={() => setIntegritySourceFilter("ALL")}
                              >
                                Tất cả ({allSources.length})
                              </button>
                              <button
                                type="button"
                                className={`editor-ref-filter-btn ${integritySourceFilter === "UNCITED" ? "active" : ""}`}
                                onClick={() => setIntegritySourceFilter("UNCITED")}
                              >
                                Chưa trích dẫn ({uncitedCount})
                              </button>
                              <button
                                type="button"
                                className={`editor-ref-filter-btn ${integritySourceFilter === "REFERENCE" ? "active" : ""}`}
                                onClick={() => setIntegritySourceFilter("REFERENCE")}
                              >
                                Tài liệu ({refSourcesCount})
                              </button>
                              <button
                                type="button"
                                className={`editor-ref-filter-btn ${integritySourceFilter === "PAPER" ? "active" : ""}`}
                                onClick={() => setIntegritySourceFilter("PAPER")}
                              >
                                Bản thảo ({paperSourcesCount})
                              </button>
                            </div>
                            {allSources.length > 0 && (
                              <button
                                type="button"
                                className={`editor-integrity-hl-toggle ${integrityHighlightEnabled ? "active" : ""}`}
                                onClick={() => {
                                  setIntegrityHighlightEnabled((prev) => !prev);
                                  setActiveIntegrityExcerpt("");
                                }}
                                title="Bật/tắt tô sáng các câu trùng trực tiếp trong trình soạn thảo"
                              >
                                <span className="material-symbols-outlined" style={{ fontSize: "14px" }}>
                                  ink_highlighter
                                </span>
                                {integrityHighlightEnabled ? "Đang tô sáng" : "Tô sáng"}
                              </button>
                            )}
                          </div>

                          {visibleIntegritySources.length === 0 ? (
                            <div className="editor-integrity-clean-box">
                              <span className="material-symbols-outlined">verified</span>
                              <p>
                                {allSources.length === 0
                                  ? "Không phát hiện đoạn trùng lặp đáng kể trong phạm vi đối chiếu đã chọn."
                                  : "Không có nguồn nào khớp bộ lọc hiện tại."}
                              </p>
                            </div>
                          ) : (
                            <div className="editor-integrity-sources-list">
                              {visibleIntegritySources.map((source) => {
                                const sourceKey = `${source.type}-${source.id}`;
                                const matchList =
                                  Array.isArray(source.matches) && source.matches.length > 0
                                    ? source.matches
                                    : (source.excerpts || []).map((ex) => ({
                                        draft_excerpt: ex,
                                        source_excerpt: "",
                                        matched_words: 0,
                                      }));
                                const sourceTypeLabel =
                                  source.type === "PAPER"
                                    ? "Bản thảo cùng dự án"
                                    : source.type === "SYSTEM_DOC"
                                      ? "Kho học liệu hệ thống"
                                      : "Tài liệu tham khảo dự án";

                                return (
                                  <div key={sourceKey} className="editor-integrity-source">
                                    <div className="editor-integrity-source-head">
                                      <div className="editor-integrity-source-badges">
                                        <span className={`editor-integrity-type-tag is-${String(source.type || "REFERENCE").toLowerCase()}`}>
                                          {sourceTypeLabel}
                                        </span>
                                        {source.type !== "PAPER" && (
                                          <span
                                            className={`editor-integrity-cite-tag ${
                                              source.is_cited ? "is-cited" : "is-uncited"
                                            }`}
                                          >
                                            {source.is_cited ? "Đã trích dẫn" : "Chưa trích dẫn"}
                                          </span>
                                        )}
                                      </div>
                                      <strong className="editor-integrity-source-score">
                                        {Number(source.score || 0).toFixed(1)}%
                                      </strong>
                                    </div>

                                    <h4 className="editor-integrity-source-title">{source.title}</h4>

                                    <div className="editor-integrity-source-sub">
                                      <span>
                                        Khớp ~{source.matched_words || 0} từ
                                        {Number(source.jaccard_score || 0) > 0
                                          ? ` • Jaccard ${Number(source.jaccard_score).toFixed(1)}%`
                                          : ""}
                                      </span>
                                      {source.type !== "PAPER" && (
                                        <a
                                          href={`/papers/${source.id}`}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="editor-integrity-source-link"
                                        >
                                          Mở tài liệu ↗
                                        </a>
                                      )}
                                    </div>

                                    {matchList.length > 0 && (
                                      <div className="editor-integrity-excerpts">
                                        {matchList.map((m, idx) => {
                                          const compareKey = `${sourceKey}-${idx}`;
                                          const isFocused = activeIntegrityExcerpt === m.draft_excerpt;
                                          const showSource = Boolean(expandedSourceCompare[compareKey]);
                                          return (
                                            <div
                                              key={compareKey}
                                              className={`editor-integrity-excerpt-card ${isFocused ? "is-focused" : ""}`}
                                            >
                                              <blockquote className="editor-integrity-excerpt-quote">
                                                “{m.draft_excerpt}”
                                              </blockquote>
                                              {showSource && m.source_excerpt && (
                                                <div className="editor-integrity-source-quote">
                                                  <span>Đoạn trên tài liệu nguồn:</span> “{m.source_excerpt}”
                                                </div>
                                              )}
                                              <div className="editor-integrity-excerpt-actions">
                                                <button
                                                  type="button"
                                                  className="editor-integrity-locate-btn"
                                                  onClick={() => handleLocateIntegrityMatch(m.draft_excerpt)}
                                                >
                                                  <span className="material-symbols-outlined" style={{ fontSize: "13px" }}>
                                                    my_location
                                                  </span>
                                                  Định vị trong bài
                                                </button>
                                                {m.source_excerpt && (
                                                  <button
                                                    type="button"
                                                    className="editor-integrity-compare-btn"
                                                    onClick={() =>
                                                      setExpandedSourceCompare((prev) => ({
                                                        ...prev,
                                                        [compareKey]: !prev[compareKey],
                                                      }))
                                                    }
                                                  >
                                                    {showSource ? "Ẩn đoạn nguồn" : "Xem đoạn nguồn"}
                                                  </button>
                                                )}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}

                              {activeIntegritySources.length > 8 && (
                                <button
                                  type="button"
                                  className="editor-integrity-show-more-btn"
                                  onClick={() => setIntegrityShowAllSources((prev) => !prev)}
                                >
                                  {integrityShowAllSources
                                    ? "Thu gọn danh sách nguồn"
                                    : `Xem tất cả (${activeIntegritySources.length} nguồn)`}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()
                  )}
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

      {conflictModalOpen && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="conflict-modal-title"
          onClick={() => !resolvingConflict && setConflictModalOpen(false)}
        >
          <div className="modal-card modal-card-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-header-copy">
                <div
                  className="modal-header-icon"
                  style={{ background: "rgba(217, 119, 6, 0.12)", color: "#d97706" }}
                >
                  <span className="material-symbols-outlined modal-header-icon-symbol">
                    warning
                  </span>
                </div>
                <div className="modal-title-wrap">
                  <h3 id="conflict-modal-title" className="modal-title">
                    Phát hiện cập nhật đồng thời
                  </h3>
                  <p className="modal-subtitle">
                    Đồng tác giả vừa lưu thay đổi mới hơn lên phiên bản này
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={resolvingConflict}
                onClick={() => setConflictModalOpen(false)}
                className="modal-close"
                aria-label="Đóng hộp thoại"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: "0 0 10px", fontSize: "13px", lineHeight: 1.55, color: "#334155" }}>
                {conflictMessage ||
                  "Phiên bản này vừa được thành viên khác lưu thay đổi trước bạn. Để tránh mất dữ liệu của bất kỳ ai, hãy chọn một trong hai cách xử lý bên dưới:"}
              </p>
              <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "12.5px", color: "#475569", lineHeight: 1.6 }}>
                <li>
                  <strong>Lưu tách mốc v{latestVersionNum + 1}:</strong> Giữ trọn toàn bộ đoạn bạn vừa soạn thành phiên bản mới riêng biệt.
                </li>
                <li>
                  <strong>Tải lại bản mới nhất:</strong> Bỏ thay đổi cục bộ chưa lưu để đồng bộ nội dung mới nhất từ máy chủ.
                </li>
              </ul>
              <div className="modal-footer" style={{ marginTop: "14px" }}>
                <button
                  type="button"
                  disabled={resolvingConflict}
                  onClick={handleResolveConflictReloadLatest}
                  className="modal-btn modal-btn-secondary"
                >
                  Tải lại bản mới nhất
                </button>
                <button
                  type="button"
                  disabled={resolvingConflict}
                  onClick={handleResolveConflictSaveAsNewVersion}
                  className="modal-btn modal-btn-primary"
                >
                  {resolvingConflict
                    ? "Đang tạo mốc mới..."
                    : `Lưu bài của tôi thành v${latestVersionNum + 1}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export { ManuscriptEditorPage };
