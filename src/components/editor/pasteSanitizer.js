import { Fragment, Slice } from "@tiptap/pm/model";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bộ chuẩn hóa & làm sạch nội dung dán từ bên ngoài vào TipTap
// - Cách hoạt động :
//   1. normalizeAcademicUnicode(): chuẩn hóa Tiếng Việt về Unicode NFC, dọn ký tự ẩn,
//      quy đổi chữ giả kiểu Mathematical Alphanumeric / Fullwidth về Latin/số chuẩn
//      nhưng giữ nguyên ký hiệu toán học thực sự (∑, ∫, α..ω, ≤, ≥, ², ᵀ...).
//   2. sanitizePastedHTML(): giữ nguyên 100% khi copy-paste nội bộ TipTap (data-pm-slice);
//      khi dán từ Word/Docs/PDF/Web sẽ tước toàn bộ style/class/font/color, đưa h1..h6,
//      pre/code/blockquote và bảng bố cục ẩn về <p> thường, chỉ giữ ngữ nghĩa sạch
//      (đậm/nghiêng thật, sub/sup, ul/ol, bảng số liệu >= 2x2, link http/https).
//   3. sanitizePastedSlice(): hậu kiểm ở tầng ProseMirror Slice để chặn cả dán plain text
//      chứa dấu `...` kích hoạt Code pasteRule gây font monospace và liệt nút B/I.
// - Lưu ý          : KHÔNG chạy normalizeAcademicUnicode trong onChange lúc gõ phím
//                    vì sẽ phá bộ gõ Tiếng Việt Telex/VNI; chỉ áp dụng ở sự kiện paste.
// --------------------------------------------------------------------------

const INVISIBLE_CHARS_RE = /[\u200B-\u200D\uFEFF\u00AD\u2060]/g;
const SPECIAL_SPACES_RE = /[\u00A0\u202F\u2007\u2009\u200A]/g;

// Ánh xạ dải Mathematical Alphanumeric Symbols (U+1D400–U+1D7FF) về ký tự ASCII Latin / số
// Lưu ý: KHÔNG đụng vào dải Hy Lạp toán học (α..ω, Γ..Ω) hay ký hiệu tập số (ℝ, ℕ, ℤ, ℚ, ℂ)
const MATH_LATIN_RANGES = [
  // Chữ hoa A-Z
  { start: 0x1d400, end: 0x1d419, base: 65 }, // Bold
  { start: 0x1d434, end: 0x1d44d, base: 65 }, // Italic
  { start: 0x1d468, end: 0x1d481, base: 65 }, // Bold Italic
  { start: 0x1d49c, end: 0x1d4b5, base: 65 }, // Script
  { start: 0x1d4d0, end: 0x1d4e9, base: 65 }, // Bold Script
  { start: 0x1d504, end: 0x1d51d, base: 65 }, // Fraktur
  { start: 0x1d538, end: 0x1d551, base: 65 }, // Double-struck
  { start: 0x1d56c, end: 0x1d585, base: 65 }, // Bold Fraktur
  { start: 0x1d5a0, end: 0x1d5b9, base: 65 }, // Sans-serif
  { start: 0x1d5d4, end: 0x1d5ed, base: 65 }, // Sans Bold
  { start: 0x1d608, end: 0x1d621, base: 65 }, // Sans Italic
  { start: 0x1d63c, end: 0x1d655, base: 65 }, // Sans Bold Italic
  { start: 0x1d670, end: 0x1d689, base: 65 }, // Monospace
  // Chữ thường a-z
  { start: 0x1d41a, end: 0x1d433, base: 97 }, // Bold
  { start: 0x1d44e, end: 0x1d467, base: 97 }, // Italic
  { start: 0x1d482, end: 0x1d49b, base: 97 }, // Bold Italic
  { start: 0x1d4b6, end: 0x1d4cf, base: 97 }, // Script
  { start: 0x1d4ea, end: 0x1d503, base: 97 }, // Bold Script
  { start: 0x1d51e, end: 0x1d537, base: 97 }, // Fraktur
  { start: 0x1d552, end: 0x1d56b, base: 97 }, // Double-struck
  { start: 0x1d586, end: 0x1d59f, base: 97 }, // Bold Fraktur
  { start: 0x1d5ba, end: 0x1d5d3, base: 97 }, // Sans-serif
  { start: 0x1d5ee, end: 0x1d607, base: 97 }, // Sans Bold
  { start: 0x1d622, end: 0x1d63b, base: 97 }, // Sans Italic
  { start: 0x1d656, end: 0x1d66f, base: 97 }, // Sans Bold Italic
  { start: 0x1d68a, end: 0x1d6a3, base: 97 }, // Monospace
  // Chữ số 0-9
  { start: 0x1d7ce, end: 0x1d7d7, base: 48 }, // Bold digits
  { start: 0x1d7d8, end: 0x1d7e1, base: 48 }, // Double-struck digits
  { start: 0x1d7e2, end: 0x1d7eb, base: 48 }, // Sans digits
  { start: 0x1d7ec, end: 0x1d7f5, base: 48 }, // Sans Bold digits
  { start: 0x1d7f6, end: 0x1d7ff, base: 48 }, // Monospace digits
];

