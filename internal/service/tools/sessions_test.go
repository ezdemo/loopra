package tools

import (
	"os"
	"path/filepath"
	"testing"
)

func writeSessionFixture(t *testing.T, home string) {
	t.Helper()
	// 办公会话：work/office-<hash>-<32hex>/.loopra/<id>.jsonl
	id := "office-01234567-0123456789abcdef0123456789abcdef01"
	dir := filepath.Join(home, "work", id, ".loopra")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	log := `{"role":"user","content":"帮我整理季度销售表","timestamp":1}
{"role":"assistant","content":"好的，已生成 季度销售汇总.xlsx","timestamp":2}
{"role":"user","content":"web_hidden test","web_hidden":true,"timestamp":3}
`
	if err := os.WriteFile(filepath.Join(dir, id+".jsonl"), []byte(log), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, id+".meta"), []byte(`{"title":"销售表整理"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	// 办公会话产出文件
	if err := os.WriteFile(filepath.Join(home, "work", id, "季度销售汇总.xlsx"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	// 工作区会话
	wsDir := filepath.Join(home, "workspace", "abc123", "sessions")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	wsLog := `{"role":"user","content":"修复登录页样式","timestamp":1}
{"role":"assistant","content":"已修复","timestamp":2}
`
	if err := os.WriteFile(filepath.Join(wsDir, "sess1.jsonl"), []byte(wsLog), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestDiscoverSessions(t *testing.T) {
	home := t.TempDir()
	writeSessionFixture(t, home)
	sessions := discoverSessions(home)
	if len(sessions) != 2 {
		t.Fatalf("expected 2 sessions, got %d: %+v", len(sessions), sessions)
	}
	var office *sessionRef
	for i := range sessions {
		if sessions[i].Kind == "office" {
			office = &sessions[i]
		}
	}
	if office == nil {
		t.Fatal("office session not found")
	}
	if office.Title != "销售表整理" {
		t.Errorf("title = %q", office.Title)
	}
	if office.Dir == "" {
		t.Error("office dir empty")
	}
}

func TestSessionSearchListAndRead(t *testing.T) {
	home := t.TempDir()
	writeSessionFixture(t, home)
	out, err := runSessionSearch(home, sessionSearchInput{})
	if err != nil {
		t.Fatal(err)
	}
	if out["total"].(int) != 2 {
		t.Fatalf("list total = %v", out["total"])
	}
	id := "office-01234567-0123456789abcdef0123456789abcdef01"
	read, err := runSessionSearch(home, sessionSearchInput{Action: "read", ID: id})
	if err != nil {
		t.Fatal(err)
	}
	msgs := read["messages"].([]sessionRow)
	if len(msgs) != 2 {
		t.Fatalf("read messages = %d, want 2 (hidden row skipped)", len(msgs))
	}
	if msgs[0].Content != "帮我整理季度销售表" {
		t.Errorf("first message = %q", msgs[0].Content)
	}
}

func TestSessionSearchQuery(t *testing.T) {
	home := t.TempDir()
	writeSessionFixture(t, home)
	out, err := runSessionSearch(home, sessionSearchInput{Action: "search", Query: "销售表"})
	if err != nil {
		t.Fatal(err)
	}
	if out["total"].(int) == 0 {
		t.Fatal("no matches for 销售表")
	}
	out, err = runSessionSearch(home, sessionSearchInput{Action: "search", Query: "不存在的关键词"})
	if err != nil {
		t.Fatal(err)
	}
	if out["total"].(int) != 0 {
		t.Fatal("unexpected match")
	}
	// 隐藏行不参与检索
	out, _ = runSessionSearch(home, sessionSearchInput{Action: "search", Query: "web_hidden"})
	if out["total"].(int) != 0 {
		t.Fatal("hidden row should not be searchable")
	}
}

func TestSessionSearchFiles(t *testing.T) {
	home := t.TempDir()
	writeSessionFixture(t, home)
	id := "office-01234567-0123456789abcdef0123456789abcdef01"
	out, err := runSessionSearch(home, sessionSearchInput{Action: "files", ID: id})
	if err != nil {
		t.Fatal(err)
	}
	files := out["files"].([]sessionFileEntry)
	if len(files) != 1 || files[0].Path != "季度销售汇总.xlsx" {
		t.Fatalf("files = %+v", files)
	}
}
