package controller

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestUIPreferencesRoundTrip(t *testing.T) {
	home := t.TempDir()
	if err := os.WriteFile(filepath.Join(home, "desktop.json"), []byte("{\n  \"theme\" : \"light\",\n  \"windowWidth\" : 1280.0\n}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	var applied []string
	s := &Controller{home: home, onUITheme: func(theme string) { applied = append(applied, theme) }}

	first := callUIPreferences(t, s, http.MethodGet, nil)
	if first.StatusCode != http.StatusOK || first.prefs.Persisted || first.prefs.Theme != "light" {
		t.Fatalf("missing file = %d %+v", first.StatusCode, first.prefs)
	}

	saved := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"深色","language":"English","fontScale":110,"notifications":false,"sound":true,"openWith":"Terminal","autoContext":false,"animations":true}`))
	if saved.StatusCode != http.StatusOK || !saved.prefs.Persisted || saved.prefs.Theme != "dark" || saved.prefs.Language != "en" || saved.prefs.FontScale != 110 || saved.prefs.Notifications || saved.prefs.OpenWith != "Terminal" || saved.prefs.AutoContext {
		t.Fatalf("save = %d %+v", saved.StatusCode, saved.prefs)
	}
	if strings.Join(applied, ",") != "dark" {
		t.Fatalf("theme callback = %v", applied)
	}
	disk, err := os.ReadFile(filepath.Join(home, "desktop.json"))
	if err != nil {
		t.Fatal(err)
	}
	var desktop map[string]any
	if json.Unmarshal(disk, &desktop) != nil || desktop["theme"] != "dark" || desktop["windowWidth"] != 1280.0 {
		t.Fatalf("desktop.json = %s", disk)
	}
	stored, err := os.ReadFile(filepath.Join(home, uiPreferencesFile))
	if err != nil || strings.Contains(string(stored), "officeSessionProjects") {
		t.Fatalf("empty office projects were stored: %s", stored)
	}

	again := callUIPreferences(t, s, http.MethodGet, nil)
	if !again.prefs.Persisted || again.prefs.Theme != "dark" || again.prefs.Sound != true {
		t.Fatalf("reload = %+v", again.prefs)
	}

	partial := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"跟随系统"}`))
	if partial.prefs.Theme != "system" || partial.prefs.Language != "en" || partial.prefs.FontScale != 110 {
		t.Fatalf("partial update dropped fields: %+v", partial.prefs)
	}

	rejected := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"sepia"}`))
	if rejected.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid theme status = %d", rejected.StatusCode)
	}
	if got := callUIPreferences(t, s, http.MethodGet, nil); got.prefs.Theme != "system" {
		t.Fatalf("rejected write changed theme to %s", got.prefs.Theme)
	}
}

func TestUIPreferencesRouteRequiresSavedFile(t *testing.T) {
	ts, key := newTestServer(t)
	req, err := http.NewRequest(http.MethodGet, ts.URL+"/api/ui-preferences", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Loopra-Key", key)
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", resp.StatusCode)
	}
	var body struct {
		Success bool `json:"success"`
		Data    struct {
			Persisted bool   `json:"persisted"`
			Theme     string `json:"theme"`
		} `json:"data"`
	}
	if json.NewDecoder(resp.Body).Decode(&body) != nil || !body.Success || body.Data.Persisted || body.Data.Theme != "light" {
		t.Fatalf("route response = %+v", body)
	}
}

func TestUIPreferencesKeepsProfileAndPet(t *testing.T) {
	home := t.TempDir()
	if err := os.WriteFile(filepath.Join(home, uiPreferencesFile), []byte(`{"theme":"light","hiddenSessions":["old/session"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	s := &Controller{home: home}
	saved := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"dark","petEnabled":true,"hiddenSessions":["d0ab4c2fbf56/loopra-1","d0ab4c2fbf56/loopra-1"],"profile":{"nickname":" 小环 ","avatar":"","color":"rose"}}`))
	if saved.StatusCode != http.StatusOK || saved.prefs.Profile == nil || saved.prefs.Profile.Nickname != "小环" || saved.prefs.Profile.Color != "rose" || saved.prefs.PetEnabled == nil || !*saved.prefs.PetEnabled {
		t.Fatalf("save = %d %+v", saved.StatusCode, saved.prefs)
	}
	disk, err := os.ReadFile(filepath.Join(home, uiPreferencesFile))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(disk), "hiddenSessions") {
		t.Fatalf("hidden sessions were stored: %s", disk)
	}
	kept := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"light"}`))
	if kept.prefs.Theme != "light" || kept.prefs.Profile == nil || kept.prefs.Profile.Nickname != "小环" || kept.prefs.PetEnabled == nil || !*kept.prefs.PetEnabled {
		t.Fatalf("partial update dropped settings: %+v", kept.prefs)
	}
	rejected := callUIPreferences(t, s, http.MethodPut, []byte(`{"profile":{"nickname":"a","avatar":"javascript:alert(1)","color":"blue"}}`))
	if rejected.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid avatar status = %d", rejected.StatusCode)
	}
}

