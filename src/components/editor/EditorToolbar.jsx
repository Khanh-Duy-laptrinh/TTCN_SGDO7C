// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thanh công cụ định dạng văn bản & học thuật kết nối trực tiếp với TipTap
// - Cách hoạt động : Nhận instance `editor` từ useEditor(); mỗi nút gọi chuỗi lệnh
//                    editor.chain().focus()... để định dạng và hiển thị trạng thái active
//                    theo vị trí con trỏ hiện tại (editor.isActive(...)).
// - Lưu ý          : Khi dự án không ACTIVE (canEdit = false), toàn bộ nút chỉnh sửa tự khóa
// --------------------------------------------------------------------------
export const EditorToolbar = ({
  editor,
  canEdit = true,
  onOpenCitationModal,
  onOpenImageDialog,
  onOpenFormulaDialog,
  onOpenLinkDialog,
}) => {
  if (!editor) return null;

  const isTableActive = editor.isActive("table");
  const currentBlockLabel = editor.isActive("heading", { level: 1 })
    ? "heading-1"
    : editor.isActive("heading", { level: 2 })
      ? "heading-2"
      : editor.isActive("heading", { level: 3 })
        ? "heading-3"
        : "paragraph";

  const handleHeadingChange = (e) => {
    const val = e.target.value;
    if (val === "paragraph") {
      editor.chain().focus().setParagraph().run();
    } else {
      const level = Number(val.split("-")[1]) || 2;
      editor.chain().focus().toggleHeading({ level }).run();
    }
  };

  // [CƠ CHẾ]: Giữ nguyên focus và vùng chọn ProseMirror khi nhấn nút toolbar
  // - Cách hoạt động : Chặn mousedown mặc định (trừ thẻ <select> cần mở dropdown)
  //                    để nút bấm (-Cột/+Cột/Bold/X²...) không làm blur ô bảng đang chọn
  const handleToolbarMouseDown = (e) => {
    if (e.target instanceof HTMLElement && e.target.closest("select")) {
      return;
    }
    e.preventDefault();
  };

  // [CƠ CHẾ]: Phòng vệ kép cho định dạng chữ (Test Case #27)
  // - Cách hoạt động : Nếu vùng chọn đang dính codeBlock (marks: "") hoặc code mark (excludes: "_")
  //                    do dữ liệu cũ copy từ ngoài trước đây, tự chuyển về paragraph/gỡ code
  //                    rồi mới bật/tắt Bold, Italic, Underline, Strike, Highlight
  const runFormatMark = (commandName) => {
    let chain = editor.chain().focus();
    if (editor.isActive("codeBlock")) {
      chain = chain.setParagraph();
    }
    if (editor.isActive("code")) {
      chain = chain.unsetCode();
    }
    if (typeof chain[commandName] === "function") {
      chain[commandName]().run();
    }
  };

  return (
    <div
      className="editor-toolbar"
      role="toolbar"
      aria-label="Công cụ soạn thảo bản thảo"
      onMouseDown={handleToolbarMouseDown}
    >
      <div className="editor-toolbar-tools">
        {/* Undo / Redo */}
        <button
          type="button"
          onClick={() => editor.chain().focus().undo().run()}
          disabled={!canEdit || !editor.can().chain().focus().undo().run()}
          className="editor-tool-btn"
          title="Hoàn tác (Ctrl+Z)"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            undo
          </span>
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().redo().run()}
          disabled={!canEdit || !editor.can().chain().focus().redo().run()}
          className="editor-tool-btn"
          title="Làm lại (Ctrl+Y)"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            redo
          </span>
        </button>

        <div className="editor-tool-sep" />

        {/* Cấp độ đề mục (Heading selector chuẩn Docs) */}
        <select
          value={currentBlockLabel}
          onChange={handleHeadingChange}
          disabled={!canEdit}
          className="editor-heading-select"
          aria-label="Kiểu đoạn văn bản"
          title="Chọn cấp tiêu đề để tự động cập nhật Cây Mục lục"
        >
          <option value="paragraph">Văn bản thường</option>
          <option value="heading-1">Chương / Mục lớn (H1)</option>
          <option value="heading-2">Mục chính (H2)</option>
          <option value="heading-3">Tiểu mục (H3)</option>
        </select>

        <div className="editor-tool-sep" />

        {/* Định dạng chữ cơ bản */}
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => runFormatMark("toggleBold")}
          className={`editor-tool-btn ${editor.isActive("bold") ? "is-active" : ""}`}
          title="In đậm (Ctrl+B)"
        >
          B
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => runFormatMark("toggleItalic")}
          className={`editor-tool-btn ${editor.isActive("italic") ? "is-active" : ""}`}
          style={{ fontStyle: "italic", fontFamily: "serif" }}
          title="In nghiêng (Ctrl+I)"
        >
          I
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => runFormatMark("toggleUnderline")}
          className={`editor-tool-btn ${editor.isActive("underline") ? "is-active" : ""}`}
          style={{ textDecoration: "underline" }}
          title="Gạch chân (Ctrl+U)"
        >
          U
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => runFormatMark("toggleStrike")}
          className={`editor-tool-btn ${editor.isActive("strike") ? "is-active" : ""}`}
          style={{ textDecoration: "line-through" }}
          title="Gạch ngang"
        >
          S
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => runFormatMark("toggleHighlight")}
          className={`editor-tool-btn ${editor.isActive("highlight") ? "is-active" : ""}`}
          title="Đánh dấu nổi bật (Highlight)"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>
            ink_highlighter
          </span>
        </button>

        {/* Chỉ số dưới / trên (cực kỳ hữu ích cho ký hiệu khoa học H2O, x^2, a_i) */}
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => editor.chain().focus().toggleSubscript().run()}
          className={`editor-tool-btn ${editor.isActive("subscript") ? "is-active" : ""}`}
          title="Chỉ số dưới (Subscript)"
        >
          X₂
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => editor.chain().focus().toggleSuperscript().run()}
          className={`editor-tool-btn ${editor.isActive("superscript") ? "is-active" : ""}`}
          title="Chỉ số trên (Superscript)"
        >
          X²
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() =>
            editor.chain().focus().unsetAllMarks().clearNodes().unsetTextAlign().run()
          }
          className="editor-tool-btn"
          title="Xóa định dạng chữ & đưa về văn bản chuẩn của web"
          aria-label="Xóa định dạng chữ"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            format_clear
          </span>
        </button>

        <div className="editor-tool-sep" />

        {/* Căn lề đoạn văn */}
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => editor.chain().focus().setTextAlign("left").run()}
          className={`editor-tool-btn ${editor.isActive({ textAlign: "left" }) ? "is-active" : ""}`}
          title="Căn trái"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            format_align_left
          </span>
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => editor.chain().focus().setTextAlign("center").run()}
          className={`editor-tool-btn ${editor.isActive({ textAlign: "center" }) ? "is-active" : ""}`}
          title="Căn giữa"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            format_align_center
          </span>
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => editor.chain().focus().setTextAlign("justify").run()}
          className={`editor-tool-btn ${editor.isActive({ textAlign: "justify" }) ? "is-active" : ""}`}
          title="Căn đều hai bên (chuẩn bài báo)"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            format_align_justify
          </span>
        </button>

        <div className="editor-tool-sep" />

        {/* Danh sách & Khối trích đoạn */}
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={`editor-tool-btn ${editor.isActive("bulletList") ? "is-active" : ""}`}
          title="Danh sách gạch đầu dòng"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            format_list_bulleted
          </span>
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          className={`editor-tool-btn ${editor.isActive("orderedList") ? "is-active" : ""}`}
          title="Danh sách đánh số"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            format_list_numbered
          </span>
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          className={`editor-tool-btn ${editor.isActive("blockquote") ? "is-active" : ""}`}
          title="Khối trích đoạn / Định nghĩa"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            format_quote
          </span>
        </button>

        <div className="editor-tool-sep" />

        {/* Chèn thành phần học thuật: Bảng số liệu, Hình ảnh, Công thức, Liên kết */}
        <button
          type="button"
          disabled={!canEdit}
          onClick={() =>
            editor
              .chain()
              .focus()
              .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
              .run()
          }
          className={`editor-tool-btn ${isTableActive ? "is-active" : ""}`}
          title="Chèn bảng số liệu 3×3"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            table_chart
          </span>
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={onOpenImageDialog}
          className="editor-tool-btn"
          title="Chèn hình minh họa + chú thích"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            image
          </span>
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={onOpenFormulaDialog}
          className="editor-tool-btn"
          style={{ fontFamily: "serif", fontWeight: 600 }}
          title="Chèn công thức toán học"
        >
          ƒ(x)
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={onOpenLinkDialog}
          className={`editor-tool-btn ${editor.isActive("link") ? "is-active" : ""}`}
          title="Chèn hoặc sửa liên kết URL"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            link
          </span>
        </button>

        {/* Thanh thao tác Bảng ngữ cảnh: chỉ hiện khi con trỏ đang nằm trong bảng */}
        {isTableActive && canEdit && (
          <div className="editor-table-mini-controls">
            <button
              type="button"
              onClick={() => editor.chain().focus().addRowAfter().run()}
              className="editor-table-mini-btn"
              title="Thêm hàng bên dưới"
            >
              +Hàng
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().deleteRow().run()}
              className="editor-table-mini-btn"
              title="Xóa hàng hiện tại"
            >
              -Hàng
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().addColumnAfter().run()}
              className="editor-table-mini-btn"
              title="Thêm cột bên phải"
            >
              +Cột
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().deleteColumn().run()}
              className="editor-table-mini-btn"
              title="Xóa cột hiện tại"
            >
              -Cột
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().deleteTable().run()}
              className="editor-table-mini-btn danger"
              title="Xóa toàn bộ bảng"
            >
              Xóa bảng
            </button>
          </div>
        )}
      </div>

      {/* Nút hành động chính nổi bật: Chèn trích dẫn từ tài liệu của dự án */}
      <div style={{ flexShrink: 0 }}>
        <button
          type="button"
          disabled={!canEdit}
          onClick={onOpenCitationModal}
          className="editor-insert-citation-btn"
          title="Chọn bài báo từ kho dự án để chèn trích dẫn vào vị trí con trỏ"
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
            format_quote
          </span>
          <span>+ Chèn trích dẫn</span>
        </button>
      </div>
    </div>
  );
};
