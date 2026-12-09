package paper

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	papermodel "openresearch-backend/models/paper"
	rsd "openresearch-backend/models/rsdocument"
)

const (
	latexMaxFigureCount     = 12
	latexMaxFigureBytes     = 10 << 20 // 10 MB mỗi ảnh
	latexFigureFetchTimeout = 8 * time.Second
	latexFigureMaxRedirects = 5
)

var (
	reHeadingNumPrefix  = regexp.MustCompile(`^\s*(?:\d{1,2}(?:\.\d{1,2})+[.)]?|\d{1,2}[.)])\s+`)
	reCaptionPrefix     = regexp.MustCompile(`(?i)^\s*(?:hình|figure|fig\.?|bảng|table)\s*\d*\s*[:.\-–—]?\s*`)
	reTableCaptionStart = regexp.MustCompile(`(?i)^\s*(?:bảng|table)\s*(?:\d+[a-z]?|\b)\s*[:.\-–—]`)
	reFigureCaptionHint = regexp.MustCompile(`(?i)^\s*(?:hình|figure|fig\.?)\s*\d*`)
	reMultiBlankLines   = regexp.MustCompile(`\n{3,}`)
	reMathSpaceSub      = regexp.MustCompile(`(^|[^\\])_([A-Za-z0-9]{2,})`)
	reMathSpaceSup      = regexp.MustCompile(`(^|[^\\])\^([A-Za-z0-9]{2,})`)
	reMathFnNames       = regexp.MustCompile(`(^|[^\\A-Za-z])(log|ln|exp|sin|cos|tan|min|max|arg|lim)\s*\(`)
)

// Bảng ánh xạ ký hiệu toán học & chữ Hy Lạp Unicode sang macro LaTeX chuẩn (amsmath/amssymb)
var unicodeMathSymbolMap = map[rune]string{
	'∑': `\sum`,
	'∫': `\int`,
	'∏': `\prod`,
	'√': `\sqrt{}`,
	'∞': `\infty`,
	'∂': `\partial`,
	'∇': `\nabla`,
	'≤': `\leq`,
	'≥': `\geq`,
	'≠': `\neq`,
	'≈': `\approx`,
	'≡': `\equiv`,
	'±': `\pm`,
	'∓': `\mp`,
	'×': `\times`,
	'÷': `\div`,
	'·': `\cdot`,
	'•': `\bullet`,
	'∈': `\in`,
	'∉': `\notin`,
	'⊂': `\subset`,
	'⊆': `\subseteq`,
	'∪': `\cup`,
	'∩': `\cap`,
	'∅': `\emptyset`,
	'∀': `\forall`,
	'∃': `\exists`,
	'¬': `\neg`,
	'∧': `\land`,
	'∨': `\lor`,
	'→': `\rightarrow`,
	'←': `\leftarrow`,
	'↔': `\leftrightarrow`,
	'⇒': `\Rightarrow`,
	'⇔': `\Leftrightarrow`,
	'α': `\alpha`,
	'β': `\beta`,
	'γ': `\gamma`,
	'δ': `\delta`,
	'ε': `\epsilon`,
	'ζ': `\zeta`,
	'η': `\eta`,
	'θ': `\theta`,
	'ι': `\iota`,
	'κ': `\kappa`,
	'λ': `\lambda`,
	'μ': `\mu`,
	'µ': `\mu`,
	'ν': `\nu`,
	'ξ': `\xi`,
	'π': `\pi`,
	'ρ': `\rho`,
	'σ': `\sigma`,
	'τ': `\tau`,
	'υ': `\upsilon`,
	'φ': `\varphi`,
	'ϕ': `\phi`,
	'χ': `\chi`,
	'ψ': `\psi`,
	'ω': `\omega`,
	'Γ': `\Gamma`,
	'Δ': `\Delta`,
	'Θ': `\Theta`,
	'Λ': `\Lambda`,
	'Ξ': `\Xi`,
	'Π': `\Pi`,
	'Σ': `\Sigma`,
	'Φ': `\Phi`,
	'Ψ': `\Psi`,
	'Ω': `\Omega`,
	'ℝ': `\mathbb{R}`,
	'ℕ': `\mathbb{N}`,
	'ℤ': `\mathbb{Z}`,
	'ℚ': `\mathbb{Q}`,
	'ℂ': `\mathbb{C}`,
}

var unicodeSuperscriptMap = map[rune]string{
	'⁰': "0", '¹': "1", '²': "2", '³': "3", '⁴': "4",
	'⁵': "5", '⁶': "6", '⁷': "7", '⁸': "8", '⁹': "9",
	'⁺': "+", '⁻': "-", '⁼': "=", '⁽': "(", '⁾': ")",
	'ⁿ': "n", 'ⁱ': "i", 'ᵀ': "T",
}

var unicodeSubscriptMap = map[rune]string{
	'₀': "0", '₁': "1", '₂': "2", '₃': "3", '₄': "4",
	'₅': "5", '₆': "6", '₇': "7", '₈': "8", '₉': "9",
	'₊': "+", '₋': "-", '₌': "=", '₍': "(", '₎': ")",
	'ᵢ': "i", 'ⱼ': "j", 'ₖ': "k", 'ₙ': "n", 'ₘ': "m",
	'ₐ': "a", 'ₑ': "e", 'ₒ': "o", 'ₓ': "x",
}

// figureFetcher định nghĩa hàm tải ảnh từ xa phục vụ nhúng figures/ hoặc giả lập khi test
type figureFetcher func(ctx context.Context, rawURL string) (data []byte, ext string, err error)

type bibEntryMeta struct {
	Key    string
	DocID  uint
	HasRef bool
	Ref    rsd.ReferenceDocumentResponse
	Hint   string
}

