package acp

import (
	"context"
	"errors"
	"os"
	"reflect"
	"testing"
	"time"

	acpsdk "github.com/coder/acp-go-sdk"

	"github.com/ezdemo/looprax/internal/service/hitl"
)

type reuseHost struct {
	app       string
	workspace string
	meta      map[string]map[string]any
	linked    []string
	servers   []any
}

func (h *reuseHost) App() string                     { return h.app }
func (h *reuseHost) Workspace() string               { return h.workspace }
func (h *reuseHost) LinkedDirs() []string            { return h.linked }
func (h *reuseHost) HasHistory(string) (bool, error) { return false, nil }
func (h *reuseHost) Meta(name string) map[string]any {
	if h.meta == nil {
		return nil
	}
	return h.meta[name]
}
func (h *reuseHost) SetMeta(name string, kv map[string]any) error {
	if h.meta == nil {
		h.meta = map[string]map[string]any{}
	}
	current := h.meta[name]
	if current == nil {
		current = map[string]any{}
	}
	for key, value := range kv {
		current[key] = value
	}
	h.meta[name] = current
	return nil
}
func (h *reuseHost) History(string) ([]map[string]any, error)        { return nil, nil }
func (h *reuseHost) AppendTranscript(string, []map[string]any) error { return nil }
func (h *reuseHost) SubSessionsDir(string) string                    { return "" }
func (h *reuseHost) MCPServers(string) []any                         { return h.servers }
func (h *reuseHost) Permissions() *hitl.Registry                     { return nil }
func (h *reuseHost) Elicitations() *hitl.ElicitationRegistry         { return nil }
func (h *reuseHost) EnsureTitle(context.Context, string, string)     {}

func stubReuseProvider(t *testing.T, agentID string) {
	t.Helper()
	previous := Providers
	t.Cleanup(func() { Providers = previous })
	Providers = []Provider{{
		ID:   agentID,
		Name: agentID,
		Prepare: func(string) (Launch, error) {
			return Launch{}, errors.New("unexpected process start")
		},
	}}
}

func TestAcquireInvalidatesSessionWhenLinkedDirsChange(t *testing.T) {
	stubReuseProvider(t, "codex")
	for _, linked := range [][]string{{`C:\linked`}, nil} {
		host := &reuseHost{app: "app", workspace: `C:\work`, linked: linked}
		manager := NewManager()
		client := &Client{proc: &agentProcess{}, children: map[string]bool{}}
		manager.conns[manager.key(host, "one")] = &Conn{
			name: "one", agentID: "codex", cwd: host.Workspace(), client: client,
			runtimeKey: runtimeKey(host, "codex"), acpSession: "ses-1", live: true,
			linkedDirs: linkedDirsKey([]string{`C:\previous`}),
		}
		conn, err := manager.Acquire(context.Background(), host, "one", "codex", "test")
		if err == nil || conn != nil {
			t.Fatal("changed linked directories reused a live ACP session")
		}
		if _, ok := manager.conns[manager.key(host, "one")]; ok {
			t.Fatal("stale ACP session retained after failed replacement")
		}
	}
}

func TestOpenSessionUsesConnLocalOptions(t *testing.T) {
	host := &reuseHost{app: "app", workspace: `C:\work`}
	client := &Client{
		sessionID:     "other",
		configOptions: []ConfigOption{{ID: "mode", CurrentValue: "other"}},
	}
	conn := &Conn{
		client:     client,
		live:       true,
		acpSession: "mine",
		options:    []ConfigOption{{ID: "mode", CurrentValue: "ask"}},
	}
	got, err := NewManager().OpenSession(context.Background(), host, "s", conn, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].CurrentValue != "ask" {
		t.Fatalf("options = %#v", got)
	}
	if client.SessionID() != "mine" {
		t.Fatalf("focused session = %q", client.SessionID())
	}
}

func TestAcquireRefreshesIdleSessionWhenMCPChoicesChange(t *testing.T) {
	stubReuseProvider(t, "codex")
	host := &reuseHost{app: "app", workspace: `C:\work`}
	manager := NewManager()
	client := &Client{proc: &agentProcess{}, children: map[string]bool{}}
	key := manager.key(host, "one")
	manager.conns[key] = &Conn{name: "one", agentID: "codex", cwd: host.Workspace(), client: client, acpSession: "ses-1", live: true, busy: true}
	host.servers = []any{map[string]any{"name": "connector", "type": "http", "url": "http://127.0.0.1:1"}}
	if conn, err := manager.Acquire(t.Context(), host, "one", "codex", "test"); err != nil || conn == nil {
		t.Fatalf("MCP change interrupted a busy session: %v", err)
	}
	manager.conns[key].setBusy(false)
	if conn, err := manager.Acquire(t.Context(), host, "one", "codex", "test"); err == nil || conn != nil || manager.conns[key] != nil {
		t.Fatal("MCP change reused a previously initialized session")
	}
}

