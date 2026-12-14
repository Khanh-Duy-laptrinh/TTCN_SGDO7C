import { useContext, useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { CitationRuntimeContext } from "../citationContext";
import { formatInTextCitation } from "../../../utils/academic";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Component hiển thị vùng văn bản AI đề xuất (bôi vàng kiểu Git Merge)
// - Cách hoạt động :
//   1. Hiển thị câu/đoạn mới AI đề xuất thay thế ngay tại vị trí đoạn gốc trên nền
//      vàng nhạt (#fef9c3), quy đổi thẻ [TL#id] thành [1] hoặc (Tác giả, Năm) động.
//   2. Cung cấp 2 nút thao tác nhanh ✓ (Accept: cập nhật vào bản thảo) và ✕ (Reject:
//      khôi phục nguyên văn đoạn gốc từ originalNodesJSON), kèm nút đối chiếu bản gốc.
// - Lưu ý          : Dùng toàn bộ thẻ inline (span/button/del) để hợp lệ trong ProseMirror
// --------------------------------------------------------------------------
const AiSuggestionChipView = ({ node, getPos, selected }) => {
  const {
    style,
    orderedDocIds,
    refDocMap,
    onAcceptAiSuggestion,
    onRejectAiSuggestion,
  } = useContext(CitationRuntimeContext);

  const [showOriginalDiff, setShowOriginalDiff] = useState(false);

  const suggestionId = String(node?.attrs?.suggestionId || "");
  const originalText = String(node?.attrs?.originalText || "");
  const suggestedText = String(node?.attrs?.suggestedText || "");
  const reason = String(node?.attrs?.reason || "");
  const isBlockWrap = Boolean(node?.attrs?.replacedFullBlocks);

  const renderPreviewText = (rawText) => {
    const parts = String(rawText || "").split(/(\[(?:CITE\s+)?TL#\d+\])/gi);
    return parts.map((part, idx) => {
      const m = part.match(/^\[(?:CITE\s+)?TL#(\d+)\]$/i);
      if (m) {
        const docId = Number(m[1]);
        const paper = refDocMap?.get(docId);
        if (paper) {
          const orderIdx = orderedDocIds.indexOf(docId);
          const displayNum = orderIdx >= 0 ? orderIdx + 1 : orderedDocIds.length + 1;
          const label = formatInTextCitation(paper, displayNum, style);
          return (
            <span key={`cit-${idx}`} className="editor-ai-sug-cite-preview">
              {label}
            </span>
          );
        }
        return null;
      }
      return <span key={`txt-${idx}`}>{part}</span>;
    });
  };

  return (
    <NodeViewWrapper
      as="span"
      className={`editor-ai-sug-box ${isBlockWrap ? "is-block-mode" : "is-inline-mode"} ${selected ? "is-selected" : ""}`}
      contentEditable={false}
      data-ai-sug-id={suggestionId}
    >
      <span className="editor-ai-sug-toolbar">
        <span className="editor-ai-sug-label-group">
          <span className="editor-ai-sug-badge">✨ Đề xuất AI</span>
          {reason && (
            <span className="editor-ai-sug-reason" title={reason}>
              {reason}
            </span>
          )}
        </span>

        <span className="editor-ai-sug-actions">
          {originalText && (
            <button
              type="button"
              className="editor-ai-sug-diff-toggle"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowOriginalDiff((prev) => !prev);
              }}
              title={showOriginalDiff ? "Ẩn đoạn văn gốc" : "Xem đối chiếu với đoạn văn gốc"}
            >
              {showOriginalDiff ? "Ẩn gốc" : "Xem gốc"}
            </button>
          )}
          <button
            type="button"
            className="editor-ai-sug-btn accept"
            aria-label="Chấp nhận đề xuất AI"
            title="Chấp nhận & áp dụng vào bản thảo (✓)"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const pos = typeof getPos === "function" ? getPos() : null;
              onAcceptAiSuggestion?.(pos, node);
            }}
          >
            ✓
          </button>
          <button
            type="button"
            className="editor-ai-sug-btn reject"
            aria-label="Từ chối đề xuất AI"
            title="Không đồng ý & hoàn tác về văn bản gốc (✕)"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const pos = typeof getPos === "function" ? getPos() : null;
              onRejectAiSuggestion?.(pos, node);
            }}
          >
            ✕
          </button>
        </span>
      </span>

      {showOriginalDiff && originalText && (
        <span className="editor-ai-sug-orig">
          <del>{renderPreviewText(originalText)}</del>
        </span>
      )}

      <span className="editor-ai-sug-new">{renderPreviewText(suggestedText)}</span>
    </NodeViewWrapper>
  );
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Định nghĩa TipTap Atom Node cho khối gợi ý chỉnh sửa AI tạm thời
// - Cách hoạt động : Lưu song song suggestedText lẫn bản sao JSON nguyên gốc
//                    (originalNodesJSON) để hoàn tác không mất bold/italic/CitationNode
// - Lưu ý          : Tự động bị lược bỏ bởi Backend nếu gửi JSON chưa giải quyết
// --------------------------------------------------------------------------
export const AiSuggestionNode = Node.create({
  name: "aiSuggestion",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      suggestionId: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-ai-sug-id") || "",
        renderHTML: (attrs) => ({ "data-ai-sug-id": attrs.suggestionId || "" }),
      },
      originalText: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-ai-orig-text") || "",
        renderHTML: (attrs) => ({ "data-ai-orig-text": attrs.originalText || "" }),
      },
      suggestedText: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-ai-sugg-text") || "",
        renderHTML: (attrs) => ({ "data-ai-sugg-text": attrs.suggestedText || "" }),
      },
      reason: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-ai-reason") || "",
        renderHTML: (attrs) => ({ "data-ai-reason": attrs.reason || "" }),
      },
      originalNodesJSON: {
        default: "[]",
        parseHTML: (el) => el.getAttribute("data-ai-orig-json") || "[]",
        renderHTML: (attrs) => ({
          "data-ai-orig-json": attrs.originalNodesJSON || "[]",
        }),
      },
      replacedFullBlocks: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-ai-full-blocks") === "true",
        renderHTML: (attrs) => ({
          "data-ai-full-blocks": attrs.replacedFullBlocks ? "true" : "false",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-ai-sug-id]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { class: "editor-ai-sug-box" }),
      HTMLAttributes["data-ai-sugg-text"] || "[Đề xuất AI]",
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(AiSuggestionChipView, {
      stopEvent: ({ event }) => Boolean(event?.target?.closest?.("button")),
    });
  },
});