type latexRenderContext struct {
	citationStyle   string
	layoutMode      string
	refByDocID      map[uint]rsd.ReferenceDocumentResponse
	bibKeyByDocID   map[uint]string
	bibOrdered      []*bibEntryMeta
	usedCitationIDs map[uint]bool
	figureCounter   int
	figureFiles     map[string][]byte
	warnings        []string
	fetchFigure     figureFetcher
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Xuất bản thảo thành gói dự án LaTeX (.zip) và bản xem trước
// - Cách hoạt động :
//   1. Tái sử dụng GetPaperDetail để xác thực ResearcherOnly + CheckUserMembership,
//      lấy đúng phiên bản yêu cầu (hoặc mới nhất) và danh sách tài liệu dự án.
//   2. Cho phép override layout / citation_style từ giao diện (kể cả chế độ Chỉ xem).
//   3. Biên dịch cây TipTap JSON sang main.tex, tạo references.bib, tải ảnh an toàn
//      chống SSRF vào thư mục figures/ và đóng gói thành file .zip tương thích Overleaf.
// - Lưu ý          : Không phụ thuộc thư viện ngoài; chỉ dùng thư viện chuẩn Go
// --------------------------------------------------------------------------
func (s *service) ExportPaperLaTeX(
	ctx context.Context,
	userID uint,
	projectID uint,
	paperID uint,
	versionID uint,
	layoutOverride string,
	citationStyleOverride string,
) (*papermodel.LaTeXExportResult, *ServiceError) {
	detail, svcErr := s.GetPaperDetail(ctx, userID, projectID, paperID, versionID)
	if svcErr != nil {
		return nil, svcErr
	}
	result, err := buildPaperLaTeXBundle(ctx, detail, layoutOverride, citationStyleOverride, fetchPublicFigureImage)
	if err != nil {
		return nil, &ServiceError{
			StatusCode: http.StatusInternalServerError,
			Message:    "Không thể biên dịch bản thảo sang định dạng LaTeX",
			Err:        err,
		}
	}
	return result, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Hàm thuần dựng trọn gói LaTeX (main.tex + references.bib + figures + .zip)
// - Cách hoạt động : Tách biệt hoàn toàn khỏi DB để có thể kiểm thử đơn vị độc lập
// - Lưu ý          : Luôn trả về Warnings dưới dạng slice rỗng [] thay vì nil cho JSON
// --------------------------------------------------------------------------
func buildPaperLaTeXBundle(
	ctx context.Context,
	detail *papermodel.PaperDetailResponse,
	layoutOverride string,
	citationStyleOverride string,
	fetcher figureFetcher,
) (*papermodel.LaTeXExportResult, error) {
	if detail == nil {
		return nil, errors.New("thiếu dữ liệu bản thảo")
	}
	if fetcher == nil {
		fetcher = fetchPublicFigureImage
	}

	var payload paperContentPayload
	if len(detail.ActiveVersion.Content) > 0 {
		_ = json.Unmarshal(detail.ActiveVersion.Content, &payload)
	}

	layoutMode := strings.TrimSpace(detail.Paper.Layout)
	if layoutMode == "" {
		layoutMode = strings.TrimSpace(payload.Layout)
	}
	if layoutMode != "two-column" {
		layoutMode = "single-column"
	}
	if layoutOverride == "two-column" || layoutOverride == "single-column" {
		layoutMode = layoutOverride
	}

	citationStyle := "IEEE"
	effectiveStyle := strings.TrimSpace(detail.Paper.CitationStyle)
	if effectiveStyle == "" {
		effectiveStyle = strings.TrimSpace(payload.CitationStyle)
	}
	if strings.EqualFold(effectiveStyle, "APA") {
		citationStyle = "APA"
	}
	if strings.EqualFold(strings.TrimSpace(citationStyleOverride), "APA") {
		citationStyle = "APA"
	} else if strings.EqualFold(strings.TrimSpace(citationStyleOverride), "IEEE") {
		citationStyle = "IEEE"
	}

	rctx := &latexRenderContext{
		citationStyle:   citationStyle,
		layoutMode:      layoutMode,
		refByDocID:      make(map[uint]rsd.ReferenceDocumentResponse, len(detail.ProjectReferences)),
		bibKeyByDocID:   make(map[uint]string, len(detail.ProjectReferences)+4),
		bibOrdered:      make([]*bibEntryMeta, 0, len(detail.ProjectReferences)),
		usedCitationIDs: make(map[uint]bool),
		figureFiles:     make(map[string][]byte),
		warnings:        []string{},
		fetchFigure:     fetcher,
	}
	for _, ref := range detail.ProjectReferences {
		rctx.refByDocID[ref.ResearchDocumentID] = ref
	}

	// Thu thập thứ tự trích dẫn xuất hiện trong tài liệu để đặt khóa BibTeX ổn định
	citedIDs, citedHints := collectDocCitations(payload.Doc)
	usedKeys := make(map[string]bool)
	for _, docID := range citedIDs {
		rctx.registerBibEntry(docID, citedHints[docID], usedKeys)
	}
	// Bổ sung tài liệu dự án chưa trích dẫn vào references.bib để sẵn dùng trong Overleaf
	for _, ref := range detail.ProjectReferences {
		if _, exists := rctx.bibKeyByDocID[ref.ResearchDocumentID]; !exists {
			rctx.registerBibEntry(ref.ResearchDocumentID, ref.Document.Title, usedKeys)
		}
	}

	bodyTex := rctx.renderDocBody(ctx, payload.Doc)
	mainTex := buildMainTexDocument(detail.Paper.Title, payload.Metadata, rctx, bodyTex)
	referencesBib := buildReferencesBib(rctx)

	filename := buildLatexArchiveFilename(detail.Paper.Title, citationStyle, detail.ActiveVersion.VersionNumber)
	zipBytes, err := buildOverleafZipArchive(mainTex, referencesBib, rctx.figureFiles)
	if err != nil {
		return nil, err
	}

	return &papermodel.LaTeXExportResult{
		MainTex:         mainTex,
		ReferencesBib:   referencesBib,
		ArchiveFilename: filename,
		FiguresCount:    len(rctx.figureFiles),
		Warnings:        rctx.warnings,
		ZipBytes:        zipBytes,
	}, nil
}

func (rctx *latexRenderContext) registerBibEntry(docID uint, hint string, usedKeys map[string]bool) string {
	if docID == 0 {
		return ""
	}
	if key, exists := rctx.bibKeyByDocID[docID]; exists {
		return key
	}

	ref, hasRef := rctx.refByDocID[docID]
	baseKey := buildStableBibtexKey(docID, ref, hasRef)
	uniqueKey := baseKey
	if usedKeys[uniqueKey] {
		for suffix := 'a'; suffix <= 'z'; suffix++ {
			candidate := baseKey + string(suffix)
			if !usedKeys[candidate] {
				uniqueKey = candidate
				break
			}
		}
		for n := 2; usedKeys[uniqueKey]; n++ {
			uniqueKey = fmt.Sprintf("%s_%d", baseKey, n)
		}
	}

	usedKeys[uniqueKey] = true
	rctx.bibKeyByDocID[docID] = uniqueKey
	rctx.bibOrdered = append(rctx.bibOrdered, &bibEntryMeta{
		Key:    uniqueKey,
		DocID:  docID,
		HasRef: hasRef,
		Ref:    ref,
		Hint:   strings.TrimSpace(hint),
	})
	return uniqueKey
}

func buildMainTexDocument(
	paperTitle string,
	metadata map[string]interface{},
	rctx *latexRenderContext,
	bodyTex string,
) string {
	titleText := strings.TrimSpace(paperTitle)
	if titleText == "" {
		titleText = "Bản thảo khoa học"
	}
	authorsText := extractMetadataString(metadata, "authors_text")
	affiliationsText := extractMetadataString(metadata, "affiliations_text")
	abstractText := extractMetadataString(metadata, "abstract")
	keywordsText := extractMetadataString(metadata, "keywords")

	var sb strings.Builder
	if rctx.layoutMode == "two-column" {
		sb.WriteString("\\documentclass[10pt,twocolumn,a4paper]{article}\n\n")
	} else {
		sb.WriteString("\\documentclass[11pt,a4paper]{article}\n\n")
	}

	// Cấu hình font & mã hóa đa nền tảng: mặc định pdfLaTeX (UTF-8 + T5 Tiếng Việt) hoặc XeLaTeX/LuaLaTeX
	sb.WriteString("% --- Cấu hình ngôn ngữ & font chữ (Tương thích pdfLaTeX & XeLaTeX trên Overleaf) ---\n")
	sb.WriteString("\\usepackage{iftex}\n")
	sb.WriteString("\\ifPDFTeX\n")
	sb.WriteString("  \\usepackage[utf8]{inputenc}\n")
	sb.WriteString("  \\usepackage[T5]{fontenc}\n")
	sb.WriteString("  \\usepackage[vietnamese]{babel}\n")
	sb.WriteString("\\else\n")
	sb.WriteString("  \\usepackage{fontspec}\n")
	sb.WriteString("  \\IfFontExistsTF{Times New Roman}{\\setmainfont{Times New Roman}}{\\IfFontExistsTF{Liberation Serif}{\\setmainfont{Liberation Serif}}{\\setmainfont{DejaVu Serif}}}\n")
	sb.WriteString("  \\usepackage{polyglossia}\n")
	sb.WriteString("  \\setdefaultlanguage{vietnamese}\n")
	sb.WriteString("\\fi\n\n")

	sb.WriteString("% --- Gói trình bày khổ giấy, công thức, bảng biểu, hình ảnh & liên kết ---\n")
	if rctx.layoutMode == "two-column" {
		sb.WriteString("\\usepackage[top=20mm,bottom=20mm,left=16mm,right=16mm,columnsep=7mm]{geometry}\n")
	} else {
		sb.WriteString("\\usepackage[top=22mm,bottom=22mm,left=20mm,right=20mm]{geometry}\n")
	}
	sb.WriteString("\\usepackage{amsmath,amssymb}\n")
	sb.WriteString("\\usepackage{graphicx}\n")
	sb.WriteString("\\usepackage{tabularx,array}\n")
	sb.WriteString("\\usepackage[normalem]{ulem}\n")
	sb.WriteString("\\usepackage{xcolor}\n")
	sb.WriteString("\\usepackage[hidelinks]{hyperref}\n")
	if rctx.citationStyle == "APA" {
		sb.WriteString("\\usepackage[round,authoryear]{natbib}\n")
	} else {
		sb.WriteString("\\usepackage{cite}\n")
	}
	sb.WriteString("\\newcolumntype{L}{>{\\raggedright\\arraybackslash}X}\n")
	sb.WriteString("\\setlength{\\parskip}{4pt}\n\n")

	sb.WriteString("\\title{\\textbf{" + escapeLatexText(titleText) + "}}\n")
	authorLatex := buildLatexAuthorBlock(authorsText, affiliationsText)
	if authorLatex != "" {
		sb.WriteString("\\author{" + authorLatex + "}\n")
	} else {
		sb.WriteString("\\author{}\n")
	}
	sb.WriteString("\\date{}\n\n")

	sb.WriteString("\\begin{document}\n\n")

	if rctx.layoutMode == "two-column" {
		// Ở bố cục 2 cột chuẩn IEEE, phần Tiêu đề + Tóm tắt + Từ khóa trải toàn chiều rộng đầu trang 1
		sb.WriteString("\\twocolumn[\n")
		sb.WriteString("\\begin{@twocolumnfalse}\n")
		sb.WriteString("\\maketitle\n")
		if abstractText != "" {
			sb.WriteString("\\begin{abstract}\n")
			sb.WriteString(escapeLatexText(abstractText) + "\n")
			sb.WriteString("\\end{abstract}\n")
		}
		if keywordsText != "" {
			sb.WriteString("\\par\\noindent\\textbf{Từ khóa:} " + escapeLatexText(keywordsText) + "\\par\n")
		}
		sb.WriteString("\\vspace{1.2em}\n")
		sb.WriteString("\\end{@twocolumnfalse}\n")
		sb.WriteString("]\n\n")
	} else {
		sb.WriteString("\\maketitle\n")
		if abstractText != "" {
			sb.WriteString("\\begin{abstract}\n")
			sb.WriteString(escapeLatexText(abstractText) + "\n")
			sb.WriteString("\\end{abstract}\n")
		}
		if keywordsText != "" {
			sb.WriteString("\\par\\noindent\\textbf{Từ khóa:} " + escapeLatexText(keywordsText) + "\\par\\vspace{0.8em}\n")
		}
		sb.WriteString("\n")
	}

	if strings.TrimSpace(bodyTex) != "" {
		sb.WriteString(bodyTex)
		if !strings.HasSuffix(bodyTex, "\n") {
			sb.WriteString("\n")
		}
	}

	sb.WriteString("\n")
	bibStyle := "ieeetr"
	if rctx.citationStyle == "APA" {
		bibStyle = "apalike"
	}
	if len(rctx.usedCitationIDs) > 0 {
		sb.WriteString("\\bibliographystyle{" + bibStyle + "}\n")
		sb.WriteString("\\bibliography{references}\n")
	} else {
		sb.WriteString("% Chưa phát hiện trích dẫn inline (\\cite / \\citep) trong nội dung.\n")
		sb.WriteString("% Khi bổ sung trích dẫn vào bài, hãy bỏ dấu % ở 2 dòng dưới để hiển thị Tài liệu tham khảo:\n")
		sb.WriteString("% \\bibliographystyle{" + bibStyle + "}\n")
		sb.WriteString("% \\bibliography{references}\n")
	}

	sb.WriteString("\n\\end{document}\n")
	return reMultiBlankLines.ReplaceAllString(sb.String(), "\n\n")
}

func buildLatexAuthorBlock(authorsText string, affiliationsText string) string {
	authors := strings.TrimSpace(authorsText)
	affil := strings.TrimSpace(affiliationsText)
	if authors == "" && affil == "" {
		return ""
	}
	var parts []string
	if authors != "" {
		parts = append(parts, escapeLatexText(authors))
	}
	if affil != "" {
		parts = append(parts, `{\small\textit{`+escapeLatexText(affil)+`}}`)
	}
	return strings.Join(parts, ` \\ `)
}

func (rctx *latexRenderContext) renderDocBody(ctx context.Context, doc tipTapDocNode) string {
	useH1AsSection := docHasHeadingLevel(doc.Content, 1)
	nodes := doc.Content
	var out strings.Builder

	for i := 0; i < len(nodes); i++ {
		node := nodes[i]

		switch node.Type {
		case "heading":
			out.WriteString(rctx.renderHeading(node, useH1AsSection))
			out.WriteString("\n\n")

		case "paragraph":
			// Nếu ngay sau đoạn ngắn "Bảng X: ..." là bảng thì gộp làm \caption cho bảng
			if i+1 < len(nodes) && nodes[i+1].Type == "table" {
				plain := strings.TrimSpace(extractNodePlainText(node))
				if plain != "" && utf8.RuneCountInString(plain) <= 220 && reTableCaptionStart.MatchString(plain) {
					cleanCap := strings.TrimSpace(reCaptionPrefix.ReplaceAllString(plain, ""))
					if cleanCap == "" {
						cleanCap = plain
					}
					out.WriteString(rctx.renderTable(nodes[i+1], cleanCap))
					out.WriteString("\n\n")
					i++
					continue
				}
			}

			rendered := rctx.renderParagraphOrDisplayFormula(node)
			if rendered != "" {
				out.WriteString(rendered)
				out.WriteString("\n\n")
			}

		case "bulletList":
			out.WriteString(rctx.renderList(node, false))
			out.WriteString("\n\n")

		case "orderedList":
			out.WriteString(rctx.renderList(node, true))
			out.WriteString("\n\n")

		case "blockquote":
			out.WriteString(rctx.renderBlockquote(node))
			out.WriteString("\n\n")

		case "codeBlock":
			out.WriteString(renderCodeBlock(node))
			out.WriteString("\n\n")

		case "horizontalRule":
			out.WriteString("\\par\\noindent\\rule{\\linewidth}{0.4pt}\\par\n\n")

		case "table":
			out.WriteString(rctx.renderTable(node, ""))
			out.WriteString("\n\n")

		case "image":
			captionRaw := ""
			if i+1 < len(nodes) && isFigureCaptionParagraph(nodes[i+1]) {
				captionRaw = strings.TrimSpace(extractNodePlainText(nodes[i+1]))
				i++ // Tiêu thụ đoạn chú thích ngay dưới ảnh để không in lặp 2 lần
			}
			out.WriteString(rctx.renderFigure(ctx, node, captionRaw))
			out.WriteString("\n\n")

		default:
			if len(node.Content) > 0 {
				text := strings.TrimSpace(rctx.renderInlineNodes(node.Content, false))
				if text != "" {
					out.WriteString(text + "\n\n")
				}
			}
		}
	}

	return strings.TrimSpace(out.String())
}

func (rctx *latexRenderContext) renderHeading(node tipTapDocNode, useH1AsSection bool) string {
	level := 2
	if rawLevel, ok := node.Attrs["level"].(float64); ok && rawLevel >= 1 && rawLevel <= 6 {
		level = int(rawLevel)
	}

	tex := strings.TrimSpace(rctx.renderInlineNodes(node.Content, false))
	if tex == "" {
		return ""
	}
	// Gỡ số thứ tự đánh sẵn trong tiêu đề (vd "1. Giới thiệu" -> "Giới thiệu") tránh trùng với \section
	tex = strings.TrimSpace(reHeadingNumPrefix.ReplaceAllString(tex, ""))

	cmd := `\section`
	if useH1AsSection {
		switch {
		case level <= 1:
			cmd = `\section`
		case level == 2:
			cmd = `\subsection`
		default:
			cmd = `\subsubsection`
		}
	} else {
		switch {
		case level <= 2:
			cmd = `\section`
		default:
			cmd = `\subsection`
		}
	}
	return cmd + `{` + tex + `}`
}

func (rctx *latexRenderContext) renderParagraphOrDisplayFormula(node tipTapDocNode) string {
	// Nếu đoạn chỉ chứa 1 node Formula (cùng khoảng trắng), xuất dạng phương trình hiển thị riêng dòng
	if soloFormula, ok := extractSoloFormulaNode(node); ok {
		expr := strings.TrimSpace(extractStringAttr(soloFormula.Attrs, "expression"))
		label := strings.TrimSpace(extractStringAttr(soloFormula.Attrs, "label"))
		if expr == "" {
			return ""
		}
		latexExpr := unicodeMathToLatex(expr)
		cleanLabel := strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(label, "("), ")"))
		if cleanLabel != "" {
			return "\\begin{equation}\n  " + latexExpr + " \\tag{" + escapeLatexText(cleanLabel) + "}\n\\end{equation}"
		}
		return "\\begin{equation*}\n  " + latexExpr + "\n\\end{equation*}"
	}

	inline := strings.TrimSpace(rctx.renderInlineNodes(node.Content, false))
	if inline == "" {
		return ""
	}

	align := strings.ToLower(strings.TrimSpace(extractStringAttr(node.Attrs, "textAlign")))
	switch align {
	case "center":
		return "\\begin{center}\n" + inline + "\n\\end{center}"
	case "right":
		return "\\begin{flushright}\n" + inline + "\n\\end{flushright}"
	default:
		return inline
	}
}

