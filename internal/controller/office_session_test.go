package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"google.golang.org/adk/v2/session"
	"google.golang.org/genai"

	"github.com/ezdemo/looprax/adk/model/echo"
	"github.com/ezdemo/looprax/adk/session/jsonl"
	"github.com/ezdemo/looprax/internal/model/config"
	agentpkg "github.com/ezdemo/looprax/internal/service/agent"
)

func TestOfficeSessionFolder(t *testing.T) {
	ctx := context.Background()
	home := t.TempDir()
	cfg := config.Default()
	cfg.Hitl = "free"
	cfg.WorkspaceDir = t.TempDir()
	model := echo.New("office", echo.Script{ToolCalls: []*genai.FunctionCall{{
		Name: "write", Args: map[string]any{"path": "report.txt", "content": "report\n"},
	}}}, echo.Script{Text: "report.txt"})
	a, err := agentpkg.New(home, "project", &cfg, agentpkg.Options{Model: model})
	if err != nil {
		t.Fatal(err)
	}
	files := &fakeFileService{}
	ctrl, key, err := New(a, Options{Home: home, PetsDir: t.TempDir(), Files: files})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ctrl.Close() })
	ts := httptest.NewServer(ctrl.Handler())
	t.Cleanup(ts.Close)
	app := "agent_office_writer"
	query := "?workspaceHash=" + app
	prepare := func() string {
		t.Helper()
		code, env := call(t, ts, "POST", "/api/agent-engines/prepare", key, map[string]any{"workspaceHash": app, "agentId": "native", "office": true})
		if code != http.StatusOK || env["data"].(map[string]any)["office"] != true {
			t.Fatalf("prepare = %d %v", code, env)
		}
		name := env["data"].(map[string]any)["sessionName"].(string)
		if _, err := os.Stat(filepath.Join(home, "work", name)); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("draft already has an office folder: %v", err)
		}
		return name
	}
	name, unused := prepare(), prepare()
	if name == unused {
		t.Fatal("office drafts must use different IDs")
	}
	unusedFiles := "/api/sessions/" + unused + "/office-files" + query
	if code, env := call(t, ts, "GET", unusedFiles, key, nil); code != http.StatusOK || len(env["data"].([]any)) != 0 {
		t.Fatalf("unmaterialized office file tree = %d %v", code, env)
	}
	dir := filepath.Join(home, "work", name)
	runtime, err := ctrl.projectRuntime(app)
	if err != nil {
		t.Fatal(err)
	}
	runtime.sessionMetaSet(name, map[string]any{"officeRoundTrip": true})
	upload := func(workspace, filename string, original []byte, wantStatus int) string {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost, ts.URL+"/api/sessions/"+name+"/office-attachments?workspaceHash="+workspace+"&name="+url.QueryEscape(filename), bytes.NewReader(original))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-Loopra-Key", key)
		req.Header.Set("Content-Type", "application/octet-stream")
		res, err := ts.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var env struct{ Data struct{ Path string } }
		if err := json.NewDecoder(res.Body).Decode(&env); err != nil || res.StatusCode != wantStatus {
			t.Fatalf("upload: status %d want %d; decode %v", res.StatusCode, wantStatus, err)
		}
		return env.Data.Path
	}
	original := []byte{0, 1, 2, 0xff, 0xd, 0x0a}
	upload("agent_office_reviewer", "materials.xlsx", original, http.StatusBadRequest)
	upload(app, "../outside.xlsx", original, http.StatusBadRequest)
	path := upload(app, "资料.xlsx", original, http.StatusOK)
	if retry := upload(app, "资料.xlsx", original, http.StatusOK); retry != path {
		t.Fatalf("retry saved another copy: %q != %q", retry, path)
	}
	if got, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(path))); err != nil || !bytes.Equal(got, original) {
		t.Fatalf("saved original = %v, %v", got, err)
	}
	if _, err := os.Stat(filepath.Join(home, "workspace", app, "sessions", name+".meta")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("promoted settings still in the draft store: %v", err)
	}
	code, env := call(t, ts, "GET", "/api/sessions"+query, key, nil)
	if code != http.StatusOK || len(env["data"].([]any)) != 0 {
		t.Fatalf("upload without a message listed a session: %d %v", code, env)
	}
	body, err := json.Marshal(map[string]string{"workspaceHash": app, "sessionName": name, "message": "生成周报", "agentId": "native"})
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(http.MethodPost, ts.URL+"/api/chat/stream", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Loopra-Key", key)
	res, err := ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	stream, err := io.ReadAll(res.Body)
	if err != nil || res.StatusCode != http.StatusOK || !strings.Contains(string(stream), "event: done") {
		t.Fatalf("stream: %d %s %v", res.StatusCode, stream, err)
	}
	if report, err := os.ReadFile(filepath.Join(dir, "report.txt")); err != nil || len(report) == 0 {
		t.Fatalf("tool did not write to this office session (%v), stream: %s", err, stream)
	}
	turn, err := runtime.prepareTurn(&chatRequest{SessionName: name})
	if err != nil {
		t.Fatal(err)
	}
	names := toolNames(turn.registry)
	baseline, err := ctrl.projectRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for toolName := range toolNames(baseline.registry) {
		if !names[toolName] {
			t.Fatalf("office session missing project tool %s; tools = %v", toolName, names)
		}
	}
	filesURL := "/api/sessions/" + name + "/office-files" + query
	fileURL := "/api/sessions/" + name + "/office-file" + query
	// On platforms that permit it, ensure links can't expose private records.
	alias := os.Symlink(".loopra", filepath.Join(dir, "private-alias")) == nil
	code, env = call(t, ts, "GET", filesURL, key, nil)
	if code != http.StatusOK {
		t.Fatalf("office file tree = %d %v", code, env)
	}
	entries := env["data"].([]any)
	if len(entries) != 2 || entries[0].(map[string]any)["name"] != "附件" || entries[1].(map[string]any)["name"] != "report.txt" {
		t.Fatalf("office file tree = %v", entries)
	}
	code, env = call(t, ts, "GET", filesURL+"&query=report", key, nil)
	if code != http.StatusOK || len(env["data"].([]any)) != 1 || env["data"].([]any)[0].(map[string]any)["path"] != "report.txt" {
		t.Fatalf("office search = %d %v", code, env)
	}
	if code, env := call(t, ts, "GET", unusedFiles+"&query=report", key, nil); code != http.StatusOK || len(env["data"].([]any)) != 0 {
		t.Fatalf("another conversation returned files = %d %v", code, env)
	}
	code, env = call(t, ts, "GET", fileURL+"&path=report.txt", key, nil)
	if code != http.StatusOK || strings.TrimSpace(env["data"].(map[string]any)["content"].(string)) != "report" {
		t.Fatalf("office preview = %d %v", code, env)
	}
	openURL := "/api/files/open" + query + "&sessionName=" + url.QueryEscape(name) + "&path="
	if code, env := call(t, ts, "POST", openURL+url.QueryEscape(path), key, nil); code != http.StatusOK || files.root != dir || files.relative != path {
		t.Fatalf("office open = %d %v, files = %+v", code, env, files)
	}
	for _, blocked := range []string{".loopra/" + name + ".meta", "../" + unused + "/report.txt"} {
		if code, _ := call(t, ts, "POST", openURL+url.QueryEscape(blocked), key, nil); code != http.StatusNotFound {
			t.Fatalf("open private file %q: %d", blocked, code)
		}
		if code, _ := call(t, ts, "GET", fileURL+"&path="+url.QueryEscape(blocked), key, nil); code != http.StatusNotFound {
			t.Fatalf("private file %q: %d", blocked, code)
		}
	}
	if alias {
		if code, _ := call(t, ts, "GET", fileURL+"&path=private-alias/"+name+".meta", key, nil); code != http.StatusNotFound {
			t.Fatalf("symlink into internal records: %d", code)
		}
	}
	if code, _ := call(t, ts, "GET", strings.Replace(fileURL, app, "agent_office_reviewer", 1)+"&path=report.txt", key, nil); code != http.StatusNotFound {
		t.Fatalf("incorrect expert: %d", code)
	}
	rawPreview, err := ts.Client().Get(ts.URL + fileURL + "&path=" + url.QueryEscape(path) + "&raw=1&rk=" + url.QueryEscape(key))
	if err != nil {
		t.Fatal(err)
	}
	rawBytes, err := io.ReadAll(rawPreview.Body)
	rawPreview.Body.Close()
	wantType := "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
	if err != nil || rawPreview.StatusCode != http.StatusOK || !bytes.Equal(rawBytes, original) || rawPreview.Header.Get("Content-Type") != wantType || rawPreview.Header.Get("Content-Disposition") != "" {
		t.Fatalf("raw preview = %d %s %v", rawPreview.StatusCode, rawPreview.Header.Get("Content-Type"), err)
	}
	download, err := ts.Client().Get(ts.URL + fileURL + "&path=" + url.QueryEscape(path) + "&download=1&rk=" + url.QueryEscape(key))
	if err != nil {
		t.Fatal(err)
	}
	downloaded, err := io.ReadAll(download.Body)
	download.Body.Close()
	if err != nil || download.StatusCode != http.StatusOK || !bytes.Equal(downloaded, original) || !strings.HasPrefix(download.Header.Get("Content-Disposition"), "attachment;") {
		t.Fatalf("attachment download = %d %v %v", download.StatusCode, downloaded, err)
	}
	for _, suffix := range []string{".jsonl", ".events", ".meta"} {
		if _, err := os.Stat(filepath.Join(dir, ".loopra", name+suffix)); err != nil {
			t.Fatal(err)
		}
	}
	if runtime.sessionMetaRead(name)["officeRoundTrip"] != true {
		t.Fatal("draft metadata was lost during promotion")
	}
	code, env = call(t, ts, "GET", "/api/sessions"+query, key, nil)
	if code != http.StatusOK || len(env["data"].([]any)) != 1 || env["data"].([]any)[0].(map[string]any)["office"] != true {
		t.Fatalf("session list = %d %v", code, env)
	}
	code, env = call(t, ts, "GET", "/api/agent/history"+query+"&sessionName="+name, key, nil)
	if code != http.StatusOK || len(env["data"].([]any)) == 0 {
		t.Fatalf("session history = %d %v", code, env)
	}
	reopened, err := jsonl.NewService(home).Get(ctx, &session.GetRequest{AppName: app, UserID: a.User(), SessionID: name})
	if err != nil || reopened.Session.Events().Len() == 0 {
		t.Fatalf("fresh store could not reopen office history: %v", err)
	}
	code, env = call(t, ts, "DELETE", "/api/sessions/"+name+query, key, nil)
	if code != http.StatusOK {
		t.Fatalf("delete = %d %v", code, env)
	}
	if _, err := os.Stat(filepath.Join(dir, "report.txt")); err != nil {
		t.Fatalf("deleting chat removed its work files: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, ".loopra", name+".jsonl")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("deleted chat's history still exists: %v", err)
	}
}