// --- Các hàm thuần hỗ trợ đối khớp văn bản, bảo toàn CitationNode & Accept/Reject ---

// Trích xuất văn bản trong phạm vi ProseMirror có kèm đánh dấu [TL#docId] cho CitationNode
export const extractTextWithCitationMarkers = (doc, from, to) => {
  if (!doc) return "";
  const safeFrom = Math.max(0, Math.min(from ?? 0, doc.content.size));
  const safeTo = Math.max(safeFrom, Math.min(to ?? doc.content.size, doc.content.size));
  return doc
    .textBetween(safeFrom, safeTo, "\n\n", (leafNode) => {
      if (leafNode.type?.name === "citation") {
        const docId = Number(leafNode.attrs?.docId || 0);
        return docId > 0 ? ` [TL#${docId}] ` : "";
      }
      if (leafNode.type?.name === "formula") {
        return ` ${String(leafNode.attrs?.expression || "").trim()} `;
      }
      if (leafNode.type?.name === "aiSuggestion") {
        return String(leafNode.attrs?.suggestedText || "");
      }
      if (leafNode.type?.name === "hardBreak") {
        return " ";
      }
      return " ";
    })
    .replace(/[ \t]{2,}/g, " ")
    .trim();
};

const normalizeLoose = (text) =>
  String(text || "")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .trim();