func TestAcquireReusesIdleProcessUntilLastSessionDrops(t *testing.T) {
	stubReuseProvider(t, "claude-code")
	host := &reuseHost{app: "app", workspace: `C:\work`}
	manager := NewManager()
	proc := &agentProcess{}
	client := &Client{proc: proc, children: map[string]bool{}}
	rtKey := runtimeKey(host, "claude-code")
	manager.runtimes[rtKey] = &acpRuntime{client: client, refs: 1}
	manager.conns[manager.key(host, "one")] = &Conn{
		name: "one", agentID: "claude-code", cwd: host.Workspace(),
		client: client, runtimeKey: rtKey, acpSession: "ses-1", live: true,
	}

	conn, err := manager.Acquire(context.Background(), host, "two", "claude-code", "test")
	if err != nil {
		t.Fatal(err)
	}
	if conn.client != client {
		t.Fatal("new session did not reuse the idle process")
	}
	if manager.runtimes[rtKey].refs != 2 {
		t.Fatalf("refs = %d", manager.runtimes[rtKey].refs)
	}
	manager.Drop(manager.key(host, "two"))
	if manager.runtimes[rtKey] == nil || manager.runtimes[rtKey].refs != 1 {
		t.Fatalf("runtime after first drop = %#v", manager.runtimes[rtKey])
	}
	if !client.Alive() {
		t.Fatal("process closed while another session still uses it")
	}
	manager.Drop(manager.key(host, "one"))
	if client.Alive() {
		t.Fatal("process still alive after the last session dropped")
	}
	if _, ok := manager.runtimes[rtKey]; ok {
		t.Fatal("runtime entry leaked")
	}
}

func TestAcquireDoesNotShareABusyProcess(t *testing.T) {
	stubReuseProvider(t, "claude-code")
	host := &reuseHost{app: "app", workspace: `C:\work`}
	manager := NewManager()
	proc := &agentProcess{}
	client := &Client{proc: proc, children: map[string]bool{}}
	rtKey := runtimeKey(host, "claude-code")
	manager.runtimes[rtKey] = &acpRuntime{client: client, refs: 1}
	manager.conns[manager.key(host, "one")] = &Conn{
		name: "one", agentID: "claude-code", cwd: host.Workspace(),
		client: client, runtimeKey: rtKey, acpSession: "ses-1", live: true, running: true,
	}

	_, err := manager.Acquire(context.Background(), host, "two", "claude-code", "test")
	if err == nil || err.Error() != "unexpected process start" {
		t.Fatalf("err = %v", err)
	}
	if !client.Alive() {
		t.Fatal("busy process was closed")
	}
	if manager.runtimes[rtKey] == nil || manager.runtimes[rtKey].refs != 1 {
		t.Fatalf("runtime = %#v", manager.runtimes[rtKey])
	}
}

func TestAcquireDetachesSessionBlockedByAnotherTurn(t *testing.T) {
	stubReuseProvider(t, "claude-code")
	host := &reuseHost{app: "app", workspace: `C:\work`}
	manager := NewManager()
	proc := &agentProcess{}
	client := &Client{proc: proc, children: map[string]bool{}}
	rtKey := runtimeKey(host, "claude-code")
	manager.runtimes[rtKey] = &acpRuntime{client: client, refs: 2}
	manager.conns[manager.key(host, "one")] = &Conn{
		name: "one", agentID: "claude-code", cwd: host.Workspace(),
		client: client, runtimeKey: rtKey, acpSession: "ses-1", live: true, running: true,
	}
	manager.conns[manager.key(host, "two")] = &Conn{
		name: "two", agentID: "claude-code", cwd: host.Workspace(),
		client: client, runtimeKey: rtKey, acpSession: "ses-2", live: true,
	}

	_, err := manager.Acquire(context.Background(), host, "two", "claude-code", "test")
	if err == nil || err.Error() != "unexpected process start" {
		t.Fatalf("err = %v", err)
	}
	if !client.Alive() {
		t.Fatal("shared process closed while a turn is still running")
	}
	if manager.runtimes[rtKey] == nil || manager.runtimes[rtKey].refs != 1 {
		t.Fatalf("refs = %d", manager.runtimes[rtKey].refs)
	}
	detached := manager.get(manager.key(host, "two"))
	if detached == nil || detached.client != nil || detached.live {
		t.Fatal("blocked session was not detached from the busy process")
	}
}

