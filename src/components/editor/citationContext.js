import { createContext } from "react";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Ngữ cảnh trích dẫn động (CitationRuntimeContext) bọc quanh EditorContent
// - Cách hoạt động : Lưu kiểu trích dẫn hiện tại (IEEE | APA), thứ tự xuất hiện của
//                    từng research_document_id trong văn bản, và map tra cứu metadata bài báo.
// - Tại sao làm thế : Node trích dẫn trong TipTap chỉ lưu thuộc tính tĩnh docId thay vì chữ
//                    "[1]" cứng. Khi chèn trích dẫn mới lên đầu bài hoặc đổi IEEE <-> APA,
//                    Context giúp mọi chip trích dẫn tự đánh lại số [1], [2]... ngay lập tức
//                    mà không cần resetEditor/setContent gây mất vị trí con trỏ gõ.
// --------------------------------------------------------------------------
export const CitationRuntimeContext = createContext({
  style: "IEEE",
  orderedDocIds: [],
  refDocMap: new Map(),
  onSelectCitation: () => {},
  onAcceptAiSuggestion: () => {},
  onRejectAiSuggestion: () => {},
});

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Duyệt cây JSON ProseMirror/TipTap để rút ra Mục lục & Thứ tự trích dẫn
// - Cách hoạt động : Duyệt tuần tự toàn bộ node từ trên xuống dưới (DFS theo thứ tự đọc),
//                    gom tất cả heading làm Mục lục, danh sách docId trích dẫn duy nhất
//                    và đếm số khối aiSuggestion đang chờ người dùng duyệt (✓ / ✕)
// - Lưu ý          : Thứ tự này khớp 100% với hàm parseAndNormalizeContentJSON ở Go Backend
// --------------------------------------------------------------------------
export const extractTipTapStructure = (editor) => {
  if (!editor || !editor.state || !editor.state.doc) {
    return { headings: [], orderedDocIds: [], totalOccurrences: 0, pendingAiCount: 0 };
  }

  const headings = [];
  const orderedDocIds = [];
  const seenDocIds = new Set();
  let totalOccurrences = 0;
  let pendingAiCount = 0;

  editor.state.doc.descendants((node, pos) => {
    if (node.type?.name === "heading") {
      const text = (node.textContent || "").trim();
      if (text) {
        headings.push({
          key: `h-${pos}`,
          level: node.attrs?.level || 2,
          text,
          pos,
        });
      }
      // Tiếp tục duyệt các node con bên trong heading để không bỏ sót CitationNode đặt tại tiêu đề
      return true;
    }

    if (node.type?.name === "citation") {
      const docId = Number(node.attrs?.docId || 0);
      if (docId > 0) {
        totalOccurrences += 1;
        if (!seenDocIds.has(docId)) {
          seenDocIds.add(docId);
          orderedDocIds.push(docId);
        }
      }
    } else if (node.type?.name === "aiSuggestion") {
      pendingAiCount += 1;
    }
    return true;
  });

  return { headings, orderedDocIds, totalOccurrences, pendingAiCount };
};
