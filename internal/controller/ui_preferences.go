package controller

import (
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/ezdemo/looprax/internal/repository"
	"github.com/ezdemo/looprax/internal/service/customagent"
)

const uiPreferencesFile = "ui-preferences.json"

// uiPreferencesMu 不放在 Controller 上。请求会按值复制控制器，
// 结构体里的锁会被一起复制，go vet 会拒绝，锁也不再是同一把。
var uiPreferencesMu sync.Mutex

// uiPreferences 是还没有单独接口的工作台设置。主题用 light、dark、system，
// 语言用 zh、en。个人资料、宠物开关和工作模式缺省时不写出，便于区分
// 「还没保存过」和「保存成空」。lastWorkspace 存上次打开的项目 hash，
// lastOfficeExpert 存办公模式最近选择的专家；换浏览器或换设备后仍能回到同一个项目或专家。
// persisted 只出现在响应里，表示文件是否已经写过。
type uiPreferences struct {
	Theme                 string                `json:"theme"`
	AccentColor           string                `json:"accentColor"`
	Language              string                `json:"language"`
	FontScale             int                   `json:"fontScale"`
	Notifications         bool                  `json:"notifications"`
	Sound                 bool                  `json:"sound"`
	OpenWith              string                `json:"openWith"`
	AutoContext           bool                  `json:"autoContext"`
	Animations            bool                  `json:"animations"`
	PetEnabled            *bool                 `json:"petEnabled,omitempty"`
	OfficeMode            *bool                 `json:"officeMode,omitempty"`
	LastWorkspace         string                `json:"lastWorkspace,omitempty"`
	LastOfficeExpert      string                `json:"lastOfficeExpert,omitempty"`
	Profile               *uiProfile            `json:"profile,omitempty"`
	OfficeSessionProjects officeSessionProjects `json:"officeSessionProjects,omitzero"`
	Persisted             bool                  `json:"persisted"`
}

type uiProfile struct {
	Nickname string `json:"nickname"`
	Avatar   string `json:"avatar"`
	Color    string `json:"color"`
}

// officeSessionProjects 是办公模式侧栏的纯展示分组。项目不绑定目录，
// assignments 以「工作区 hash/会话名」的展示 id 指向项目 id，sessionOrder
// 用同一组展示 id 保存用户拖出的顺序。
type officeSessionProjects struct {
	Projects     []officeSessionProject `json:"projects,omitempty"`
	Assignments  map[string]string      `json:"assignments,omitempty"`
	SessionOrder []string               `json:"sessionOrder,omitempty"`
}

func (value officeSessionProjects) IsZero() bool {
	return len(value.Projects) == 0 && len(value.Assignments) == 0 && len(value.SessionOrder) == 0
}

type officeSessionProject struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func defaultUIPreferences() uiPreferences {
	return uiPreferences{
		Theme: "light", Language: "zh", FontScale: 100,
		Notifications: true, Sound: true, OpenWith: "File Explorer",
		AutoContext: true, Animations: true,
	}
}

// notePetDismissed records that the native pet window was closed, so the
// workbench toggle matches the window the next time preferences are read.
func (s *Controller) notePetDismissed() {
	uiPreferencesMu.Lock()
	defer uiPreferencesMu.Unlock()
	current, _ := loadUIPreferences(s.uiPreferencesPath())
	off := false
	current.PetEnabled = &off
	current.Persisted = false
	_ = repository.WriteJSON(s.uiPreferencesPath(), current)
}

func (s *Controller) uiPreferencesPath() string {
	return filepath.Join(s.home, uiPreferencesFile)
}

// SavedUITheme 读取已保存的外观。没有记录时返回空字符串。
func SavedUITheme(home string) string {
	prefs, ok := loadUIPreferences(filepath.Join(home, uiPreferencesFile))
	if !ok {
		return ""
	}
	return prefs.Theme
}