func TestAcquireKeepsCodexProcessesSessionLocal(t *testing.T) {
	previous := Providers
	launches := 0
	Providers = []Provider{{
		ID: "codex", Name: "Codex",
		Prepare: func(string) (Launch, error) {
			launches++
			return Launch{
				Command: []string{os.Args[0], "-test.run=TestMain"},
				Env:     map[string]string{"LOOPRA_ACP_FAKE": "1"},
			}, nil
		},
	}}
	t.Cleanup(func() { Providers = previous })
	host := &reuseHost{app: "app", workspace: t.TempDir()}
	manager := NewManager()
	t.Cleanup(manager.CloseAll)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	source, err := manager.Acquire(ctx, host, "source", "codex", "test")
	if err != nil {
		t.Fatal(err)
	}
	branch, err := manager.Acquire(ctx, host, "branch", "codex", "test")
	if err != nil {
		t.Fatal(err)
	}
	sourceClient, branchClient := source.Client(), branch.Client()
	if launches != 2 || sourceClient == branchClient {
		t.Fatalf("Codex sessions shared a process: launches=%d", launches)
	}
	branch.setBusy(true)
	reopened, err := manager.Acquire(ctx, host, "source", "codex", "test")
	if err != nil {
		t.Fatal(err)
	}
	if reopened != source || reopened.Client() != sourceClient || launches != 2 {
		t.Fatal("selecting the source migrated it while the branch was busy")
	}
	if !sourceClient.Alive() || !branchClient.Alive() {
		t.Fatal("selecting the source closed an active process")
	}
	manager.Drop(manager.key(host, "source"))
	if sourceClient.Alive() || !branchClient.Alive() {
		t.Fatal("dropping the source did not close only its own process")
	}
	manager.Drop(manager.key(host, "branch"))
	if branchClient.Alive() || len(manager.runtimes) != 0 {
		t.Fatal("Codex process leaked after its session was dropped")
	}
}

func TestIdleSessionsSkipsBusyAndUnopened(t *testing.T) {
	host := &reuseHost{app: "app", workspace: `C:\work`}
	manager := NewManager()
	client := &Client{proc: &agentProcess{}, children: map[string]bool{}}
	rtKey := runtimeKey(host, "codex")
	manager.conns[manager.key(host, "draft")] = &Conn{
		name: "draft", agentID: "codex", cwd: host.Workspace(),
		client: client, runtimeKey: rtKey, acpSession: "ses-draft", live: true,
	}
	manager.conns[manager.key(host, "busy")] = &Conn{
		name: "busy", agentID: "codex", cwd: host.Workspace(),
		client: client, runtimeKey: rtKey, acpSession: "ses-busy", live: true, busy: true,
	}
	manager.conns[manager.key(host, "pending")] = &Conn{
		name: "pending", agentID: "codex", cwd: host.Workspace(),
		client: client, runtimeKey: rtKey,
	}
	names := manager.IdleSessions(host, "codex", host.Workspace())
	if len(names) != 1 || names[0] != "draft" {
		t.Fatalf("idle = %#v", names)
	}
}

func TestSessionCommandSnapshotScopesUpdatesToRemoteSession(t *testing.T) {
	manager, client := NewManager(), &Client{}
	host := &reuseHost{app: "app"}
	first, second := &Conn{client: client}, &Conn{client: client}
	manager.put(manager.key(host, "one"), first)
	manager.put(manager.key(host, "two"), second)
	send := func(id acpsdk.SessionId, names ...string) {
		t.Helper()
		commands := make([]acpsdk.AvailableCommand, 0, len(names))
		for _, name := range names {
			commands = append(commands, acpsdk.AvailableCommand{Name: name})
		}
		if err := client.SessionUpdate(context.Background(), acpsdk.SessionNotification{
			SessionId: id,
			Update: acpsdk.SessionUpdate{AvailableCommandsUpdate: &acpsdk.SessionAvailableCommandsUpdate{
				SessionUpdate: "available_commands_update", AvailableCommands: commands,
			}},
		}); err != nil {
			t.Fatal(err)
		}
	}
	first.BindSession("remote-one", nil)
	client.beginAccept(second)
	send("remote-two", "review")
	send("unbound", "stray")
	second.BindSession("remote-two", nil)
	client.endAccept("remote-two")
	send("remote-one", "help")

	if got, want := manager.SessionCommandSnapshot(host, "one", "remote-one"),
		[]map[string]any{{"name": "help"}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("one commands = %#v, want %#v", got, want)
	}
	if got, want := manager.SessionCommandSnapshot(host, "two", "remote-two"),
		[]map[string]any{{"name": "review"}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("two commands = %#v, want %#v", got, want)
	}
	if got := manager.SessionCommandSnapshot(host, "one", "remote-two"); got != nil {
		t.Fatalf("mismatched remote id leaked commands: %#v", got)
	}
	if _, ok := client.commandSnapshot("unbound"); ok {
		t.Fatal("unbound session commands retained after setup")
	}
	send("remote-two")
	if got := manager.SessionCommandSnapshot(host, "two", "remote-two"); got == nil || len(got) != 0 {
		t.Fatalf("cleared commands = %#v", got)
	}
	client.clearOwner(first)
	if _, ok := client.commandSnapshot("remote-one"); ok {
		t.Fatal("cleared owner commands retained")
	}
	if got := manager.SessionCommandSnapshot(host, "one", "remote-one"); got != nil {
		t.Fatalf("cleared owner snapshot = %#v", got)
	}
}