// Quy đổi 1 code point giả kiểu chữ (Bold/Italic Unicode hoặc Fullwidth) về ASCII thường
const mapStyledCharToAscii = (codePoint) => {
  if (codePoint >= 0xff01 && codePoint <= 0xff5e) {
    return String.fromCharCode(codePoint - 0xfee0);
  }
  for (let i = 0; i < MATH_LATIN_RANGES.length; i += 1) {
    const r = MATH_LATIN_RANGES[i];
    if (codePoint >= r.start && codePoint <= r.end) {
      return String.fromCharCode(r.base + (codePoint - r.start));
    }
  }
  // Một số ký tự ngoại lệ nằm ở dải Letterlike Symbols (vd Planck Italic h)
  if (codePoint === 0x210e) return "h";
  return null;
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa chuỗi Unicode học thuật cho văn bản dán vào
// - Cách hoạt động : NFC + xóa ký tự vô hình + chuẩn hóa NBSP + đổi chữ giả kiểu Unicode
// - Lưu ý          : Bảo toàn tuyệt đối ký hiệu toán học/Hy Lạp/chỉ số khoa học
// --------------------------------------------------------------------------
export const normalizeAcademicUnicode = (text) => {
  if (!text) return "";
  const base = String(text)
    .replace(INVISIBLE_CHARS_RE, "")
    .replace(SPECIAL_SPACES_RE, " ");

  let out = "";
  for (const ch of base) {
    const cp = ch.codePointAt(0);
    const ascii = cp != null ? mapStyledCharToAscii(cp) : null;
    out += ascii !== null ? ascii : ch;
  }

  return out.normalize("NFC");
};

// Nhận diện HTML được copy trực tiếp từ bên trong chính ProseMirror / TipTap
export const isInternalProseMirrorHTML = (html) =>
  typeof html === "string" && /data-pm-slice\s*=/i.test(html);

const isSafeHttpUrl = (rawUrl) => {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

const DROP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "META",
  "LINK",
  "TITLE",
  "NOSCRIPT",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "SVG",
  "CANVAS",
  "VIDEO",
  "AUDIO",
  "FORM",
  "INPUT",
  "BUTTON",
  "SELECT",
  "TEXTAREA",
  "TEMPLATE",
  "HEAD",
]);

const UNWRAP_TAGS = new Set([
  "CODE",
  "KBD",
  "SAMP",
  "TT",
  "VAR",
  "FONT",
  "SPAN",
  "MARK",
  "SMALL",
  "BIG",
  "INS",
  "ABBR",
  "CITE",
  "Q",
  "TIME",
  "LABEL",
  "ADDRESS",
  "CENTER",
  "NOBR",
  "BDI",
  "BDO",
  "THEAD",
  "TBODY",
  "TFOOT",
  "COLGROUP",
  "COL",
  "CAPTION",
]);