func (rctx *latexRenderContext) renderList(node tipTapDocNode, ordered bool) string {
	env := "itemize"
	if ordered {
		env = "enumerate"
	}
	var sb strings.Builder
	sb.WriteString("\\begin{" + env + "}\n")
	for _, item := range node.Content {
		if item.Type != "listItem" {
			continue
		}
		itemText := rctx.renderListItemContent(item)
		if itemText != "" {
			sb.WriteString("  \\item " + itemText + "\n")
		}
	}
	sb.WriteString("\\end{" + env + "}")
	return sb.String()
}

func (rctx *latexRenderContext) renderListItemContent(item tipTapDocNode) string {
	var parts []string
	for _, child := range item.Content {
		switch child.Type {
		case "paragraph":
			if t := strings.TrimSpace(rctx.renderInlineNodes(child.Content, false)); t != "" {
				parts = append(parts, t)
			}
		case "bulletList":
			parts = append(parts, rctx.renderList(child, false))
		case "orderedList":
			parts = append(parts, rctx.renderList(child, true))
		default:
			if t := strings.TrimSpace(rctx.renderInlineNodes(child.Content, false)); t != "" {
				parts = append(parts, t)
			}
		}
	}
	return strings.Join(parts, "\n")
}

func (rctx *latexRenderContext) renderBlockquote(node tipTapDocNode) string {
	var parts []string
	for _, child := range node.Content {
		if t := strings.TrimSpace(rctx.renderInlineNodes(child.Content, false)); t != "" {
			parts = append(parts, t)
		}
	}
	if len(parts) == 0 {
		return ""
	}
	return "\\begin{quote}\n" + strings.Join(parts, "\n\n") + "\n\\end{quote}"
}

