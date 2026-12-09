package controller

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"google.golang.org/adk/v2/tool"

	"github.com/ezdemo/looprax/adk/model/echo"
	"github.com/ezdemo/looprax/adk/session/jsonl"
	"github.com/ezdemo/looprax/internal/model/config"
	"github.com/ezdemo/looprax/internal/repository"
	"github.com/ezdemo/looprax/internal/service"
	agentpkg "github.com/ezdemo/looprax/internal/service/agent"
	"github.com/ezdemo/looprax/internal/service/customagent"
	schedulepkg "github.com/ezdemo/looprax/internal/service/schedule"
	"github.com/ezdemo/looprax/internal/service/tools"
)

func scheduleEchoController(t *testing.T) (*Controller, string) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("LOOPRA_AGENTS_SKILLS_DIR", filepath.Join(home, "agents-skills"))
	workspace := filepath.Join(home, "project")
	if err := os.MkdirAll(workspace, 0o755); err != nil {
		t.Fatal(err)
	}
	cfg := config.Default()
	cfg.WorkspaceDir = workspace
	if err := repository.NewConfigRepository(home).Save(&cfg); err != nil {
		t.Fatal(err)
	}
	registry := tools.NewRegistry(tools.FileTools(workspace)...)
	a, err := agentpkg.New(home, service.WorkspaceHash(workspace), &cfg, agentpkg.Options{
		Model:    echo.New("schedule-echo", echo.Script{Text: "done"}),
		Toolsets: []tool.Toolset{registry},
	})
	if err != nil {
		t.Fatal(err)
	}
	s, _, err := New(a, Options{Registry: registry, Home: home, PetsDir: filepath.Join(home, "pets")})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s, home
}

func jsonString(value any) string {
	text, _ := value.(string)
	return text
}

func decodeScheduleToolResult[T any](t *testing.T, value any) T {
	t.Helper()
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	var out T
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("decode %s: %v", raw, err)
	}
	return out
}

type scheduleToolWriteResult struct {
	Action        string           `json:"action"`
	WorkspaceHash string           `json:"workspaceHash"`
	Task          scheduleTaskView `json:"task"`
}

type scheduleToolListResult struct {
	WorkspaceHash string           `json:"workspaceHash"`
	Count         int              `json:"count"`
	Tasks         []map[string]any `json:"tasks"`
}

