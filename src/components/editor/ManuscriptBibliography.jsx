import { useMemo } from "react";
import { formatAcademicCitation } from "../../utils/academic";

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tự động kết xuất danh mục Tài liệu tham khảo (References) ở cuối bản thảo
// - Cách hoạt động :
//   1. Lấy danh sách docId thực sự đang được trích dẫn từ TipTap (orderedDocIds).
//   2. Nếu chuẩn IEEE: giữ nguyên thứ tự xuất hiện đầu tiên [1], [2], ...
//   3. Nếu chuẩn APA 7th: tự động sắp xếp A-Z theo tên tác giả / chuỗi chuẩn APA,
//      KHÔNG gắn dấu chấm đầu dòng (bullet) mà dùng thụt lề treo (hanging indent).
// - Tại sao thiết kế vậy : Người nghiên cứu không cần tự gõ lại mục References hay đánh lại
//                         số khi thêm/bớt đoạn văn; đồng bộ tuyệt đối với xem bản in & PDF.
// --------------------------------------------------------------------------
export const ManuscriptBibliography = ({
  orderedDocIds = [],
  refDocMap = new Map(),
  citationStyle = "IEEE",
}) => {
  const styleUpper = String(citationStyle || "IEEE").toUpperCase();
  const isApa = styleUpper === "APA";

  const entries = useMemo(() => {
    const list = orderedDocIds.map((docId, idx) => {
      const paper = refDocMap.get(docId) || {
        researchDocumentId: docId,
        title: `Tài liệu tham khảo #${docId} (đã gỡ khỏi dự án)`,
        authors: [],
        year: null,
        venue: "OpenResearch",
      };
      const orderNum = idx + 1;
      const formattedFull = formatAcademicCitation(paper, styleUpper, orderNum);
      // Chuẩn IEEE đánh dấu [1], [2]; chuẩn APA 7th không dùng bullet trước dòng tham khảo
      const prefix = isApa ? "" : `[${orderNum}]`;
      const bodyText = isApa
        ? formattedFull
        : formattedFull.replace(/^\[\d+\]\s*/, "");

      return {
        docId,
        prefix,
        bodyText,
        sortKey: bodyText.toLowerCase(),
      };
    });

    if (isApa) {
      return [...list].sort((a, b) => a.sortKey.localeCompare(b.sortKey, "vi"));
    }
    return list;
  }, [orderedDocIds, refDocMap, styleUpper, isApa]);

  return (
    <section
      id="editor-bibliography-section"
      className={`editor-bibliography-section ${isApa ? "is-apa" : "is-ieee"} ${
        entries.length === 0 ? "is-empty" : ""
      }`}
    >
      <div className="editor-bibliography-header-row">
        <h2 className="editor-bibliography-heading">
          Tài liệu tham khảo (References)
        </h2>
        <span className="editor-bibliography-style-badge">
          {isApa ? "Chuẩn APA 7th (A–Z)" : "Chuẩn IEEE [Số]"}
        </span>
      </div>

      {entries.length === 0 ? (
        <p className="editor-bibliography-empty">
          Chưa có trích dẫn nào trong nội dung bài viết. Hãy đặt con trỏ vào văn bản và bấm{" "}
          <strong>&ldquo;+ Chèn trích dẫn&rdquo;</strong> từ danh sách tài liệu dự án ở cột phải.
        </p>
      ) : (
        <div className={`editor-bibliography-list ${isApa ? "is-apa" : "is-ieee"}`}>
          {entries.map((entry) => (
            <div
              key={entry.docId}
              className={`editor-bibliography-item ${isApa ? "is-apa" : "is-ieee"}`}
            >
              {entry.prefix && (
                <>
                  <span className="editor-bibliography-prefix">{entry.prefix}</span>{" "}
                </>
              )}
              <span>{entry.bodyText}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
