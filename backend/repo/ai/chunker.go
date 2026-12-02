package ai

import (
	"fmt"
	rsd "openresearch-backend/models/rsdocument"
	"strings"
)

// DocumentChunk biểu diễn một đoạn tri thức đã sẵn sàng tạo embedding và lưu Qdrant
type DocumentChunk struct {
	Index       int
	SourceLevel string // FULL_TEXT | ABSTRACT_ONLY
	Text        string
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cắt văn bản toàn văn thành các đoạn chồng lấp (Sliding Window Chunking)
// - Cách hoạt động : Tách văn bản dài thành các đoạn khoảng ~maxRunes ký tự theo ranh giới
//                    đoạn/câu/khoảng trắng để không làm đứt nghĩa thuật ngữ, có overlapRunes
//                    gối đầu giữa 2 đoạn liền kề
// - Lưu ý          : Chuyển qua []rune để cắt chính xác ký tự Tiếng Việt & ký hiệu toán học
// --------------------------------------------------------------------------
func ChunkPlainText(raw string, maxRunes int, overlapRunes int) []string {
	clean := strings.TrimSpace(raw)
	if clean == "" {
		return nil
	}
	if maxRunes <= 0 {
		maxRunes = 1000
	}
	if overlapRunes < 0 || overlapRunes >= maxRunes {
		overlapRunes = maxRunes / 5
	}

	runes := []rune(clean)
	if len(runes) <= maxRunes {
		return []string{clean}
	}

	chunks := make([]string, 0, len(runes)/(maxRunes-overlapRunes)+2)
	start := 0
	for start < len(runes) {
		end := start + maxRunes
		if end >= len(runes) {
			part := strings.TrimSpace(string(runes[start:]))
			if part != "" {
				chunks = append(chunks, part)
			}
			break
		}

		// Lùi lại tìm điểm ngắt tự nhiên (\n hoặc dấu chấm câu hoặc khoảng trắng) ở 25% cuối đoạn
		minSplit := start + (maxRunes * 3 / 4)
		splitAt := end
		for i := end; i > minSplit; i-- {
			ch := runes[i-1]
			if ch == '\n' || ch == '.' || ch == '?' || ch == '!' || ch == ';' {
				splitAt = i
				break
			}
		}
		if splitAt == end {
			for i := end; i > minSplit; i-- {
				if runes[i-1] == ' ' {
					splitAt = i
					break
				}
			}
		}

		part := strings.TrimSpace(string(runes[start:splitAt]))
		if part != "" {
			chunks = append(chunks, part)
		}

		nextStart := splitAt - overlapRunes
		if nextStart <= start {
			nextStart = splitAt
		}
		start = nextStart
	}
	return chunks
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đóng gói bài báo khoa học thành các Chunk đa tầng phục vụ Qdrant RAG
// - Cách hoạt động :
//   - Chunk #0 luôn chứa Hồ sơ tổng quan + Abstract để bảo đảm truy vấn tổng thể luôn trúng.
//   - Nếu doc.FullText có nội dung trích từ PDF (>= 350 ký tự), cắt tiếp các Chunk #1..N
//     kèm tiền tố tên bài báo để bảo toàn ngữ cảnh khi đoạn bị tách rời.
// - Lưu ý          : Giới hạn tối đa 60 chunk/bài báo để giữ tốc độ batch embedding
// --------------------------------------------------------------------------
func BuildDocumentChunks(doc rsd.Entity) (chunks []DocumentChunk, sourceLevel string, authorsLabel string) {
	authorsLabel = rsd.FormatAuthorsSummary(doc.Authors, 5)
	yearStr := "Chưa rõ năm"
	if doc.PublicationYear > 0 {
		yearStr = fmt.Sprintf("%d", doc.PublicationYear)
	}
	venueStr := strings.TrimSpace(doc.Venue)
	if venueStr == "" {
		venueStr = "Nguồn học thuật"
	}
	abstractStr := strings.TrimSpace(doc.Abstract)
	if abstractStr == "" {
		abstractStr = "(Chưa có tóm tắt Abstract từ nguồn metadata)"
	}

	overviewText := fmt.Sprintf(
		"Tiêu đề: %s\nTác giả: %s\nNăm xuất bản: %s\nNơi công bố: %s\nDOI: %s\nTóm tắt (Abstract):\n%s",
		strings.TrimSpace(doc.Title),
		authorsLabel,
		yearStr,
		venueStr,
		strings.TrimSpace(doc.DOI),
		abstractStr,
	)

	fullText := strings.TrimSpace(doc.FullText)
	if len([]rune(fullText)) < 350 {
		return []DocumentChunk{
			{
				Index:       0,
				SourceLevel: "ABSTRACT_ONLY",
				Text:        overviewText,
			},
		}, "ABSTRACT_ONLY", authorsLabel
	}

	bodyChunks := ChunkPlainText(fullText, 1000, 180)
	const maxBodyChunks = 59
	if len(bodyChunks) > maxBodyChunks {
		bodyChunks = bodyChunks[:maxBodyChunks]
	}

	chunks = make([]DocumentChunk, 0, len(bodyChunks)+1)
	chunks = append(chunks, DocumentChunk{
		Index:       0,
		SourceLevel: "FULL_TEXT",
		Text:        overviewText,
	})
	for idx, bodyPart := range bodyChunks {
		chunks = append(chunks, DocumentChunk{
			Index:       idx + 1,
			SourceLevel: "FULL_TEXT",
			Text:        fmt.Sprintf("[Bài báo: %s (%s) — Đoạn %d]\n%s", strings.TrimSpace(doc.Title), yearStr, idx+1, bodyPart),
		})
	}
	return chunks, "FULL_TEXT", authorsLabel
}
