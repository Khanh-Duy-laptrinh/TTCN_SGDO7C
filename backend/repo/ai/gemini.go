package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

const (
	geminiBaseURL           = "https://generativelanguage.googleapis.com/v1beta"
	DefaultGeminiChatModel  = "gemini-3.5-flash-lite"
	DefaultGeminiEmbedModel = "gemini-embedding-001"
)

var (
	ErrGeminiNotConfigured = errors.New("chưa cấu hình GEMINI_API_KEY trong backend/.env nên chưa thể gọi mô hình AI")
	defaultFallbackModels  = []string{"gemini-3.5-flash-lite", "gemini-3-flash-preview"}
)

// GeminiTurn đại diện một lượt hội thoại nạp vào bộ nhớ ngữ cảnh của mô hình chat
type GeminiTurn struct {
	Role string // "user" hoặc "model"
	Text string
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Client giao tiếp REST API chính thức của Google Gemini (Chat + Embedding)
// - Cách hoạt động : Đọc GEMINI_API_KEY từ biến môi trường, gửi khóa qua HTTP Header
//                    x-goog-api-key (không lộ trên URL), hỗ trợ batchEmbedContents,
//                    bỏ qua thinking parts nội bộ và tự động fallback sang model dự phòng
//                    khi model chính gặp 404/503 hoặc treo timeout
// - Lưu ý          : Luôn trả về thông báo Tiếng Việt dễ hiểu nếu thiếu API key hoặc lỗi mạng
// --------------------------------------------------------------------------
type GeminiClient struct {
	apiKey     string
	chatModel  string
	embedModel string
	httpClient *http.Client
}

func NewGeminiClient() *GeminiClient {
	chatModel := strings.TrimSpace(os.Getenv("GEMINI_CHAT_MODEL"))
	if chatModel == "" {
		chatModel = DefaultGeminiChatModel
	}
	embedModel := strings.TrimSpace(os.Getenv("GEMINI_EMBED_MODEL"))
	if embedModel == "" {
		embedModel = DefaultGeminiEmbedModel
	}
	return &GeminiClient{
		apiKey:     strings.TrimSpace(os.Getenv("GEMINI_API_KEY")),
		chatModel:  chatModel,
		embedModel: embedModel,
		httpClient: &http.Client{Timeout: 60 * time.Second},
	}
}

func (c *GeminiClient) currentKey() string {
	if c.apiKey != "" {
		return c.apiKey
	}
	return strings.TrimSpace(os.Getenv("GEMINI_API_KEY"))
}

func (c *GeminiClient) IsConfigured() bool {
	key := c.currentKey()
	return key != "" && !strings.HasPrefix(strings.ToLower(key), "your_")
}

func (c *GeminiClient) ChatModel() string {
	if env := strings.TrimSpace(os.Getenv("GEMINI_CHAT_MODEL")); env != "" {
		return env
	}
	if c.chatModel != "" {
		return c.chatModel
	}
	return DefaultGeminiChatModel
}

func (c *GeminiClient) EmbedModel() string {
	if env := strings.TrimSpace(os.Getenv("GEMINI_EMBED_MODEL")); env != "" {
		return env
	}
	if c.embedModel != "" {
		return c.embedModel
	}
	return DefaultGeminiEmbedModel
}

func (c *GeminiClient) candidateChatModels() []string {
	primary := c.ChatModel()
	seen := map[string]bool{}
	candidates := make([]string, 0, 4)

	addModel := func(m string) {
		clean := strings.TrimSpace(m)
		clean = strings.TrimPrefix(clean, "models/")
		if clean == "" || seen[clean] {
			return
		}
		seen[clean] = true
		candidates = append(candidates, clean)
	}

	addModel(primary)
	if rawExtra := strings.TrimSpace(os.Getenv("GEMINI_FALLBACK_MODELS")); rawExtra != "" {
		for _, item := range strings.Split(rawExtra, ",") {
			addModel(item)
		}
	}
	for _, m := range defaultFallbackModels {
		addModel(m)
	}
	return candidates
}

func (c *GeminiClient) doRequest(ctx context.Context, path string, payload interface{}) (int, []byte, error) {
	key := c.currentKey()
	if key == "" {
		return 0, nil, ErrGeminiNotConfigured
	}
	rawBody, err := json.Marshal(payload)
	if err != nil {
		return 0, nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, geminiBaseURL+path, bytes.NewReader(rawBody))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", key)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return 0, nil, fmt.Errorf("không thể kết nối tới Gemini API: %w", err)
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return resp.StatusCode, nil, err
	}
	return resp.StatusCode, respBytes, nil
}

