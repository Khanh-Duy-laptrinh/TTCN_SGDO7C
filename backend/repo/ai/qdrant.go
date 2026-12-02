package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

const (
	DefaultQdrantURL        = "http://127.0.0.1:6333"
	DefaultQdrantCollection = "openresearch_chunks"
	DefaultVectorSize       = 768
)

// QdrantPoint biểu diễn 1 đoạn chunk văn bản khoa học lưu trong Qdrant Vector DB
type QdrantPoint struct {
	ID      uint64                 `json:"id"`
	Vector  []float32              `json:"vector"`
	Payload map[string]interface{} `json:"payload"`
}

// QdrantSearchHit chứa đoạn văn tìm được kèm điểm tương đồng Cosine và metadata bài báo
type QdrantSearchHit struct {
	ID                 uint64  `json:"id"`
	Score              float64 `json:"score"`
	ResearchDocumentID uint    `json:"research_document_id"`
	ChunkIndex         int     `json:"chunk_index"`
	SourceLevel        string  `json:"source_level"`
	Title              string  `json:"title"`
	AuthorsLabel       string  `json:"authors_label"`
	PublicationYear    uint16  `json:"publication_year"`
	Venue              string  `json:"venue"`
	DOI                string  `json:"doi"`
	Text               string  `json:"text"`
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Client HTTP thuần giao tiếp với Qdrant Vector DB (không dùng SDK nặng)
// - Cách hoạt động : Dùng REST JSON API của Qdrant để khởi tạo collection, tạo Payload
//                    Index cho research_document_id, upsert/xóa point và truy vấn Top-K
// - Lưu ý          : Hàm SearchByDocumentIDs cưỡng chế Pre-filter danh sách ID hợp lệ;
//                    nếu danh sách rỗng tuyệt đối không gửi truy vấn tránh lộ dữ liệu
// --------------------------------------------------------------------------
type QdrantClient struct {
	baseURL        string
	collectionName string
	httpClient     *http.Client
}

func NewQdrantClient() *QdrantClient {
	base := strings.TrimSpace(os.Getenv("QDRANT_URL"))
	if base == "" {
		base = DefaultQdrantURL
	}
	col := strings.TrimSpace(os.Getenv("QDRANT_COLLECTION"))
	if col == "" {
		col = DefaultQdrantCollection
	}
	return &QdrantClient{
		baseURL:        strings.TrimRight(base, "/"),
		collectionName: col,
		httpClient:     &http.Client{Timeout: 15 * time.Second},
	}
}

func (c *QdrantClient) CollectionName() string {
	return c.collectionName
}

// BuildChunkPointID tạo ID điểm vector tất định: mỗi bài báo có thể chứa tối đa 99.999 chunk
func BuildChunkPointID(docID uint, chunkIndex int) uint64 {
	return uint64(docID)*100000 + uint64(chunkIndex)
}

func (c *QdrantClient) doJSON(ctx context.Context, method string, path string, reqBody interface{}) (int, []byte, error) {
	var bodyReader io.Reader
	if reqBody != nil {
		raw, err := json.Marshal(reqBody)
		if err != nil {
			return 0, nil, err
		}
		bodyReader = bytes.NewReader(raw)
	}

	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, bodyReader)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return resp.StatusCode, nil, err
	}
	return resp.StatusCode, respBytes, nil
}

