import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Custom Inline Node hiển thị công thức toán học / ký hiệu khoa học
// - Cách hoạt động : Đóng gói biểu thức toán dạng text/Unicode hoặc ký hiệu LaTeX đơn giản
//                    thành 1 khối inline nổi bật, không cần cài thêm thư viện render nặng
// - Lưu ý          : Hiển thị dạng font serif nghiêng khi xem và khi in PDF
// --------------------------------------------------------------------------
const FormulaChipView = ({ node, selected }) => {
  const expr = String(node?.attrs?.expression || "f(x) = 0").trim();
  const label = String(node?.attrs?.label || "").trim();

  return (
    <NodeViewWrapper
      as="span"
      className={`editor-formula-inline ${selected ? "is-selected" : ""}`}
      title="Công thức toán học trong bản thảo"
      contentEditable={false}
    >
      <span className="editor-formula-expr">{expr}</span>
      {label && <span className="editor-formula-num">{label}</span>}
    </NodeViewWrapper>
  );
};

export const FormulaNode = Node.create({
  name: "formula",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      expression: {
        default: "y = f(x)",
        parseHTML: (el) => el.getAttribute("data-formula-expr") || "y = f(x)",
        renderHTML: (attrs) => ({ "data-formula-expr": attrs.expression }),
      },
      label: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-formula-label") || "",
        renderHTML: (attrs) =>
          attrs.label ? { "data-formula-label": attrs.label } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-formula-expr]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { class: "editor-formula-inline" }),
      HTMLAttributes["data-formula-expr"] || "f(x)",
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(FormulaChipView);
  },
});