const CONTAINER_TO_BLOCK_TAGS = new Set([
  "DIV",
  "SECTION",
  "ARTICLE",
  "MAIN",
  "HEADER",
  "FOOTER",
  "ASIDE",
  "NAV",
  "FIGURE",
  "FIGCAPTION",
]);

const BLOCK_CHILD_TAGS = new Set([
  "P",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "LI",
  "TABLE",
  "PRE",
  "BLOCKQUOTE",
  "SECTION",
  "ARTICLE",
  "MAIN",
  "HEADER",
  "FOOTER",
  "ASIDE",
  "NAV",
  "FIGURE",
  "FIGCAPTION",
  "HR",
]);

const HEADING_TAGS = new Set(["H1", "H2", "H3", "H4", "H5", "H6"]);

const unwrapElement = (el) => {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el);
  }
  parent.removeChild(el);
};

// Kiểm tra bảng có phải bảng số liệu thực sự (>= 2 hàng và >= 2 cột) hay chỉ là bảng bố cục ẩn
const isRealDataTable = (tableEl) => {
  const rows = Array.from(tableEl.querySelectorAll("tr")).filter(
    (tr) => tr.closest("table") === tableEl,
  );
  if (rows.length < 2) return false;
  let maxCols = 0;
  rows.forEach((tr) => {
    const cells = Array.from(tr.children).filter(
      (c) => c.tagName === "TD" || c.tagName === "TH",
    );
    let colCount = 0;
    cells.forEach((cell) => {
      const span = Number.parseInt(cell.getAttribute("colspan") || "1", 10);
      colCount += Number.isFinite(span) && span > 1 ? span : 1;
    });
    if (colCount > maxCols) maxCols = colCount;
  });
  return maxCols >= 2;
};

const hasBlockChildren = (el) =>
  Array.from(el.children).some((child) => BLOCK_CHILD_TAGS.has(child.tagName));

// Làm sạch thuộc tính HTML ngoại lai trên phần tử được giữ lại
const stripForeignAttrs = (el, tag) => {
  Array.from(el.attributes).forEach((attr) => {
    const name = attr.name.toLowerCase();
    if (tag === "A" && name === "href") return;
    if (tag === "IMG" && (name === "src" || name === "alt")) return;
    if ((tag === "TD" || tag === "TH") && (name === "colspan" || name === "rowspan")) {
      const val = Number.parseInt(attr.value, 10);
      if (Number.isFinite(val) && val > 1) return;
    }
    el.removeAttribute(attr.name);
  });
};

// Thay thế <pre> thành các thẻ <p> độc lập theo từng dòng để triệt tiêu codeBlock
const convertPreToParagraphs = (doc, preEl) => {
  const rawText = normalizeAcademicUnicode(preEl.textContent || "");
  const lines = rawText.replace(/\r\n?/g, "\n").split("\n");
  const frag = doc.createDocumentFragment();
  let created = 0;
  lines.forEach((line) => {
    const trimmed = line.replace(/[ \t]+$/g, "");
    if (!trimmed.trim()) return;
    const p = doc.createElement("p");
    p.textContent = trimmed;
    frag.appendChild(p);
    created += 1;
  });
  if (created === 0 && rawText.trim()) {
    const p = doc.createElement("p");
    p.textContent = rawText.trim();
    frag.appendChild(p);
  }
  preEl.parentNode?.replaceChild(frag, preEl);
};

// Tháo bảng bố cục ẩn (1 cột hoặc 1 hàng) thành các đoạn <p> thường tránh dính font Inter của bảng số liệu
const flattenLayoutTableToParagraphs = (doc, tableEl) => {
  const rows = Array.from(tableEl.querySelectorAll("tr")).filter(
    (tr) => tr.closest("table") === tableEl,
  );
  const frag = doc.createDocumentFragment();
  rows.forEach((tr) => {
    const cells = Array.from(tr.children).filter(
      (c) => c.tagName === "TD" || c.tagName === "TH",
    );
    cells.forEach((cell) => {
      if (hasBlockChildren(cell)) {
        while (cell.firstChild) {
          frag.appendChild(cell.firstChild);
        }
      } else if ((cell.textContent || "").trim()) {
        const p = doc.createElement("p");
        while (cell.firstChild) {
          p.appendChild(cell.firstChild);
        }
        frag.appendChild(p);
      }
    });
  });
  tableEl.parentNode?.replaceChild(frag, tableEl);
};