func TestUIPreferencesOfficeSessionProjects(t *testing.T) {
	home := t.TempDir()
	s := &Controller{home: home}
	body := `{"officeSessionProjects":{"projects":[{"id":"osp_1234abcd","name":" 周报材料 "}],"assignments":{"agent_0123456789ab/loopra-1":"osp_1234abcd"},"sessionOrder":["agent_0123456789ab/loopra-1","agent_0123456789ab/loopra-2"]}}`
	saved := callUIPreferences(t, s, http.MethodPut, []byte(body))
	if saved.StatusCode != http.StatusOK || len(saved.prefs.OfficeSessionProjects.Projects) != 1 || saved.prefs.OfficeSessionProjects.Projects[0].Name != "周报材料" || saved.prefs.OfficeSessionProjects.Assignments["agent_0123456789ab/loopra-1"] != "osp_1234abcd" || len(saved.prefs.OfficeSessionProjects.SessionOrder) != 2 {
		t.Fatalf("save office projects = %d %+v", saved.StatusCode, saved.prefs.OfficeSessionProjects)
	}

	kept := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"dark"}`))
	if len(kept.prefs.OfficeSessionProjects.Projects) != 1 || kept.prefs.OfficeSessionProjects.Assignments["agent_0123456789ab/loopra-1"] != "osp_1234abcd" {
		t.Fatalf("partial update dropped office projects: %+v", kept.prefs.OfficeSessionProjects)
	}

	for _, invalid := range []string{
		`{"officeSessionProjects":null}`,
		`{"officeSessionProjects":{"projects":[{"id":"bad","name":"x"}]}}`,
		`{"officeSessionProjects":{"projects":[{"id":"osp_1234abcd","name":""}]}}`,
		`{"officeSessionProjects":{"projects":[{"id":"osp_1234abcd","name":"x"}],"assignments":{"agent_0123456789ab/loopra-1":"osp_missing"}}}`,
		`{"officeSessionProjects":{"projects":[{"id":"osp_1234abcd","name":"x"}],"assignments":{"bad\nsession":"osp_1234abcd"}}}`,
		`{"officeSessionProjects":{"sessionOrder":["agent_0123456789ab/loopra-1","agent_0123456789ab/loopra-1"]}}`,
	} {
		if rejected := callUIPreferences(t, s, http.MethodPut, []byte(invalid)); rejected.StatusCode != http.StatusBadRequest {
			t.Fatalf("invalid body %s status = %d", invalid, rejected.StatusCode)
		}
	}
	if got := callUIPreferences(t, s, http.MethodGet, nil); len(got.prefs.OfficeSessionProjects.Projects) != 1 {
		t.Fatalf("rejected writes changed office projects: %+v", got.prefs.OfficeSessionProjects)
	}
}

func TestUIPreferencesStoresOfficeMode(t *testing.T) {
	home := t.TempDir()
	s := &Controller{home: home}

	if got := callUIPreferences(t, s, http.MethodGet, nil); got.prefs.OfficeMode != nil {
		t.Fatalf("missing file officeMode = %v", *got.prefs.OfficeMode)
	}

	saved := callUIPreferences(t, s, http.MethodPut, []byte(`{"officeMode":true}`))
	if saved.StatusCode != http.StatusOK || saved.prefs.OfficeMode == nil || !*saved.prefs.OfficeMode {
		t.Fatalf("save = %d %+v", saved.StatusCode, saved.prefs)
	}
	disk, err := os.ReadFile(filepath.Join(home, uiPreferencesFile))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(disk), `"officeMode": true`) {
		t.Fatalf("ui-preferences.json = %s", disk)
	}

	kept := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"light"}`))
	if kept.prefs.OfficeMode == nil || !*kept.prefs.OfficeMode {
		t.Fatalf("partial update dropped officeMode: %+v", kept.prefs)
	}
	coding := callUIPreferences(t, s, http.MethodPut, []byte(`{"officeMode":false}`))
	if coding.prefs.OfficeMode == nil || *coding.prefs.OfficeMode {
		t.Fatalf("coding mode = %+v", coding.prefs)
	}
	rejected := callUIPreferences(t, s, http.MethodPut, []byte(`{"officeMode":"office"}`))
	if rejected.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid officeMode status = %d", rejected.StatusCode)
	}
	if got := callUIPreferences(t, s, http.MethodGet, nil); got.prefs.OfficeMode == nil || *got.prefs.OfficeMode {
		t.Fatalf("rejected write changed officeMode: %+v", got.prefs)
	}
}