func renderCodeBlock(node tipTapDocNode) string {
	raw := extractNodePlainText(node)
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	lines := strings.Split(strings.TrimRight(raw, "\r\n"), "\n")
	var sb strings.Builder
	sb.WriteString("\\begin{quote}\\ttfamily\\small\n")
	for idx, line := range lines {
		sb.WriteString(escapeLatexText(strings.TrimRight(line, "\r")))
		if idx < len(lines)-1 {
			sb.WriteString("\\\\\n")
		}
	}
	sb.WriteString("\n\\end{quote}")
	return sb.String()
}

func (rctx *latexRenderContext) renderTable(tableNode tipTapDocNode, captionText string) string {
	rows := make([]tipTapDocNode, 0, len(tableNode.Content))
	maxCols := 0
	for _, row := range tableNode.Content {
		if row.Type != "tableRow" {
			continue
		}
		rows = append(rows, row)
		colCount := 0
		for _, cell := range row.Content {
			span := extractIntAttr(cell.Attrs, "colspan", 1)
			if span < 1 {
				span = 1
			}
			colCount += span
		}
		if colCount > maxCols {
			maxCols = colCount
		}
	}
	if len(rows) == 0 || maxCols == 0 {
		return ""
	}

	colSpec := strings.Repeat("|L", maxCols) + "|"
	var sb strings.Builder
	sb.WriteString("\\begin{table}[htbp]\n")
	sb.WriteString("\\centering\n")
	if strings.TrimSpace(captionText) != "" {
		sb.WriteString("\\caption{" + escapeLatexText(captionText) + "}\n")
	}
	sb.WriteString("\\small\n")
	sb.WriteString("\\renewcommand{\\arraystretch}{1.25}\n")
	sb.WriteString("\\begin{tabularx}{\\linewidth}{" + colSpec + "}\n")
	sb.WriteString("\\hline\n")

	for _, row := range rows {
		cellTexts := make([]string, 0, maxCols)
		for _, cell := range row.Content {
			cellBody := rctx.renderTableCell(cell)
			if cell.Type == "tableHeader" && cellBody != "" {
				cellBody = `\textbf{` + cellBody + `}`
			}
			span := extractIntAttr(cell.Attrs, "colspan", 1)
			if span > 1 {
				cellBody = fmt.Sprintf(`\multicolumn{%d}{|L|}{%s}`, span, cellBody)
			}
			cellTexts = append(cellTexts, cellBody)
		}
		for len(cellTexts) < maxCols {
			cellTexts = append(cellTexts, "")
		}
		sb.WriteString(strings.Join(cellTexts, " & ") + " \\\\ \\hline\n")
	}

	sb.WriteString("\\end{tabularx}\n")
	sb.WriteString("\\end{table}")
	return sb.String()
}

func (rctx *latexRenderContext) renderTableCell(cell tipTapDocNode) string {
	var parts []string
	for _, child := range cell.Content {
		if t := strings.TrimSpace(rctx.renderInlineNodes(child.Content, true)); t != "" {
			parts = append(parts, t)
		}
	}
	return strings.Join(parts, "; ")
}

func (rctx *latexRenderContext) renderFigure(ctx context.Context, imageNode tipTapDocNode, captionRaw string) string {
	rctx.figureCounter++
	figIdx := rctx.figureCounter

	src := strings.TrimSpace(extractStringAttr(imageNode.Attrs, "src"))
	alt := strings.TrimSpace(extractStringAttr(imageNode.Attrs, "alt"))

	caption := strings.TrimSpace(captionRaw)
	if caption == "" {
		caption = alt
	}
	caption = strings.TrimSpace(reCaptionPrefix.ReplaceAllString(caption, ""))
	if caption == "" {
		caption = fmt.Sprintf("Hình minh họa %d", figIdx)
	}

	var sb strings.Builder
	sb.WriteString("\\begin{figure}[htbp]\n")
	sb.WriteString("\\centering\n")

	bundled := false
	if src != "" && len(rctx.figureFiles) < latexMaxFigureCount {
		data, ext, err := rctx.fetchFigure(ctx, src)
		if err == nil && len(data) > 0 && ext != "" {
			relPath := fmt.Sprintf("figures/fig_%d.%s", figIdx, ext)
			rctx.figureFiles[relPath] = data
			sb.WriteString(fmt.Sprintf("\\includegraphics[width=0.92\\linewidth]{%s}\n", relPath))
			bundled = true
		} else if err != nil {
			rctx.warnings = append(rctx.warnings, fmt.Sprintf("Hình %d: %s", figIdx, err.Error()))
		}
	} else if src != "" {
		rctx.warnings = append(rctx.warnings, fmt.Sprintf("Hình %d vượt quá giới hạn %d ảnh nhúng tự động.", figIdx, latexMaxFigureCount))
	}

	if !bundled {
		placeholderPath := fmt.Sprintf("figures/fig_%d.png", figIdx)
		if src != "" {
			sb.WriteString("% Nguồn ảnh gốc chưa nhúng tự động: " + strings.ReplaceAll(src, "\n", " ") + "\n")
		}
		sb.WriteString("\\fbox{\\parbox{0.88\\linewidth}{\\centering\\small\\textit{[Hình minh họa " + strconv.Itoa(figIdx) + " chưa tải được tự động — hãy tải ảnh vào \\texttt{" + escapeLatexText(placeholderPath) + "} trên Overleaf]}")
		if src != "" {
			sb.WriteString("\\\\[4pt]\\scriptsize\\ttfamily " + insertBreakHints(escapeLatexText(src)))
		}
		sb.WriteString("}}\n")
	}

	sb.WriteString("\\caption{" + escapeLatexText(caption) + "}\n")
	sb.WriteString("\\label{fig:" + strconv.Itoa(figIdx) + "}\n")
	sb.WriteString("\\end{figure}")
	return sb.String()
}

func (rctx *latexRenderContext) renderInlineNodes(nodes []tipTapDocNode, insideTable bool) string {
	if len(nodes) == 0 {
		return ""
	}
	var sb strings.Builder

	for i := 0; i < len(nodes); i++ {
		node := nodes[i]

		switch node.Type {
		case "text":
			sb.WriteString(renderTextWithMarks(node.Text, node.Marks, insideTable))

		case "hardBreak":
			sb.WriteString(" \\\\\n")

		case "formula":
			expr := strings.TrimSpace(extractStringAttr(node.Attrs, "expression"))
			label := strings.TrimSpace(extractStringAttr(node.Attrs, "label"))
			if expr != "" {
				sb.WriteString("$" + unicodeMathToLatex(expr) + "$")
				if label != "" {
					cleanLabel := strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(label, "("), ")"))
					if cleanLabel != "" {
						sb.WriteString("~(" + escapeLatexText(cleanLabel) + ")")
					}
				}
			}

		case "citation":
			// Gom nhóm các node citation đứng kề nhau (chỉ ngăn bởi khoảng trắng) thành \cite{k1,k2}
			keys := make([]string, 0, 2)
			for j := i; j < len(nodes); j++ {
				cur := nodes[j]
				if cur.Type == "citation" {
					docID := extractUintAttr(cur.Attrs, "docId")
					if docID > 0 {
						key := rctx.bibKeyByDocID[docID]
						if key == "" {
							key = fmt.Sprintf("ref_%d", docID)
						}
						rctx.usedCitationIDs[docID] = true
						keys = append(keys, key)
					}
					i = j
					continue
				}
				if cur.Type == "text" && strings.TrimSpace(cur.Text) == "" && j+1 < len(nodes) && nodes[j+1].Type == "citation" {
					continue
				}
				break
			}
			if len(keys) > 0 {
				cmd := `\cite`
				if rctx.citationStyle == "APA" {
					cmd = `\citep`
				}
				sb.WriteString(cmd + `{` + strings.Join(keys, ",") + `}`)
			}
		}
	}

	return sb.String()
}

