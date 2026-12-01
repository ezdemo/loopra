package controller

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/ezdemo/looprax/internal/repository"
	"github.com/ezdemo/looprax/internal/service"
	"github.com/ezdemo/looprax/internal/service/projectlinks"
	"github.com/ezdemo/looprax/internal/service/tools"
)

func TestLinkedDirectoryDoesNotRegisterProjectAndAppliesToTurns(t *testing.T) {
	ts, key, s, home := parityServer(t, "")
	main, root, configured := s.agent.App(), s.workspaceRoot(), s.configSnapshot().WorkspaceDir
	path := filepath.Join(home, "新副项目")
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatal(err)
	}
	initialProjects := len(s.projectList())
	code, env := call(t, ts, http.MethodPut, "/api/workspaces/"+main+"/links", key, map[string]any{
		"linkedProjectPaths": []string{path, path + string(filepath.Separator) + "."},
	})
	if code != http.StatusOK {
		t.Fatalf("link directory = %d %v", code, env)
	}
	if len(s.projectList()) != initialProjects {
		t.Fatal("linking a directory created a project in the list")
	}
	if _, err := os.Stat(filepath.Join(home, "workspace", service.WorkspaceHash(path))); !os.IsNotExist(err) {
		t.Fatalf("directory link created project data: %v", err)
	}
	if s.agent.App() != main || s.workspaceRoot() != root || s.configSnapshot().WorkspaceDir != configured {
		t.Fatal("linking a directory switched the workspace")
	}
	meta := repository.ReadObject(filepath.Join(home, "workspace", main, "workspace.json"))
	if !reflect.DeepEqual(projectlinks.Paths(meta), []string{path}) || len(projectlinks.Hashes(meta)) != 0 {
		t.Fatalf("saved directory links = %v", meta)
	}
	// 旧客户端只更新项目标识时，保留新版本保存的目录关联。
	code, env = call(t, ts, http.MethodPut, "/api/workspaces/"+main+"/links", key, map[string]any{"linkedProjectHashes": []string{}})
	if code != http.StatusOK {
		t.Fatalf("legacy save = %d %v", code, env)
	}
	if err := s.saveConfig(map[string]any{"toolsRestrictWorkspace": true, "hitl": "approval"}); err != nil {
		t.Fatal(err)
	}
	view, err := s.projectRuntime(main)
	if err != nil {
		t.Fatal(err)
	}
	turn, err := view.prepareTurn(&chatRequest{SessionName: "directory"})
	if err != nil || !reflect.DeepEqual(turn.linkedProjectRoots, []string{path}) {
		t.Fatalf("directory turn = %v %v", turn, err)
	}
	if !strings.Contains(turn.agent.Instruction(), path) || !strings.Contains(turn.subRunner.Environment, path) {
		t.Fatal("directory omitted from agent environment")
	}
	acpRoots, err := view.resolveLinkedProjects(&chatRequest{})
	if err != nil || !reflect.DeepEqual(acpRoots, []string{path}) {
		t.Fatalf("ACP directory roots = %v %v", acpRoots, err)
	}
	turn, err = view.prepareTurn(&chatRequest{SessionName: "directory-write"})
	if err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(path, "allowed.txt")
	if _, err := turn.callExportTool(tools.WithLinkedProjects(context.Background(), turn.linkedProjectRoots), "write", map[string]any{"path": target, "content": "directory content"}); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(target); err != nil || string(data) != "directory content" {
		t.Fatalf("linked directory write = %q %v", data, err)
	}
	code, env = call(t, ts, http.MethodPut, "/api/workspaces/"+main+"/links", key, map[string]any{"linkedProjectPaths": []string{}})
	if code != http.StatusOK {
		t.Fatalf("unlink directory = %d %v", code, env)
	}
	next, err := view.prepareTurn(&chatRequest{SessionName: "directory-write"})
	if err != nil || len(next.linkedProjectRoots) != 0 {
		t.Fatalf("directory permission not revoked: %v %v", next, err)
	}
	next.callExportTool(tools.WithLinkedProjects(context.Background(), next.linkedProjectRoots), "write", map[string]any{"path": target, "content": "denied"})
	if data, _ := os.ReadFile(target); string(data) != "directory content" {
		t.Fatal("unlinked directory was modified")
	}
	if !reflect.DeepEqual(turn.linkedProjectRoots, []string{path}) {
		t.Fatal("unlinking changed the earlier turn's directory snapshot")
	}
}