// Status kiểm tra trạng thái kết nối tới Qdrant và số lượng vector points trong collection
func (c *QdrantClient) Status(ctx context.Context) (ready bool, pointsCount int64, err error) {
	status, raw, err := c.doJSON(ctx, http.MethodGet, "/collections/"+c.collectionName, nil)
	if err != nil {
		return false, 0, err
	}
	if status == http.StatusNotFound {
		// Qdrant đang chạy nhưng collection chưa được tạo: thử khởi tạo ngay
		if ensureErr := c.EnsureCollection(ctx); ensureErr != nil {
			return false, 0, ensureErr
		}
		return true, 0, nil
	}
	if status >= 400 {
		return false, 0, fmt.Errorf("qdrant status %d: %s", status, string(raw))
	}

	var parsed struct {
		Result struct {
			PointsCount int64 `json:"points_count"`
		} `json:"result"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return true, 0, nil
	}
	return true, parsed.Result.PointsCount, nil
}

// EnsureCollection tạo collection openresearch_chunks (768 chiều, Cosine) và chỉ mục payload nếu chưa có
func (c *QdrantClient) EnsureCollection(ctx context.Context) error {
	status, _, err := c.doJSON(ctx, http.MethodGet, "/collections/"+c.collectionName, nil)
	if err != nil {
		return fmt.Errorf("không thể kết nối tới Qdrant tại %s: %w", c.baseURL, err)
	}

	if status == http.StatusNotFound {
		createPayload := map[string]interface{}{
			"vectors": map[string]interface{}{
				"size":     DefaultVectorSize,
				"distance": "Cosine",
			},
		}
		cStatus, cRaw, cErr := c.doJSON(ctx, http.MethodPut, "/collections/"+c.collectionName, createPayload)
		if cErr != nil {
			return cErr
		}
		if cStatus >= 400 {
			return fmt.Errorf("tạo collection Qdrant thất bại (%d): %s", cStatus, string(cRaw))
		}
	}

	// Đảm bảo có Payload Index kiểu integer trên research_document_id để lọc dự án cực nhanh
	indexPayload := map[string]interface{}{
		"field_name":   "research_document_id",
		"field_schema": "integer",
	}
	_, _, _ = c.doJSON(ctx, http.MethodPut, "/collections/"+c.collectionName+"/index?wait=true", indexPayload)
	return nil
}

// DeleteByDocumentID xóa sạch mọi đoạn vector cũ của 1 tài liệu trước khi đánh chỉ mục lại
func (c *QdrantClient) DeleteByDocumentID(ctx context.Context, docID uint) error {
	if err := c.EnsureCollection(ctx); err != nil {
		return err
	}
	payload := map[string]interface{}{
		"filter": map[string]interface{}{
			"must": []map[string]interface{}{
				{
					"key": "research_document_id",
					"match": map[string]interface{}{
						"value": docID,
					},
				},
			},
		},
	}
	status, raw, err := c.doJSON(ctx, http.MethodPost, "/collections/"+c.collectionName+"/points/delete?wait=true", payload)
	if err != nil {
		return err
	}
	if status >= 400 {
		return fmt.Errorf("xóa vector cũ thất bại (%d): %s", status, string(raw))
	}
	return nil
}

// UpsertPoints lưu hàng loạt chunk vector lên Qdrant
func (c *QdrantClient) UpsertPoints(ctx context.Context, points []QdrantPoint) error {
	if len(points) == 0 {
		return nil
	}
	if err := c.EnsureCollection(ctx); err != nil {
		return err
	}
	payload := map[string]interface{}{
		"points": points,
	}
	status, raw, err := c.doJSON(ctx, http.MethodPut, "/collections/"+c.collectionName+"/points?wait=true", payload)
	if err != nil {
		return err
	}
	if status >= 400 {
		return fmt.Errorf("lưu vector Qdrant thất bại (%d): %s", status, string(raw))
	}
	return nil
}

// CountByDocumentID đếm số đoạn vector hiện có của 1 bài báo trên Qdrant
func (c *QdrantClient) CountByDocumentID(ctx context.Context, docID uint) (int64, error) {
	if err := c.EnsureCollection(ctx); err != nil {
		return 0, err
	}
	payload := map[string]interface{}{
		"filter": map[string]interface{}{
			"must": []map[string]interface{}{
				{
					"key": "research_document_id",
					"match": map[string]interface{}{
						"value": docID,
					},
				},
			},
		},
		"exact": true,
	}
	status, raw, err := c.doJSON(ctx, http.MethodPost, "/collections/"+c.collectionName+"/points/count", payload)
	if err != nil {
		return 0, err
	}
	if status >= 400 {
		return 0, fmt.Errorf("đếm vector thất bại (%d): %s", status, string(raw))
	}
	var parsed struct {
		Result struct {
			Count int64 `json:"count"`
		} `json:"result"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return 0, err
	}
	return parsed.Result.Count, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Truy vấn ngữ nghĩa trên Qdrant bị khóa cứng theo danh sách tài liệu được phép
// - Cách hoạt động : Truyền điều kiện filter.must match.any = allowedDocIDs để giới hạn phạm
//                    vi tìm kiếm tuyệt đối trong kho reference_document của 1 dự án cụ thể
// - Lưu ý          : Nếu allowedDocIDs rỗng, trả về mảng rỗng ngay (chống truy vấn mở)
// --------------------------------------------------------------------------
func (c *QdrantClient) SearchByDocumentIDs(
	ctx context.Context,
	queryVector []float32,
	allowedDocIDs []uint,
	limit int,
	scoreThreshold float64,
) ([]QdrantSearchHit, error) {
	if len(allowedDocIDs) == 0 || len(queryVector) == 0 {
		return nil, nil
	}
	if limit <= 0 {
		limit = 6
	}
	if err := c.EnsureCollection(ctx); err != nil {
		return nil, err
	}

	payload := map[string]interface{}{
		"vector":       queryVector,
		"limit":        limit,
		"with_payload": true,
		"filter": map[string]interface{}{
			"must": []map[string]interface{}{
				{
					"key": "research_document_id",
					"match": map[string]interface{}{
						"any": allowedDocIDs,
					},
				},
			},
		},
	}
	if scoreThreshold > 0 {
		payload["score_threshold"] = scoreThreshold
	}

	status, raw, err := c.doJSON(ctx, http.MethodPost, "/collections/"+c.collectionName+"/points/search", payload)
	if err != nil {
		return nil, err
	}
	if status >= 400 {
		return nil, fmt.Errorf("truy vấn Qdrant thất bại (%d): %s", status, string(raw))
	}

	var parsed struct {
		Result []struct {
			ID      uint64                 `json:"id"`
			Score   float64                `json:"score"`
			Payload map[string]interface{} `json:"payload"`
		} `json:"result"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}

	hits := make([]QdrantSearchHit, 0, len(parsed.Result))
	for _, item := range parsed.Result {
		hit := QdrantSearchHit{
			ID:              item.ID,
			Score:           item.Score,
			SourceLevel:     getStringPayload(item.Payload, "source_level"),
			Title:           getStringPayload(item.Payload, "title"),
			AuthorsLabel:    getStringPayload(item.Payload, "authors_label"),
			Venue:           getStringPayload(item.Payload, "venue"),
			DOI:             getStringPayload(item.Payload, "doi"),
			Text:            getStringPayload(item.Payload, "text"),
			PublicationYear: uint16(getFloatPayload(item.Payload, "publication_year")),
		}
		hit.ResearchDocumentID = uint(getFloatPayload(item.Payload, "research_document_id"))
		hit.ChunkIndex = int(getFloatPayload(item.Payload, "chunk_index"))
		hits = append(hits, hit)
	}
	return hits, nil
}

func getStringPayload(m map[string]interface{}, key string) string {
	if m == nil {
		return ""
	}
	if v, ok := m[key].(string); ok {
		return v
	}
	return ""
}

func getFloatPayload(m map[string]interface{}, key string) float64 {
	if m == nil {
		return 0
	}
	if v, ok := m[key].(float64); ok {
		return v
	}
	return 0
}