func renderTextWithMarks(text string, marks []tipTapMark, insideTable bool) string {
	if text == "" {
		return ""
	}
	rendered := escapeLatexText(text)
	if insideTable {
		rendered = insertBreakHints(rendered)
	}

	for _, mark := range marks {
		switch mark.Type {
		case "bold":
			rendered = `\textbf{` + rendered + `}`
		case "italic":
			rendered = `\textit{` + rendered + `}`
		case "underline":
			rendered = `\underline{` + rendered + `}`
		case "strike":
			rendered = `\sout{` + rendered + `}`
		case "code":
			rendered = `\texttt{` + rendered + `}`
		case "highlight":
			rendered = `\colorbox{yellow}{` + rendered + `}`
		case "subscript":
			rendered = `\textsubscript{` + rendered + `}`
		case "superscript":
			rendered = `\textsuperscript{` + rendered + `}`
		case "link":
			href := strings.TrimSpace(extractStringAttr(mark.Attrs, "href"))
			if href != "" && (strings.HasPrefix(href, "http://") || strings.HasPrefix(href, "https://") || strings.HasPrefix(href, "mailto:")) {
				rendered = `\href{` + escapeLatexHrefURL(href) + `}{` + rendered + `}`
			}
		}
	}
	return rendered
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thoát ký tự đặc biệt LaTeX và chuyển ký hiệu toán Unicode an toàn
// - Cách hoạt động :
//   1. Ánh xạ 10 ký tự điều khiển LaTeX (\ { } $ & # ^ _ % ~) theo rune UTF-8.
//   2. Chuyển chỉ số trên/dưới Unicode (², ᵢ) thành \textsuperscript / \textsubscript
//      và chuyển ký hiệu toán Unicode (≥, α, ∑) sang chế độ toán gọn ($...$) để
//      pdflatex không bao giờ văng lỗi inputenc khi gặp ký hiệu trong văn bản thường.
// - Lưu ý          : Bảo toàn nguyên vẹn ký tự Tiếng Việt có dấu UTF-8
// --------------------------------------------------------------------------
func escapeLatexText(input string) string {
	if input == "" {
		return ""
	}
	runes := []rune(input)
	var sb strings.Builder
	sb.Grow(len(input) + 16)

	for i := 0; i < len(runes); i++ {
		r := runes[i]

		// Gom chuỗi chỉ số trên Unicode liền kề (vd "10⁻⁴" -> "10\textsuperscript{-4}")
		if sup, ok := unicodeSuperscriptMap[r]; ok {
			var group strings.Builder
			group.WriteString(sup)
			for i+1 < len(runes) {
				if nextSup, exists := unicodeSuperscriptMap[runes[i+1]]; exists {
					group.WriteString(nextSup)
					i++
				} else {
					break
				}
			}
			sb.WriteString(`\textsuperscript{` + group.String() + `}`)
			continue
		}

		// Gom chuỗi chỉ số dưới Unicode liền kề (vd "xᵢ" -> "x\textsubscript{i}")
		if sub, ok := unicodeSubscriptMap[r]; ok {
			var group strings.Builder
			group.WriteString(sub)
			for i+1 < len(runes) {
				if nextSub, exists := unicodeSubscriptMap[runes[i+1]]; exists {
					group.WriteString(nextSub)
					i++
				} else {
					break
				}
			}
			sb.WriteString(`\textsubscript{` + group.String() + `}`)
			continue
		}

		if macro, ok := unicodeMathSymbolMap[r]; ok {
			sb.WriteString("$" + macro + "$")
			continue
		}

		switch r {
		case '\\':
			sb.WriteString(`\textbackslash{}`)
		case '{':
			sb.WriteString(`\{`)
		case '}':
			sb.WriteString(`\}`)
		case '$':
			sb.WriteString(`\$`)
		case '&':
			sb.WriteString(`\&`)
		case '#':
			sb.WriteString(`\#`)
		case '^':
			sb.WriteString(`\textasciicircum{}`)
		case '_':
			sb.WriteString(`\_`)
		case '%':
			sb.WriteString(`\%`)
		case '~':
			sb.WriteString(`\textasciitilde{}`)
		case '\u00a0':
			sb.WriteRune(' ')
		case '–':
			sb.WriteString("--")
		case '—':
			sb.WriteString("---")
		case '…':
			sb.WriteString(`\ldots{}`)
		case '“':
			sb.WriteString("``")
		case '”':
			sb.WriteString("''")
		case '‘':
			sb.WriteRune('`')
		case '’':
			sb.WriteRune('\'')
		default:
			sb.WriteRune(r)
		}
	}
	return sb.String()
}

func escapeLatexHrefURL(raw string) string {
	var sb strings.Builder
	for _, r := range raw {
		switch r {
		case '%':
			sb.WriteString(`\%`)
		case '#':
			sb.WriteString(`\#`)
		case ' ':
			sb.WriteString("%20")
		default:
			sb.WriteRune(r)
		}
	}
	return sb.String()
}

// Chèn điểm ngắt dòng an toàn (\allowbreak{}) vào token dài không khoảng trắng (URL/DOI) trong ô bảng
func insertBreakHints(escaped string) string {
	if !strings.Contains(escaped, "/") && !strings.Contains(escaped, ".") && !strings.Contains(escaped, "_") {
		return escaped
	}
	tokens := strings.Split(escaped, " ")
	for idx, tok := range tokens {
		if utf8.RuneCountInString(tok) < 16 || strings.HasPrefix(tok, `\`) {
			continue
		}
		tok = strings.ReplaceAll(tok, `\_`, `\_\allowbreak{}`)
		tok = strings.ReplaceAll(tok, `/`, `/\allowbreak{}`)
		tok = strings.ReplaceAll(tok, `.`, `.\allowbreak{}`)
		tok = strings.ReplaceAll(tok, `-`, `-\allowbreak{}`)
		tokens[idx] = tok
	}
	return strings.Join(tokens, " ")
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuyển biểu thức từ FormulaNode sang cú pháp toán LaTeX hợp lệ
// - Cách hoạt động :
//   1. Giữ nguyên macro LaTeX có sẵn nếu tác giả nhập dạng TeX (vd \alpha, \frac).
//   2. Chuyển ||x|| -> \|x\|, dấu mũ kết hợp (\u0302 -> \hat{...}), chỉ số trên/dưới
//      Unicode và bảng ký hiệu toán học Unicode -> \sum, \theta, \lambda...
//   3. Bọc các cụm văn xuôi Tiếng Việt xen trong công thức (vd ", với ") bằng \text{...}.
// - Lưu ý          : Hoạt động ổn định trong môi trường $...$ lẫn \begin{equation}
// --------------------------------------------------------------------------
func unicodeMathToLatex(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	trimmed = strings.ReplaceAll(trimmed, "||", `\|`)
	trimmed = strings.ReplaceAll(trimmed, "ŷ", `\hat{y}`)
	trimmed = strings.ReplaceAll(trimmed, "x̂", `\hat{x}`)

	runes := []rune(trimmed)
	var sb strings.Builder

	for i := 0; i < len(runes); i++ {
		r := runes[i]

		// Xử lý dấu kết hợp NFD đứng ngay sau biến (vd y + \u0302 -> \hat{y})
		if i+1 < len(runes) {
			switch runes[i+1] {
			case '\u0302':
				sb.WriteString(`\hat{` + string(r) + `}`)
				i++
				continue
			case '\u0304':
				sb.WriteString(`\bar{` + string(r) + `}`)
				i++
				continue
			case '\u0303':
				sb.WriteString(`\tilde{` + string(r) + `}`)
				i++
				continue
			}
		}

		// Gom chuỗi chỉ số trên Unicode liền kề thành ^{...}
		if sup, ok := unicodeSuperscriptMap[r]; ok {
			var group strings.Builder
			group.WriteString(sup)
			for i+1 < len(runes) {
				if nextSup, exists := unicodeSuperscriptMap[runes[i+1]]; exists {
					group.WriteString(nextSup)
					i++
				} else {
					break
				}
			}
			sb.WriteString("^{" + group.String() + "}")
			continue
		}

		// Gom chuỗi chỉ số dưới Unicode liền kề thành _{...}
		if sub, ok := unicodeSubscriptMap[r]; ok {
			var group strings.Builder
			group.WriteString(sub)
			for i+1 < len(runes) {
				if nextSub, exists := unicodeSubscriptMap[runes[i+1]]; exists {
					group.WriteString(nextSub)
					i++
				} else {
					break
				}
			}
			sb.WriteString("_{" + group.String() + "}")
			continue
		}

		if macro, ok := unicodeMathSymbolMap[r]; ok {
			sb.WriteString(macro)
			if i+1 < len(runes) && (unicode.IsLetter(runes[i+1]) || unicode.IsDigit(runes[i+1])) {
				sb.WriteRune(' ')
			}
			continue
		}

		// Chuyển trọn từ/cụm văn xuôi có dấu Tiếng Việt xen trong công thức sang \text{...}
		if unicode.IsLetter(r) && !isPureMathOrModifierRune(r) && (i == 0 || runes[i-1] != '\\') {
			if endIdx, ok := matchVietnameseProseSpan(runes, i); ok {
				phrase := string(runes[i:endIdx])
				sb.WriteString(`\text{` + escapeLatexText(phrase) + `}`)
				i = endIdx - 1
				continue
			}
		}

		switch r {
		case '%':
			sb.WriteString(`\%`)
		case '&':
			sb.WriteString(`\&`)
		case '#':
			sb.WriteString(`\#`)
		default:
			sb.WriteRune(r)
		}
	}

	result := reMathSpaceSub.ReplaceAllString(sb.String(), "${1}_{$2}")
	result = reMathSpaceSup.ReplaceAllString(result, "${1}^{$2}")
	result = reMathFnNames.ReplaceAllString(result, `$1\$2(`)
	return strings.TrimSpace(result)
}

func isPureMathOrModifierRune(r rune) bool {
	if _, isMath := unicodeMathSymbolMap[r]; isMath {
		return true
	}
	if _, isSup := unicodeSuperscriptMap[r]; isSup {
		return true
	}
	if _, isSub := unicodeSubscriptMap[r]; isSub {
		return true
	}
	return false
}

func isVietnameseAccentRune(r rune) bool {
	return (r >= 0x00C0 && r <= 0x024F) || (r >= 0x1E00 && r <= 0x1EFF)
}

func matchVietnameseProseSpan(runes []rune, start int) (int, bool) {
	hasAccentWord := false
	end := start
	j := start

	for j < len(runes) {
		wordStart := j
		wordHasAccent := false
		for j < len(runes) && unicode.IsLetter(runes[j]) && !isPureMathOrModifierRune(runes[j]) {
			if isVietnameseAccentRune(runes[j]) {
				wordHasAccent = true
			}
			j++
		}
		if j == wordStart {
			break
		}
		// Nếu ký tự ngay sau từ là chỉ số toán học (vd yᵢ), đây là biến toán, không phải văn xuôi
		if j < len(runes) && isPureMathOrModifierRune(runes[j]) {
			break
		}
		if wordHasAccent {
			hasAccentWord = true
			end = j
		} else if hasAccentWord {
			end = j
		} else {
			// Chỉ gộp từ thuần ASCII đứng đầu nếu nối ngay bởi cụm Tiếng Việt có dấu trong phạm vi gần
			hasAccentLater := false
			limit := j + 32
			if limit > len(runes) {
				limit = len(runes)
			}
			for k := j; k < limit; k++ {
				cur := runes[k]
				if cur == ' ' || cur == ',' || (unicode.IsLetter(cur) && !isPureMathOrModifierRune(cur)) {
					if isVietnameseAccentRune(cur) {
						hasAccentLater = true
						break
					}
					continue
				}
				break
			}
			if !hasAccentLater {
				break
			}
			end = j
		}

		sepIdx := j
		for sepIdx < len(runes) && (runes[sepIdx] == ' ' || runes[sepIdx] == ',') {
			sepIdx++
		}
		if sepIdx == j || sepIdx >= len(runes) || !unicode.IsLetter(runes[sepIdx]) || isPureMathOrModifierRune(runes[sepIdx]) {
			break
		}
		j = sepIdx
	}

	return end, hasAccentWord && end > start
}

func buildReferencesBib(rctx *latexRenderContext) string {
	if len(rctx.bibOrdered) == 0 {
		return "% Chưa có tài liệu tham khảo nào được lưu trong dự án.\n"
	}

	var sb strings.Builder
	sb.WriteString("% Tệp tài liệu tham khảo BibTeX — Xuất từ OpenResearch\n\n")
	printedUnusedHeader := false

	for _, entry := range rctx.bibOrdered {
		if !rctx.usedCitationIDs[entry.DocID] && !printedUnusedHeader {
			sb.WriteString("% --- Tài liệu dự án chưa trích dẫn inline trong bài báo ---\n\n")
			printedUnusedHeader = true
		}

		if !entry.HasRef {
			fallbackTitle := entry.Hint
			if fallbackTitle == "" {
				fallbackTitle = fmt.Sprintf("Tai lieu tham khao #%d", entry.DocID)
			}
			sb.WriteString(fmt.Sprintf("@misc{%s,\n  title = {%s},\n  note = {Tài liệu không còn trong danh sách tham khảo của dự án}\n}\n\n",
				entry.Key, escapeBibtexValue(fallbackTitle)))
			continue
		}

		doc := entry.Ref.Document
		entryType := "article"
		docTypeLower := strings.ToLower(strings.TrimSpace(doc.DocumentType))
		if strings.Contains(docTypeLower, "proceeding") || strings.Contains(docTypeLower, "conference") {
			entryType = "inproceedings"
		} else if strings.Contains(docTypeLower, "book-chapter") || strings.Contains(docTypeLower, "incollection") {
			entryType = "incollection"
		} else if strings.Contains(docTypeLower, "book") {
			entryType = "book"
		}

		authors := parseAuthorsForBibtex(doc.Authors)
		authorsField := "Unknown"
		if len(authors) > 0 {
			authorsField = strings.Join(authors, " and ")
		}

		yearStr := "n.d."
		if doc.PublicationYear > 0 {
			yearStr = strconv.FormatUint(uint64(doc.PublicationYear), 10)
		}

		sb.WriteString(fmt.Sprintf("@%s{%s,\n", entryType, entry.Key))
		sb.WriteString(fmt.Sprintf("  author = {%s},\n", escapeBibtexValue(authorsField)))
		sb.WriteString(fmt.Sprintf("  title = {{%s}},\n", escapeBibtexValue(doc.Title)))
		if strings.TrimSpace(doc.Venue) != "" {
			venueKey := "journal"
			if entryType == "inproceedings" || entryType == "incollection" {
				venueKey = "booktitle"
			}
			sb.WriteString(fmt.Sprintf("  %s = {%s},\n", venueKey, escapeBibtexValue(doc.Venue)))
		}
		if strings.TrimSpace(doc.Volume) != "" {
			sb.WriteString(fmt.Sprintf("  volume = {%s},\n", escapeBibtexValue(doc.Volume)))
		}
		if strings.TrimSpace(doc.Issue) != "" {
			sb.WriteString(fmt.Sprintf("  number = {%s},\n", escapeBibtexValue(doc.Issue)))
		}
		pages := formatBibtexPages(doc.FirstPage, doc.LastPage)
		if pages != "" {
			sb.WriteString(fmt.Sprintf("  pages = {%s},\n", escapeBibtexValue(pages)))
		}
		if strings.TrimSpace(doc.Publisher) != "" {
			sb.WriteString(fmt.Sprintf("  publisher = {%s},\n", escapeBibtexValue(doc.Publisher)))
		}
		if strings.TrimSpace(doc.ISSN) != "" {
			sb.WriteString(fmt.Sprintf("  issn = {%s},\n", escapeBibtexValue(doc.ISSN)))
		}
		sb.WriteString(fmt.Sprintf("  year = {%s}", yearStr))
		if cleanDOI := rsd.NormalizeDOI(doc.DOI); cleanDOI != "" {
			sb.WriteString(fmt.Sprintf(",\n  doi = {%s}", escapeBibtexValue(cleanDOI)))
		} else if strings.TrimSpace(doc.DocumentURL) != "" {
			sb.WriteString(fmt.Sprintf(",\n  url = {%s}", escapeBibtexValue(doc.DocumentURL)))
		}
		sb.WriteString("\n}\n\n")
	}

	return strings.TrimRight(sb.String(), "\n") + "\n"
}

func parseAuthorsForBibtex(rawAuthorsJSON string) []string {
	normalized := rsd.NormalizeAuthorsToJSON(rawAuthorsJSON)
	var items []rsd.WorkAuthorInfo
	if err := json.Unmarshal([]byte(normalized), &items); err != nil {
		return nil
	}
	names := make([]string, 0, len(items))
	for _, item := range items {
		if n := strings.TrimSpace(item.Name); n != "" {
			names = append(names, n)
		}
	}
	return names
}

func formatBibtexPages(first string, last string) string {
	f := strings.TrimSpace(first)
	l := strings.TrimSpace(last)
	if f != "" && l != "" && f != l {
		return f + "--" + l
	}
	if f != "" {
		return f
	}
	return l
}

func escapeBibtexValue(raw string) string {
	clean := strings.TrimSpace(strings.ReplaceAll(raw, "\n", " "))
	replacer := strings.NewReplacer(
		`\`, `\textbackslash{}`,
		`&`, `\&`,
		`%`, `\%`,
		`$`, `\$`,
		`#`, `\#`,
		`_`, `\_`,
		`{`, `\{`,
		`}`, `\}`,
	)
	return replacer.Replace(clean)
}

func buildStableBibtexKey(docID uint, ref rsd.ReferenceDocumentResponse, hasRef bool) string {
	if !hasRef {
		return fmt.Sprintf("ref%d", docID)
	}
	doc := ref.Document
	authorPart := "ref"
	authors := parseAuthorsForBibtex(doc.Authors)
	if len(authors) > 0 {
		parts := strings.Fields(authors[0])
		lastToken := parts[len(parts)-1]
		folded := foldASCIIAlphaNum(lastToken)
		if folded != "" {
			authorPart = folded
		}
	}

	yearPart := "nd"
	if doc.PublicationYear > 0 {
		yearPart = strconv.FormatUint(uint64(doc.PublicationYear), 10)
	}

	titlePart := ""
	stopwords := map[string]bool{
		"a": true, "an": true, "the": true, "of": true, "in": true,
		"on": true, "for": true, "to": true, "and": true, "with": true,
	}
	for _, w := range strings.FieldsFunc(doc.Title, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }) {
		token := foldASCIIAlphaNum(w)
		if len(token) >= 3 && !stopwords[token] {
			titlePart = token
			break
		}
	}
	return authorPart + yearPart + titlePart
}

