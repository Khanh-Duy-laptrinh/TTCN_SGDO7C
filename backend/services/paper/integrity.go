package paper

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"

	papermodel "openresearch-backend/models/paper"
	paperrepo "openresearch-backend/repo/paper"
)

const (
	integrityJobTimeout   = 30 * time.Second
	integrityStaleTimeout = 60 * time.Second
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bộ kiểm tra tương đồng nội bộ Hybrid (Word 5-gram + Containment + Nguyên văn)
// - Cách hoạt động :
//   1. Bóc tách văn bản sạch theo từng khối nội dung (cho CẢ bản thảo hiện tại lẫn
//      bản thảo ứng viên), thu thập danh sách tài liệu đã trích dẫn hợp lệ (CitationNode).
//   2. Chia từ UTF-8 giữ dấu Tiếng Việt kèm vị trí byte trên văn bản gốc, tạo shingle 5 từ
//      để tính: (a) Độ phủ tương đồng toàn bài (overall_score) và (b) Mức độ từng nguồn
//      (containment_score & jaccard_score).
//   3. Khớp nối các khoảng trùng liên tiếp để trả đoạn nguyên văn (giữ hoa/dấu câu)
//      giúp Frontend tô sáng đúng vị trí trong trình soạn thảo bằng Decoration.
// - Lưu ý          : Chạy 100% nội bộ không gọi API ngoài; kết quả chỉ mang tính tham khảo
// --------------------------------------------------------------------------
type IntegrityProvider interface {
	Check(ctx context.Context, draft integrityDocData, candidates []paperrepo.IntegrityCandidate) (float64, papermodel.IntegrityResult, error)
}

type localHybridV2Provider struct{}

type integrityDocData struct {
	PlainText   string
	CitedDocIDs map[uint]bool
}

type integrityWordToken struct {
	Norm      string
	StartByte int
	EndByte   int
}

var (
	integritySpaceRE = regexp.MustCompile(`\s+`)
	integrityPunctRE = regexp.MustCompile(`\s+([.,;:!?])(\s|$)`)
)

// Bảng ghép cặp cơ bản (base + 1 dấu tổ hợp) sang Unicode NFC cho Tiếng Việt & Latin mở rộng
var nfcSingleCompose = map[[2]rune]rune{
	// Dấu mũ, dấu trăng, dấu móc (â, ă, ê, ô, ơ, ư)
	{'a', '\u0302'}: 'â', {'A', '\u0302'}: 'Â',
	{'a', '\u0306'}: 'ă', {'A', '\u0306'}: 'Ă',
	{'e', '\u0302'}: 'ê', {'E', '\u0302'}: 'Ê',
	{'o', '\u0302'}: 'ô', {'O', '\u0302'}: 'Ô',
	{'o', '\u031B'}: 'ơ', {'O', '\u031B'}: 'Ơ',
	{'u', '\u031B'}: 'ư', {'U', '\u031B'}: 'Ư',
	// 5 dấu thanh trên nguyên âm không mũ/móc
	{'a', '\u0300'}: 'à', {'a', '\u0301'}: 'á', {'a', '\u0309'}: 'ả', {'a', '\u0303'}: 'ã', {'a', '\u0323'}: 'ạ',
	{'A', '\u0300'}: 'À', {'A', '\u0301'}: 'Á', {'A', '\u0309'}: 'Ả', {'A', '\u0303'}: 'Ã', {'A', '\u0323'}: 'Ạ',
	{'e', '\u0300'}: 'è', {'e', '\u0301'}: 'é', {'e', '\u0309'}: 'ẻ', {'e', '\u0303'}: 'ẽ', {'e', '\u0323'}: 'ẹ',
	{'E', '\u0300'}: 'È', {'E', '\u0301'}: 'É', {'E', '\u0309'}: 'Ẻ', {'E', '\u0303'}: 'Ẽ', {'E', '\u0323'}: 'Ẹ',
	{'i', '\u0300'}: 'ì', {'i', '\u0301'}: 'í', {'i', '\u0309'}: 'ỉ', {'i', '\u0303'}: 'ĩ', {'i', '\u0323'}: 'ị',
	{'I', '\u0300'}: 'Ì', {'I', '\u0301'}: 'Í', {'I', '\u0309'}: 'Ỉ', {'I', '\u0303'}: 'Ĩ', {'I', '\u0323'}: 'Ị',
	{'o', '\u0300'}: 'ò', {'o', '\u0301'}: 'ó', {'o', '\u0309'}: 'ỏ', {'o', '\u0303'}: 'õ', {'o', '\u0323'}: 'ọ',
	{'O', '\u0300'}: 'Ò', {'O', '\u0301'}: 'Ó', {'O', '\u0309'}: 'Ỏ', {'O', '\u0303'}: 'Õ', {'O', '\u0323'}: 'Ọ',
	{'u', '\u0300'}: 'ù', {'u', '\u0301'}: 'ú', {'u', '\u0309'}: 'ủ', {'u', '\u0303'}: 'ũ', {'u', '\u0323'}: 'ụ',
	{'U', '\u0300'}: 'Ù', {'U', '\u0301'}: 'Ú', {'U', '\u0309'}: 'Ủ', {'U', '\u0303'}: 'Ũ', {'U', '\u0323'}: 'Ụ',
	{'y', '\u0300'}: 'ỳ', {'y', '\u0301'}: 'ý', {'y', '\u0309'}: 'ỷ', {'y', '\u0303'}: 'ỹ', {'y', '\u0323'}: 'ỵ',
	{'Y', '\u0300'}: 'Ỳ', {'Y', '\u0301'}: 'Ý', {'Y', '\u0309'}: 'Ỷ', {'Y', '\u0303'}: 'Ỹ', {'Y', '\u0323'}: 'Ỵ',
	// 5 dấu thanh trên nguyên âm đã có mũ/trăng/móc
	{'â', '\u0300'}: 'ầ', {'â', '\u0301'}: 'ấ', {'â', '\u0309'}: 'ẩ', {'â', '\u0303'}: 'ẫ', {'â', '\u0323'}: 'ậ',
	{'Â', '\u0300'}: 'Ầ', {'Â', '\u0301'}: 'Ấ', {'Â', '\u0309'}: 'Ẩ', {'Â', '\u0303'}: 'Ẫ', {'Â', '\u0323'}: 'Ậ',
	{'ă', '\u0300'}: 'ằ', {'ă', '\u0301'}: 'ắ', {'ă', '\u0309'}: 'ẳ', {'ă', '\u0303'}: 'ẵ', {'ă', '\u0323'}: 'ặ',
	{'Ă', '\u0300'}: 'Ằ', {'Ă', '\u0301'}: 'Ắ', {'Ă', '\u0309'}: 'Ẳ', {'Ă', '\u0303'}: 'Ẵ', {'Ă', '\u0323'}: 'Ặ',
	{'ê', '\u0300'}: 'ề', {'ê', '\u0301'}: 'ế', {'ê', '\u0309'}: 'ể', {'ê', '\u0303'}: 'ễ', {'ê', '\u0323'}: 'ệ',
	{'Ê', '\u0300'}: 'Ề', {'Ê', '\u0301'}: 'Ế', {'Ê', '\u0309'}: 'Ể', {'Ê', '\u0303'}: 'Ễ', {'Ê', '\u0323'}: 'Ệ',
	{'ô', '\u0300'}: 'ồ', {'ô', '\u0301'}: 'ố', {'ô', '\u0309'}: 'ổ', {'ô', '\u0303'}: 'ỗ', {'ô', '\u0323'}: 'ộ',
	{'Ô', '\u0300'}: 'Ồ', {'Ô', '\u0301'}: 'Ố', {'Ô', '\u0309'}: 'Ổ', {'Ô', '\u0303'}: 'Ỗ', {'Ô', '\u0323'}: 'Ộ',
	{'ơ', '\u0300'}: 'ờ', {'ơ', '\u0301'}: 'ớ', {'ơ', '\u0309'}: 'ở', {'ơ', '\u0303'}: 'ỡ', {'ơ', '\u0323'}: 'ợ',
	{'Ơ', '\u0300'}: 'Ờ', {'Ơ', '\u0301'}: 'Ớ', {'Ơ', '\u0309'}: 'Ở', {'Ơ', '\u0303'}: 'Ỡ', {'Ơ', '\u0323'}: 'Ợ',
	{'ư', '\u0300'}: 'ừ', {'ư', '\u0301'}: 'ứ', {'ư', '\u0309'}: 'ử', {'ư', '\u0303'}: 'ữ', {'ư', '\u0323'}: 'ự',
	{'Ư', '\u0300'}: 'Ừ', {'Ư', '\u0301'}: 'Ứ', {'Ư', '\u0309'}: 'Ử', {'Ư', '\u0303'}: 'Ữ', {'Ư', '\u0323'}: 'Ự',
	// đ / Đ dạng gạch ngang tổ hợp
	{'d', '\u0335'}: 'đ', {'D', '\u0335'}: 'Đ',
}

func isCombiningToneMark(r rune) bool {
	return r == '\u0300' || r == '\u0301' || r == '\u0303' || r == '\u0309' || r == '\u0323'
}

func isCombiningShapeMark(r rune) bool {
	return r == '\u0302' || r == '\u0306' || r == '\u031B' || r == '\u0335'
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa đầu vào Kiểm tra Tương đồng về Unicode NFC Tiếng Việt (0 dependency)
// - Cách hoạt động : Xóa ký tự ẩn (\u200B..\u200D, \uFEFF, \u00AD), đổi NBSP về dấu cách,
//                    và hợp nhất tổ hợp dấu NFD (kể cả đảo thứ tự thanh/mũ) thành NFC chuẩn
// - Lưu ý          : Bắt buộc gọi TRƯỚC tokenizeIntegrityWords để byte offset StartByte/EndByte
//                    luôn khớp 100% khi cắt đoạn trích DraftExcerpt/SourceExcerpt
// --------------------------------------------------------------------------
func normalizeIntegrityInput(text string) string {
	if text == "" {
		return ""
	}
	runes := []rune(text)
	out := make([]rune, 0, len(runes))

	for i := 0; i < len(runes); {
		r := runes[i]
		// Xóa ký tự điều khiển vô hình thường lẫn khi copy từ PDF/Web
		if r == '\u200B' || r == '\u200C' || r == '\u200D' || r == '\uFEFF' || r == '\u00AD' || r == '\u2060' {
			i++
			continue
		}
		if r == '\u00A0' || r == '\u202F' || r == '\u2007' || r == '\u2009' || r == '\u200A' {
			out = append(out, ' ')
			i++
			continue
		}

		// Gom tối đa các dấu tổ hợp đi ngay sau ký tự gốc
		base := r
		j := i + 1
		var marks []rune
		for j < len(runes) && (isCombiningShapeMark(runes[j]) || isCombiningToneMark(runes[j])) {
			marks = append(marks, runes[j])
			j++
		}
		if len(marks) > 0 {
			// Ưu tiên ghép dấu mũ/trăng/móc/gạch trước để xử lý đúng cả chuỗi đảo thứ tự (vd a + nặng + mũ -> ậ)
			rem := make([]rune, 0, len(marks))
			for _, m := range marks {
				if isCombiningShapeMark(m) {
					if composed, ok := nfcSingleCompose[[2]rune{base, m}]; ok {
						base = composed
						continue
					}
				}
				rem = append(rem, m)
			}
			finalRem := make([]rune, 0, len(rem))
			for _, m := range rem {
				if composed, ok := nfcSingleCompose[[2]rune{base, m}]; ok {
					base = composed
					continue
				}
				finalRem = append(finalRem, m)
			}
			out = append(out, base)
			out = append(out, finalRem...)
			i = j
			continue
		}

		out = append(out, base)
		i++
	}
	return string(out)
}

func roundTwoDecimals(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return math.Round(v*100) / 100
}

func tokenizeIntegrityWords(text string) []integrityWordToken {
	tokens := make([]integrityWordToken, 0, len(text)/5+1)
	inWord := false
	startByte := 0

	for idx, r := range text {
		isWordRune := unicode.IsLetter(r) || unicode.IsNumber(r)
		if isWordRune {
			if !inWord {
				inWord = true
				startByte = idx
			}
			continue
		}
		if inWord {
			rawSlice := text[startByte:idx]
			tokens = append(tokens, integrityWordToken{
				Norm:      strings.ToLower(rawSlice),
				StartByte: startByte,
				EndByte:   idx,
			})
			inWord = false
		}
	}
	if inWord {
		rawSlice := text[startByte:]
		tokens = append(tokens, integrityWordToken{
			Norm:      strings.ToLower(rawSlice),
			StartByte: startByte,
			EndByte:   len(text),
		})
	}
	return tokens
}

func normalizeIntegrityText(input string) string {
	tokens := tokenizeIntegrityWords(input)
	if len(tokens) == 0 {
		return ""
	}
	parts := make([]string, len(tokens))
	for i, tok := range tokens {
		parts[i] = tok.Norm
	}
	return integritySpaceRE.ReplaceAllString(strings.Join(parts, " "), " ")
}

func integrityHashFromTokens(tokens []integrityWordToken) string {
	if len(tokens) == 0 {
		sum := sha256.Sum256([]byte(""))
		return hex.EncodeToString(sum[:])
	}
	parts := make([]string, len(tokens))
	for i, tok := range tokens {
		parts[i] = tok.Norm
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, " ")))
	return hex.EncodeToString(sum[:])
}

