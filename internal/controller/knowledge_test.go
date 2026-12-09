package controller

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"google.golang.org/genai"

	"github.com/ezdemo/looprax/adk/model/echo"
	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/model/config"
	"github.com/ezdemo/looprax/internal/repository"
	agentpkg "github.com/ezdemo/looprax/internal/service/agent"
	"github.com/ezdemo/looprax/internal/service/knowledge"
)

func TestKnowledgeUploadSearchAndNativeHistory(t *testing.T) {
	embedding := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			Model string   `json:"model"`
			Input []string `json:"input"`
		}
		if r.Method != http.MethodPost || r.URL.Path != "/v1/embeddings" ||
			json.NewDecoder(r.Body).Decode(&input) != nil || len(input.Input) != 1 || input.Model != "test-embedding" {
			http.Error(w, "unexpected embedding request", http.StatusBadRequest)
			return
		}
		_, _ = io.WriteString(w, `{"data":[{"index":0,"embedding":[1,0]}]}`)
	}))
	t.Cleanup(embedding.Close)
	home := t.TempDir()
	cfg := config.Default()
	cfg.ModelChannels = append(cfg.ModelChannels, config.Channel{ID: "embedding", BaseURL: embedding.URL + "/v1"})
	library := knowledge.New(repository.NewKnowledgeStore(home), func() *config.Loopra { return &cfg })
	a, err := agentpkg.New(home, "a1b2c3", &cfg, agentpkg.Options{
		Model: echo.New("knowledge",
			echo.Script{ToolCalls: []*genai.FunctionCall{{Name: knowledgeToolName, Args: map[string]any{"query": "截止日期"}}}},
			echo.Script{Text: "答复 [发布 / notes.md §1]"},
		),
	})
	if err != nil {
		t.Fatal(err)
	}
	controller, key, err := New(a, Options{Home: home, Knowledge: library})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(controller.Handler())
	t.Cleanup(func() { ts.Close(); controller.Close() })
	api := func(method, path string, body any) any {
		t.Helper()
		code, envelope := call(t, ts, method, "/api/knowledge"+path, key, body)
		if code != http.StatusOK || envelope["success"] != true {
			t.Fatalf("%s %s: %d %v", method, path, code, envelope)
		}
		return envelope["data"]
	}
	settings := model.KnowledgeSettings{Enabled: true, Backend: "remote", ChannelID: "embedding", Model: "test-embedding",
		ChunkSize: 256, ChunkOverlap: 20, TopK: 3, ContextBudget: 256}
	api(http.MethodPut, "/settings", settings)
	if dimension := api(http.MethodPost, "/test-model", settings); dimension != float64(2) {
		t.Fatalf("dimension = %v", dimension)
	}
	base := api(http.MethodPost, "/bases", model.KnowledgeBaseInput{Name: "发布", DefaultOpen: true}).(map[string]any)
	basePath := "/bases/" + base["id"].(string)
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("file", "notes.md")
	if err != nil {
		t.Fatal(err)
	}
	const excerpt = "截止日期为下周一。"
	if _, err := io.WriteString(part, excerpt); err != nil {
		t.Fatal(err)
	}
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/knowledge"+basePath+"/documents", &body)
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("X-Loopra-Key", key)
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	var uploaded struct{ Data model.KnowledgeDocument }
	err = json.NewDecoder(resp.Body).Decode(&uploaded)
	resp.Body.Close()
	if err != nil || resp.StatusCode != http.StatusCreated || uploaded.Data.ID == "" {
		t.Fatalf("upload: status=%d doc=%+v err=%v", resp.StatusCode, uploaded.Data, err)
	}
	docPath := basePath + "/documents/" + uploaded.Data.ID
	api(http.MethodPost, docPath+"/reindex", nil)
	if preview := api(http.MethodGet, docPath+"/preview", nil); preview != excerpt {
		t.Fatalf("preview = %v", preview)
	}
	search := api(http.MethodPost, basePath+"/search", map[string]string{"query": "截止日期"}).([]any)
	if len(search) != 1 || search[0].(map[string]any)["text"] != excerpt {
		t.Fatalf("search = %v", search)
	}

	req, _ = http.NewRequest(http.MethodPost, ts.URL+"/api/chat/stream",
		strings.NewReader(`{"message":"截止日期是什么？","sessionName":"knowledge-test","requestId":"knowledge-r1"}`))
	req.Header.Set("X-Loopra-Key", key)
	resp, err = ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("chat = %d, %s, %v", resp.StatusCode, raw, err)
	}
	var citation string
	for _, ev := range parseSSE(t, string(raw)) {
		if ev["type"] == "tool_result" && ev["name"] == knowledgeToolName {
			citation, _ = ev["result"].(string)
		}
	}
	var result knowledgeSearchResult
	if err := json.Unmarshal([]byte(citation), &result); err != nil || len(result.Sources) != 1 ||
		result.Sources[0].DocumentID != uploaded.Data.ID || result.Sources[0].Text != excerpt {
		t.Fatalf("citation = %q, error = %v, stream = %s", citation, err, raw)
	}
	code, history := call(t, ts, http.MethodGet, "/api/agent/history?workspaceHash=a1b2c3&sessionName=knowledge-test", key, nil)
	jsonHistory, err := json.Marshal(history["data"])
	if err != nil || code != http.StatusOK || !strings.Contains(string(jsonHistory), excerpt) {
		t.Fatalf("history = %d %s %v", code, jsonHistory, err)
	}
}