func TestProjectLinksPersistAndUpdateCachedRuntime(t *testing.T) {
	ts, key, s, home := parityServer(t, "")
	main := s.agent.App()
	linkedPath := filepath.Join(home, "linked")
	linked := addProject(t, ts, key, linkedPath)
	otherPath := filepath.Join(home, "other")
	other := addProject(t, ts, key, otherPath)
	const linkedName, otherName = "Saved project name", "Temporary project name"
	for _, project := range []struct{ hash, name string }{{linked, linkedName}, {other, otherName}} {
		if code, env := call(t, ts, http.MethodPut, "/api/workspaces/"+project.hash+"/name", key, map[string]any{"displayName": project.name}); code != http.StatusOK {
			t.Fatalf("rename %s = %d %v", project.hash, code, env)
		}
	}
	view, err := s.projectRuntime(main)
	if err != nil {
		t.Fatal(err)
	}
	code, env := call(t, ts, http.MethodPut, "/api/workspaces/"+main+"/links", key, map[string]any{
		"linkedProjectHashes": []string{main, linked, linked},
	})
	if code != http.StatusOK {
		t.Fatalf("save = %d %v", code, env)
	}
	meta := repository.ReadObject(filepath.Join(home, "workspace", main, "workspace.json"))
	if !reflect.DeepEqual(projectlinks.Hashes(meta), []string{linked}) || meta["path"] != s.workspaceRoot() {
		t.Fatalf("saved metadata = %v", meta)
	}
	baseline, err := view.prepareTurn(&chatRequest{SessionName: "linked"})
	if err != nil {
		t.Fatal(err)
	}
	turn, err := view.prepareTurn(&chatRequest{SessionName: "linked", LinkedProjectHashes: []string{main, linked, other, other}})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(turn.linkedProjectRoots, []string{linkedPath, otherPath}) {
		t.Fatalf("roots = %v", turn.linkedProjectRoots)
	}
	if !strings.Contains(turn.agent.Instruction(), turn.subRunner.Environment) {
		t.Fatalf("worker environment differs from lead prompt:\n%s\n---\n%s", turn.subRunner.Environment, turn.agent.Instruction())
	}
	for _, text := range []string{turn.agent.Instruction(), turn.subRunner.Environment} {
		for _, want := range []string{"副项目: " + linkedName + "\n根目录: " + linkedPath, "相对路径与默认命令工作目录均以主项目为准"} {
			if !strings.Contains(text, want) {
				t.Fatalf("missing %q in system environment: %s", want, text)
			}
		}
	}
	if turn.agent.Instruction() != baseline.agent.Instruction() || turn.subRunner.Environment != baseline.subRunner.Environment {
		t.Fatal("temporary links changed the system prompt")
	}
	note := turn.temporaryProjectContext
	if strings.Count(note, "副项目: "+otherName+"\n根目录: "+otherPath) != 1 || strings.Contains(note, linkedPath) || turn.subRunner.TaskContext != note {
		t.Fatalf("temporary project context = %q, delegation context = %q", note, turn.subRunner.TaskContext)
	}
	if s.memories != nil && !strings.Contains(turn.agent.Instruction(), memoryInstruction) {
		t.Fatal("linked workspace prompt lost the memory instructions")
	}
	if !strings.Contains(view.systemInstruction(view.workspaceRoot()), linkedPath) {
		t.Fatal("system prompt preview omitted the saved link")
	}
	acpRoots, err := view.resolveLinkedProjects(&chatRequest{LinkedProjectHashes: []string{other}})
	if err != nil || !reflect.DeepEqual(acpRoots, turn.linkedProjectRoots) {
		t.Fatalf("external roots = %v, %v", acpRoots, err)
	}
	code, env = call(t, ts, http.MethodPut, "/api/workspaces/"+main+"/links", key, map[string]any{"linkedProjectHashes": []string{}})
	if code != http.StatusOK {
		t.Fatalf("unlink = %d %v", code, env)
	}
	next, err := turn.prepareTurn(&chatRequest{SessionName: "linked"})
	if err != nil || len(next.linkedProjectRoots) != 0 || next.temporaryProjectContext != "" {
		t.Fatalf("removed roots still active: %v, %v", next, err)
	}
	if strings.Contains(next.agent.Instruction(), linkedPath) || strings.Contains(next.agent.Instruction(), otherPath) {
		t.Fatal("removed or temporary links leaked into the next system prompt")
	}
}