func buildWordShingles(tokens []integrityWordToken, size int) map[string][]int {
	result := make(map[string][]int)
	if len(tokens) == 0 {
		return result
	}
	if len(tokens) < size {
		keyParts := make([]string, len(tokens))
		for i, tok := range tokens {
			keyParts[i] = tok.Norm
		}
		result[strings.Join(keyParts, "\x00")] = []int{0}
		return result
	}
	for i := 0; i <= len(tokens)-size; i++ {
		var sb strings.Builder
		for k := 0; k < size; k++ {
			if k > 0 {
				sb.WriteByte(0)
			}
			sb.WriteString(tokens[i+k].Norm)
		}
		key := sb.String()
		result[key] = append(result[key], i)
	}
	return result
}

func jaccardShingleScore(a, b map[string][]int) float64 {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	intersection := 0
	for k := range a {
		if _, ok := b[k]; ok {
			intersection++
		}
	}
	union := len(a) + len(b) - intersection
	if union == 0 {
		return 0
	}
	return roundTwoDecimals(float64(intersection) / float64(union) * 100)
}

func findMatchingSourceSlice(
	draftTokens []integrityWordToken,
	runStart, runEnd int,
	candText string,
	candTokens []integrityWordToken,
	candShingles map[string][]int,
	shingleSize int,
) string {
	if len(candTokens) == 0 || runEnd < runStart {
		return ""
	}
	window := shingleSize
	if runEnd-runStart+1 < window {
		window = runEnd - runStart + 1
	}
	if window <= 0 {
		return ""
	}
	var sb strings.Builder
	for k := 0; k < window; k++ {
		if k > 0 {
			sb.WriteByte(0)
		}
		sb.WriteString(draftTokens[runStart+k].Norm)
	}
	positions := candShingles[sb.String()]
	if len(positions) == 0 {
		return ""
	}

	bestStart := positions[0]
	bestLen := window
	for _, pos := range positions {
		di := runStart
		ci := pos
		matched := 0
		for di <= runEnd && ci < len(candTokens) && draftTokens[di].Norm == candTokens[ci].Norm {
			matched++
			di++
			ci++
		}
		if matched >= bestLen {
			bestLen = matched
			bestStart = pos
		}
	}
	endIdx := bestStart + bestLen - 1
	if endIdx >= len(candTokens) {
		endIdx = len(candTokens) - 1
	}
	snippet := strings.TrimSpace(candText[candTokens[bestStart].StartByte:candTokens[endIdx].EndByte])
	return snippet
}