func loadUIPreferences(path string) (uiPreferences, bool) {
	data, err := os.ReadFile(path)
	if err != nil {
		return defaultUIPreferences(), false
	}
	prefs := defaultUIPreferences()
	if json.Unmarshal(data, &prefs) != nil {
		return defaultUIPreferences(), false
	}
	if prefs.Theme = canonicalTheme(prefs.Theme); prefs.Theme == "" {
		prefs.Theme = "light"
	}
	if color, ok := canonicalAccentColor(prefs.AccentColor); ok {
		prefs.AccentColor = color
	} else {
		prefs.AccentColor = ""
	}
	if prefs.Language = canonicalLanguage(prefs.Language); prefs.Language == "" {
		prefs.Language = "zh"
	}
	if !validFontScale(prefs.FontScale) {
		prefs.FontScale = 100
	}
	prefs.OpenWith = strings.TrimSpace(prefs.OpenWith)
	if prefs.OpenWith == "" {
		prefs.OpenWith = defaultUIPreferences().OpenWith
	}
	// 设置文件可能被手工改过；非法项目记录直接当成没记录，不要让脏值传到前端。
	if !validWorkspaceRef(prefs.LastWorkspace) {
		prefs.LastWorkspace = ""
	}
	prefs.LastWorkspace = strings.TrimSpace(prefs.LastWorkspace)
	prefs.LastOfficeExpert = strings.TrimSpace(prefs.LastOfficeExpert)
	if !validOfficeExpertRef(prefs.LastOfficeExpert) {
		prefs.LastOfficeExpert = ""
	}
	prefs.OfficeSessionProjects = normalizeOfficeSessionProjects(prefs.OfficeSessionProjects)
	prefs.Persisted = false
	return prefs, true
}

func (s *Controller) uiPreferences(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		uiPreferencesMu.Lock()
		prefs, ok := loadUIPreferences(s.uiPreferencesPath())
		uiPreferencesMu.Unlock()
		prefs.Persisted = ok
		writeOK(w, http.StatusOK, prefs)
	case http.MethodPut:
		var patch map[string]json.RawMessage
		if err := json.NewDecoder(r.Body).Decode(&patch); err != nil || patch == nil {
			writeFail(w, http.StatusBadRequest, "配置格式不正确")
			return
		}
		uiPreferencesMu.Lock()
		defer uiPreferencesMu.Unlock()
		current, _ := loadUIPreferences(s.uiPreferencesPath())
		if err := current.apply(patch); err != nil {
			writeFail(w, http.StatusBadRequest, err.Error())
			return
		}
		current.Persisted = false
		if err := repository.WriteJSON(s.uiPreferencesPath(), current); err != nil {
			writeFail(w, http.StatusInternalServerError, "设置保存失败")
			return
		}
		s.syncDesktopTheme(current.Theme)
		if s.onUITheme != nil {
			s.onUITheme(current.Theme)
		}
		current.Persisted = true
		writeOK(w, http.StatusOK, current)
	default:
		w.Header().Set("Allow", "GET, HEAD, PUT")
		writeFail(w, http.StatusMethodNotAllowed, "方法不允许")
	}
}

