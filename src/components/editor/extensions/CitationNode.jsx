import { useContext } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { CitationRuntimeContext } from "../citationContext";
import { formatInTextCitation } from "../../../utils/academic";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thành phần React hiển thị chip trích dẫn inline bên trong trang giấy TipTap
// - Cách hoạt động : Nhận node.attrs.docId từ ProseMirror, tra cứu vị trí xuất hiện thực tế
//                    trong CitationRuntimeContext để kết xuất "[1]" (IEEE) hoặc "(Tác giả, Năm)" (APA)
// - Tại sao dùng atom: Biến trích dẫn thành một khối nguyên tử (atomic node) giúp người viết
//                      không thể xóa nhầm nửa dấu ngoặc "[1" và đảm bảo dữ liệu citation đồng bộ CSDL
// --------------------------------------------------------------------------
const CitationChipView = ({ node, selected }) => {
  const { style, orderedDocIds, refDocMap, onSelectCitation } = useContext(
    CitationRuntimeContext,
  );

  const docId = Number(node?.attrs?.docId || 0);
  const paper = refDocMap.get(docId) || {
    researchDocumentId: docId,
    title: node?.attrs?.title || `Tài liệu #${docId}`,
    authors: [],
    year: null,
  };

  const orderIndex = orderedDocIds.indexOf(docId);
  const displayNumber = orderIndex >= 0 ? orderIndex + 1 : "?";
  const inlineText =
    orderIndex >= 0 || String(style).toUpperCase() === "APA"
      ? formatInTextCitation(paper, displayNumber, style)
      : `[#${docId}]`;

  return (
    <NodeViewWrapper
      as="span"
      className={`editor-citation-inline ${selected ? "is-selected" : ""}`}
      title={`${paper.title}${paper.year ? ` (${paper.year})` : ""} — Nhấp để xem chi tiết tài liệu`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onSelectCitation?.(docId);
      }}
      contentEditable={false}
    >
      {inlineText}
    </NodeViewWrapper>
  );
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Định nghĩa Custom TipTap Node cho Trích dẫn khoa học (CitationNode)
// - Cách hoạt động : Khai báo inline atomic Node trong schema ProseMirror với 2 thuộc tính
//                    chính là docId (research_document_id) và title (dự phòng khi offline/gỡ bài)
// - Lưu ý          : renderHTML dùng cho serializing & clipboard; hiển thị UI dùng ReactNodeViewRenderer
// --------------------------------------------------------------------------
export const CitationNode = Node.create({
  name: "citation",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      docId: {
        default: 0,
        parseHTML: (element) =>
          Number(element.getAttribute("data-citation-doc-id") || 0),
        renderHTML: (attributes) => ({
          "data-citation-doc-id": attributes.docId,
        }),
      },
      title: {
        default: "",
        parseHTML: (element) =>
          element.getAttribute("data-citation-title") || "",
        renderHTML: (attributes) => ({
          "data-citation-title": attributes.title,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-citation-doc-id]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { class: "editor-citation-inline" }),
      "[Trích dẫn]",
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CitationChipView);
  },
});