func extractContiguousMatches(
	draftText string,
	draftTokens []integrityWordToken,
	matchedFlags []bool,
	candText string,
	candTokens []integrityWordToken,
	candShingles map[string][]int,
	shingleSize int,
) []papermodel.IntegrityExcerptMatch {
	matches := make([]papermodel.IntegrityExcerptMatch, 0, 5)
	seen := make(map[string]bool)

	minRunWords := 6
	if len(draftTokens) < 20 {
		minRunWords = 4
	}
	const maxWordsPerSnippet = 42

	i := 0
	for i < len(matchedFlags) && len(matches) < 5 {
		if !matchedFlags[i] {
			i++
			continue
		}
		start := i
		i++
		for i < len(matchedFlags) && matchedFlags[i] {
			// Tách trích đoạn tại ranh giới xuống dòng (\n) để không gộp Heading với Paragraph
			gapBetweenTokens := draftText[draftTokens[i-1].EndByte:draftTokens[i].StartByte]
			if strings.ContainsRune(gapBetweenTokens, '\n') {
				break
			}
			i++
		}
		end := i - 1
		runLen := end - start + 1
		if runLen < minRunWords {
			continue
		}

		// Cắt các đoạn quá dài thành phân đoạn ~42 từ (ưu tiên dừng tại cuối câu) trong CÙNG 1 đoạn văn
		for subStart := start; subStart <= end && len(matches) < 5; {
			remaining := end - subStart + 1
			if remaining < minRunWords {
				break
			}
			subEnd := subStart + maxWordsPerSnippet - 1
			if remaining <= maxWordsPerSnippet+8 {
				subEnd = end
			} else {
				if subEnd > end {
					subEnd = end
				}
				// Tìm dấu kết thúc câu gần nhất trong cửa sổ [subStart+20 .. subEnd+6] để không cắt ngang cụm từ
				searchLimit := subStart + maxWordsPerSnippet + 6
				if searchLimit > end {
					searchLimit = end
				}
				for k := searchLimit; k >= subStart+20; k-- {
					eb := draftTokens[k].EndByte
					if eb < len(draftText) && (draftText[eb] == '.' || draftText[eb] == '!' || draftText[eb] == '?' || draftText[eb] == ';') {
						subEnd = k
						break
					}
				}
			}
			nextStart := subEnd + 1
			endByte := draftTokens[subEnd].EndByte
			rawExcerpt := strings.TrimSpace(draftText[draftTokens[subStart].StartByte:endByte])
			// Giữ lại dấu ngoặc đóng nếu đoạn trích có mở ngoặc tương ứng ngay sát từ cuối
			if endByte < len(draftText) && draftText[endByte] == ')' && strings.Contains(rawExcerpt, "(") && !strings.Contains(rawExcerpt, ")") {
				rawExcerpt += ")"
			}
			if len([]rune(rawExcerpt)) < 24 {
				subStart = nextStart
				continue
			}
			dedupKey := strings.ToLower(rawExcerpt)
			if seen[dedupKey] {
				subStart = nextStart
				continue
			}
			seen[dedupKey] = true

			sourceExcerpt := findMatchingSourceSlice(
				draftTokens, subStart, subEnd, candText, candTokens, candShingles, shingleSize,
			)
			matches = append(matches, papermodel.IntegrityExcerptMatch{
				DraftExcerpt:  rawExcerpt,
				SourceExcerpt: sourceExcerpt,
				MatchedWords:  subEnd - subStart + 1,
			})
			subStart = nextStart
		}
	}
	return matches
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thuật toán lõi LOCAL_HYBRID_V2 kiểm tra tương đồng văn bản Tiếng Việt
// - Cách hoạt động :
//   1. Token hóa giữ nguyên dấu Tiếng Việt -> cắt thành tập cụm 5 từ liên tiếp (5-word shingle;
//      nếu bản thảo quá ngắn < 15 từ thì dùng 3-word shingle).
//   2. Dùng mảng overallMatched[] đánh dấu từng vị trí từ trùng trên bản thảo: một từ khớp với
//      nhiều nguồn khác nhau CHỈ tính 1 lần vào OverallScore (tránh cộng dồn vượt 100%).
//   3. Với từng ứng viên (bản thảo khác trong dự án / tài liệu dự án / kho hệ thống):
//      lọc nhiễu nếu dưới ngưỡng (< 6 từ khớp hoặc < 2% khi dưới 12 từ), tính Containment % và
//      Jaccard %, rồi đối chiếu draft.CitedDocIDs để gắn cờ Đã trích dẫn (is_cited) / Chưa trích dẫn.
//   4. Giữ tối đa 25 nguồn trùng nhiều nhất sắp giảm dần theo độ trùng.
// --------------------------------------------------------------------------
func (localHybridV2Provider) Check(ctx context.Context, draft integrityDocData, candidates []paperrepo.IntegrityCandidate) (float64, papermodel.IntegrityResult, error) {
	if err := ctx.Err(); err != nil {
		return 0, papermodel.IntegrityResult{}, err
	}

	draft.PlainText = normalizeIntegrityInput(draft.PlainText)
	draftTokens := tokenizeIntegrityWords(draft.PlainText)
	result := papermodel.IntegrityResult{
		DraftWordsCount: len(draftTokens),
		Note:            "Kết quả đo theo 5-word shingling và độ phủ toàn bài trên văn bản nguyên gốc nội bộ (Abstract, Toàn văn PDF tài liệu & bản thảo cùng dự án); không đối chiếu văn bản đã dịch/diễn giải lại từ AI và không phải kết luận đạo văn.",
		Sources:         []papermodel.IntegritySource{},
	}

	if len(draftTokens) == 0 {
		result.Warning = "Bản thảo chưa có nội dung văn bản để đối chiếu."
		return 0, result, nil
	}
	if len(draftTokens) < 15 {
		result.Warning = "Nội dung bản thảo còn ngắn (dưới 15 từ), tỷ lệ tương đồng chỉ mang tính tham khảo sơ bộ."
	}

	shingleSize := 5
	if len(draftTokens) < 15 {
		shingleSize = 3
	}
	draftShingles := buildWordShingles(draftTokens, shingleSize)
	overallMatched := make([]bool, len(draftTokens))

	for _, candidate := range candidates {
		if err := ctx.Err(); err != nil {
			return 0, papermodel.IntegrityResult{}, err
		}

		switch candidate.SourceType {
		case "PAPER":
			result.PapersScanned++
		case "SYSTEM_DOC":
			result.SystemDocsScanned++
		default:
			result.RefsScanned++
		}

		candPlain := candidate.Content
		if candidate.SourceType == "PAPER" {
			// Bắt buộc bóc văn bản sạch từ JSON TipTap của bản thảo ứng viên
			candPlain = extractIntegrityDocData(candidate.Content).PlainText
		}
		candPlain = normalizeIntegrityInput(candPlain)
		if strings.TrimSpace(candPlain) == "" {
			continue
		}

		candTokens := tokenizeIntegrityWords(candPlain)
		if len(candTokens) < shingleSize {
			continue
		}
		candShingles := buildWordShingles(candTokens, shingleSize)

		sourceMatched := make([]bool, len(draftTokens))
		for sh, draftIndices := range draftShingles {
			if _, ok := candShingles[sh]; !ok {
				continue
			}
			for _, startIdx := range draftIndices {
				for offset := 0; offset < shingleSize && startIdx+offset < len(draftTokens); offset++ {
					sourceMatched[startIdx+offset] = true
				}
			}
		}

		matchedWords := 0
		for _, flag := range sourceMatched {
			if flag {
				matchedWords++
			}
		}
		if matchedWords == 0 {
			continue
		}

		containmentScore := roundTwoDecimals(float64(matchedWords) / float64(len(draftTokens)) * 100)
		// Ngưỡng lọc nhiễu thông minh: đủ ít nhất 6 từ khớp và >= 2% hoặc >= 12 từ khớp bất kể nguồn dài cỡ nào
		minWordsGate := 6
		if len(draftTokens) < 15 {
			minWordsGate = 4
		}
		if matchedWords < minWordsGate || (containmentScore < 2.0 && matchedWords < 12) {
			continue
		}

		for idx, flag := range sourceMatched {
			if flag {
				overallMatched[idx] = true
			}
		}

		jaccardScore := jaccardShingleScore(draftShingles, candShingles)
		matches := extractContiguousMatches(
			draft.PlainText, draftTokens, sourceMatched, candPlain, candTokens, candShingles, shingleSize,
		)
		excerpts := make([]string, 0, len(matches))
		for _, m := range matches {
			excerpts = append(excerpts, m.DraftExcerpt)
		}

		sourceType := candidate.SourceType
		if sourceType == "" {
			sourceType = "REFERENCE"
		}
		isCited := false
		if sourceType != "PAPER" && draft.CitedDocIDs != nil {
			isCited = draft.CitedDocIDs[candidate.ID]
		}

		result.Sources = append(result.Sources, papermodel.IntegritySource{
			Type:            sourceType,
			ID:              candidate.ID,
			Title:           strings.TrimSpace(candidate.Title),
			Score:           containmentScore,
			JaccardScore:    jaccardScore,
			MatchedWords:    matchedWords,
			IsCited:         isCited,
			DOI:             strings.TrimSpace(candidate.DOI),
			PublicationYear: candidate.PublicationYear,
			Excerpts:        excerpts,
			Matches:         matches,
		})
	}

	sort.Slice(result.Sources, func(i, j int) bool {
		if result.Sources[i].Score != result.Sources[j].Score {
			return result.Sources[i].Score > result.Sources[j].Score
		}
		return result.Sources[i].MatchedWords > result.Sources[j].MatchedWords
	})

	if len(result.Sources) > 25 {
		result.Sources = result.Sources[:25]
	}

	overallWords := 0
	for _, flag := range overallMatched {
		if flag {
			overallWords++
		}
	}
	result.MatchedWordsCount = overallWords
	result.OverallScore = roundTwoDecimals(float64(overallWords) / float64(len(draftTokens)) * 100)
	result.SourcesCount = len(result.Sources)

	for _, src := range result.Sources {
		if src.Score > result.MaxSourceScore {
			result.MaxSourceScore = src.Score
		}
		if src.IsCited {
			result.CitedSourcesCount++
		} else {
			result.UncitedSourcesCount++
		}
	}

	return result.OverallScore, result, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bóc văn bản sạch theo khối TipTap & ghi nhận danh sách CitationNode
// - Cách hoạt động : Ghép liền inline spans trong 1 đoạn (tránh cắt chữ bold/subscript),
//                    tách từng đoạn/tiêu đề/ô bảng bằng dấu xuống dòng và ghi lại docId đã trích
// - Lưu ý          : Chạy thống nhất cho cả bản thảo hiện tại lẫn bản thảo ứng viên
// --------------------------------------------------------------------------
func extractIntegrityDocData(raw string) integrityDocData {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return integrityDocData{CitedDocIDs: map[uint]bool{}}
	}

	var parsed paperContentPayload
	if !json.Valid([]byte(trimmed)) || json.Unmarshal([]byte(trimmed), &parsed) != nil {
		return integrityDocData{PlainText: raw, CitedDocIDs: map[uint]bool{}}
	}

	citedMap := make(map[uint]bool)
	blocks := make([]string, 0, 32)

	if parsed.Metadata != nil {
		if abs, ok := parsed.Metadata["abstract"].(string); ok && strings.TrimSpace(abs) != "" {
			blocks = append(blocks, strings.TrimSpace(abs))
		}
	}

	var collectInline func(node tipTapDocNode, sb *strings.Builder)
	collectInline = func(node tipTapDocNode, sb *strings.Builder) {
		switch node.Type {
		case "text":
			sb.WriteString(node.Text)
			return
		case "hardBreak":
			sb.WriteString(" ")
			return
		case "formula":
			if node.Attrs != nil {
				if expr, ok := node.Attrs["expression"].(string); ok && strings.TrimSpace(expr) != "" {
					sb.WriteString(" ")
					sb.WriteString(strings.TrimSpace(expr))
					sb.WriteString(" ")
				}
			}
			return
		case "citation":
			if node.Attrs != nil {
				var docID uint
				switch v := node.Attrs["docId"].(type) {
				case float64:
					if v > 0 {
						docID = uint(v)
					}
				case int:
					if v > 0 {
						docID = uint(v)
					}
				}
				if docID > 0 {
					citedMap[docID] = true
				}
			}
			sb.WriteString(" ")
			return
		case "aiSuggestion":
			if node.Attrs != nil {
				if orig, ok := node.Attrs["originalText"].(string); ok && strings.TrimSpace(orig) != "" {
					sb.WriteString(orig)
				}
			}
			return
		}
		for _, child := range node.Content {
			collectInline(child, sb)
		}
	}

	var walkBlocks func(node tipTapDocNode)
	walkBlocks = func(node tipTapDocNode) {
		switch node.Type {
		case "paragraph", "heading", "blockquote", "codeBlock":
			var sb strings.Builder
			collectInline(node, &sb)
			clean := integritySpaceRE.ReplaceAllString(strings.TrimSpace(sb.String()), " ")
			clean = integrityPunctRE.ReplaceAllString(clean, "$1$2")
			if clean != "" {
				blocks = append(blocks, clean)
			}
			return
		case "image":
			if node.Attrs != nil {
				if alt, ok := node.Attrs["alt"].(string); ok && strings.TrimSpace(alt) != "" {
					blocks = append(blocks, strings.TrimSpace(alt))
				}
			}
			return
		case "aiSuggestion":
			if node.Attrs != nil {
				if orig, ok := node.Attrs["originalText"].(string); ok && strings.TrimSpace(orig) != "" {
					blocks = append(blocks, strings.TrimSpace(orig))
				}
			}
			return
		}
		for _, child := range node.Content {
			walkBlocks(child)
		}
	}

	walkBlocks(parsed.Doc)
	return integrityDocData{
		PlainText:   normalizeIntegrityInput(strings.Join(blocks, "\n")),
		CitedDocIDs: citedMap,
	}
}

func extractIntegrityPlainText(raw string) string {
	return extractIntegrityDocData(raw).PlainText
}

func integrityHash(text string) string {
	return integrityHashFromTokens(tokenizeIntegrityWords(normalizeIntegrityInput(text)))
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Khởi tạo / tái sử dụng báo cáo tương đồng và xử lý bất đồng bộ
// - Cách hoạt động :
//   1. Xác thực thành viên dự án + bản thảo + phiên bản + thu hồi job kẹt quá 60s.
//   2. Tính content_hash và corpus_hash; trả ngay báo cáo cũ nếu cả 2 còn khớp và !force.
//   3. Tạo row PENDING rồi chạy goroutine nền (timeout 30s) để chuyển PROCESSING -> COMPLETED/FAILED.
// - Lưu ý          : Trả về bản ghi trạng thái ngay để UI polling mượt và không giữ kết nối HTTP
// --------------------------------------------------------------------------
func (s *service) StartIntegrityCheck(
	ctx context.Context,
	userID, projectID, paperID uint,
	req papermodel.StartIntegrityCheckRequest,
) (*papermodel.IntegrityCheckResponse, bool, *ServiceError) {
	if _, svcErr := s.requireProjectMembership(ctx, projectID, userID); svcErr != nil {
		return nil, false, svcErr
	}
	if _, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID); err != nil {
		return nil, false, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy bản thảo trong dự án"}
	}

	versionID := req.VersionID
	if versionID == 0 {
		latest, latestErr := s.paperRepo.FindLatestVersionByPaper(ctx, paperID)
		if latestErr != nil {
			return nil, false, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy phiên bản cần kiểm tra"}
		}
		versionID = latest.ID
	}
	version, err := s.paperRepo.FindVersionByID(ctx, paperID, versionID)
	if err != nil {
		return nil, false, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy phiên bản cần kiểm tra"}
	}

	scope := papermodel.NormalizeIntegrityScope(req.Scope)
	_ = s.paperRepo.MarkStaleProcessingFailed(ctx, paperID, versionID, integrityStaleTimeout)

	draftDoc := extractIntegrityDocData(version.Content)
	draftTokens := tokenizeIntegrityWords(draftDoc.PlainText)
	contentHash := integrityHashFromTokens(draftTokens)

	corpusHash, err := s.paperRepo.GetIntegrityCorpusFingerprint(ctx, projectID, paperID, userID, scope)
	if err != nil {
		return nil, false, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể xác định kho đối chiếu nội bộ", Err: err}
	}

	if !req.Force {
		reusable, findErr := s.paperRepo.FindLatestReusableIntegrityCheck(
			ctx, versionID, papermodel.IntegrityProviderLocalV2, scope, contentHash, corpusHash,
		)
		if findErr != nil {
			return nil, false, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải lịch sử kiểm tra tương đồng", Err: findErr}
		}
		if reusable != nil {
			resp := reusable.Response(contentHash, corpusHash)
			s.maskRestrictedIntegritySources(ctx, projectID, userID, &resp)
			return &resp, true, nil
		}
	}

	row := &papermodel.IntegrityCheck{
		PaperID:     paperID,
		VersionID:   versionID,
		RequestedBy: userID,
		Provider:    papermodel.IntegrityProviderLocalV2,
		Scope:       scope,
		ContentHash: contentHash,
		CorpusHash:  corpusHash,
		Status:      papermodel.IntegrityStatusPending,
		WordCount:   uint(len(draftTokens)),
		ResultJSON:  `{}`,
	}
	if err := s.paperRepo.CreateIntegrityCheck(ctx, row); err != nil {
		return nil, false, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể khởi tạo tác vụ kiểm tra tương đồng", Err: err}
	}

	go s.runIntegrityCheckAsync(row.ID, projectID, paperID, userID, version.Content, scope)

	resp := row.Response(contentHash, corpusHash)
	return &resp, false, nil
}

func (s *service) runIntegrityCheckAsync(checkID, projectID, paperID, userID uint, versionContent, scope string) {
	ctx, cancel := context.WithTimeout(context.Background(), integrityJobTimeout)
	defer cancel()
	defer func() {
		if r := recover(); r != nil {
			_ = s.paperRepo.FinishIntegrityCheck(
				ctx, checkID, papermodel.IntegrityStatusFailed, 0, 0, 0, `{}`,
				fmt.Sprintf("Lỗi không mong muốn khi đối chiếu nội dung: %v", r),
			)
		}
	}()

	_ = s.executeIntegrityCheckJob(ctx, checkID, projectID, paperID, userID, versionContent, scope)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thi job quét tương đồng bất đồng bộ trong Goroutine riêng (có bảo vệ timeout/panic)
// - Cách hoạt động : Khóa trạng thái PROCESSING -> bóc văn bản & CitationNode của bản thảo
//                    -> tải ứng viên nội bộ (tuyệt đối không gửi bản thảo ra Internet)
//                    -> chạy localHybridV2Provider.Check() -> ghi COMPLETED hoặc FAILED.
// --------------------------------------------------------------------------
func (s *service) executeIntegrityCheckJob(ctx context.Context, checkID, projectID, paperID, userID uint, versionContent, scope string) error {
	claimed, err := s.paperRepo.MarkIntegrityProcessing(ctx, checkID)
	if err != nil || !claimed {
		return err
	}

	draftDoc := extractIntegrityDocData(versionContent)
	draftTokensCount := uint(len(tokenizeIntegrityWords(draftDoc.PlainText)))

	candidates, err := s.paperRepo.ListIntegrityCandidates(ctx, projectID, paperID, userID, scope)
	if err != nil {
		_ = s.paperRepo.FinishIntegrityCheck(
			ctx, checkID, papermodel.IntegrityStatusFailed, 0, draftTokensCount, 0, `{}`,
			"Không thể tải dữ liệu đối chiếu nội bộ từ cơ sở dữ liệu.",
		)
		return err
	}

	provider := localHybridV2Provider{}
	score, result, checkErr := provider.Check(ctx, draftDoc, candidates)
	if checkErr != nil {
		errText := checkErr.Error()
		if len([]rune(errText)) > 480 {
			errText = string([]rune(errText)[:480])
		}
		_ = s.paperRepo.FinishIntegrityCheck(
			ctx, checkID, papermodel.IntegrityStatusFailed, 0, draftTokensCount, uint(len(candidates)), `{}`, errText,
		)
		return checkErr
	}

	rawResult, marshalErr := json.Marshal(result)
	if marshalErr != nil {
		_ = s.paperRepo.FinishIntegrityCheck(
			ctx, checkID, papermodel.IntegrityStatusFailed, 0, draftTokensCount, uint(len(candidates)), `{}`,
			"Không thể đóng gói kết quả kiểm tra tương đồng.",
		)
		return marshalErr
	}

	return s.paperRepo.FinishIntegrityCheck(
		ctx, checkID, papermodel.IntegrityStatusCompleted, score, draftTokensCount, uint(len(candidates)), string(rawResult), "",
	)
}

func (s *service) ListIntegrityChecks(ctx context.Context, userID, projectID, paperID, versionID uint) ([]papermodel.IntegrityCheckResponse, *ServiceError) {
	if _, svcErr := s.requireProjectMembership(ctx, projectID, userID); svcErr != nil {
		return nil, svcErr
	}
	if _, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy bản thảo trong dự án"}
	}
	version, err := s.paperRepo.FindVersionByID(ctx, paperID, versionID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy phiên bản bản thảo"}
	}

	_ = s.paperRepo.MarkStaleProcessingFailed(ctx, paperID, versionID, integrityStaleTimeout)
	hash := integrityHash(extractIntegrityPlainText(version.Content))

	rows, err := s.paperRepo.ListIntegrityChecks(ctx, paperID, versionID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusInternalServerError, Message: "Không thể tải báo cáo tương đồng", Err: err}
	}

	// Cache corpus fingerprint theo từng scope có mặt trong lịch sử
	corpusByScope := make(map[string]string, 2)
	visibleRefSet := s.loadVisibleRefIDSet(ctx, projectID, userID)
	result := make([]papermodel.IntegrityCheckResponse, 0, len(rows))
	for _, row := range rows {
		normScope := papermodel.NormalizeIntegrityScope(row.Scope)
		fp, ok := corpusByScope[normScope]
		if !ok {
			fp, _ = s.paperRepo.GetIntegrityCorpusFingerprint(ctx, projectID, paperID, userID, normScope)
			corpusByScope[normScope] = fp
		}
		resp := row.Response(hash, fp)
		filterIntegrityResponseSources(&resp, visibleRefSet)
		result = append(result, resp)
	}
	return result, nil
}

