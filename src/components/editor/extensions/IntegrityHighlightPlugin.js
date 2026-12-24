import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const integrityHighlightPluginKey = new PluginKey("integrityHighlight");

export const normalizeIntegrityNeedle = (text) =>
  String(text || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Lập bản đồ ký tự chuẩn hóa trên TOÀN BỘ cây ProseMirror giữ ranh giới block
// - Cách hoạt động : Duyệt mọi textblock (heading, paragraph, table cell, list item)
//                    theo thứ tự hiển thị để tạo chuỗi norm duy nhất và mảng ánh xạ
//                    normToPmStart / normToPmEnd / normToBlockIdx. Khi một đoạn trích
//                    vắt qua nhiều block (hoặc nằm trọn trong 1 block), hệ thống cắt
//                    Decoration.inline theo từng block để hợp lệ 100% với ProseMirror.
// - Lưu ý          : Chỉ đọc trên bộ nhớ EditorState, tuyệt đối không sửa JSON bài
// --------------------------------------------------------------------------
const buildDocumentTextMap = (doc) => {
  let norm = "";
  const normToPmStart = [];
  const normToPmEnd = [];
  const normToBlockIdx = [];
  let prevSpace = true;
  let blockCounter = 0;

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;

    const currentBlockIdx = blockCounter;
    blockCounter += 1;

    let raw = "";
    const charToStart = [];
    const charToEnd = [];

    const pushStr = (str, startPm, endPm, perChar) => {
      if (!perChar) {
        const normalized = String(str || "").normalize("NFC");
        for (let k = 0; k < normalized.length; k += 1) {
          raw += normalized[k];
          charToStart.push(startPm);
          charToEnd.push(endPm);
        }
        return;
      }
      // Gom ký tự gốc kèm combining marks (NFD) thành 1 cụm NFC nhưng giữ nguyên span UTF-16 gốc trên ProseMirror
      const src = String(str || "");
      let idx = 0;
      while (idx < src.length) {
        let clusterEnd = idx + 1;
        // Giữ nguyên surrogate pair nếu gặp ký tự ngoài BMP
        const code = src.charCodeAt(idx);
        if (code >= 0xd800 && code <= 0xdbff && clusterEnd < src.length) {
          clusterEnd += 1;
        }
        while (clusterEnd < src.length && /[\u0300-\u036f]/.test(src[clusterEnd])) {
          clusterEnd += 1;
        }
        const clusterRaw = src.slice(idx, clusterEnd);
        const clusterNfc = clusterRaw.normalize("NFC");
        const pmFrom = startPm + idx;
        const pmTo = startPm + clusterEnd;
        for (let k = 0; k < clusterNfc.length; k += 1) {
          raw += clusterNfc[k];
          charToStart.push(pmFrom);
          charToEnd.push(pmTo);
        }
        idx = clusterEnd;
      }
    };

    let curPos = pos + 1;
    node.forEach((child) => {
      if (child.isText) {
        pushStr(child.text || "", curPos, curPos + child.nodeSize, true);
      } else if (child.type?.name === "hardBreak" || child.type?.name === "citation") {
        pushStr(" ", curPos, curPos + child.nodeSize, false);
      } else if (child.type?.name === "formula") {
        const expr = String(child.attrs?.expression || "").trim();
        if (expr) {
          pushStr(` ${expr} `, curPos, curPos + child.nodeSize, false);
        }
      } else if (child.type?.name === "aiSuggestion") {
        const orig = String(child.attrs?.originalText || "");
        if (orig) {
          pushStr(orig, curPos, curPos + child.nodeSize, false);
        }
      }
      curPos += child.nodeSize;
    });

    if (norm.length > 0 && !prevSpace && raw.length > 0) {
      norm += " ";
      normToPmStart.push(-1);
      normToPmEnd.push(-1);
      normToBlockIdx.push(-1);
      prevSpace = true;
    }

    for (let i = 0; i < raw.length; i += 1) {
      const ch = raw[i];
      const isWordChar = /[\p{L}\p{N}]/u.test(ch);
      if (isWordChar) {
        norm += ch.toLowerCase();
        normToPmStart.push(charToStart[i]);
        normToPmEnd.push(charToEnd[i]);
        normToBlockIdx.push(currentBlockIdx);
        prevSpace = false;
      } else if (!prevSpace) {
        norm += " ";
        normToPmStart.push(charToStart[i]);
        normToPmEnd.push(charToEnd[i]);
        normToBlockIdx.push(currentBlockIdx);
        prevSpace = true;
      }
    }

    return false;
  });

  if (norm.endsWith(" ")) {
    norm = norm.slice(0, -1);
    normToPmStart.pop();
    normToPmEnd.pop();
    normToBlockIdx.pop();
  }

  return { norm, normToPmStart, normToPmEnd, normToBlockIdx };
};

