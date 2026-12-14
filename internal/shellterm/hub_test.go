package shellterm

import (
	"testing"
	"time"
)

// Windows keeps the project directory locked until the PTY child exits.
func waitForShellExit(t *testing.T, session *Session) {
	t.Helper()
	select {
	case <-session.ProcessDone():
	case <-time.After(15 * time.Second):
		t.Errorf("shell %s did not exit", session.ID)
	}
}

func cleanupHub(t *testing.T, hub *Hub) {
	t.Cleanup(func() {
		var sessions []*Session
		for _, info := range hub.List() {
			if s, ok := hub.Get(info.ID); ok {
				sessions = append(sessions, s)
			}
		}
		hub.CloseAll()
		for _, s := range sessions {
			waitForShellExit(t, s)
		}
	})
}

func TestHubKeyedReuse(t *testing.T) {
	dir := t.TempDir()
	hub := NewHub()
	cleanupHub(t, hub)

	first, err := hub.OpenWith(dir, Options{Key: "claude-code\x00new:s1", Agent: "claude-code", Title: "Claude Code"})
	if err != nil {
		t.Fatal(err)
	}
	if first.Agent != "claude-code" || first.Title != "Claude Code" {
		t.Fatalf("agent info = %+v", first)
	}
	again, err := hub.OpenWith(dir, Options{Key: "claude-code\x00new:s1", Agent: "claude-code", Title: "Claude Code"})
	if err != nil {
		t.Fatal(err)
	}
	if again.ID != first.ID {
		t.Fatalf("keyed open spawned %q, want reuse of %q", again.ID, first.ID)
	}
	other, err := hub.OpenWith(dir, Options{Key: "codex\x00new:s1"})
	if err != nil {
		t.Fatal(err)
	}
	if other.ID == first.ID {
		t.Fatal("different key reused the same session")
	}
	// 已退出的会话不再复用：同 key 重新打开应得到新会话。
	if session, ok := hub.Get(first.ID); ok {
		session.Close()
	}
	respawn, err := hub.OpenWith(dir, Options{Key: "claude-code\x00new:s1", Agent: "claude-code"})
	if err != nil {
		t.Fatal(err)
	}
	if respawn.ID == first.ID {
		t.Fatal("exited session reused")
	}
}

func TestHubPlainShellKeepsWorking(t *testing.T) {
	dir := t.TempDir()
	hub := NewHub()
	cleanupHub(t, hub)
	info, err := hub.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if info.Agent != "" || info.ID == "" {
		t.Fatalf("plain shell info = %+v", info)
	}
}