func TestUIPreferencesStoresLastOfficeExpert(t *testing.T) {
	home := t.TempDir()
	s := &Controller{home: home}

	if got := callUIPreferences(t, s, http.MethodGet, nil); got.prefs.LastOfficeExpert != "" {
		t.Fatalf("missing file lastOfficeExpert = %q", got.prefs.LastOfficeExpert)
	}

	saved := callUIPreferences(t, s, http.MethodPut, []byte(`{"lastOfficeExpert":"agent_office_writer"}`))
	if saved.StatusCode != http.StatusOK || saved.prefs.LastOfficeExpert != "agent_office_writer" {
		t.Fatalf("save preset = %d %+v", saved.StatusCode, saved.prefs)
	}
	custom := callUIPreferences(t, s, http.MethodPut, []byte(`{"lastOfficeExpert":"agent_0123456789ab"}`))
	if custom.StatusCode != http.StatusOK || custom.prefs.LastOfficeExpert != "agent_0123456789ab" {
		t.Fatalf("save custom = %d %+v", custom.StatusCode, custom.prefs)
	}

	kept := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"light"}`))
	if kept.prefs.LastOfficeExpert != "agent_0123456789ab" {
		t.Fatalf("partial update dropped expert: %+v", kept.prefs)
	}
	cleared := callUIPreferences(t, s, http.MethodPut, []byte(`{"lastOfficeExpert":""}`))
	if cleared.StatusCode != http.StatusOK || cleared.prefs.LastOfficeExpert != "" {
		t.Fatalf("clear = %d %+v", cleared.StatusCode, cleared.prefs)
	}
}

func TestUIPreferencesRejectsBadOfficeExpertRef(t *testing.T) {
	home := t.TempDir()
	s := &Controller{home: home}
	if got := callUIPreferences(t, s, http.MethodPut, []byte(`{"lastOfficeExpert":"agent_office_writer"}`)); got.StatusCode != http.StatusOK {
		t.Fatalf("valid status = %d", got.StatusCode)
	}
	for _, body := range []string{
		`{"lastOfficeExpert":12}`,
		`{"lastOfficeExpert":"writer"}`,
		`{"lastOfficeExpert":"agent_office_unknown"}`,
		`{"lastOfficeExpert":"../../etc/passwd"}`,
		`{"lastOfficeExpert":"agent_0123456789abc"}`,
	} {
		if got := callUIPreferences(t, s, http.MethodPut, []byte(body)); got.StatusCode != http.StatusBadRequest {
			t.Fatalf("body %s status = %d", body, got.StatusCode)
		}
	}
	if got := callUIPreferences(t, s, http.MethodGet, nil); got.prefs.LastOfficeExpert != "agent_office_writer" {
		t.Fatalf("rejected writes changed the expert to %q", got.prefs.LastOfficeExpert)
	}
}

func TestUIPreferencesStoresLastWorkspace(t *testing.T) {
	home := t.TempDir()
	s := &Controller{home: home}

	// 没有记录时 GET 不应凭空造一个项目。
	if got := callUIPreferences(t, s, http.MethodGet, nil); got.prefs.LastWorkspace != "" {
		t.Fatalf("missing file lastWorkspace = %q", got.prefs.LastWorkspace)
	}

	saved := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"dark","lastWorkspace":"a1b2c3d4e5f6"}`))
	if saved.StatusCode != http.StatusOK || saved.prefs.LastWorkspace != "a1b2c3d4e5f6" {
		t.Fatalf("save = %d %+v", saved.StatusCode, saved.prefs)
	}

	// 其他字段的部分更新不能把项目记录冲掉。
	kept := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"light"}`))
	if kept.prefs.LastWorkspace != "a1b2c3d4e5f6" || kept.prefs.Theme != "light" {
		t.Fatalf("partial update = %+v", kept.prefs)
	}

	// 纯聊天的 hash 也允许。
	chat := callUIPreferences(t, s, http.MethodPut, []byte(`{"lastWorkspace":"__loopra_chat__"}`))
	if chat.prefs.LastWorkspace != "__loopra_chat__" {
		t.Fatalf("chat workspace = %q", chat.prefs.LastWorkspace)
	}

	// 工作目录为空时 WorkspaceHash 返回 default，它也是合法的项目记录。
	fallback := callUIPreferences(t, s, http.MethodPut, []byte(`{"lastWorkspace":"default"}`))
	if fallback.prefs.LastWorkspace != "default" {
		t.Fatalf("default workspace = %q", fallback.prefs.LastWorkspace)
	}

	// 显式传空是「忘掉」。
	cleared := callUIPreferences(t, s, http.MethodPut, []byte(`{"lastWorkspace":""}`))
	if cleared.prefs.LastWorkspace != "" {
		t.Fatalf("cleared = %q", cleared.prefs.LastWorkspace)
	}
}

func TestUIPreferencesRejectsBadWorkspaceRef(t *testing.T) {
	home := t.TempDir()
	s := &Controller{home: home}
	if got := callUIPreferences(t, s, http.MethodPut, []byte(`{"lastWorkspace":"a1b2c3d4e5f6"}`)); got.StatusCode != http.StatusOK {
		t.Fatalf("valid status = %d", got.StatusCode)
	}
	// 路径、脏值、超长串都不能落盘。
	for _, body := range []string{
		`{"lastWorkspace":"C:\\code\\looprax"}`,
		`{"lastWorkspace":"../../etc/passwd"}`,
		`{"lastWorkspace":12}`,
		`{"lastWorkspace":"` + strings.Repeat("a", 65) + `"}`,
		// 契约里只写了两类短标识，所以长度满、但不是 hash 的串也要拒。
		`{"lastWorkspace":"` + strings.Repeat("a", 64) + `"}`,
		`{"lastWorkspace":"a1b2c3d4e5f"}`,
		`{"lastWorkspace":"a1b2c3d4e5f67"}`,
		`{"lastWorkspace":"A1B2C3D4E5F6"}`,
		`{"lastWorkspace":"zzzzzzzzzzzz"}`,
		`{"lastWorkspace":"defaultwork"}`,
	} {
		if got := callUIPreferences(t, s, http.MethodPut, []byte(body)); got.StatusCode != http.StatusBadRequest {
			t.Fatalf("body %s status = %d", body, got.StatusCode)
		}
	}
	if got := callUIPreferences(t, s, http.MethodGet, nil); got.prefs.LastWorkspace != "a1b2c3d4e5f6" {
		t.Fatalf("rejected writes changed the record to %q", got.prefs.LastWorkspace)
	}
}

func TestSavedUITheme(t *testing.T) {
	home := t.TempDir()
	if SavedUITheme(home) != "" {
		t.Fatal("missing file should not invent a theme")
	}
	if err := os.WriteFile(filepath.Join(home, uiPreferencesFile), []byte(`{"theme":"dark"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if SavedUITheme(home) != "dark" {
		t.Fatalf("saved theme = %q", SavedUITheme(home))
	}
}