func buildOverleafZipArchive(mainTex string, referencesBib string, figures map[string][]byte) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	if err := writeZipTextEntry(zw, "main.tex", mainTex); err != nil {
		return nil, err
	}
	if err := writeZipTextEntry(zw, "references.bib", referencesBib); err != nil {
		return nil, err
	}
	for relPath, data := range figures {
		header := &zip.FileHeader{
			Name:     relPath,
			Method:   zip.Deflate,
			Modified: time.Now(),
		}
		fw, err := zw.CreateHeader(header)
		if err != nil {
			return nil, err
		}
		if _, err := fw.Write(data); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func writeZipTextEntry(zw *zip.Writer, name string, content string) error {
	header := &zip.FileHeader{
		Name:     name,
		Method:   zip.Deflate,
		Modified: time.Now(),
	}
	fw, err := zw.CreateHeader(header)
	if err != nil {
		return err
	}
	_, err = fw.Write([]byte(content))
	return err
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tải hình ảnh minh họa từ URL bên ngoài kèm rào chắn chống SSRF
// - Cách hoạt động :
//   1. Xác thực scheme HTTP/HTTPS, cấm localhost/.local/IP nội bộ/loopback trước
//      khi mở kết nối và kiểm tra lại toàn bộ chuỗi redirect tối đa 5 chặng.
//   2. Kiểm tra Magic Bytes thực tế của luồng byte (chỉ nhận PNG, JPEG, PDF vì
//      latex/pdflatex hỗ trợ nhúng trực tiếp qua \includegraphics).
// - Lưu ý          : Nếu tải thất bại hoặc bị chặn SSRF, caller sẽ tạo khung giữ chỗ
//                    an toàn để người dùng vẫn biên dịch main.tex không lỗi
// --------------------------------------------------------------------------
func fetchPublicFigureImage(ctx context.Context, rawURL string) ([]byte, string, error) {
	parsedURL, err := validatePublicHTTPImageURL(ctx, rawURL)
	if err != nil {
		return nil, "", err
	}

	reqCtx, cancel := context.WithTimeout(ctx, latexFigureFetchTimeout)
	defer cancel()

	client := &http.Client{
		Timeout: latexFigureFetchTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= latexFigureMaxRedirects {
				return errors.New("chuyển hướng URL ảnh quá giới hạn")
			}
			_, rErr := validatePublicHTTPImageURL(req.Context(), req.URL.String())
			return rErr
		},
	}

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, parsedURL.String(), nil)
	if err != nil {
		return nil, "", fmt.Errorf("không thể khởi tạo request tải ảnh")
	}
	req.Header.Set("User-Agent", "OpenResearch-LaTeXExporter/1.0 (+https://openalex.org)")
	req.Header.Set("Accept", "image/png,image/jpeg,application/pdf,*/*;q=0.5")

	resp, err := client.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("không thể tải ảnh từ nguồn ngoài (%v)", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", fmt.Errorf("máy chủ ảnh phản hồi mã %d", resp.StatusCode)
	}

	limited := io.LimitReader(resp.Body, int64(latexMaxFigureBytes)+1)
	rawBytes, err := io.ReadAll(limited)
	if err != nil {
		return nil, "", fmt.Errorf("lỗi đọc dữ liệu ảnh (%v)", err)
	}
	if len(rawBytes) > latexMaxFigureBytes {
		return nil, "", fmt.Errorf("dung lượng ảnh vượt quá 10 MB")
	}

	ext := detectLatexSupportedImageExt(rawBytes)
	if ext == "" {
		return nil, "", fmt.Errorf("định dạng ảnh không thuộc PNG/JPEG/PDF mà LaTeX hỗ trợ trực tiếp")
	}
	return rawBytes, ext, nil
}

