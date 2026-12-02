// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bộ chọn Lĩnh vực nghiên cứu hỗ trợ chọn sẵn hoặc tự tạo mới
// - Cách hoạt động : Hiển thị danh sách lĩnh vực từ /api/categories kèm tùy chọn
//                    "__CUSTOM__" để mở ô nhập tên lĩnh vực mới trực tiếp trên form
// - Lưu ý          : Dùng chung cho cả Modal Tạo mới và Modal Chỉnh sửa dự án
// --------------------------------------------------------------------------
export const CUSTOM_CATEGORY_VALUE = "__CUSTOM__";

export const CategorySelectorField = ({
  id = "project-category-field",
  label = "Lĩnh vực nghiên cứu",
  categories = [],
  selectedCategory,
  onSelectCategory,
  isCustomMode,
  onToggleCustomMode,
  customCategory,
  onCustomCategoryChange,
  disabled = false,
}) => {
  const uniqueCategories = Array.from(
    new Set(
      [...(categories || []), selectedCategory].filter(
        (item) => item && item !== CUSTOM_CATEGORY_VALUE,
      ),
    ),
  );

  return (
    <div>
      <div className="modal-field-head">
        <label htmlFor={id} className="modal-field-label" style={{ marginBottom: 0 }}>
          {label}
        </label>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onToggleCustomMode(!isCustomMode)}
          className="modal-inline-action"
        >
          {isCustomMode ? "Chọn từ danh sách có sẵn" : "+ Tự nhập lĩnh vực mới"}
        </button>
      </div>

      {!isCustomMode ? (
        <select
          id={id}
          value={selectedCategory}
          onChange={(e) => {
            if (e.target.value === CUSTOM_CATEGORY_VALUE) {
              onToggleCustomMode(true);
              return;
            }
            onSelectCategory(e.target.value);
          }}
          disabled={disabled}
          className="modal-select"
        >
          {uniqueCategories.map((catName) => (
            <option key={catName} value={catName}>
              {catName}
            </option>
          ))}
          <option value={CUSTOM_CATEGORY_VALUE}>
            + Tự nhập lĩnh vực nghiên cứu mới...
          </option>
        </select>
      ) : (
        <div className="modal-custom-cat-wrap">
          <input
            id={id}
            type="text"
            value={customCategory}
            onChange={(e) => onCustomCategoryChange(e.target.value)}
            placeholder="Nhập tên lĩnh vực mới (VD: Công nghệ Thực phẩm, Thủy văn học)..."
            maxLength={100}
            disabled={disabled}
            autoFocus
            className="modal-input"
          />
          <p className="modal-field-hint">
            Lĩnh vực mới sẽ tự động được lưu vào hệ thống để tái sử dụng cho các dự án sau.
          </p>
        </div>
      )}
    </div>
  );
};
