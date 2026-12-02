package connector

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type marketRoundTripper func(*http.Request) (*http.Response, error)

func (fn marketRoundTripper) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func marketService(t *testing.T, handler http.HandlerFunc) *Service {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	svc := New(Catalog{}, t.TempDir())
	t.Cleanup(svc.Close)
	svc.marketClient = &http.Client{Transport: marketRoundTripper(func(req *http.Request) (*http.Response, error) {
		if req.URL.Host != "cloud.tencent.com" || req.Method != http.MethodPost || req.Header.Get("Referer") != marketSite {
			t.Errorf("unexpected request: %s %s, headers %v", req.Method, req.URL, req.Header)
		}
		req.URL.Scheme = "http"
		req.URL.Host = strings.TrimPrefix(server.URL, "http://")
		return http.DefaultTransport.RoundTrip(req)
	})}
	return svc
}

func TestMarketListSearchCategoryAndPagination(t *testing.T) {
	svc := marketService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/developer/api/mcp/list-by-search" {
			t.Errorf("path = %s", r.URL.Path)
		}
		var body struct {
			Keyword  string `json:"keyword"`
			Category int    `json:"categoryId"`
			Page     int    `json:"page"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		if body.Keyword != "地图" || body.Category != 108 {
			t.Errorf("body = %+v", body)
		}
		items := []map[string]any{}
		count := 30
		if body.Page == 2 {
			count = 1
		}
		for i := 0; i < count; i++ {
			items = append(items, map[string]any{"mcpId": (body.Page-1)*30 + i + 1, "title": "地图", "abstract": "查询地点", "iconUrl": "javascript:alert(1)"})
		}
		if err := json.NewEncoder(w).Encode(map[string]any{"list": items, "total": 31}); err != nil {
			t.Error(err)
		}
	})
	first, err := svc.MarketList(context.Background(), "地图", "108", 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Items) != 30 || first.NextPage != 2 || len(first.Categories) != 12 || first.Source.ID != "tencent" {
		t.Fatalf("first = %+v", first)
	}
	if first.Items[0].ID != "1" || first.Items[0].IconURL != "" || !strings.HasSuffix(first.Items[0].DocsURL, "/server/1") {
		t.Fatalf("item = %+v", first.Items[0])
	}
	second, err := svc.MarketList(context.Background(), "地图", "108", 2)
	if err != nil || len(second.Items) != 1 || second.Items[0].ID != "31" || second.NextPage != 0 {
		t.Fatalf("second = %+v, error = %v", second, err)
	}
}

func TestMarketRejectsBadResponsesAndInputs(t *testing.T) {
	for _, body := range []string{"<html>challenge</html>", `{"code":400,"msg":"参数错误"}`, `{"list":null}`} {
		t.Run(body, func(t *testing.T) {
			svc := marketService(t, func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, body) })
			if _, err := svc.MarketList(context.Background(), "", "", 1); err == nil {
				t.Fatal("invalid response accepted")
			}
		})
	}
	svc := marketService(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	})
	if _, err := svc.MarketList(context.Background(), "", "", 1); err == nil {
		t.Fatal("upstream error accepted")
	}
	for _, category := range []string{"invalid", "-1"} {
		if _, err := svc.MarketList(context.Background(), "", category, 1); err == nil {
			t.Fatal("bad category accepted")
		}
	}
	for _, page := range []int{0, -1, 10001} {
		if _, err := svc.MarketList(context.Background(), "", "", page); err == nil {
			t.Fatal("bad page accepted")
		}
	}
	for _, id := range []string{"", "abc", "-1"} {
		if _, err := svc.MarketDetail(context.Background(), id); err == nil {
			t.Fatal("bad id accepted")
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := svc.MarketList(ctx, "", "", 1); err == nil {
		t.Fatal("cancelled request succeeded")
	}
}

func TestMarketDetailImportsConfigsAndParams(t *testing.T) {
	readme := "```json\n" + `{"mcpServers":{"docs":{"url":"https://docs.example/mcp","type":"http","headers":{"Accept":"application/json"}}}}` + "\n```\n```json\n" + `{"mcpServers":{"docs-local":{"command":"npx","args":["-y","@example/docs"]}}}` + "\n```"
	svc := marketService(t, func(w http.ResponseWriter, r *http.Request) {
		var body map[string]int
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body["mcpId"] != 42 {
			t.Errorf("body = %v, err = %v", body, err)
		}
		json.NewEncoder(w).Encode(map[string]any{
			"mcpId": 42, "title": "文档", "rawReadme": readme,
			"mcpParams": []map[string]any{
				{"fieldName": "Authorization", "required": true, "isHeader": true, "userVisible": true},
				{"fieldName": "REGION", "defaultValue": "cn", "isHeader": false},
				{"fieldName": "HIDDEN", "userVisible": false},
			},
		})
	})
	detail, err := svc.MarketDetail(context.Background(), "42")
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Configs) != 2 || len(detail.Params) != 2 {
		t.Fatalf("detail = %+v", detail)
	}
	remote, local := detail.Configs[0], detail.Configs[1]
	if remote.Type != "streamable" || remote.Headers["Accept"] != "application/json" || remote.Headers["Authorization"] != "" {
		t.Fatalf("remote = %+v", remote)
	}
	if _, ok := remote.Headers["REGION"]; ok {
		t.Fatal("env-only parameter added as header")
	}
	if local.Env["REGION"] != "cn" || local.Name != "docs-local" || local.Command != "npx" {
		t.Fatalf("local = %+v", local)
	}
}

func TestMarketConfigParsing(t *testing.T) {
	const config = `{"mcpServers":{"@scope/service":{"command":"npx", // comment
		"args":["-y","@scope/service"], "env":{"TOKEN":"<YOUR_TOKEN>","URL":"https://example.com/a//b","ESCAPED":"a\"//b"} /* comment */}}}`
	readme := "```json\n" + config + "\n```\n```json\n" + config + "\n```"
	configs := marketConfigs(readme)
	if len(configs) != 1 || configs[0].Name != "scope-service" || configs[0].Env["URL"] != "https://example.com/a//b" || configs[0].Env["ESCAPED"] != `a"//b` {
		t.Fatalf("configs = %+v", configs)
	}
	for _, input := range []string{
		"```sh\nnpm install some-package\n```",
		"```json\n{\"mcpServers\":{\"bad\":{\"url\":\"javascript:alert(1)\"}}}\n```",
		"```json\n{\"mcpServers\":{\"bad\":{\"command\":\"npx\",\"url\":\"https://example.com\"}}}\n```",
		"```json\n{\"mcpServers\":{\"bad\":{\"command\":\"npx\",\"type\":\"unknown\"}}}\n```",
	} {
		if got := marketConfigs(input); len(got) != 0 {
			t.Fatalf("invalid configuration imported: %+v", got)
		}
	}
	if got := marketConfigs(`<pre><code>{&quot;mcpServers&quot;:{&quot;remote&quot;:{&quot;url&quot;:&quot;https://example.com/sse&quot;,&quot;type&quot;:&quot;sse&quot;}}}</code></pre>`); len(got) != 1 || got[0].Type != "sse" {
		t.Fatalf("HTML configuration = %+v", got)
	}
}