func (s *service) GetIntegrityCheck(ctx context.Context, userID, projectID, paperID, checkID uint) (*papermodel.IntegrityCheckResponse, *ServiceError) {
	if _, svcErr := s.requireProjectMembership(ctx, projectID, userID); svcErr != nil {
		return nil, svcErr
	}
	if _, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID); err != nil {
		return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy bản thảo trong dự án"}
	}

	row, err := s.paperRepo.GetIntegrityCheck(ctx, checkID, paperID)
	if err != nil {
		return nil, &ServiceError{StatusCode: http.StatusNotFound, Message: "Không tìm thấy báo cáo tương đồng"}
	}

	_ = s.paperRepo.MarkStaleProcessingFailed(ctx, paperID, row.VersionID, integrityStaleTimeout)
	// Đọc lại để cập nhật ngay nếu vừa chuyển FAILED do quá hạn
	if refreshed, rErr := s.paperRepo.GetIntegrityCheck(ctx, checkID, paperID); rErr == nil {
		row = refreshed
	}

	var currentHash string
	if ver, vErr := s.paperRepo.FindVersionByID(ctx, paperID, row.VersionID); vErr == nil {
		currentHash = integrityHash(extractIntegrityPlainText(ver.Content))
	}
	normScope := papermodel.NormalizeIntegrityScope(row.Scope)
	currentCorpusHash, _ := s.paperRepo.GetIntegrityCorpusFingerprint(ctx, projectID, paperID, userID, normScope)

	resp := row.Response(currentHash, currentCorpusHash)
	s.maskRestrictedIntegritySources(ctx, projectID, userID, &resp)
	return &resp, nil
}