// Chia khoảng [matchStart..matchEnd] thành các đoạn Decoration.inline an toàn trong từng block
const pushPerBlockDecorations = (docMap, matchStart, matchEnd, isFocused, decorations) => {
  const cls = isFocused
    ? "editor-integrity-match-hl is-focused"
    : "editor-integrity-match-hl";

  let segStart = -1;
  let segBlock = -1;

  const flushSegment = (segEnd) => {
    if (segStart < 0 || segEnd < segStart) return;
    const pmFrom = docMap.normToPmStart[segStart];
    const pmTo = docMap.normToPmEnd[segEnd];
    if (pmFrom != null && pmTo != null && pmFrom >= 0 && pmTo > pmFrom) {
      decorations.push(Decoration.inline(pmFrom, pmTo, { class: cls }));
    }
    segStart = -1;
    segBlock = -1;
  };

  for (let k = matchStart; k <= matchEnd; k += 1) {
    const blk = docMap.normToBlockIdx[k];
    if (blk == null || blk < 0) {
      flushSegment(k - 1);
      continue;
    }
    if (segStart < 0) {
      segStart = k;
      segBlock = blk;
      continue;
    }
    if (blk !== segBlock) {
      flushSegment(k - 1);
      segStart = k;
      segBlock = blk;
    }
  }
  flushSegment(matchEnd);
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tính tập ProseMirror Decoration cho các đoạn trùng lặp nội bộ
// - Cách hoạt động : Đối chiếu danh sách draftExcerpt với buildDocumentTextMap(doc)
//                    và gắn Decoration.inline theo từng block
// - Lưu ý          : Tự ẩn khi @media print nên không làm bẩn file PDF xuất ra
// --------------------------------------------------------------------------
export const buildIntegrityDecorations = (doc, snippets = [], activeSnippet = "") => {
  if (!doc || !Array.isArray(snippets) || snippets.length === 0) {
    return DecorationSet.empty;
  }

  const normalizedNeedles = [];
  const seen = new Set();
  const activeNorm = normalizeIntegrityNeedle(activeSnippet);

  snippets.forEach((item) => {
    const clean = normalizeIntegrityNeedle(item);
    if (clean.length < 18 || seen.has(clean)) return;
    seen.add(clean);
    normalizedNeedles.push({
      norm: clean,
      isFocused: Boolean(activeNorm) && clean === activeNorm,
    });
  });

  if (normalizedNeedles.length === 0) {
    return DecorationSet.empty;
  }

  const docMap = buildDocumentTextMap(doc);
  if (!docMap.norm || docMap.norm.length < 18) {
    return DecorationSet.empty;
  }

  const decorations = [];
  normalizedNeedles.forEach(({ norm, isFocused }) => {
    let searchFrom = 0;
    while (searchFrom < docMap.norm.length) {
      const idx = docMap.norm.indexOf(norm, searchFrom);
      if (idx < 0) break;

      const beforeOk = idx === 0 || docMap.norm[idx - 1] === " ";
      const afterIdx = idx + norm.length;
      const afterOk = afterIdx === docMap.norm.length || docMap.norm[afterIdx] === " ";

      if (beforeOk && afterOk) {
        pushPerBlockDecorations(docMap, idx, afterIdx - 1, isFocused, decorations);
      }
      searchFrom = idx + norm.length;
    }
  });

  return decorations.length > 0
    ? DecorationSet.create(doc, decorations)
    : DecorationSet.empty;
};

// Tìm vị trí ProseMirror đầu tiên khớp đoạn trích để cuộn mượt tới đúng câu
export const findIntegrityMatchPosition = (doc, snippetText) => {
  const needle = normalizeIntegrityNeedle(snippetText);
  if (!doc || needle.length < 12) return null;

  const docMap = buildDocumentTextMap(doc);
  if (!docMap.norm) return null;

  let searchFrom = 0;
  while (searchFrom < docMap.norm.length) {
    const idx = docMap.norm.indexOf(needle, searchFrom);
    if (idx < 0) break;

    const beforeOk = idx === 0 || docMap.norm[idx - 1] === " ";
    const afterIdx = idx + needle.length;
    const afterOk = afterIdx === docMap.norm.length || docMap.norm[afterIdx] === " ";
    if (beforeOk && afterOk) {
      for (let k = idx; k < afterIdx; k += 1) {
        const pmPos = docMap.normToPmStart[k];
        if (pmPos != null && pmPos >= 0) {
          return pmPos;
        }
      }
    }
    searchFrom = idx + needle.length;
  }
  return null;
};

// Cập nhật Decoration highlight tạm thời mà không làm dirty hay ghi vào lịch sử Undo
export const applyIntegrityHighlights = (editor, snippets = [], activeSnippet = "") => {
  if (!editor || editor.isDestroyed || !editor.view) return;
  const tr = editor.state.tr
    .setMeta(integrityHighlightPluginKey, { snippets, activeSnippet })
    .setMeta("addToHistory", false);
  editor.view.dispatch(tr);
};

export const IntegrityHighlightExtension = Extension.create({
  name: "integrityHighlight",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: integrityHighlightPluginKey,
        state: {
          init: () => ({
            snippets: [],
            activeSnippet: "",
            decorations: DecorationSet.empty,
          }),
          apply: (tr, prev, _oldState, newState) => {
            const meta = tr.getMeta(integrityHighlightPluginKey);
            if (meta) {
              const snippets = Array.isArray(meta.snippets) ? meta.snippets : [];
              const activeSnippet = String(meta.activeSnippet || "");
              return {
                snippets,
                activeSnippet,
                decorations: buildIntegrityDecorations(
                  newState.doc,
                  snippets,
                  activeSnippet,
                ),
              };
            }
            if (tr.docChanged && prev.decorations !== DecorationSet.empty) {
              return {
                ...prev,
                decorations: prev.decorations.map(tr.mapping, tr.doc),
              };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            return this.getState(state)?.decorations || DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
