package controller

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestOfficePromptsReadLocalOverrides(t *testing.T) {
	ts, key, _, home := parityServer(t, "")
	const route = "/api/office-prompts"
	const writer = "agent_office_writer"
	const general = "agent_office_general"
	const custom = "agent_a1b2c3d4e5f6"
	read := func() map[string]any {
		t.Helper()
		code, response := call(t, ts, http.MethodGet, route, key, nil)
		if code != http.StatusOK || response["success"] != true {
			t.Fatalf("office prompts = %d %v", code, response)
		}
		return response["data"].(map[string]any)
	}
	defaults := read()
	if len(defaults) != 5 || len(defaults[writer].([]any)) <= 4 {
		t.Fatalf("unexpected built-ins: %v", defaults)
	}
	path := filepath.Join(home, "office-prompts.json")
	write := func(contents string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write(`{
	  "agent_office_writer": [{"label":" 周报 ","text":"整理本周进展","labelEn":"Weekly report","textEn":"Summarize this week's progress"}],
	  "agent_office_general": [],
	  "agent_a1b2c3d4e5f6": [{"label":"清单","text":"整理需求"}]
	}`)
	configured := read()
	items := configured[writer].([]any)
	if len(items) != 1 || items[0].(map[string]any)["label"] != "周报" || items[0].(map[string]any)["labelEn"] != "Weekly report" {
		t.Fatalf("writer prompts = %v", items)
	}
	if len(configured[general].([]any)) != 0 || len(configured[custom].([]any)) != 1 || len(configured["agent_office_meeting"].([]any)) == 0 {
		t.Fatalf("unexpected overrides: %v", configured)
	}
	for _, invalid := range []string{`{`, `null`, `{"agent_office_writer":null}`, `{"agent_office_writer":[{"label":"Missing text"}]}`} {
		write(invalid)
		code, response := call(t, ts, http.MethodGet, route, key, nil)
		if code != http.StatusInternalServerError || response["reason"] != "office_prompts_load_failed" {
			t.Fatalf("invalid %q returned %d %v", invalid, code, response)
		}
	}
	write(`{}`)
	if len(read()[writer].([]any)) != len(defaults[writer].([]any)) {
		t.Fatal("built-ins did not return after removing the override")
	}
}