type uiPreferenceResponse struct {
	StatusCode int
	prefs      uiPreferences
}

func callUIPreferences(t *testing.T, s *Controller, method string, body []byte) uiPreferenceResponse {
	t.Helper()
	var reader *bytes.Reader
	if body == nil {
		reader = bytes.NewReader(nil)
	} else {
		reader = bytes.NewReader(body)
	}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, "/api/ui-preferences", reader)
	s.uiPreferences(rec, req)
	var envelope struct {
		Success bool          `json:"success"`
		Data    uiPreferences `json:"data"`
	}
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil || !envelope.Success {
			t.Fatalf("response %d %s", rec.Code, rec.Body.Bytes())
		}
	}
	return uiPreferenceResponse{StatusCode: rec.Code, prefs: envelope.Data}
}

func TestUIPreferencesAccentColor(t *testing.T) {
	home := t.TempDir()
	if err := os.WriteFile(filepath.Join(home, uiPreferencesFile), []byte(`{"theme":"dark"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	s := &Controller{home: home}

	first := callUIPreferences(t, s, http.MethodGet, nil)
	if first.StatusCode != http.StatusOK || !first.prefs.Persisted || first.prefs.Theme != "dark" || first.prefs.AccentColor != "" {
		t.Fatalf("legacy file = %d %+v", first.StatusCode, first.prefs)
	}

	saved := callUIPreferences(t, s, http.MethodPut, []byte(`{"accentColor":" #2A90FF "}`))
	if saved.StatusCode != http.StatusOK || saved.prefs.AccentColor != "#2a90ff" {
		t.Fatalf("save accent = %d %+v", saved.StatusCode, saved.prefs)
	}

	partial := callUIPreferences(t, s, http.MethodPut, []byte(`{"theme":"light"}`))
	if partial.StatusCode != http.StatusOK || partial.prefs.AccentColor != "#2a90ff" || partial.prefs.Theme != "light" {
		t.Fatalf("theme update dropped accent: %+v", partial.prefs)
	}

	for _, payload := range []string{`{"accentColor":null}`, `{"accentColor":123}`, `{"accentColor":"#fff"}`, `{"accentColor":"red"}`, `{"accentColor":"#11223344"}`} {
		rejected := callUIPreferences(t, s, http.MethodPut, []byte(payload))
		if rejected.StatusCode != http.StatusBadRequest {
			t.Fatalf("payload %s status = %d", payload, rejected.StatusCode)
		}
	}
	if got := callUIPreferences(t, s, http.MethodGet, nil); got.prefs.AccentColor != "#2a90ff" {
		t.Fatalf("rejected writes changed accent to %q", got.prefs.AccentColor)
	}

	reset := callUIPreferences(t, s, http.MethodPut, []byte(`{"accentColor":""}`))
	if reset.StatusCode != http.StatusOK || reset.prefs.AccentColor != "" {
		t.Fatalf("reset = %d %+v", reset.StatusCode, reset.prefs)
	}
	final := callUIPreferences(t, s, http.MethodGet, nil)
	if final.prefs.AccentColor != "" || final.prefs.Theme != "light" {
		t.Fatalf("final state = %+v", final.prefs)
	}
}
