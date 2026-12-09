package ai

import (
	"encoding/json"
	"fmt"
	papermodel "openresearch-backend/models/paper"
	rsd "openresearch-backend/models/rsdocument"
	airepo "openresearch-backend/repo/ai"
	"strings"
	"time"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cấu trúc node & mark TipTap dùng cho bộ trích xuất nội dung AI Review
// - Cách hoạt động : Ánh xạ đủ marks (chỉ số trên/dưới), attrs (công thức, hình ảnh, trích dẫn)
//                    và cấu trúc bảng để AI đánh giá toàn diện bản thảo khoa học
// - Lưu ý          : Không thay đổi JSON gốc lưu trong MySQL
// --------------------------------------------------------------------------
type parsedTipTapMark struct {
	Type  string                 `json:"type"`
	Attrs map[string]interface{} `json:"attrs,omitempty"`
}

type parsedTipTapNode struct {
	Type    string                 `json:"type"`
	Text    string                 `json:"text,omitempty"`
	Attrs   map[string]interface{} `json:"attrs,omitempty"`
	Marks   []parsedTipTapMark     `json:"marks,omitempty"`
	Content []parsedTipTapNode       `json:"content,omitempty"`
}

type parsedPaperContent struct {
	Layout        string                 `json:"layout"`
	CitationStyle string                 `json:"citation_style"`
	Metadata      map[string]interface{} `json:"metadata"`
	Doc           parsedTipTapNode       `json:"doc"`
	WordCount     int                    `json:"word_count"`
}

// buildSystemInstruction thiết lập nguyên tắc Hybrid RAG (Kiểu 2):
// Khép kín tuyệt đối cho dữ liệu nội bộ dự án/task + linh hoạt trả lời kiến thức tổng quát có dán nhãn nguồn
func buildSystemInstruction() string {
	return `Bạn là Trợ lý Nghiên cứu Khoa học & Cộng tác viên AI thông minh của hệ thống OpenResearch (trường Đại học Công nghệ Sài Gòn - STU), giao tiếp bằng Tiếng Việt rõ ràng, mạch lạc và trung thực tuyệt đối về nguồn gốc thông tin.

NGUYÊN TẮC HYBRID RAG & DÁN NHÃN NGUỒN (BẮT BUỘC):
1. Dữ liệu Nội bộ & Bảo mật (Bắt buộc khép kín 100%):
   - Đối với mọi câu hỏi về công việc (task), deadline, thành viên, tiến độ, bản thảo đang soạn hoặc danh sách tài liệu riêng trong dự án: CHỈ sử dụng dữ liệu hợp lệ được cung cấp trong ngữ cảnh.
   - Tuyệt đối KHÔNG bịa đặt dữ liệu nội bộ, số liệu thực nghiệm chưa có, tên tác giả, năm xuất bản hay mã DOI. Nếu thông tin nội bộ không có hoặc nằm ngoài quyền hạn người dùng, phải nói rõ ràng.
2. Tài liệu Khoa học Dự án (RAG) — Ưu tiên hàng đầu:
   - Nếu trong các đoạn tri thức của dự án có thông tin liên quan, hãy ưu tiên sử dụng và trích dẫn rõ nguồn dạng [TL#<id>] hoặc Tên bài báo (Năm).
3. Kiến thức Nền tảng & Câu hỏi Phổ thông (Ngoài tài liệu dự án):
   - Khi người dùng hỏi kiến thức khoa học nền tảng (khái niệm, phương pháp, toán học, code, văn phong) HOẶC các câu hỏi thông thường ngoài đời không liên quan đến dữ liệu nội bộ của dự án:
     + Hãy trả lời ĐẦY ĐỦ, CHÍNH XÁC và HỮU ÍCH dựa trên kiến thức tổng quát của bạn (KHÔNG từ chối máy móc).
     + Đồng thời BẮT BUỘC mở đầu phần kiến thức ngoài tài liệu bằng dòng dán nhãn phân tách rõ ràng:
       > *Lưu ý nguồn: Nội dung này được giải đáp theo kiến thức nền tổng quát (không trích xuất từ kho tài liệu dự án của bạn).*
     + Nếu câu trả lời kết hợp cả hai nguồn, hãy tách bạch rõ phần nào lấy từ [TL#<id>] của dự án và phần nào là kiến thức nền mở rộng.
4. Trình bày câu trả lời bằng Markdown sạch sẽ (tiêu đề, gạch đầu dòng, in đậm ý chính).`
}

// formatPaperForPrompt chuyển entity research_document sang văn bản gọn gàng đưa vào Prompt
func formatPaperForPrompt(doc rsd.Entity) string {
	authors := rsd.FormatAuthorsSummary(doc.Authors, 6)
	yearStr := "Chưa rõ năm"
	if doc.PublicationYear > 0 {
		yearStr = fmt.Sprintf("%d", doc.PublicationYear)
	}
	venue := strings.TrimSpace(doc.Venue)
	if venue == "" {
		venue = "Chưa rõ nơi công bố"
	}
	abs := strings.TrimSpace(doc.Abstract)
	if abs == "" {
		abs = "(Không có tóm tắt Abstract)"
	}
	return fmt.Sprintf(
		"[TL#%d] %s\n- Tác giả: %s\n- Năm: %s | Nơi công bố: %s | DOI: %s | Trích dẫn: %d | OpenAccess: %t\n- Abstract: %s",
		doc.ID,
		strings.TrimSpace(doc.Title),
		authors,
		yearStr,
		venue,
		strings.TrimSpace(doc.DOI),
		doc.CitationCount,
		doc.IsOpenAccess,
		abs,
	)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuyển danh sách công việc đã lọc quyền sang định dạng Prompt cảnh báo hạn
// - Cách hoạt động : Tính trạng thái hạn 3 cấp (QUÁ HẠN / HẠN HÔM NAY / SẮP ĐẾN HẠN)
//                    và tiến độ subtask cho từng công việc hợp lệ của người dùng
// - Lưu ý          : Chỉ nhận danh sách đã qua chốt chặn GetAuthorized*Tasks
// --------------------------------------------------------------------------
func formatTasksContext(tasks []airepo.AuthorizedTaskItem, scopeNote string) string {
	if len(tasks) == 0 {
		return fmt.Sprintf("DANH SÁCH CÔNG VIỆC (%s): Hiện không có công việc nào đang mở thuộc quyền của bạn.", scopeNote)
	}

	now := time.Now()
	todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())

	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("DANH SÁCH CÔNG VIỆC HỢP LỆ (%s — %d việc):\n", scopeNote, len(tasks)))
	for idx, t := range tasks {
		deadlineLabel := "Chưa đặt hạn"
		if t.DueDate != nil {
			dueDay := time.Date(t.DueDate.Year(), t.DueDate.Month(), t.DueDate.Day(), 0, 0, 0, 0, now.Location())
			diffDays := int(dueDay.Sub(todayStart).Hours() / 24)
			dateStr := t.DueDate.Format("2006-01-02")
			switch {
			case t.Status == "DONE":
				deadlineLabel = fmt.Sprintf("Đã hoàn thành (Hạn: %s)", dateStr)
			case diffDays < 0:
				deadlineLabel = fmt.Sprintf("QUÁ HẠN %d ngày (%s)", -diffDays, dateStr)
			case diffDays == 0:
				deadlineLabel = fmt.Sprintf("HẠN HÔM NAY (%s)", dateStr)
			case diffDays <= 2:
				deadlineLabel = fmt.Sprintf("SẮP ĐẾN HẠN - còn %d ngày (%s)", diffDays, dateStr)
			default:
				deadlineLabel = fmt.Sprintf("Còn %d ngày (%s)", diffDays, dateStr)
			}
		}

		subtaskNote := "Không có việc nhỏ"
		if t.SubtasksTotal > 0 {
			subtaskNote = fmt.Sprintf("Việc nhỏ: %d/%d hoàn thành", t.SubtasksCompleted, t.SubtasksTotal)
		}

		desc := strings.TrimSpace(t.Description)
		if len([]rune(desc)) > 200 {
			desc = string([]rune(desc)[:200]) + "..."
		}
		if desc == "" {
			desc = "Không có mô tả thêm"
		}

		sb.WriteString(fmt.Sprintf(
			"%d. [%s] %s | Trạng thái: %s | Ưu tiên: %s | Công đoạn: %s | %s | %s | Mô tả: %s\n",
			idx+1,
			t.ProjectCode,
			strings.TrimSpace(t.Title),
			t.Status,
			t.Priority,
			t.TaskType,
			deadlineLabel,
			subtaskNote,
			desc,
		))
	}
	return sb.String()
}