func detectLatexSupportedImageExt(data []byte) string {
	if len(data) >= 8 && bytes.Equal(data[:8], []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}) {
		return "png"
	}
	if len(data) >= 3 && data[0] == 0xff && data[1] == 0xd8 && data[2] == 0xff {
		return "jpg"
	}
	if len(data) >= 5 && bytes.Equal(data[:5], []byte("%PDF-")) {
		return "pdf"
	}
	return ""
}

func validatePublicHTTPImageURL(ctx context.Context, rawURL string) (*url.URL, error) {
	trimmed := strings.TrimSpace(rawURL)
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return nil, errors.New("địa chỉ ảnh không hợp lệ")
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return nil, errors.New("chỉ hỗ trợ URL ảnh công khai HTTP/HTTPS")
	}
	host := strings.TrimSpace(parsed.Hostname())
	if host == "" {
		return nil, errors.New("URL ảnh thiếu tên miền")
	}
	lowerHost := strings.ToLower(host)
	if lowerHost == "localhost" || strings.HasSuffix(lowerHost, ".localhost") ||
		strings.HasSuffix(lowerHost, ".local") || strings.HasSuffix(lowerHost, ".internal") {
		return nil, errors.New("từ chối truy cập tên miền nội bộ (chính sách bảo mật SSRF)")
	}

	if ip := net.ParseIP(host); ip != nil {
		if isBlockedImageIP(ip) {
			return nil, errors.New("từ chối truy cập địa chỉ IP nội bộ/loopback (chính sách bảo mật SSRF)")
		}
		return parsed, nil
	}

	lookupCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupIP(lookupCtx, "ip", host)
	if err != nil || len(ips) == 0 {
		return nil, errors.New("không phân giải được tên miền nguồn ảnh")
	}
	for _, ip := range ips {
		if isBlockedImageIP(ip) {
			return nil, errors.New("từ chối truy cập địa chỉ IP nội bộ (chính sách bảo mật SSRF)")
		}
	}
	return parsed, nil
}

func isBlockedImageIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return true
	}
	if ipv4 := ip.To4(); ipv4 != nil && ipv4[0] == 100 && ipv4[1] >= 64 && ipv4[1] <= 127 {
		return true
	}
	return false
}

// --- Các hàm phụ trợ duyệt cây TipTap AST & định danh file ---

func collectDocCitations(doc tipTapDocNode) ([]uint, map[uint]string) {
	var ordered []uint
	seen := make(map[uint]bool)
	hints := make(map[uint]string)

	var walk func(node tipTapDocNode)
	walk = func(node tipTapDocNode) {
		if node.Type == "citation" {
			docID := extractUintAttr(node.Attrs, "docId")
			if docID > 0 {
				if !seen[docID] {
					seen[docID] = true
					ordered = append(ordered, docID)
				}
				if title := strings.TrimSpace(extractStringAttr(node.Attrs, "title")); title != "" && hints[docID] == "" {
					hints[docID] = title
				}
			}
			return
		}
		for _, child := range node.Content {
			walk(child)
		}
	}
	walk(doc)
	return ordered, hints
}

func docHasHeadingLevel(nodes []tipTapDocNode, targetLevel int) bool {
	for _, n := range nodes {
		if n.Type == "heading" {
			if raw, ok := n.Attrs["level"].(float64); ok && int(raw) == targetLevel {
				return true
			}
		}
	}
	return false
}

func isFigureCaptionParagraph(node tipTapDocNode) bool {
	if node.Type != "paragraph" {
		return false
	}
	plain := strings.TrimSpace(extractNodePlainText(node))
	if plain == "" || utf8.RuneCountInString(plain) > 320 {
		return false
	}
	align := strings.ToLower(strings.TrimSpace(extractStringAttr(node.Attrs, "textAlign")))
	return align == "center" || reFigureCaptionHint.MatchString(plain)
}

func extractSoloFormulaNode(para tipTapDocNode) (tipTapDocNode, bool) {
	var found *tipTapDocNode
	for _, child := range para.Content {
		if child.Type == "formula" {
			if found != nil {
				return tipTapDocNode{}, false
			}
			c := child
			found = &c
		} else if child.Type == "text" && strings.TrimSpace(child.Text) == "" {
			continue
		} else {
			return tipTapDocNode{}, false
		}
	}
	if found == nil {
		return tipTapDocNode{}, false
	}
	return *found, true
}

func extractNodePlainText(node tipTapDocNode) string {
	var sb strings.Builder
	var walk func(n tipTapDocNode)
	walk = func(n tipTapDocNode) {
		if n.Type == "text" {
			sb.WriteString(n.Text)
			return
		}
		for _, c := range n.Content {
			walk(c)
		}
	}
	walk(node)
	return sb.String()
}

func extractMetadataString(meta map[string]interface{}, key string) string {
	if len(meta) == 0 {
		return ""
	}
	if val, ok := meta[key].(string); ok {
		return strings.TrimSpace(val)
	}
	return ""
}

func extractStringAttr(attrs map[string]interface{}, key string) string {
	if len(attrs) == 0 {
		return ""
	}
	if val, ok := attrs[key].(string); ok {
		return val
	}
	return ""
}

func extractIntAttr(attrs map[string]interface{}, key string, fallback int) int {
	if len(attrs) == 0 {
		return fallback
	}
	switch v := attrs[key].(type) {
	case float64:
		return int(v)
	case int:
		return v
	default:
		return fallback
	}
}

func extractUintAttr(attrs map[string]interface{}, key string) uint {
	if len(attrs) == 0 {
		return 0
	}
	switch v := attrs[key].(type) {
	case float64:
		if v > 0 {
			return uint(v)
		}
	case int:
		if v > 0 {
			return uint(v)
		}
	case uint:
		return v
	case string:
		if parsed, err := strconv.ParseUint(strings.TrimSpace(v), 10, 64); err == nil {
			return uint(parsed)
		}
	}
	return 0
}

func buildLatexArchiveFilename(paperTitle string, citationStyle string, versionNumber uint) string {
	slug := foldASCIISlug(paperTitle)
	if slug == "" {
		slug = "ban_thao_khoa_hoc"
	}
	if len(slug) > 42 {
		slug = strings.Trim(slug[:42], "_-")
	}
	styleTag := "IEEE"
	if citationStyle == "APA" {
		styleTag = "APA7"
	}
	verTag := ""
	if versionNumber > 0 {
		verTag = fmt.Sprintf("_v%d", versionNumber)
	}
	return fmt.Sprintf("%s_%s%s_LaTeX.zip", slug, styleTag, verTag)
}

func foldASCIIAlphaNum(raw string) string {
	folded := foldVietnameseASCII(strings.ToLower(strings.TrimSpace(raw)))
	var sb strings.Builder
	for _, r := range folded {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			sb.WriteRune(r)
		}
	}
	return sb.String()
}

func foldASCIISlug(raw string) string {
	folded := foldVietnameseASCII(strings.TrimSpace(raw))
	var sb strings.Builder
	lastUnderscore := false
	for _, r := range folded {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			sb.WriteRune(r)
			lastUnderscore = false
		} else if !lastUnderscore && sb.Len() > 0 {
			sb.WriteRune('_')
			lastUnderscore = true
		}
	}
	return strings.Trim(sb.String(), "_")
}

var vietnameseFoldReplacer = strings.NewReplacer(
	"à", "a", "á", "a", "ả", "a", "ã", "a", "ạ", "a",
	"ă", "a", "ằ", "a", "ắ", "a", "ẳ", "a", "ẵ", "a", "ặ", "a",
	"â", "a", "ầ", "a", "ấ", "a", "ẩ", "a", "ẫ", "a", "ậ", "a",
	"À", "A", "Á", "A", "Ả", "A", "Ã", "A", "Ạ", "A",
	"Ă", "A", "Ằ", "A", "Ắ", "A", "Ẳ", "A", "Ẵ", "A", "Ặ", "A",
	"Â", "A", "Ầ", "A", "Ấ", "A", "Ẩ", "A", "Ẫ", "A", "Ậ", "A",
	"đ", "d", "Đ", "D",
	"è", "e", "é", "e", "ẻ", "e", "ẽ", "e", "ẹ", "e",
	"ê", "e", "ề", "e", "ế", "e", "ể", "e", "ễ", "e", "ệ", "e",
	"È", "E", "É", "E", "Ẻ", "E", "Ẽ", "E", "Ẹ", "E",
	"Ê", "E", "Ề", "E", "Ế", "E", "Ể", "E", "Ễ", "E", "Ệ", "E",
	"ì", "i", "í", "i", "ỉ", "i", "ĩ", "i", "ị", "i",
	"Ì", "I", "Í", "I", "Ỉ", "I", "Ĩ", "I", "Ị", "I",
	"ò", "o", "ó", "o", "ỏ", "o", "õ", "o", "ọ", "o",
	"ô", "o", "ồ", "o", "ố", "o", "ổ", "o", "ỗ", "o", "ộ", "o",
	"ơ", "o", "ờ", "o", "ớ", "o", "ở", "o", "ỡ", "o", "ợ", "o",
	"Ò", "O", "Ó", "O", "Ỏ", "O", "Õ", "O", "Ọ", "O",
	"Ô", "O", "Ồ", "O", "Ố", "O", "Ổ", "O", "Ỗ", "O", "Ộ", "O",
	"Ơ", "O", "Ờ", "O", "Ớ", "O", "Ở", "O", "Ỡ", "O", "Ợ", "O",
	"ù", "u", "ú", "u", "ủ", "u", "ũ", "u", "ụ", "u",
	"ư", "u", "ừ", "u", "ứ", "u", "ử", "u", "ữ", "u", "ự", "u",
	"Ù", "U", "Ú", "U", "Ủ", "U", "Ũ", "U", "Ụ", "U",
	"Ư", "U", "Ừ", "U", "Ứ", "U", "Ử", "U", "Ữ", "U", "Ự", "U",
	"ỳ", "y", "ý", "y", "ỷ", "y", "ỹ", "y", "ỵ", "y",
	"Ỳ", "Y", "Ý", "Y", "Ỷ", "Y", "Ỹ", "Y", "Ỵ", "Y",
)

func foldVietnameseASCII(s string) string {
	return vietnameseFoldReplacer.Replace(s)
}
