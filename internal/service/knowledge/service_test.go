package knowledge

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"unicode/utf8"

	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/model/config"
	"github.com/ezdemo/looprax/internal/repository"
)

func TestIndexRevisionsAndSelection(t *testing.T) {
	var unavailable atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if unavailable.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		var request struct{ Input []string }
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		data := make([]map[string]any, 0, len(request.Input))
		for i, text := range request.Input {
			vector := []int{3, 1}
			if !strings.Contains(text, "甲") {
				vector = []int{1, 2}
			}
			data = append(data, map[string]any{"index": i, "embedding": vector})
		}
		// OpenAI-compatible servers may return rows out of order.
		slices.Reverse(data)
		_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
	}))
	t.Cleanup(server.Close)
	store := repository.NewKnowledgeStore(t.TempDir())
	cfg := &config.Loopra{ModelChannels: []config.Channel{{ID: "test", BaseURL: server.URL}}}
	fresh := func() *Service { return New(store, func() *config.Loopra { return cfg }) }
	s := fresh()
	settings := model.KnowledgeSettings{Enabled: true, Backend: "remote", ChannelID: "test", Model: "fixture",
		ChunkSize: 256, ChunkOverlap: 20, TopK: 4, ContextBudget: 300}
	if err := s.SetSettings(settings); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	add := func(name string, defaultOpen bool, text string) (string, string) {
		t.Helper()
		base, err := s.SaveBase("", model.KnowledgeBaseInput{Name: name, DefaultOpen: defaultOpen})
		if err != nil {
			t.Fatal(err)
		}
		doc, err := s.AddDocument(base.ID, "test.txt", []byte(text), text)
		if err != nil {
			t.Fatal(err)
		}
		if indexed, err := s.Reindex(ctx, base.ID, doc.ID); err != nil || indexed.Status != "ready" {
			t.Fatalf("index = %+v, %v", indexed, err)
		}
		return base.ID, doc.ID
	}
	preferred, doc := add("默认", true, strings.Repeat("甲", 270))
	other, _ := add("手动", false, strings.Repeat("乙", 20))

	s = fresh() // Verify settings and indexes survive opening a new service.
	if bases, err := s.TurnBases(nil); err != nil || len(bases) != 1 || bases[0].ID != preferred {
		t.Fatalf("default selection = %+v, %v", bases, err)
	}
	if bases, err := s.TurnBases([]string{}); err != nil || len(bases) != 0 {
		t.Fatalf("opt-out selection = %+v, %v", bases, err)
	}
	if bases, err := s.TurnBases([]string{other}); err != nil || len(bases) != 1 || bases[0].ID != other {
		t.Fatalf("explicit selection = %+v, %v", bases, err)
	}
	if hits, err := s.Search(ctx, []string{other}, "甲"); err != nil || len(hits) != 1 || hits[0].BaseID != other {
		t.Fatalf("selected search = %+v, %v", hits, err)
	}
	hits, err := s.Search(ctx, []string{other, preferred}, "甲")
	if err != nil || len(hits) != 3 || hits[0].BaseID != preferred || hits[1].BaseID != preferred ||
		utf8.RuneCountInString(hits[2].Text) != 10 {
		t.Fatalf("ranked and budgeted hits = %+v, %v", hits, err)
	}
	if got := utf8.RuneCountInString(hits[1].Text); got != 34 {
		t.Fatalf("second passage length = %d, want 34", got)
	}
	unavailable.Store(true)
	if failed, err := s.Reindex(ctx, preferred, doc); err != nil || failed.Status != "ready" || failed.Error == "" {
		t.Fatalf("failed reindex must retain prior index: %+v, %v", failed, err)
	}
	unavailable.Store(false)
	if hits, err := s.Search(ctx, []string{preferred}, "甲"); err != nil || len(hits) != 2 {
		t.Fatalf("search after failed reindex = %+v, %v", hits, err)
	}
	settings.Model = "new-embedding"
	if err := s.SetSettings(settings); err != nil {
		t.Fatal(err)
	}
	if docs, err := s.Documents(preferred); err != nil || len(docs) != 1 || docs[0].Status != "stale" {
		t.Fatalf("old index = %+v, %v", docs, err)
	}
	if hits, err := s.Search(ctx, []string{preferred}, "甲"); err != nil || len(hits) != 0 {
		t.Fatalf("search with stale index = %+v, %v", hits, err)
	}
}

func TestLocalChunksRespectByteBudgetAndKeepText(t *testing.T) {
	text := strings.Repeat("知识📚", 400)
	const limit = 1984
	parts := chunkText(text, 4096, 0, limit)
	if len(parts) < 2 || strings.Join(parts, "") != text {
		t.Fatalf("split lost input: %d parts", len(parts))
	}
	for _, part := range parts {
		if !utf8.ValidString(part) || len(part) > limit {
			t.Fatalf("invalid or oversized chunk: %d bytes", len(part))
		}
	}
	withOverlap := chunkText(text, 4096, 2048, limit)
	if len(withOverlap) <= len(parts) || !strings.HasSuffix(withOverlap[len(withOverlap)-1], "知识📚") {
		t.Fatal("large overlap failed to advance to the end of the document")
	}
}

func TestEmbeddingRejectsInvalidVectors(t *testing.T) {
	for _, body := range []string{
		`{"data":[{"index":0,"embedding":[0,0]}]}`,
		`{"data":[{"index":1,"embedding":[1,0]}]}`,
		`{"data":[]}`,
	} {
		t.Run(body, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, _ = io.WriteString(w, body)
			}))
			t.Cleanup(server.Close)
			embedding := embeddingModel{endpoint: server.URL, model: "fixture"}
			if _, err := embedding.embed(context.Background(), []string{"test"}); err == nil {
				t.Fatal("invalid vector response accepted")
			}
		})
	}
}
