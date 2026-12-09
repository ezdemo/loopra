package knowledge

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/ezdemo/looprax/internal/infrastructure/localembedding"
	"github.com/ezdemo/looprax/internal/infrastructure/logging"
	"github.com/ezdemo/looprax/internal/model"
)

type embeddingModel struct {
	endpoint, key, model string
	runtime              *localembedding.Runtime
	local                localembedding.Model
}

func (s *Service) resolveModel(settings model.KnowledgeSettings) (embeddingModel, error) {
	if settings.Model == "" {
		return embeddingModel{}, bad("请配置向量模型")
	}
	if settings.Backend == "local" {
		m, ok := localembedding.FindModel(settings.Model)
		if !ok || !s.local.Installed(m) {
			return embeddingModel{}, bad("请先下载所选本地向量模型")
		}
		return embeddingModel{model: m.ID, runtime: s.local, local: m}, nil
	}
	cfg := s.cfg()
	if cfg != nil && settings.Backend == "remote" {
		for _, ch := range cfg.ModelChannels {
			if ch.ID != settings.ChannelID {
				continue
			}
			addr, err := url.Parse(strings.TrimSpace(ch.BaseURL))
			if err != nil || addr.Hostname() == "" || addr.User != nil || (addr.Scheme != "https" && addr.Scheme != "http") {
				return embeddingModel{}, bad("模型渠道的 URL 无效")
			}
			path := strings.TrimRight(addr.Path, "/")
			for _, suffix := range []string{"/chat/completions", "/responses", "/embeddings"} {
				path = strings.TrimSuffix(path, suffix)
			}
			if path == "" {
				path = "/v1"
			}
			addr.Path, addr.RawPath, addr.Fragment = path+"/embeddings", "", ""
			return embeddingModel{endpoint: addr.String(), key: ch.APIKey, model: settings.Model}, nil
		}
	}
	return embeddingModel{}, bad("请选择支持 OpenAI Embeddings 的模型渠道")
}

func (e embeddingModel) revision(s model.KnowledgeSettings) string {
	source := e.endpoint
	if e.runtime != nil {
		source = e.local.Revision()
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s\n%s\n%d\n%d", source, e.model, s.ChunkSize, s.ChunkOverlap))))
}

var embeddingHTTP = &http.Client{
	Timeout: 25 * time.Second,
	// Do not forward document text or channel credentials to a redirect target.
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func (e embeddingModel) embed(ctx context.Context, inputs []string) ([][]float32, error) {
	return e.embedInputs(ctx, inputs, "search_document: ")
}

func (e embeddingModel) embedQuery(ctx context.Context, query string) ([][]float32, error) {
	inputs := []string{query}
	if e.runtime != nil && len(query) > e.local.InputBytes() {
		inputs = chunkText(query, len(query), 0, e.local.InputBytes())
	}
	vectors, err := e.embedInputs(ctx, inputs, "search_query: ")
	if err != nil || len(vectors) <= 1 {
		return vectors, err
	}
	combined := make([]float32, len(vectors[0]))
	for i, vector := range vectors {
		weight := float32(len(inputs[i]))
		for j, value := range vector {
			combined[j] += weight * value
		}
	}
	if !normalize(combined) {
		return nil, fmt.Errorf("向量模型返回了无效查询向量")
	}
	return [][]float32{combined}, nil
}

func (e embeddingModel) embedInputs(ctx context.Context, inputs []string, prefix string) ([][]float32, error) {
	if e.runtime == nil {
		return e.request(ctx, inputs)
	}
	if e.model == "nomic-embed-text-v1.5" {
		prefixed := make([]string, len(inputs))
		for i, input := range inputs {
			prefixed[i] = prefix + input
		}
		inputs = prefixed
	}
	var vectors [][]float32
	var requestErr error
	if err := e.runtime.WithModel(ctx, e.local, func(ctx context.Context, endpoint, key string) error {
		e.endpoint, e.key = endpoint, key
		vectors, requestErr = e.request(ctx, inputs)
		return requestErr
	}); err != nil {
		if requestErr != nil || ctx.Err() != nil {
			return nil, err
		}
		logging.Warnf("knowledge", "local inference startup failed: %v", err)
		return nil, fmt.Errorf("无法启动本地向量模型，请检查运行环境或改用远程 API")
	}
	return vectors, nil
}

func (e embeddingModel) request(ctx context.Context, inputs []string) ([][]float32, error) {
	payload, err := json.Marshal(struct {
		Model string   `json:"model"`
		Input []string `json:"input"`
	}{e.model, inputs})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, e.endpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("无法构造向量模型请求")
	}
	req.Header.Set("Content-Type", "application/json")
	if e.key != "" {
		req.Header.Set("Authorization", "Bearer "+e.key)
	}
	res, err := embeddingHTTP.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("无法连接向量模型，请检查所选模型")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("向量模型请求失败 (HTTP %d)", res.StatusCode)
	}
	var result struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(&result); err != nil || len(result.Data) != len(inputs) || len(inputs) == 0 {
		return nil, fmt.Errorf("向量模型响应格式错误")
	}
	dim := len(result.Data[0].Embedding)
	if dim < 1 || dim > 8192 {
		return nil, fmt.Errorf("向量模型返回的维度无效")
	}
	vectors := make([][]float32, len(inputs))
	for _, item := range result.Data {
		if item.Index < 0 || item.Index >= len(vectors) || vectors[item.Index] != nil || len(item.Embedding) != dim || !normalize(item.Embedding) {
			return nil, fmt.Errorf("向量模型返回了无效向量")
		}
		vectors[item.Index] = item.Embedding
	}
	return vectors, nil
}

func normalize(vector []float32) bool {
	var norm float64
	for _, value := range vector {
		norm += float64(value) * float64(value)
	}
	if norm <= 0 || math.IsNaN(norm) || math.IsInf(norm, 0) {
		return false
	}
	norm = math.Sqrt(norm)
	for i := range vector {
		vector[i] = float32(float64(vector[i]) / norm)
	}
	return true
}