func (p *uiPreferences) apply(patch map[string]json.RawMessage) error {
	if raw, ok := patch["theme"]; ok {
		var value string
		if json.Unmarshal(raw, &value) != nil {
			return errors.New("无效的外观")
		}
		theme := canonicalTheme(value)
		if theme == "" {
			return errors.New("无效的外观")
		}
		p.Theme = theme
	}
	if raw, ok := patch["accentColor"]; ok {
		var value *string
		if json.Unmarshal(raw, &value) != nil || value == nil {
			return errors.New("无效的强调色")
		}
		color, valid := canonicalAccentColor(*value)
		if !valid {
			return errors.New("无效的强调色")
		}
		p.AccentColor = color
	}
	if raw, ok := patch["language"]; ok {
		var value string
		if json.Unmarshal(raw, &value) != nil {
			return errors.New("无效的语言")
		}
		language := canonicalLanguage(value)
		if language == "" {
			return errors.New("无效的语言")
		}
		p.Language = language
	}
	if raw, ok := patch["fontScale"]; ok {
		scale, ok := scaleFromJSON(raw)
		if !ok || !validFontScale(scale) {
			return errors.New("无效的界面缩放")
		}
		p.FontScale = scale
	}
	for _, field := range []struct {
		key    string
		target *bool
	}{
		{"notifications", &p.Notifications},
		{"sound", &p.Sound},
		{"autoContext", &p.AutoContext},
		{"animations", &p.Animations},
	} {
		raw, ok := patch[field.key]
		if !ok {
			continue
		}
		var value bool
		if json.Unmarshal(raw, &value) != nil {
			return errors.New("配置格式不正确")
		}
		*field.target = value
	}
	if raw, ok := patch["openWith"]; ok {
		var value string
		if json.Unmarshal(raw, &value) != nil || !validOpenWith(value) {
			return errors.New("无效的默认打开应用")
		}
		p.OpenWith = strings.TrimSpace(value)
	}
	if raw, ok := patch["petEnabled"]; ok {
		var value bool
		if json.Unmarshal(raw, &value) != nil {
			return errors.New("配置格式不正确")
		}
		p.PetEnabled = &value
	}
	if raw, ok := patch["officeMode"]; ok {
		var value bool
		if json.Unmarshal(raw, &value) != nil {
			return errors.New("配置格式不正确")
		}
		p.OfficeMode = &value
	}
	if raw, ok := patch["lastWorkspace"]; ok {
		var value string
		if json.Unmarshal(raw, &value) != nil || !validWorkspaceRef(value) {
			return errors.New("无效的项目记录")
		}
		// 显式传空表示「忘掉上次的项目」；不传这个键则保留已存的值。
		p.LastWorkspace = strings.TrimSpace(value)
	}
	if raw, ok := patch["lastOfficeExpert"]; ok {
		var value string
		if json.Unmarshal(raw, &value) != nil || !validOfficeExpertRef(value) {
			return errors.New("无效的专家记录")
		}
		// 专家 id 同时是办公工作区 hash；显式传空表示回到默认专家。
		p.LastOfficeExpert = strings.TrimSpace(value)
	}

	if raw, ok := patch["profile"]; ok {
		var profile uiProfile
		if json.Unmarshal(raw, &profile) != nil || !validProfile(&profile) {
			return errors.New("无效的个人资料")
		}
		p.Profile = &profile
	}
	if raw, ok := patch["officeSessionProjects"]; ok {
		var value *officeSessionProjects
		if json.Unmarshal(raw, &value) != nil || value == nil || validateOfficeSessionProjects(*value) != nil {
			return errors.New("无效的办公会话项目")
		}
		p.OfficeSessionProjects = normalizeOfficeSessionProjects(*value)
	}
	return nil
}

var profileColors = map[string]bool{"blue": true, "violet": true, "rose": true, "amber": true, "green": true, "slate": true}
var profileAvatar = regexp.MustCompile(`^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$`)

// 项目 hash 的来源：路径的十二位小写 MD5、工作目录为空时的 default、
// 纯聊天的 __loopra_chat__，以及自定义智能体的 agent_ 加十二位小写十六进制。
// 只接受这些确切形式，避免把路径、任意短串或其他内容当成项目写进设置文件。
var workspaceRef = regexp.MustCompile(`^([0-9a-f]{12}|default|__loopra_chat__|agent_[0-9a-f]{12})$`)

func validWorkspaceRef(value string) bool {
	value = strings.TrimSpace(value)
	return value == "" || workspaceRef.MatchString(value)
}

func validOfficeExpertRef(value string) bool {
	value = strings.TrimSpace(value)
	return value == "" || customagent.IsID(value)
}

const (
	maxOfficeSessionProjects    = 50
	maxOfficeSessionAssignments = 2000
)

var officeSessionProjectID = regexp.MustCompile(`^osp_[0-9a-z]{8,32}$`)

func validOfficeSessionProjectName(value string) bool {
	value = strings.TrimSpace(value)
	return value != "" && utf8.RuneCountInString(value) <= 80 && !strings.ContainsAny(value, "\r\n\x00")
}