func TestScheduleToolsManageProjectSchedules(t *testing.T) {
	s, home := scheduleEchoController(t)
	result, err := s.callExportTool(context.Background(), "schedule", map[string]any{
		"action": "create", "name": "每日检查", "message": "检查项目状态", "intervalSec": 3600,
	})
	if err != nil {
		t.Fatal(err)
	}
	created := decodeScheduleToolResult[scheduleToolWriteResult](t, result)
	if created.WorkspaceHash != s.agent.App() || created.Task.Name != "每日检查" || created.Task.SessionMode != "independent" || !created.Task.Enabled {
		raw, _ := json.Marshal(created)
		t.Fatalf("created = %s", raw)
	}
	if tasks := s.tasks.List(); len(tasks) != 1 || tasks[0].ID != created.Task.ID || tasks[0].SessionName != "" {
		raw, _ := json.Marshal(tasks)
		t.Fatalf("project schedules = %s", raw)
	}

	result, err = s.callExportTool(context.Background(), "schedule_list", map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	listed := decodeScheduleToolResult[scheduleToolListResult](t, result)
	if listed.WorkspaceHash != s.agent.App() || listed.Count != 1 || len(listed.Tasks) != 1 {
		raw, _ := json.Marshal(listed)
		t.Fatalf("listed = %s", raw)
	}
	if _, ok := listed.Tasks[0]["runs"]; ok {
		t.Fatalf("schedule_list should not return run history: %v", listed.Tasks[0])
	}

	result, err = s.callExportTool(context.Background(), "schedule_list", map[string]any{"workspaceHash": filepath.Join(home, "project")})
	if err != nil || !strings.Contains(jsonString(result["error"]), "执行项目不存在") {
		t.Fatalf("path workspace result=%v err=%v", result, err)
	}

	result, err = s.callExportTool(context.Background(), "schedule", map[string]any{
		"action": "update", "id": created.Task.ID, "name": "每周检查", "enabled": false,
	})
	if err != nil {
		t.Fatal(err)
	}
	updated := decodeScheduleToolResult[scheduleToolWriteResult](t, result)
	if updated.Task.Name != "每周检查" || updated.Task.Enabled || updated.Task.NextRunAt != 0 {
		raw, _ := json.Marshal(updated)
		t.Fatalf("updated = %s", raw)
	}

	result, err = s.callExportTool(context.Background(), "schedule", map[string]any{
		"action": "set_enabled", "id": created.Task.ID, "enabled": true,
	})
	if err != nil {
		t.Fatal(err)
	}
	enabled := decodeScheduleToolResult[scheduleToolWriteResult](t, result)
	if !enabled.Task.Enabled || enabled.Task.NextRunAt <= 0 {
		raw, _ := json.Marshal(enabled)
		t.Fatalf("enabled = %s", raw)
	}

	result, err = s.callExportTool(context.Background(), "schedule", map[string]any{"action": "run", "id": created.Task.ID})
	if err != nil {
		t.Fatal(err)
	}
	runResult := decodeScheduleToolResult[struct {
		Action string `json:"action"`
		Status string `json:"status"`
	}](t, result)
	if runResult.Action != "run" || runResult.Status != "started" {
		t.Fatalf("run = %+v", runResult)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		task, err := s.tasks.Get(created.Task.ID)
		if err == nil && task.RunCount == 1 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	task, err := s.tasks.Get(created.Task.ID)
	if err != nil || task.RunCount != 1 || task.LastResult == "" {
		raw, _ := json.Marshal(task)
		t.Fatalf("run did not record result: task=%s err=%v", raw, err)
	}

	if _, err := s.callExportTool(context.Background(), "schedule", map[string]any{"action": "delete", "id": created.Task.ID}); err != nil {
		t.Fatal(err)
	}
	if got := len(s.tasks.List()); got != 0 {
		t.Fatalf("schedules after delete = %d", got)
	}
	result, err = s.callExportTool(context.Background(), "schedule", map[string]any{"action": "delete", "id": created.Task.ID})
	if err != nil || !strings.Contains(jsonString(result["error"]), "定时任务不存在") {
		t.Fatalf("delete missing result=%v err=%v", result, err)
	}
}

func TestScheduleToolsDefaultOfficeAndBoundProject(t *testing.T) {
	_, _, s, home := parityServer(t, "")
	office, err := s.projectRuntime("agent_office_general")
	if err != nil {
		t.Fatal(err)
	}
	result, err := office.callExportTool(context.Background(), "schedule", map[string]any{
		"action": "create", "name": "办公日报", "message": "整理日报", "cronExpr": "0 0 18 * * ?",
	})
	if err != nil {
		t.Fatal(err)
	}
	created := decodeScheduleToolResult[scheduleToolWriteResult](t, result)
	if created.WorkspaceHash != officeWorkspace {
		raw, _ := json.Marshal(created)
		t.Fatalf("office created = %s", raw)
	}
	if got := len(schedulepkg.NewStore(schedulepkg.Path(home, officeWorkspace)).Load()); got != 1 {
		t.Fatalf("central office schedules = %d", got)
	}
	if got := len(office.tasks.List()); got != 0 {
		t.Fatalf("expert-local schedules = %d", got)
	}

	chat, err := s.projectRuntime(chatWorkspace)
	if err != nil {
		t.Fatal(err)
	}
	result, err = chat.callExportTool(context.Background(), "schedule_list", map[string]any{"workspaceHash": "办公"})
	if err != nil {
		t.Fatal(err)
	}
	officeList := decodeScheduleToolResult[scheduleToolListResult](t, result)
	if officeList.WorkspaceHash != officeWorkspace || officeList.Count != 1 {
		raw, _ := json.Marshal(officeList)
		t.Fatalf("chat office list = %s", raw)
	}
	result, err = chat.callExportTool(context.Background(), "schedule_list", map[string]any{})
	if err != nil || !strings.Contains(jsonString(result["error"]), "纯聊天没有默认执行项目") {
		t.Fatalf("chat default result=%v err=%v", result, err)
	}

	bound, err := s.agentStore.Create(customagent.Input{Name: "项目助手", ProjectHash: s.agent.App()}, 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	boundView, err := s.projectRuntime(bound.ID)
	if err != nil {
		t.Fatal(err)
	}
	result, err = boundView.callExportTool(context.Background(), "schedule", map[string]any{
		"action": "create", "name": "项目检查", "message": "检查项目", "intervalSec": 3600,
	})
	if err != nil {
		t.Fatal(err)
	}
	projectCreated := decodeScheduleToolResult[scheduleToolWriteResult](t, result)
	if projectCreated.WorkspaceHash != s.agent.App() || len(s.tasks.List()) != 1 {
		raw, _ := json.Marshal(projectCreated)
		t.Fatalf("bound project created = %s project schedules=%v", raw, s.tasks.List())
	}
}

func TestScheduleToolsAreExposedThroughMcpExport(t *testing.T) {
	_, _, s, _ := parityServer(t, "")
	view := s.mcpExportView(McpExportConfig{})
	entries, _ := view["tools"].([]map[string]any)
	exposed := map[string]bool{}
	for _, entry := range entries {
		name, _ := entry["name"].(string)
		value, _ := entry["exposed"].(bool)
		exposed[name] = value
	}
	if !exposed["schedule_list"] || !exposed["schedule"] {
		t.Fatalf("schedule tools not exposed: %v", exposed)
	}
}

func TestTurnRuntimeIncludesCurrentSessionIdentity(t *testing.T) {
	s, _ := scheduleEchoController(t)
	view, err := s.prepareTurn(&chatRequest{AgentID: "native", SessionName: "loopra-current"})
	if err != nil {
		t.Fatal(err)
	}
	instruction := view.agent.Instruction()
	if !strings.Contains(instruction, `sessionName 是 "loopra-current"`) || !strings.Contains(instruction, "不是智能体名称或会话标题") {
		t.Fatalf("instruction missing session identity: %s", instruction)
	}
	sessionAt := strings.Index(instruction, `sessionName 是 "loopra-current"`)
	memoryAt := strings.Index(instruction, "长期记忆：")
	if memoryAt < 0 || sessionAt < memoryAt {
		t.Fatalf("session identity should stay after the stable prompt prefix: %s", instruction)
	}
}

func TestScheduleToolRejectsDisplayNameAndResolvesCurrentSession(t *testing.T) {
	s, _ := scheduleEchoController(t)
	const current = "loopra-current"
	if _, err := s.agent.Session(context.Background(), current); err != nil {
		t.Fatal(err)
	}
	ctx := context.WithValue(context.Background(), sessionKey{}, current)
	result, err := s.callExportTool(ctx, "schedule", map[string]any{
		"action": "create", "name": "热搜检查", "message": "查看热搜", "intervalSec": 180,
	})
	if err != nil {
		t.Fatal(err)
	}
	created := decodeScheduleToolResult[scheduleToolWriteResult](t, result)

	result, err = s.callExportTool(ctx, "schedule", map[string]any{
		"action": "update", "id": created.Task.ID, "sessionMode": "existing", "sessionName": "通用专家",
	})
	if err != nil || !strings.Contains(jsonString(result["error"]), "目标会话不存在") {
		t.Fatalf("display name result=%v err=%v", result, err)
	}
	task, err := s.tasks.Get(created.Task.ID)
	if err != nil || task.SessionMode != "independent" || task.SessionName != "" {
		raw, _ := json.Marshal(task)
		t.Fatalf("invalid update changed task: %s err=%v", raw, err)
	}

	result, err = s.callExportTool(context.Background(), "schedule", map[string]any{
		"action": "update", "id": created.Task.ID, "sessionMode": "existing", "sessionName": "current",
	})
	if err != nil || !strings.Contains(jsonString(result["error"]), "无法确定当前会话") {
		t.Fatalf("current without session context result=%v err=%v", result, err)
	}

	result, err = s.callExportTool(ctx, "schedule", map[string]any{
		"action": "update", "id": created.Task.ID, "sessionMode": "existing", "sessionName": "current",
	})
	if err != nil {
		t.Fatal(err)
	}
	updated := decodeScheduleToolResult[scheduleToolWriteResult](t, result)
	if updated.Task.SessionMode != "existing" || updated.Task.SessionName != current {
		raw, _ := json.Marshal(updated)
		t.Fatalf("current update = %s", raw)
	}
}

func TestScheduleToolResolvesOfficeCurrentSession(t *testing.T) {
	s, _ := scheduleEchoController(t)
	office, err := s.projectRuntime("agent_office_general")
	if err != nil {
		t.Fatal(err)
	}
	sessionName, err := jsonl.NewOfficeID(office.agent.App())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := office.agent.Session(context.Background(), sessionName); err != nil {
		t.Fatal(err)
	}
	ctx := context.WithValue(context.Background(), sessionKey{}, sessionName)
	result, err := office.callExportTool(ctx, "schedule", map[string]any{
		"action": "create", "name": "办公检查", "message": "继续处理", "intervalSec": 180, "sessionMode": "existing",
	})
	if err != nil {
		t.Fatal(err)
	}
	created := decodeScheduleToolResult[scheduleToolWriteResult](t, result)
	if created.WorkspaceHash != officeWorkspace || created.Task.SessionName != sessionName {
		raw, _ := json.Marshal(created)
		t.Fatalf("office current create = %s", raw)
	}
}
