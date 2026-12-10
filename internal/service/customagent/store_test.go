package customagent

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func newStore(t *testing.T) (*Store, string) {
	t.Helper()
	home := t.TempDir()
	return New(home), home
}

func TestCreateListUpdateDeleteRoundTrip(t *testing.T) {
	store, _ := newStore(t)
	agent, err := store.Create(Input{Name: "  译员  ", Instruction: "翻译成英文"}, 1000, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !IsID(agent.ID) {
		t.Fatalf("id = %q", agent.ID)
	}
	if agent.Name != "译员" || agent.CreatedAt != 1000 || agent.UpdatedAt != 1000 {
		t.Fatalf("agent = %+v", agent)
	}
	if agent.Tools != nil || agent.Skills != nil || agent.Connectors != nil {
		t.Fatalf("默认应为不限制: %+v", agent)
	}
	list, err := store.List()
	if err != nil || len(list) != 1 {
		t.Fatalf("list = %v %v", list, err)
	}
	updated, err := store.Update(agent.ID, Input{
		Name: "译员2", Instruction: "in2",
		Tools:      []string{" read ", "read", "grep", ""},
		Skills:     []string{"@loopra-skills/a", "@loopra-skills/a", " @loopra-skills/b "},
		Connectors: []string{" maps ", "maps", "my-mcp"},
	}, 2000, nil)
	if err != nil {
		t.Fatal(err)
	}
	if updated.ID != agent.ID || updated.CreatedAt != 1000 || updated.UpdatedAt != 2000 {
		t.Fatalf("updated = %+v", updated)
	}
	if len(updated.Tools) != 2 || updated.Tools[0] != "read" || updated.Tools[1] != "rg" {
		t.Fatalf("tools = %v", updated.Tools)
	}
	if len(updated.Skills) != 2 {
		t.Fatalf("skills = %v", updated.Skills)
	}
	if len(updated.Connectors) != 2 || updated.Connectors[0] != "maps" || updated.Connectors[1] != "my-mcp" {
		t.Fatalf("connectors = %v", updated.Connectors)
	}
	if err := store.Delete(agent.ID); err != nil {
		t.Fatal(err)
	}
	if err := store.Delete(agent.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete again = %v", err)
	}
	if _, err := store.Update(agent.ID, Input{Name: "x"}, 3000, nil); !errors.Is(err, ErrNotFound) {
		t.Fatalf("update missing = %v", err)
	}
}

func TestNameValidation(t *testing.T) {
	store, _ := newStore(t)
	if _, err := store.Create(Input{Name: "  "}, 1, nil); err == nil {
		t.Fatal("空名称应失败")
	}
	if _, err := store.Create(Input{Name: strings.Repeat("字", 41)}, 1, nil); err == nil {
		t.Fatal("超长名称应失败")
	}
	if _, err := store.Create(Input{Name: "纯聊天"}, 1, nil); err == nil {
		t.Fatal("保留名称应失败")
	}
	first, err := store.Create(Input{Name: "Alpha"}, 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Create(Input{Name: "alpha"}, 1, nil); err == nil {
		t.Fatal("大小写不敏感重名应失败")
	}
	if _, err := store.Update(first.ID, Input{Name: "ALPHA"}, 2, nil); err != nil {
		t.Fatalf("改名保持同名大小写应通过: %v", err)
	}
	if _, err := store.Create(Input{Name: "ok", Instruction: strings.Repeat("x", 20001)}, 1, nil); err == nil {
		t.Fatal("超长 instruction 应失败")
	}
}

func TestIconValidation(t *testing.T) {
	store, _ := newStore(t)
	tinyPNG := "data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte("png-bytes"))
	for i, icon := range []string{"", "🤖", "👨‍💻", "rocket", tinyPNG} {
		agent, err := store.Create(Input{Name: fmt.Sprintf("icon-%d", i), Icon: icon}, 1, nil)
		if err != nil {
			t.Fatalf("icon %q 应通过: %v", icon, err)
		}
		if agent.Icon != icon {
			t.Fatalf("icon = %q want %q", agent.Icon, icon)
		}
	}
	oversized := "data:image/png;base64," + base64.StdEncoding.EncodeToString(make([]byte, (128<<10)+1))
	for _, icon := range []string{
		"data:text/html;base64,PGI+",
		"data:image/svg;base64,PHN2Zy8+",
		"data:image/png;base64,###",
		oversized,
		strings.Repeat("x", 33),
	} {
		if _, err := store.Create(Input{Name: "bad", Icon: icon}, 1, nil); err == nil {
			t.Fatalf("icon %.40q 应被拒绝", icon)
		}
	}
	// 更新可设置与清除图标。
	agent, err := store.Create(Input{Name: "upd"}, 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	updated, err := store.Update(agent.ID, Input{Name: "upd", Icon: "🤖"}, 2, nil)
	if err != nil || updated.Icon != "🤖" {
		t.Fatalf("set icon = %q %v", updated.Icon, err)
	}
	updated, err = store.Update(agent.ID, Input{Name: "upd"}, 3, nil)
	if err != nil || updated.Icon != "" {
		t.Fatalf("clear icon = %q %v", updated.Icon, err)
	}
}

func TestProjectCheckAndEmptyAllowlist(t *testing.T) {
	store, _ := newStore(t)
	checked := ""
	agent, err := store.Create(Input{Name: "n", ProjectHash: "abc123", Tools: []string{}}, 1, func(hash string) error {
		checked = hash
		return errors.New("项目不存在")
	})
	if err == nil || agent != nil || checked != "abc123" {
		t.Fatalf("check = %v %v %q", agent, err, checked)
	}
	agent, err = store.Create(Input{Name: "n", ProjectHash: "h", Tools: []string{}, Connectors: []string{}}, 1, func(string) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	if agent.Tools == nil || len(agent.Tools) != 0 {
		t.Fatalf("空切片应保持为显式空清单: %v", agent.Tools)
	}
	if agent.Connectors == nil || len(agent.Connectors) != 0 {
		t.Fatalf("空切片应保持为显式空清单: %v", agent.Connectors)
	}
}

func TestCorruptMissingAndReload(t *testing.T) {
	store, home := newStore(t)
	list, err := store.List()
	if err != nil || len(list) != 0 {
		t.Fatalf("missing file = %v %v", list, err)
	}
	agent, err := store.Create(Input{Name: "持久"}, 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	fresh := New(home)
	got, err := fresh.Get(agent.ID)
	if err != nil || got == nil || got.Name != "持久" {
		t.Fatalf("reload = %+v %v", got, err)
	}
	if err := os.WriteFile(filepath.Join(home, "agents.json"), []byte("{oops"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := fresh.List(); !errors.Is(err, ErrStorage) {
		t.Fatalf("corrupt = %v", err)
	}
}

func TestDirectoryLayoutMigrationKnowledgeAndPrompts(t *testing.T) {
	home := t.TempDir()
	// Legacy agents.json + office-prompts.json should migrate into experts/<id>/.
	legacyID := "agent_112233445566"
	legacyAgents := fmt.Sprintf(`[{"id":%q,"name":"旧专家","instruction":"旧指令","createdAt":10,"updatedAt":20}]`, legacyID)
	if err := os.WriteFile(filepath.Join(home, "agents.json"), []byte(legacyAgents), 0o600); err != nil {
		t.Fatal(err)
	}
	legacyPrompts := fmt.Sprintf(`{%q:[{"label":"快速整理","text":"整理这段内容"}]}`, legacyID)
	if err := os.WriteFile(filepath.Join(home, "office-prompts.json"), []byte(legacyPrompts), 0o600); err != nil {
		t.Fatal(err)
	}
	store := New(home)
	list, err := store.List()
	if err != nil || len(list) != 1 || list[0].ID != legacyID || list[0].Instruction != "旧指令" {
		t.Fatalf("migrated list = %+v %v", list, err)
	}
	if len(list[0].Prompts) != 1 || list[0].Prompts[0].Label != "快速整理" {
		t.Fatalf("migrated prompts = %+v", list[0].Prompts)
	}
	if _, err := os.Stat(filepath.Join(home, "experts", legacyID, "INSTRUCTIONS.md")); err != nil {
		t.Fatalf("missing INSTRUCTIONS.md: %v", err)
	}
	if _, err := os.Stat(filepath.Join(home, "agents.json.migrated")); err != nil {
		t.Fatalf("agents.json not renamed to .migrated: %v", err)
	}

	// Knowledge file CRUD & search.
	kf, err := store.WriteKnowledge(legacyID, "guide/style.md", "# 写作规范\n\n保持简洁、客观，避免空话。")
	if err != nil || kf.Path != "guide/style.md" || kf.Title != "写作规范" {
		t.Fatalf("write knowledge = %+v %v", kf, err)
	}
	if _, err := store.WriteKnowledge(legacyID, "../escape.md", "bad"); err == nil {
		t.Fatal("path traversal should fail")
	}
	if _, err := store.WriteKnowledge(legacyID, "note.txt", "bad"); err == nil {
		t.Fatal("non-markdown should fail")
	}
	text, err := store.ReadKnowledge(legacyID, "guide/style.md")
	if err != nil || !strings.Contains(text, "保持简洁") {
		t.Fatalf("read knowledge = %q %v", text, err)
	}
	hits, err := store.SearchKnowledge(legacyID, "简洁", 5)
	if err != nil || len(hits) != 1 || hits[0].Path != "guide/style.md" {
		t.Fatalf("search knowledge = %+v %v", hits, err)
	}
	got, err := store.Get(legacyID)
	if err != nil || got.KnowledgeCount != 1 {
		t.Fatalf("knowledgeCount = %+v %v", got, err)
	}
	if err := store.DeleteKnowledge(legacyID, "guide/style.md"); err != nil {
		t.Fatal(err)
	}
	if files, err := store.ListKnowledge(legacyID); err != nil || len(files) != 0 {
		t.Fatalf("after delete = %+v %v", files, err)
	}

	// Built-in office presets seed into experts/<id>/ and are editable.
	presets, err := store.ListOfficePresets()
	if err != nil || len(presets) != 5 {
		t.Fatalf("presets = %d %v", len(presets), err)
	}
	if _, err := os.Stat(filepath.Join(home, "experts", "agent_office_writer", "prompts.json")); err != nil {
		t.Fatalf("missing built-in prompts.json: %v", err)
	}
	newPrompts := []OfficePrompt{{Label: "新预设", Text: "按新模板写"}}
	updated, err := store.Update("agent_office_writer", Input{
		Name: "写作编辑", Instruction: "新版指令", SkillPaths: []string{"~/my-skills", "~/my-skills"}, Prompts: &newPrompts,
	}, 99, nil)
	if err != nil || updated.Instruction != "新版指令" || len(updated.SkillPaths) != 1 || len(updated.Prompts) != 1 {
		t.Fatalf("updated preset = %+v %v", updated, err)
	}
}

func TestOfficePresetIconMigration(t *testing.T) {
	store, home := newStore(t)
	presets, err := store.ListOfficePresets()
	if err != nil || len(presets) != 5 {
		t.Fatalf("presets = %d %v", len(presets), err)
	}
	for _, preset := range presets {
		if !strings.HasPrefix(preset.Icon, "data:image/webp;base64,") {
			t.Fatalf("preset %s icon = %.40q", preset.ID, preset.Icon)
		}
	}

	writeIcon := func(id, icon string) {
		t.Helper()
		path := filepath.Join(home, "experts", id, manifestFileName)
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		var manifest map[string]any
		if err := json.Unmarshal(data, &manifest); err != nil {
			t.Fatal(err)
		}
		manifest["icon"] = icon
		data, err = json.Marshal(manifest)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	writeIcon("agent_office_writer", "pen")
	writeIcon("agent_office_general", "🤖")
	replacedPayload := []byte("previously shipped generated icon")
	replacedDigest := sha256.Sum256(replacedPayload)
	originalDigests := append([]string(nil), officeReplacedIconSHA256["reviewer"]...)
	officeReplacedIconSHA256["reviewer"] = append(officeReplacedIconSHA256["reviewer"], hex.EncodeToString(replacedDigest[:]))
	t.Cleanup(func() { officeReplacedIconSHA256["reviewer"] = originalDigests })
	writeIcon("agent_office_reviewer", "data:image/webp;base64,"+base64.StdEncoding.EncodeToString(replacedPayload))
	customImageIcon := "data:image/webp;base64," + base64.StdEncoding.EncodeToString([]byte("user customized image"))
	writeIcon("agent_office_spreadsheet", customImageIcon)

	presets, err = store.ListOfficePresets()
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]*Agent{}
	for _, preset := range presets {
		byID[preset.ID] = preset
	}
	roleIcon := func(key string) string {
		t.Helper()
		for _, role := range officeRoles {
			if role.key == key {
				return role.icon
			}
		}
		t.Fatalf("missing role %s", key)
		return ""
	}
	if byID["agent_office_writer"].Icon != roleIcon("writer") {
		t.Fatalf("legacy writer icon not migrated: %.40q", byID["agent_office_writer"].Icon)
	}
	if byID["agent_office_reviewer"].Icon != roleIcon("reviewer") {
		t.Fatalf("replaced generated reviewer icon not migrated: %.40q", byID["agent_office_reviewer"].Icon)
	}
	if byID["agent_office_general"].Icon != "🤖" {
		t.Fatalf("custom general icon overwritten: %.40q", byID["agent_office_general"].Icon)
	}
	if byID["agent_office_spreadsheet"].Icon != customImageIcon {
		t.Fatalf("custom spreadsheet image overwritten: %.40q", byID["agent_office_spreadsheet"].Icon)
	}
}

func TestConcurrentCreatesKeepAllUpdates(t *testing.T) {
	store, _ := newStore(t)
	var wg sync.WaitGroup
	const n = 16
	ids := make(chan string, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			agent, err := store.Create(Input{Name: strings.Repeat("n", 1+i%3) + string(rune('a'+i))}, 1, nil)
			if err == nil {
				ids <- agent.ID
			}
		}(i)
	}
	wg.Wait()
	close(ids)
	created := map[string]bool{}
	for id := range ids {
		created[id] = true
	}
	list, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != len(created) {
		t.Fatalf("丢失更新: saved=%d created=%d", len(list), len(created))
	}
}