func TestNativeTemporaryLinksExtendOnlyUserMessages(t *testing.T) {
	type message struct {
		Role    string `json:"role"`
		Content string `json:"content"`
	}
	requests := make(chan []message, 3)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Messages []message `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		select {
		case requests <- request.Messages:
		default:
			http.Error(w, "unexpected extra model request", http.StatusBadRequest)
			return
		}
		streamDone(w)
	}))
	t.Cleanup(upstream.Close)
	ts, key, s, home := parityServer(t, upstream.URL+"/v1")
	path := filepath.Join(home, "temporary-project")
	hash := addProject(t, ts, key, path)
	const sessionName = "temporary-links"
	send := func(text string, hashes ...string) []message {
		t.Helper()
		raw, err := json.Marshal(chatRequest{Message: text, SessionName: sessionName, WorkspaceHash: s.agent.App(), LinkedProjectHashes: hashes})
		if err != nil {
			t.Fatal(err)
		}
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, ts.URL+"/api/chat/stream", strings.NewReader(string(raw)))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-Loopra-Key", key)
		resp, err := ts.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		for _, event := range parseSSE(t, readAll(t, resp)) {
			if event["type"] == "error" {
				t.Fatalf("turn failed: %v", event)
			}
		}
		select {
		case messages := <-requests:
			return messages
		default:
			t.Fatal("turn did not call the model")
			return nil
		}
	}
	first := send("Establish a stable prefix")
	const body = "Find the entry point.\n\n```loopra-attachments\n[{\"name\":\"notes.txt\",\"text\":\"details\"}]\n```"
	second := send("````折叠块\nQuoted ``` and file references\n````\n\n"+body, hash)
	third := send("Continue without an association")
	if len(first) < 2 || first[0].Role != "system" || len(second) <= len(first) || len(third) <= len(second) ||
		!reflect.DeepEqual(first, second[:len(first)]) || !reflect.DeepEqual(second, third[:len(second)]) {
		t.Fatal("selecting or clearing a temporary project changed the model request prefix")
	}
	linked := second[len(second)-1]
	contextText, userBody, ok := splitLeadingUserContext(linked.Content)
	if linked.Role != "user" || !ok || userBody != body || !strings.Contains(contextText, "根目录: "+path) ||
		!strings.Contains(contextText, "Quoted ``` and file references") {
		t.Fatalf("augmented user message = %+v", linked)
	}
	if last := third[len(third)-1]; last.Role != "user" || last.Content != "Continue without an association" {
		t.Fatalf("next user message = %+v", last)
	}
	messages := s.sessionMessages(t.Context(), sessionName)
	if len(messages) < 3 || messages[2]["role"] != "user" || messages[2]["content"] != linked.Content {
		t.Fatalf("history did not retain the augmented user message: %v", messages)
	}
}

func TestProjectLinksValidateBeforeSaving(t *testing.T) {
	ts, key, s, home := parityServer(t, "")
	main := s.agent.App()
	var hashes []string
	for i := range 9 {
		hashes = append(hashes, addProject(t, ts, key, filepath.Join(home, string(rune('a'+i)))))
	}
	for _, value := range []any{nil, []string{"missing"}, []string{".."}, []string{chatWorkspace}, []string{s.workspaceRoot()}, hashes} {
		code, env := call(t, ts, http.MethodPut, "/api/workspaces/"+main+"/links", key, map[string]any{"linkedProjectHashes": value})
		if code != http.StatusBadRequest {
			t.Fatalf("invalid links %v = %d %v", value, code, env)
		}
	}
	for _, hash := range []string{"missing", chatWorkspace} {
		code, _ := call(t, ts, http.MethodPut, "/api/workspaces/"+hash+"/links", key, map[string]any{"linkedProjectHashes": []string{}})
		if code != http.StatusBadRequest {
			t.Fatalf("invalid owner %s accepted", hash)
		}
	}
	meta := repository.ReadObject(filepath.Join(home, "workspace", main, "workspace.json"))
	if len(projectlinks.Hashes(meta)) != 0 {
		t.Fatal("rejected request partially saved links")
	}
}

func TestLinkedWorkspaceWritePermissionAndRevocation(t *testing.T) {
	ts, key, s, home := parityServer(t, "")
	main := s.agent.App()
	linkedPath := filepath.Join(home, "linked")
	linked := addProject(t, ts, key, linkedPath)
	outsidePath := filepath.Join(home, "outside")
	outside := addProject(t, ts, key, outsidePath)
	if err := s.saveConfig(map[string]any{"toolsRestrictWorkspace": true, "hitl": "approval"}); err != nil {
		t.Fatal(err)
	}
	call(t, ts, http.MethodPut, "/api/workspaces/"+main+"/links", key, map[string]any{"linkedProjectHashes": []string{linked}})
	view, err := s.projectRuntime(main)
	if err != nil {
		t.Fatal(err)
	}
	turn, err := view.prepareTurn(&chatRequest{SessionName: "write"})
	if err != nil {
		t.Fatal(err)
	}
	ctx := tools.WithLinkedProjects(context.Background(), turn.linkedProjectRoots)
	target := filepath.Join(linkedPath, "allowed.txt")
	if _, err := turn.callExportTool(ctx, "write", map[string]any{"path": target, "content": "linked content"}); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(target); err != nil || string(data) != "linked content" {
		t.Fatalf("linked write = %q, %v", data, err)
	}
	if _, err := turn.callExportTool(ctx, "edit", map[string]any{"path": target, "edits": []map[string]string{{"old": "linked content", "new": "updated content"}}}); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(target); err != nil || string(data) != "updated content" {
		t.Fatalf("linked edit = %q, %v", data, err)
	}
	for _, path := range []string{filepath.Join(outsidePath, "denied.txt"), filepath.Join(linkedPath+"-sibling", "denied.txt")} {
		if !turn.approvalPolicy.Require("write", "write", map[string]any{"path": path}) {
			t.Fatalf("unlinked write automatically approved: %s", path)
		}
	}
	call(t, ts, http.MethodPut, "/api/workspaces/"+main+"/links", key, map[string]any{"linkedProjectHashes": []string{}})
	next, err := view.prepareTurn(&chatRequest{SessionName: "write"})
	if err != nil {
		t.Fatal(err)
	}
	if !next.approvalPolicy.Require("write", "write", map[string]any{"path": target}) {
		t.Fatal("revoked project still automatically approved")
	}
	// 工具错误也可能作为 FunctionResponse 返回；以文件未被修改验证边界。
	next.callExportTool(tools.WithLinkedProjects(context.Background(), next.linkedProjectRoots), "write", map[string]any{"path": target, "content": "denied"})
	if data, _ := os.ReadFile(target); string(data) != "updated content" {
		t.Fatal("revoked project was modified")
	}
	// A -> B -> C 只授权 B，不把 B 的权限隐式传递到 A。
	call(t, ts, http.MethodPut, "/api/workspaces/"+main+"/links", key, map[string]any{"linkedProjectHashes": []string{linked}})
	call(t, ts, http.MethodPut, "/api/workspaces/"+linked+"/links", key, map[string]any{"linkedProjectHashes": []string{outside}})
	roots, err := view.resolveLinkedProjects(&chatRequest{})
	if err != nil || !reflect.DeepEqual(roots, []string{linkedPath}) {
		t.Fatalf("transitive roots = %v %v", roots, err)
	}
	// 删除副项目的项目记录不改写权限：标识关联会改写为目录关联，
	// 与「选择文件夹」一致，避免关联在项目列表删除后失效。
	call(t, ts, http.MethodDelete, "/api/workspaces/"+linked, key, nil)
	roots, err = view.resolveLinkedProjects(&chatRequest{})
	if err != nil || !reflect.DeepEqual(roots, []string{linkedPath}) {
		t.Fatalf("deleted project lost its directory link = %v %v", roots, err)
	}
	meta := repository.ReadObject(filepath.Join(home, "workspace", main, "workspace.json"))
	if len(projectlinks.Hashes(meta)) != 0 || !reflect.DeepEqual(projectlinks.Paths(meta), []string{linkedPath}) {
		t.Fatalf("hash link was not converted to a directory link: %v", meta)
	}
}

// 删除项目时多个项目同时关联同一目录，转换后不得重复登记。
func TestDeletingProjectConvertsLinksFromMultipleOwners(t *testing.T) {
	ts, key, s, home := parityServer(t, "")
	main := s.agent.App()
	linkedPath := filepath.Join(home, "linked")
	linked := addProject(t, ts, key, linkedPath)
	other := addProject(t, ts, key, filepath.Join(home, "other"))
	for _, owner := range []string{main, other} {
		if code, env := call(t, ts, http.MethodPut, "/api/workspaces/"+owner+"/links", key,
			map[string]any{"linkedProjectHashes": []string{linked}, "linkedProjectPaths": []string{}}); code != http.StatusOK {
			t.Fatalf("save links for %s = %d %v", owner, code, env)
		}
	}
	if code, env := call(t, ts, http.MethodDelete, "/api/workspaces/"+linked, key, nil); code != http.StatusOK {
		t.Fatalf("delete = %d %v", code, env)
	}
	for _, owner := range []string{main, other} {
		meta := repository.ReadObject(filepath.Join(home, "workspace", owner, "workspace.json"))
		if len(projectlinks.Hashes(meta)) != 0 || !reflect.DeepEqual(projectlinks.Paths(meta), []string{linkedPath}) {
			t.Fatalf("owner %s links = %v", owner, meta)
		}
		roots, err := s.projectRuntime(owner)
		if err != nil {
			t.Fatal(err)
		}
		resolved, err := roots.resolveLinkedProjects(&chatRequest{})
		if err != nil || !reflect.DeepEqual(resolved, []string{linkedPath}) {
			t.Fatalf("owner %s roots = %v %v", owner, resolved, err)
		}
	}
}