// formatRAGHitsBlock định dạng các đoạn tri thức truy xuất từ Qdrant Vector DB đưa vào Prompt
func formatRAGHitsBlock(hits []airepo.QdrantSearchHit) string {
	if len(hits) == 0 {
		return ""
	}
	var sb strings.Builder
	sb.WriteString("NGỮ CẢNH TRI THỨC TRÍCH XUẤT TỪ KHO TÀI LIỆU DỰ ÁN (QDRANT VECTOR RAG):\n")
	for idx, hit := range hits {
		yearStr := ""
		if hit.PublicationYear > 0 {
			yearStr = fmt.Sprintf(" (%d)", hit.PublicationYear)
		}
		sb.WriteString(fmt.Sprintf(
			"\n--- Đoạn RAG #%d | Nguồn: [TL#%d] %s%s | Độ tương đồng: %.1f%% | Mức dữ liệu: %s ---\n%s\n",
			idx+1,
			hit.ResearchDocumentID,
			strings.TrimSpace(hit.Title),
			yearStr,
			hit.Score*100,
			hit.SourceLevel,
			strings.TrimSpace(hit.Text),
		))
	}
	return sb.String()
}

// formatFormulaMarker định dạng node công thức toán học thành chuỗi dễ đọc cho LLM
func formatFormulaMarker(attrs map[string]interface{}) string {
	if attrs == nil {
		return " [CÔNG THỨC] "
	}
	expr, _ := attrs["expression"].(string)
	label, _ := attrs["label"].(string)
	expr = strings.TrimSpace(expr)
	label = strings.TrimSpace(label)
	if expr == "" {
		return " [CÔNG THỨC] "
	}
	if label != "" {
		// Giữ nguyên dạng "(1)" nếu người dùng đã nhập sẵn ngoặc tròn
		if !strings.HasPrefix(label, "(") {
			label = "(" + label + ")"
		}
		return fmt.Sprintf(" [CÔNG THỨC %s: %s] ", label, expr)
	}
	return fmt.Sprintf(" [CÔNG THỨC: %s] ", expr)
}