func validOfficeSessionRef(value string) bool {
	if value == "" || len(value) > 512 {
		return false
	}
	for _, r := range value {
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

func validateOfficeSessionProjects(value officeSessionProjects) error {
	if len(value.Projects) > maxOfficeSessionProjects || len(value.Assignments) > maxOfficeSessionAssignments || len(value.SessionOrder) > maxOfficeSessionAssignments {
		return errors.New("办公会话项目过多")
	}
	ids := map[string]bool{}
	for _, project := range value.Projects {
		if !officeSessionProjectID.MatchString(project.ID) || !validOfficeSessionProjectName(project.Name) || ids[project.ID] {
			return errors.New("无效的办公会话项目")
		}
		ids[project.ID] = true
	}
	for sessionID, projectID := range value.Assignments {
		if !validOfficeSessionRef(sessionID) || !ids[projectID] {
			return errors.New("无效的办公会话项目")
		}
	}
	ordered := map[string]bool{}
	for _, sessionID := range value.SessionOrder {
		if !validOfficeSessionRef(sessionID) || ordered[sessionID] {
			return errors.New("无效的办公会话项目")
		}
		ordered[sessionID] = true
	}
	return nil
}

func normalizeOfficeSessionProjects(value officeSessionProjects) officeSessionProjects {
	projects := make([]officeSessionProject, 0, min(len(value.Projects), maxOfficeSessionProjects))
	ids := map[string]bool{}
	for _, project := range value.Projects {
		project.Name = strings.TrimSpace(project.Name)
		if len(projects) >= maxOfficeSessionProjects || !officeSessionProjectID.MatchString(project.ID) || !validOfficeSessionProjectName(project.Name) || ids[project.ID] {
			continue
		}
		ids[project.ID] = true
		projects = append(projects, project)
	}
	var assignments map[string]string
	count := 0
	for sessionID, projectID := range value.Assignments {
		if count >= maxOfficeSessionAssignments || !validOfficeSessionRef(sessionID) || !ids[projectID] {
			continue
		}
		if assignments == nil {
			assignments = map[string]string{}
		}
		assignments[sessionID] = projectID
		count++
	}
	sessionOrder := make([]string, 0, min(len(value.SessionOrder), maxOfficeSessionAssignments))
	ordered := map[string]bool{}
	for _, sessionID := range value.SessionOrder {
		if len(sessionOrder) >= maxOfficeSessionAssignments || !validOfficeSessionRef(sessionID) || ordered[sessionID] {
			continue
		}
		ordered[sessionID] = true
		sessionOrder = append(sessionOrder, sessionID)
	}
	return officeSessionProjects{Projects: projects, Assignments: assignments, SessionOrder: sessionOrder}
}

func validProfile(profile *uiProfile) bool {
	profile.Nickname = strings.TrimSpace(profile.Nickname)
	if utf8.RuneCountInString(profile.Nickname) > 32 {
		return false
	}
	if profile.Color == "" {
		profile.Color = "blue"
	}
	if !profileColors[profile.Color] {
		return false
	}
	if profile.Avatar == "" {
		return true
	}
	return len(profile.Avatar) <= 400_000 && profileAvatar.MatchString(profile.Avatar)
}

var accentHex = regexp.MustCompile(`^#[0-9a-f]{6}$`)

func canonicalAccentColor(value string) (string, bool) {
	color := strings.ToLower(strings.TrimSpace(value))
	return color, color == "" || accentHex.MatchString(color)
}

func canonicalTheme(value string) string {
	switch strings.TrimSpace(value) {
	case "light", "浅色":
		return "light"
	case "dark", "深色":
		return "dark"
	case "system", "跟随系统":
		return "system"
	default:
		return ""
	}
}

func canonicalLanguage(value string) string {
	switch strings.TrimSpace(value) {
	case "zh", "简体中文":
		return "zh"
	case "en", "English":
		return "en"
	default:
		return ""
	}
}

func validFontScale(scale int) bool {
	switch scale {
	case 80, 90, 100, 110, 120:
		return true
	default:
		return false
	}
}

func scaleFromJSON(raw json.RawMessage) (int, bool) {
	var number float64
	if json.Unmarshal(raw, &number) != nil || math.IsNaN(number) || math.IsInf(number, 0) || number != math.Trunc(number) {
		return 0, false
	}
	return int(number), true
}

func validOpenWith(value string) bool {
	value = strings.TrimSpace(value)
	if value == "" || utf8.RuneCountInString(value) > 80 {
		return false
	}
	return !strings.ContainsAny(value, "\r\n\x00")
}

// syncDesktopTheme 把旧桌面壳读取的 desktop.json 主题改成同一值。
// 文件不存在时不创建，避免凭空写出一份窗口几何配置。
func (s *Controller) syncDesktopTheme(theme string) {
	path := filepath.Join(s.home, "desktop.json")
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var doc map[string]any
	if json.Unmarshal(data, &doc) != nil || doc == nil {
		return
	}
	if doc["theme"] == theme {
		return
	}
	doc["theme"] = theme
	_ = repository.WriteJSON(path, doc)
}