// Chuyển đổi 1 phần tử sang thẻ đích mới mà vẫn bảo toàn toàn bộ node con
const replaceElementTag = (doc, el, newTagName) => {
  const next = doc.createElement(newTagName);
  while (el.firstChild) {
    next.appendChild(el.firstChild);
  }
  el.parentNode?.replaceChild(next, el);
  return next;
};

// Duyệt đệ quy và chuẩn hóa cây DOM HTML dán từ bên ngoài
const cleanExternalNode = (doc, node, mode) => {
  if (!node) return;

  // Xóa HTML comment (vd StartFragment/EndFragment từ Windows Clipboard hoặc Word XML)
  if (node.nodeType === 8) {
    node.parentNode?.removeChild(node);
    return;
  }

  // Chuẩn hóa TextNode về Unicode NFC và bỏ ký tự giả kiểu chữ
  if (node.nodeType === 3) {
    const cleaned = normalizeAcademicUnicode(node.nodeValue || "");
    if (cleaned !== node.nodeValue) {
      node.nodeValue = cleaned;
    }
    return;
  }

  if (node.nodeType !== 1) return;

  const tag = String(node.tagName || "").toUpperCase();

  // Xóa thẻ Word XML dạng o:p, v:shape, w:... nếu sót trong DOM
  if (tag.includes(":") || DROP_TAGS.has(tag)) {
    node.parentNode?.removeChild(node);
    return;
  }

  // Xử lý <pre> ngay trước khi duyệt con để không giữ codeBlock (marks: "")
  if (tag === "PRE") {
    convertPreToParagraphs(doc, node);
    return;
  }

  // Xử lý Google Docs bọc toàn bài bằng <b style="font-weight:normal"> hoặc <i style="font-style:normal">
  const rawStyle = String(node.getAttribute("style") || "").toLowerCase();
  if (
    (tag === "B" || tag === "STRONG") &&
    /font-weight\s*:\s*(normal|400|300|200|100)\b/.test(rawStyle)
  ) {
    const parent = node.parentNode;
    const snapshot = Array.from(node.childNodes);
    unwrapElement(node);
    snapshot.forEach((child) => {
      if (child.parentNode === parent) cleanExternalNode(doc, child, mode);
    });
    return;
  }
  if ((tag === "I" || tag === "EM") && /font-style\s*:\s*normal\b/.test(rawStyle)) {
    const parent = node.parentNode;
    const snapshot = Array.from(node.childNodes);
    unwrapElement(node);
    snapshot.forEach((child) => {
      if (child.parentNode === parent) cleanExternalNode(doc, child, mode);
    });
    return;
  }

  // Xử lý bảng: chỉ giữ bảng số liệu thật >= 2x2 trong mode "smart"
  if (tag === "TABLE") {
    if (mode !== "smart" || !isRealDataTable(node)) {
      const parent = node.parentNode;
      const before = node.previousSibling;
      const after = node.nextSibling;
      flattenLayoutTableToParagraphs(doc, node);
      let cursor = before ? before.nextSibling : parent?.firstChild;
      while (cursor && cursor !== after) {
        const next = cursor.nextSibling;
        cleanExternalNode(doc, cursor, mode);
        cursor = next;
      }
      return;
    }
    stripForeignAttrs(node, tag);
    Array.from(node.childNodes).forEach((child) => cleanExternalNode(doc, child, mode));
    return;
  }

  // Tháo các thẻ inline rác (code, font, span, mark...) trước khi tiếp tục duyệt con
  if (UNWRAP_TAGS.has(tag)) {
    const parent = node.parentNode;
    const snapshot = Array.from(node.childNodes);
    unwrapElement(node);
    snapshot.forEach((child) => {
      if (child.parentNode === parent) cleanExternalNode(doc, child, mode);
    });
    return;
  }

  // Đưa mọi H1..H6 và blockquote ngoại lai về <p> thường để đồng bộ font/cỡ chữ & tránh khóa nút B/I
  if (HEADING_TAGS.has(tag) || tag === "BLOCKQUOTE") {
    const insideTableCell = Boolean(node.closest("td, th"));
    if (insideTableCell || (tag === "BLOCKQUOTE" && hasBlockChildren(node))) {
      const parent = node.parentNode;
      const snapshot = Array.from(node.childNodes);
      unwrapElement(node);
      snapshot.forEach((child) => {
        if (child.parentNode === parent) cleanExternalNode(doc, child, mode);
      });
      return;
    }
    const replacement = replaceElementTag(doc, node, "p");
    Array.from(replacement.childNodes).forEach((child) =>
      cleanExternalNode(doc, child, mode),
    );
    return;
  }

  // Chuyển thẻ bố cục div/section/article... về <p> (nếu chứa text trực tiếp) hoặc tháo vỏ giữ block con
  if (CONTAINER_TO_BLOCK_TAGS.has(tag)) {
    if (hasBlockChildren(node)) {
      const parent = node.parentNode;
      const snapshot = Array.from(node.childNodes);
      unwrapElement(node);
      snapshot.forEach((child) => {
        if (child.parentNode === parent) cleanExternalNode(doc, child, mode);
      });
      return;
    }
    const replacement = replaceElementTag(doc, node, "p");
    Array.from(replacement.childNodes).forEach((child) =>
      cleanExternalNode(doc, child, mode),
    );
    return;
  }

  // Kiểm tra bảo mật & giữ lại thẻ học thuật hợp lệ
  if (tag === "A") {
    const href = node.getAttribute("href") || "";
    if (mode !== "smart" || !isSafeHttpUrl(href)) {
      const parent = node.parentNode;
      const snapshot = Array.from(node.childNodes);
      unwrapElement(node);
      snapshot.forEach((child) => {
        if (child.parentNode === parent) cleanExternalNode(doc, child, mode);
      });
      return;
    }
    stripForeignAttrs(node, tag);
    node.setAttribute("href", href.trim());
    Array.from(node.childNodes).forEach((child) => cleanExternalNode(doc, child, mode));
    return;
  }

  if (tag === "IMG") {
    const src = node.getAttribute("src") || "";
    if (mode !== "smart" || !isSafeHttpUrl(src)) {
      node.parentNode?.removeChild(node);
      return;
    }
    const alt = normalizeAcademicUnicode(node.getAttribute("alt") || "");
    stripForeignAttrs(node, tag);
    node.setAttribute("src", src.trim());
    if (alt) node.setAttribute("alt", alt);
    return;
  }

  // Nếu ở chế độ strict plain -> tước toàn bộ mark inline & danh sách
  const allowedSmartTags = new Set([
    "P",
    "BR",
    "STRONG",
    "B",
    "EM",
    "I",
    "U",
    "S",
    "DEL",
    "STRIKE",
    "SUB",
    "SUP",
    "UL",
    "OL",
    "LI",
    "TR",
    "TH",
    "TD",
    "HR",
  ]);

  if (mode === "smart" && allowedSmartTags.has(tag)) {
    stripForeignAttrs(node, tag);
    Array.from(node.childNodes).forEach((child) => cleanExternalNode(doc, child, mode));
    return;
  }

  // Các thẻ không nằm trong whitelist (hoặc mode strict) -> tháo vỏ giữ nội dung con
  const parent = node.parentNode;
  const snapshot = Array.from(node.childNodes);
  unwrapElement(node);
  snapshot.forEach((child) => {
    if (child.parentNode === parent) cleanExternalNode(doc, child, mode);
  });
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Làm sạch HTML dán vào TipTap (Smart Academic Paste — Phương án 2A)
// - Cách hoạt động : Giữ nguyên nếu copy nội bộ TipTap (data-pm-slice);
//                    với HTML ngoài sẽ dùng DOMParser tách cây sạch và trả body.innerHTML
// - Lưu ý          : Hỗ trợ truyền parser tùy chọn khi chạy kiểm thử Node không có DOM
// --------------------------------------------------------------------------
export const sanitizePastedHTML = (html, options = {}) => {
  if (!html || typeof html !== "string") return html || "";
  const mode = options.mode === "strict" ? "strict" : "smart";

  // Copy-paste nội bộ trong cùng trình soạn thảo TipTap -> bảo toàn CitationNode, FormulaNode, Heading, Table
  if (isInternalProseMirrorHTML(html)) {
    return html;
  }

  const ParserCtor =
    options.DOMParser || (typeof DOMParser !== "undefined" ? DOMParser : null);
  if (!ParserCtor) {
    return normalizeAcademicUnicode(html);
  }

  const parser = new ParserCtor();
  const doc = parser.parseFromString(html, "text/html");
  if (!doc || !doc.body) {
    return normalizeAcademicUnicode(html);
  }

  Array.from(doc.body.childNodes).forEach((child) =>
    cleanExternalNode(doc, child, mode),
  );

  return doc.body.innerHTML;
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hậu kiểm ProseMirror Slice dán vào (chặn cả plain text có dấu `...`)
// - Cách hoạt động : Duyệt đệ quy Fragment; bỏ mark code/highlight, đổi codeBlock/
//                    heading/blockquote ngoài thành paragraph chuẩn và chuẩn hóa Unicode NFC
// - Lưu ý          : Bỏ qua khi isInternal = true để giữ nguyên copy-paste trong bài
// --------------------------------------------------------------------------
export const sanitizePastedSlice = (slice, schema, options = {}) => {
  if (!slice || !schema || options.isInternal) return slice;

  const paragraphType = schema.nodes?.paragraph;
  const blockedBlockTypes = new Set(["codeBlock", "heading", "blockquote"]);
  const blockedMarkTypes = new Set(["code", "highlight"]);

  const cleanMarks = (marks) => {
    if (!Array.isArray(marks) || marks.length === 0) return marks;
    const filtered = marks.filter((m) => !blockedMarkTypes.has(m?.type?.name));
    return filtered.length === marks.length ? marks : filtered;
  };

  const transformNode = (node) => {
    if (node.isText) {
      const nextText = normalizeAcademicUnicode(node.text || "");
      const nextMarks = cleanMarks(node.marks);
      if (nextText === node.text && nextMarks === node.marks) {
        return [node];
      }
      if (!nextText) return [];
      return [schema.text(nextText, nextMarks)];
    }

    let nextContent = node.content;
    if (node.content && node.content.size > 0) {
      const childNodes = [];
      node.content.forEach((child) => {
        childNodes.push(...transformNode(child));
      });
      nextContent = Fragment.fromArray(childNodes);
    }

    const nodeName = node.type?.name;
    if (paragraphType && blockedBlockTypes.has(nodeName)) {
      if (nodeName === "blockquote" && nextContent.childCount > 0) {
        const unwrapped = [];
        nextContent.forEach((child) => unwrapped.push(child));
        return unwrapped;
      }
      if (nodeName === "codeBlock") {
        const raw = normalizeAcademicUnicode(node.textContent || "");
        const lines = raw.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim() !== "");
        if (lines.length === 0) return [paragraphType.create()];
        return lines.map((line) => paragraphType.create(null, schema.text(line)));
      }
      return [paragraphType.create({ textAlign: null }, nextContent)];
    }

    if (nodeName === "paragraph" && node.attrs && node.attrs.textAlign != null) {
      return [node.type.create({ ...node.attrs, textAlign: null }, nextContent, cleanMarks(node.marks))];
    }

    const nextMarks = cleanMarks(node.marks);
    if (nextContent !== node.content || nextMarks !== node.marks) {
      return [node.type.create(node.attrs, nextContent, nextMarks)];
    }
    return [node];
  };

  const outNodes = [];
  slice.content.forEach((child) => {
    outNodes.push(...transformNode(child));
  });

  return new Slice(Fragment.fromArray(outNodes), slice.openStart, slice.openEnd);
};