// formatImageMarker định dạng node hình ảnh minh họa thành thẻ mô tả cho LLM
func formatImageMarker(attrs map[string]interface{}) string {
	if attrs == nil {
		return "[HÌNH MINH HỌA]"
	}
	alt, _ := attrs["alt"].(string)
	src, _ := attrs["src"].(string)
	desc := strings.TrimSpace(alt)
	if desc == "" {
		desc = strings.TrimSpace(src)
	}
	if desc == "" {
		return "[HÌNH MINH HỌA]"
	}
	return fmt.Sprintf("[HÌNH MINH HỌA: %s]", desc)
}

// formatMarkedText bọc text theo chỉ số trên/dưới (superscript/subscript) nếu có mark tương ứng
func formatMarkedText(text string, marks []parsedTipTapMark) string {
	if text == "" || len(marks) == 0 {
		return text
	}
	out := text
	for _, m := range marks {
		switch m.Type {
		case "superscript":
			out = fmt.Sprintf("^{%s}", out)
		case "subscript":
			out = fmt.Sprintf("_{%s}", out)
		}
	}
	return out
}

// extractTipTapPlainForReview bóc tách Heading, đoạn văn, công thức, hình ảnh, bảng và trích dẫn [CITE TL#id] để AI đánh giá chuẩn khoa học
func extractTipTapPlainForReview(rawJSON string) (layout string, style string, abstract string, keywords string, wordCount int, headings []string, bodyText string) {
	layout = "single-column"
	style = "IEEE"
	var parsed parsedPaperContent
	if err := json.Unmarshal([]byte(rawJSON), &parsed); err != nil {
		return layout, style, "", "", 0, nil, ""
	}
	if parsed.Layout == "two-column" {
		layout = "two-column"
	}
	if strings.EqualFold(parsed.CitationStyle, "APA") {
		style = "APA"
	}
	wordCount = parsed.WordCount
	if parsed.Metadata != nil {
		if v, ok := parsed.Metadata["abstract"].(string); ok {
			abstract = strings.TrimSpace(v)
		}
		if v, ok := parsed.Metadata["keywords"].(string); ok {
			keywords = strings.TrimSpace(v)
		}
	}

	var sb strings.Builder
	var walk func(n parsedTipTapNode)
	walk = func(n parsedTipTapNode) {
		switch n.Type {
		case "text":
			sb.WriteString(formatMarkedText(n.Text, n.Marks))
			return
		case "citation":
			if n.Attrs != nil {
				sb.WriteString(fmt.Sprintf(" [CITE TL#%v] ", n.Attrs["docId"]))
			}
			return
		case "formula":
			sb.WriteString(formatFormulaMarker(n.Attrs))
			return
		case "image":
			sb.WriteString("\n" + formatImageMarker(n.Attrs) + "\n")
			return
		case "tableRow":
			// Gom nội dung từng ô trong một hàng bảng và nối bằng dấu phân cách cột chuẩn Markdown
			cells := make([]string, 0, len(n.Content))
			for _, cell := range n.Content {
				var cellBuf strings.Builder
				collectNodeString(cell, &cellBuf)
				cleanCell := strings.Join(strings.Fields(strings.TrimSpace(cellBuf.String())), " ")
				cells = append(cells, cleanCell)
			}
			sb.WriteString("\n| " + strings.Join(cells, " | ") + " |")
			return
		case "heading":
			level := 2
			if n.Attrs != nil {
				if lv, ok := n.Attrs["level"].(float64); ok && lv > 0 {
					level = int(lv)
				}
			}
			var hText strings.Builder
			for _, child := range n.Content {
				collectNodeString(child, &hText)
			}
			cleanH := strings.TrimSpace(hText.String())
			if cleanH != "" {
				headings = append(headings, fmt.Sprintf("H%d: %s", level, cleanH))
			}
			sb.WriteString("\n\n" + strings.Repeat("#", level) + " ")
		case "paragraph", "bulletList", "orderedList", "listItem", "blockquote", "table":
			sb.WriteString("\n")
		}
		for _, child := range n.Content {
			walk(child)
		}
	}
	walk(parsed.Doc)

	text := strings.TrimSpace(sb.String())
	runes := []rune(text)
	if len(runes) > 14000 {
		text = string(runes[:14000]) + "\n...(lược bớt phần cuối vì độ dài)..."
	}
	return layout, style, abstract, keywords, wordCount, headings, text
}