// loadVisibleRefIDSet thu thập các docID tài liệu dự án mà userID được phép xem theo phân quyền 3 cấp
func (s *service) loadVisibleRefIDSet(ctx context.Context, projectID, userID uint) map[uint]bool {
	visible := make(map[uint]bool)
	if s.rsdRepo == nil || projectID == 0 || userID == 0 {
		return visible
	}
	refs, err := s.rsdRepo.GetProjectReferencesForUser(ctx, projectID, userID, 0)
	if err != nil {
		return visible
	}
	for _, r := range refs {
		visible[r.ResearchDocumentID] = true
	}
	return visible
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Che giấu nguồn RESTRICTED trong báo cáo lịch sử tương đồng theo người xem
// - Cách hoạt động : Trước khi trả lịch sử kết quả cho UI, đối chiếu visibleRefSet của user
//                    hiện tại -> loại bỏ nguồn REFERENCE không được phép xem và tính lại số liệu
//                    MaxSourceScore, CitedSourcesCount, UncitedSourcesCount tương ứng.
// --------------------------------------------------------------------------
func (s *service) maskRestrictedIntegritySources(ctx context.Context, projectID, userID uint, resp *papermodel.IntegrityCheckResponse) {
	if resp == nil || len(resp.Result.Sources) == 0 {
		return
	}
	visible := s.loadVisibleRefIDSet(ctx, projectID, userID)
	filterIntegrityResponseSources(resp, visible)
}

// filterIntegrityResponseSources ẩn các nguồn REFERENCE (RESTRICTED) khỏi báo cáo lịch sử nếu người xem không được cấp quyền
func filterIntegrityResponseSources(resp *papermodel.IntegrityCheckResponse, visibleRefSet map[uint]bool) {
	if resp == nil || len(resp.Result.Sources) == 0 {
		return
	}
	filtered := make([]papermodel.IntegritySource, 0, len(resp.Result.Sources))
	removed := false
	for _, src := range resp.Result.Sources {
		if strings.EqualFold(src.Type, "REFERENCE") && !visibleRefSet[src.ID] {
			removed = true
			continue
		}
		filtered = append(filtered, src)
	}
	if !removed {
		return
	}
	resp.Result.Sources = filtered
	resp.Result.SourcesCount = len(filtered)
	var maxScore float64
	var citedCnt, uncitedCnt int
	for _, src := range filtered {
		if src.Score > maxScore {
			maxScore = src.Score
		}
		if src.IsCited {
			citedCnt++
		} else {
			uncitedCnt++
		}
	}
	resp.Result.MaxSourceScore = maxScore
	resp.Result.CitedSourcesCount = citedCnt
	resp.Result.UncitedSourcesCount = uncitedCnt
}