func formatGeminiAPIError(status int, raw []byte) error {
	var parsed struct {
		Error struct {
			Message string `json:"message"`
			Status  string `json:"status"`
		} `json:"error"`
	}
	_ = json.Unmarshal(raw, &parsed)
	detail := strings.TrimSpace(parsed.Error.Message)

	switch status {
	case http.StatusUnauthorized, http.StatusForbidden:
		return fmt.Errorf("khóa GEMINI_API_KEY không hợp lệ hoặc chưa được cấp quyền (%s)", detail)
	case http.StatusTooManyRequests:
		return fmt.Errorf("Gemini API đang tạm vượt hạn mức lượt gọi miễn phí (429), vui lòng thử lại sau ít giây")
	case http.StatusNotFound:
		return fmt.Errorf("model AI cấu hình không khả dụng (404): %s", detail)
	default:
		if detail != "" {
			return fmt.Errorf("lỗi Gemini API (%d): %s", status, detail)
		}
		return fmt.Errorf("lỗi Gemini API (%d)", status)
	}
}

// EmbedText chuyển 1 đoạn văn bản sang vector 768 chiều (taskType: RETRIEVAL_QUERY | RETRIEVAL_DOCUMENT)
func (c *GeminiClient) EmbedText(ctx context.Context, text string, taskType string) ([]float32, error) {
	if !c.IsConfigured() {
		return nil, ErrGeminiNotConfigured
	}
	clean := strings.TrimSpace(text)
	if clean == "" {
		return nil, errors.New("văn bản tạo vector không được để trống")
	}

	embedModel := c.EmbedModel()
	payload := map[string]interface{}{
		"model": "models/" + embedModel,
		"content": map[string]interface{}{
			"parts": []map[string]string{{"text": clean}},
		},
		"outputDimensionality": DefaultVectorSize,
	}
	if taskType != "" {
		payload["taskType"] = taskType
	}

	path := fmt.Sprintf("/models/%s:embedContent", embedModel)
	status, raw, err := c.doRequest(ctx, path, payload)
	if err != nil {
		return nil, err
	}
	if status >= 400 {
		return nil, formatGeminiAPIError(status, raw)
	}

	var parsed struct {
		Embedding struct {
			Values []float32 `json:"values"`
		} `json:"embedding"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	if len(parsed.Embedding.Values) == 0 {
		return nil, errors.New("Gemini trả về vector rỗng")
	}
	return parsed.Embedding.Values, nil
}

// BatchEmbedTexts chuyển tối đa 40 đoạn văn/lần sang vector để tối ưu rate limit khi bóc PDF dài
func (c *GeminiClient) BatchEmbedTexts(ctx context.Context, texts []string, taskType string) ([][]float32, error) {
	if len(texts) == 0 {
		return nil, nil
	}
	if !c.IsConfigured() {
		return nil, ErrGeminiNotConfigured
	}

	const batchSize = 40
	embedModel := c.EmbedModel()
	allVectors := make([][]float32, 0, len(texts))

	for start := 0; start < len(texts); start += batchSize {
		end := start + batchSize
		if end > len(texts) {
			end = len(texts)
		}
		slice := texts[start:end]
		reqs := make([]map[string]interface{}, 0, len(slice))
		for _, item := range slice {
			reqItem := map[string]interface{}{
				"model": "models/" + embedModel,
				"content": map[string]interface{}{
					"parts": []map[string]string{{"text": item}},
				},
				"outputDimensionality": DefaultVectorSize,
			}
			if taskType != "" {
				reqItem["taskType"] = taskType
			}
			reqs = append(reqs, reqItem)
		}

		path := fmt.Sprintf("/models/%s:batchEmbedContents", embedModel)
		status, raw, err := c.doRequest(ctx, path, map[string]interface{}{"requests": reqs})
		if err != nil {
			return nil, err
		}
		if status >= 400 {
			return nil, formatGeminiAPIError(status, raw)
		}

		var parsed struct {
			Embeddings []struct {
				Values []float32 `json:"values"`
			} `json:"embeddings"`
		}
		if err := json.Unmarshal(raw, &parsed); err != nil {
			return nil, err
		}
		if len(parsed.Embeddings) != len(slice) {
			return nil, fmt.Errorf("số vector nhận được (%d) không khớp số đoạn gửi đi (%d)", len(parsed.Embeddings), len(slice))
		}
		for _, emb := range parsed.Embeddings {
			allVectors = append(allVectors, emb.Values)
		}
	}

	return allVectors, nil
}

// GenerateChat sinh câu trả lời học thuật; tự động chuyển sang model dự phòng nếu model chính quá tải/404/treo
func (c *GeminiClient) GenerateChat(
	ctx context.Context,
	systemInstruction string,
	history []GeminiTurn,
	userPrompt string,
	temperature float64,
) (reply string, usedModel string, err error) {
	if !c.IsConfigured() {
		return "", "", ErrGeminiNotConfigured
	}

	contents := make([]map[string]interface{}, 0, len(history)+1)
	for _, turn := range history {
		text := strings.TrimSpace(turn.Text)
		if text == "" {
			continue
		}
		role := "user"
		if turn.Role == "model" {
			role = "model"
		}
		contents = append(contents, map[string]interface{}{
			"role":  role,
			"parts": []map[string]string{{"text": text}},
		})
	}
	contents = append(contents, map[string]interface{}{
		"role":  "user",
		"parts": []map[string]string{{"text": userPrompt}},
	})

	payload := map[string]interface{}{
		"contents": contents,
		"generationConfig": map[string]interface{}{
			"temperature":     temperature,
			"maxOutputTokens": 8192,
		},
	}
	if strings.TrimSpace(systemInstruction) != "" {
		payload["systemInstruction"] = map[string]interface{}{
			"parts": []map[string]string{{"text": systemInstruction}},
		}
	}

	models := c.candidateChatModels()
	var lastErr error
	for idx, modelName := range models {
		attemptCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
		path := fmt.Sprintf("/models/%s:generateContent", modelName)
		status, raw, reqErr := c.doRequest(attemptCtx, path, payload)
		cancel()

		if reqErr == nil && status < 400 {
			parsedText, parseErr := extractGeminiCandidateText(raw)
			if parseErr == nil {
				return parsedText, modelName, nil
			}
			lastErr = parseErr
		} else if reqErr != nil {
			lastErr = reqErr
		} else {
			lastErr = formatGeminiAPIError(status, raw)
			// Nếu sai API key (401/403) thì dừng ngay, không thử fallback
			if status == http.StatusUnauthorized || status == http.StatusForbidden {
				return "", modelName, lastErr
			}
		}

		// Nếu lỗi tạm thời / timeout / model 404 / 503 và vẫn còn model dự phòng -> thử tiếp
		if idx < len(models)-1 {
			log.Printf("[Gemini Fallback] Model '%s' lỗi (%v) -> chuyển sang '%s'", modelName, lastErr, models[idx+1])
		}
	}

	return "", c.ChatModel(), lastErr
}

func extractGeminiCandidateText(raw []byte) (string, error) {
	var parsed struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text    string `json:"text"`
					Thought bool   `json:"thought"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return "", err
	}
	if len(parsed.Candidates) == 0 || len(parsed.Candidates[0].Content.Parts) == 0 {
		return "", errors.New("Gemini không trả về nội dung phản hồi cho yêu cầu này")
	}

	var out strings.Builder
	for _, p := range parsed.Candidates[0].Content.Parts {
		if p.Thought {
			continue
		}
		out.WriteString(p.Text)
	}
	reply := strings.TrimSpace(out.String())
	if reply == "" {
		return "", errors.New("nội dung phản hồi từ AI bị rỗng")
	}
	return reply, nil
}