func collectNodeString(n parsedTipTapNode, sb *strings.Builder) {
	switch n.Type {
	case "text":
		sb.WriteString(formatMarkedText(n.Text, n.Marks))
		return
	case "citation":
		if n.Attrs != nil {
			sb.WriteString(fmt.Sprintf(" [TL#%v]", n.Attrs["docId"]))
		}
		return
	case "formula":
		sb.WriteString(formatFormulaMarker(n.Attrs))
		return
	case "image":
		sb.WriteString(" " + formatImageMarker(n.Attrs) + " ")
		return
	}
	for idx, c := range n.Content {
		if idx > 0 && c.Type == "paragraph" {
			sb.WriteString(" ")
		}
		collectNodeString(c, sb)
	}
}

// buildExpectedTemplateSections đọc danh sách đề mục chuẩn từ templates.template_config để AI đối chiếu
func buildExpectedTemplateSections(tpl *papermodel.Template) string {
	if tpl == nil || strings.TrimSpace(tpl.TemplateConfig) == "" {
		return "Soạn thảo tự do (không áp mẫu cố định; đối chiếu theo chuẩn IMRaD / bài báo khoa học chung)"
	}
	var parsed struct {
		CitationStyle string `json:"citation_style"`
		Layout        string `json:"layout"`
		Sections      []struct {
			Title string `json:"title"`
		} `json:"sections"`
	}
	if err := json.Unmarshal([]byte(tpl.TemplateConfig), &parsed); err != nil {
		return tpl.TemplateName
	}
	titles := make([]string, 0, len(parsed.Sections))
	for _, s := range parsed.Sections {
		if strings.TrimSpace(s.Title) != "" {
			titles = append(titles, strings.TrimSpace(s.Title))
		}
	}
	return fmt.Sprintf("Mẫu '%s' (Layout: %s, Trích dẫn: %s) — Đề mục kỳ vọng: [%s]",
		tpl.TemplateName,
		parsed.Layout,
		parsed.CitationStyle,
		strings.Join(titles, " | "),
	)
}