// Chuyển chuỗi văn bản đề xuất (kèm [TL#id] và **bold** nếu có) thành danh sách ProseMirror Inline Nodes
export const buildInlineNodesFromSuggestion = (schema, rawText, refDocMap) => {
  const nodes = [];
  const citationNodeType = schema.nodes.citation;
  const parts = String(rawText || "").split(/(\[(?:CITE\s+)?TL#\d+\])/gi);

  const pushPlainWithSimpleBold = (segment) => {
    if (!segment) return;
    const boldSplit = segment.split(/(\*\*[^*]+\*\*)/g);
    boldSplit.forEach((chunk) => {
      if (!chunk) return;
      if (chunk.startsWith("**") && chunk.endsWith("**") && chunk.length > 4 && schema.marks.bold) {
        nodes.push(schema.text(chunk.slice(2, -2), [schema.marks.bold.create()]));
      } else {
        nodes.push(schema.text(chunk));
      }
    });
  };

  parts.forEach((part, idx) => {
    const m = part.match(/^\[(?:CITE\s+)?TL#(\d+)\]$/i);
    if (m) {
      const docId = Number(m[1]);
      if (citationNodeType && refDocMap?.has(docId)) {
        const paper = refDocMap.get(docId);
        // Tránh chèn thừa khoảng trắng kép ngay trước dấu câu như " .", " ,"
        const nextPart = parts[idx + 1] || "";
        nodes.push(
          citationNodeType.create({
            docId,
            title: paper.title || "",
          }),
        );
        if (!nextPart.startsWith(" ") && !/^[.,;:!?\)]/.test(nextPart)) {
          nodes.push(schema.text(" "));
        }
      }
      return;
    }
    pushPlainWithSimpleBold(part);
  });

  if (nodes.length === 0) {
    nodes.push(schema.text(String(rawText || " ").trim() || " "));
  }
  return nodes;
};

// Xây dựng ánh xạ vị trí từ chuỗi chuẩn hóa của 1 paragraph sang tọa độ ProseMirror [from, to]
const buildParagraphTextIndex = (paraNode, paraPos, includeCitations) => {
  let raw = "";
  const charToStartPos = [];
  const charToEndPos = [];

  const pushStr = (str, startPm, endPm, perCharIncrement) => {
    for (let k = 0; k < str.length; k++) {
      raw += str[k];
      if (perCharIncrement) {
        charToStartPos.push(startPm + k);
        charToEndPos.push(startPm + k + 1);
      } else {
        charToStartPos.push(startPm);
        charToEndPos.push(endPm);
      }
    }
  };

  let curPos = paraPos + 1;
  paraNode.forEach((child) => {
    if (child.isText) {
      pushStr(child.text || "", curPos, curPos + child.nodeSize, true);
    } else if (child.type?.name === "citation") {
      if (includeCitations) {
        const docId = Number(child.attrs?.docId || 0);
        pushStr(` [TL#${docId}] `, curPos, curPos + child.nodeSize, false);
      }
    } else if (child.type?.name === "formula") {
      const expr = String(child.attrs?.expression || "").trim();
      if (expr) pushStr(` ${expr} `, curPos, curPos + child.nodeSize, false);
    } else if (child.type?.name === "hardBreak") {
      pushStr(" ", curPos, curPos + child.nodeSize, false);
    }
    curPos += child.nodeSize;
  });

  // Gom khoảng trắng về 1 khoảng trắng đơn nhưng giữ ánh xạ ngược về chỉ số ký tự gốc
  let norm = "";
  const normToRawIdx = [];
  let prevSpace = true;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2018\u2019]/g, "'");
    const isSpace = /\s/.test(ch);
    if (isSpace) {
      if (!prevSpace) {
        norm += " ";
        normToRawIdx.push(i);
        prevSpace = true;
      }
    } else {
      norm += ch;
      normToRawIdx.push(i);
      prevSpace = false;
    }
  }
  if (norm.endsWith(" ")) {
    norm = norm.slice(0, -1);
    normToRawIdx.pop();
  }

  return { norm, normToRawIdx, charToStartPos, charToEndPos };
};

// Tìm vị trí khớp đoạn gốc bên trong 1 paragraph hợp lệ (bỏ qua table/blockquote rỗng hoặc đoạn đã có aiSuggestion)
export const findParagraphMatchRange = (doc, rawNeedle, searchBounds = null) => {
  const needleClean = normalizeLoose(rawNeedle);
  const needleNoCite = normalizeLoose(
    needleClean.replace(/\[(?:CITE\s+)?TL#\d+\]/gi, " "),
  );
  if (!needleClean || needleClean.length < 4) return null;

  const candidates = [];

  doc.descendants((node, pos, parent) => {
    if (node.type?.name === "table") return false; // Bảo vệ bảng số liệu
    if (node.type?.name !== "paragraph") return true;
    if (parent && parent.type?.name !== "doc" && parent.type?.name !== "listItem") {
      return false;
    }

    const blockStart = pos + 1;
    const blockEnd = pos + node.nodeSize - 1;
    if (blockEnd <= blockStart) return false;
    if (searchBounds && (blockEnd < searchBounds.from || blockStart > searchBounds.to)) {
      return false;
    }

    // Bỏ qua nếu đoạn đang chứa khối aiSuggestion chờ duyệt
    let hasPendingSug = false;
    node.forEach((ch) => {
      if (ch.type?.name === "aiSuggestion") hasPendingSug = true;
    });
    if (hasPendingSug) return false;

    // Ưu tiên khớp bản có đánh dấu [TL#id], dự phòng bản thuần text
    const attempts = [
      { idx: buildParagraphTextIndex(node, pos, true), needle: needleClean },
      { idx: buildParagraphTextIndex(node, pos, false), needle: needleNoCite },
    ];

    for (const attempt of attempts) {
      const { idx, needle } = attempt;
      if (!needle || !idx.norm) continue;
      let matchOffset = idx.norm.indexOf(needle);
      if (matchOffset < 0) {
        matchOffset = idx.norm.toLowerCase().indexOf(needle.toLowerCase());
      }
      if (matchOffset < 0) continue;

      const rawStart = idx.normToRawIdx[matchOffset];
      const rawEnd = idx.normToRawIdx[matchOffset + needle.length - 1];
      let pmFrom = idx.charToStartPos[rawStart];
      let pmTo = idx.charToEndPos[rawEnd];
      if (pmFrom == null || pmTo == null || pmTo <= pmFrom) continue;

      if (searchBounds) {
        pmFrom = Math.max(pmFrom, searchBounds.from);
        pmTo = Math.min(pmTo, searchBounds.to);
        if (pmTo <= pmFrom) continue;
      }

      const coversWholePara = pmFrom <= blockStart && pmTo >= blockEnd;
      candidates.push({
        from: pmFrom,
        to: pmTo,
        paraPos: pos,
        paraEnd: pos + node.nodeSize,
        coversWholePara,
        score: needle.length + (searchBounds ? 1000 : 0),
      });
      break;
    }

    return false;
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
};
