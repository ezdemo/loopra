package controller

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/ezdemo/looprax/adk/session/jsonl"
	"github.com/ezdemo/looprax/internal/infrastructure/logging"
	"github.com/ezdemo/looprax/internal/model/config"
	"github.com/ezdemo/looprax/internal/repository"
	"github.com/ezdemo/looprax/internal/service/acp"
	"github.com/ezdemo/looprax/internal/service/hitl"
)

// agentEnginesDeepController 实现 /api/agent-engines 的深层
// 接口（契约 §3.3）。Go 运行时中只存在原生引擎：引擎选择返回
// native，配置选项则暴露审批链路所读取的
// 会话 hitl 模式。
func (s *Controller) agentEnginesDeepController(w http.ResponseWriter, r *http.Request) {
	if s.javaCompatibilityProxy(w, r) {
		return
	}
	switch {
	case strings.HasSuffix(r.URL.Path, "/mcp"):
		s.engineMcp(w, r)
	case strings.HasSuffix(r.URL.Path, "/preferences"):
		s.enginePreferences(w, r)
	case strings.HasSuffix(r.URL.Path, "/session"):
		s.engineSession(w, r)
	case strings.HasSuffix(r.URL.Path, "/prepare"):
		s.enginePrepare(w, r)
	case strings.HasSuffix(r.URL.Path, "/config"):
		s.engineConfig(w, r)
	default:
		writeFail(w, http.StatusNotFound, "未找到路径")
	}
}

// nativeConfigOptions 渲染用于 hitl 模式的 ACP 配置选项。
func (s *Controller) nativeConfigOptions(session string) []map[string]any {
	meta := s.sessionMetaRead(session)
	settings, _ := s.effectiveSessionSettings(meta, nil)
	channel, model := settings["modelChannelId"].(string), settings["model"].(string)
	current := settings["reasoningEffort"].(string)
	values, _ := meta["agentConfig"].(map[string]any)
	option := func(value, name, description string) map[string]any {
		return map[string]any{"value": value, "name": name, "description": description}
	}
	selectOption := func(id, name, category, current string, choices []map[string]any) map[string]any {
		return map[string]any{"id": id, "name": name, "description": "", "category": category, "type": "select", "currentValue": current, "options": choices}
	}
	out := []map[string]any{}
	models := []map[string]any{}
	for _, ch := range s.cfg.ModelChannels {
		for _, model := range ch.Models {
			label, description := model.DisplayName, ""
			if label == "" {
				label = model.Name
			} else if label != model.Name {
				description = model.Name
			}
			models = append(models, option(ch.ID+":"+model.Name, ch.Name+" / "+label, description))
		}
	}
	if len(models) > 0 {
		out = append(out, selectOption("model", "模型", "model", channel+":"+model, models))
	}
	if !s.chatScoped() {
		fusionModelValue, fusionEffort := s.fusionSettings(meta, !s.sessionPersisted(session))
		fusionEfforts := []map[string]any{option(fusionDefaultEffort, "默认", "使用执行模型默认强度")}
		for _, value := range s.fusionEffortLevels(fusionModelValue) {
			fusionEfforts = append(fusionEfforts, option(value, value, ""))
		}
		out = append(out, selectOption(fusionSidekickOption, "Fusion", "fusion", fusionModelValue, append([]map[string]any{option(fusionOff, "关闭", "")}, models...)))
		out = append(out, selectOption(fusionEffortOption, "Sidekick 推理", "fusion_effort", fusionEffort, fusionEfforts))
	}
	hitlMode := hitl.NormalizeMode(strOr(values, "mode", strOr(meta, "hitl", s.cfg.Hitl)))
	out = append(out, selectOption("mode", "权限模式", "mode", hitlMode, []map[string]any{
		option("approval", "按需审批", "需要授权的工具操作由用户审批"),
		option("auto", "自动审批", "使用 Loopra 的自动审批策略"),
		option("free", "完全自动", "不进行工具权限审批"),
	}))
	levels := s.cfg.ReasoningEffortsFor(channel, model)
	choices := config.ReasoningEffortChoices(levels)
	efforts := make([]map[string]any, 0, len(choices)+1)
	for _, value := range choices {
		efforts = append(efforts, option(value, value, ""))
	}
	if levels == nil && current != "" && !slices.Contains(choices, current) {
		// 未配置目录的模型允许自由取值：已存的自定义强度仍展示为可选项。
		efforts = append(efforts, option(current, current, ""))
	}
	if len(efforts) > 0 {
		out = append(out, selectOption("effort", "思考强度", "thought_level", current, efforts))
	}
	fast := "off"
	if s.cfg.FastMode {
		fast = "on"
	}
	toggles := []map[string]any{option("off", "关闭", ""), option("on", "开启", "")}
	out = append(out, selectOption("fast", "快速模式", "model_config", strOr(values, "fast", fast), toggles))
	return out
}

func (s *Controller) setNativeConfigOption(name, id string, value any) error {
	text, ok := value.(string)
	if !ok {
		return fmt.Errorf("无效的 Agent 配置值")
	}
	valid := false
	for _, option := range s.nativeConfigOptions(name) {
		if option["id"] == id && !isFusionConfigOption(id) {
			for _, choice := range option["options"].([]map[string]any) {
				if choice["value"] == text {
					valid = true
				}
			}
		}
	}
	if !valid {
		return fmt.Errorf("无效的 Agent 配置值")
	}
	switch id {
	case "model":
		for _, ch := range s.cfg.ModelChannels {
			for _, model := range ch.Models {
				if ch.ID+":"+model.Name == text {
					_, err := s.resolveSessionSettings(name, map[string]string{"model": model.Name, "modelChannelId": ch.ID})
					return err
				}
			}
		}
		return fmt.Errorf("无效的 Agent 配置值")
	case "effort":
		_, err := s.resolveSessionSettings(name, map[string]string{"reasoningEffort": text})
		return err
	default:
		values, _ := s.sessionMetaRead(name)["agentConfig"].(map[string]any)
		if values == nil {
			values = map[string]any{}
		}
		values[id] = text
		patch := map[string]any{"agentConfig": values}
		if id == "mode" {
			patch["hitl"] = text
		}
		s.sessionMetaSet(name, patch)
		return nil
	}
}

// engineMcp 响应引擎级 MCP 开关：来自共享配置的已配置服务，
// 以及存在时的项目级 .loopra/mcp.json。
func (s *Controller) engineMcp(w http.ResponseWriter, r *http.Request) {
	s.engineMcpSettings(w, r)
}

// enginePreferences 将每个安装所选的引擎存储在附属
// JSON 文件中（Go 运行时中仅 "native" 可选）。
func (s *Controller) enginePreferencesPath() string {
	return filepath.Join(s.home, "agent-preferences.json")
}

func (s *Controller) enginePreferencesRead() map[string]any {
	prefs, err := s.loadEnginePreferences()
	if err != nil {
		return map[string]any{"agents": map[string]any{}}
	}
	return prefs
}

// loadEnginePreferences 严格读取偏好文件：存在但解析失败的文件
// 返回错误而不是回退成空偏好，避免写路径覆盖掉读不出的内容。
func (s *Controller) loadEnginePreferences() (map[string]any, error) {
	out := map[string]any{"agents": map[string]any{}}
	data, err := os.ReadFile(s.enginePreferencesPath())
	if err == nil {
		if err := json.Unmarshal(data, &out); err != nil {
			return nil, err
		}
		if out == nil {
			return nil, fmt.Errorf("无效的 Agent 偏好配置")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if out["agents"] == nil {
		out["agents"] = map[string]any{}
	}
	if out["selectedAgent"] == "looprax" {
		out["selectedAgent"] = "native"
	}
	return out, nil
}

// nativeEnginePreferences 返回偏好文件中 agents 与原生引擎的值表；
// 缺省时在 prefs 内补出空表，已有 native 值原样保留供调用方合并。
func nativeEnginePreferences(prefs map[string]any) (agents, values map[string]any) {
	agents, _ = prefs["agents"].(map[string]any)
	if agents == nil {
		agents = map[string]any{}
		prefs["agents"] = agents
	}
	values, _ = agents["native"].(map[string]any)
	if values == nil {
		values = map[string]any{}
	}
	return
}

// hiddenAgentSet 返回用户在设置里隐藏的外部 Agent，选择器不再列出它们。
func (s *Controller) hiddenAgentSet() map[string]bool {
	out := map[string]bool{}
	if list, ok := s.enginePreferencesRead()["hiddenAgents"].([]any); ok {
		for _, item := range list {
			if id, ok := item.(string); ok && acp.IsExternal(id) {
				out[id] = true
			}
		}
	}
	return out
}

func (s *Controller) enginePreferences(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeOK(w, http.StatusOK, s.enginePreferencesRead())
	case http.MethodPut:
		var body struct {
			SelectedAgent *string   `json:"selectedAgent"`
			HiddenAgents  *[]string `json:"hiddenAgents"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || (body.SelectedAgent == nil && body.HiddenAgents == nil) {
			writeFail(w, http.StatusBadRequest, "selectedAgent 必填")
			return
		}
		s.state.files.Lock()
		defer s.state.files.Unlock()
		prefs := s.enginePreferencesRead()
		if body.SelectedAgent != nil {
			selected := *body.SelectedAgent
			if strings.TrimSpace(selected) == "" {
				writeFail(w, http.StatusBadRequest, "selectedAgent 必填")
				return
			}
			if selected == "looprax" {
				selected = "native"
			}
			if selected != "native" && !acp.IsExternal(selected) {
				writeFail(w, http.StatusBadRequest, "Agent 引擎不可用: "+selected)
				return
			}
			prefs["selectedAgent"] = selected
		}
		if body.HiddenAgents != nil {
			for _, id := range *body.HiddenAgents {
				if !acp.IsExternal(id) {
					writeFail(w, http.StatusBadRequest, "Agent 引擎不可用: "+id)
					return
				}
			}
			prefs["hiddenAgents"] = *body.HiddenAgents
		}
		if err := repository.WriteJSON(s.enginePreferencesPath(), prefs); err != nil {
			writeFail(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeOK(w, http.StatusOK, prefs)
	default:
		writeFail(w, http.StatusNotFound, "未找到路径")
	}
}

// engineSession 返回驱动某个会话的引擎。
func (s *Controller) engineSession(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("sessionName")
	if name == "" {
		writeFail(w, http.StatusBadRequest, "sessionName 必填")
		return
	}
	agentID := s.migrateRetiredAgent(name)
	if agentID == "" {
		agentID = "native"
	}
	writeOK(w, http.StatusOK, map[string]any{
		"agentId":     agentID,
		"hasMessages": len(s.sessionMessages(r.Context(), name)) > 0,
	})
}

// enginePrepare 解析引擎运行应当指向的会话；名称为空时会生成新的
// loopra-<uuid> 会话。与 Java 一致，这里只固定设置与当前会话，不创建
// 会话日志——空白会话在首条消息写入前不落盘。
func (s *Controller) enginePrepare(w http.ResponseWriter, r *http.Request) {
	var body struct {
		WorkspaceHash string `json:"workspaceHash"`
		SessionName   string `json:"sessionName"`
		AgentID       string `json:"agentId"`
		CustomAgentID string `json:"customAgentId"`
		Office        bool   `json:"office"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if body.AgentID == "looprax" {
		body.AgentID = "native"
	}
	if body.AgentID != "" && body.AgentID != "native" && !acp.IsExternal(body.AgentID) {
		writeFail(w, http.StatusBadRequest, "Agent 引擎不可用: "+body.AgentID)
		return
	}
	if body.CustomAgentID != "" {
		if body.AgentID != "" && body.AgentID != "native" {
			writeFail(w, http.StatusBadRequest, "自定义智能体仅支持内置引擎")
			return
		}
		if _, err := s.sessionPersona(body.CustomAgentID); err != nil {
			writeFail(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	name := strings.TrimSpace(body.SessionName)
	if body.Office && (s.profile == nil || !s.chatScoped() || (body.AgentID != "" && body.AgentID != "native") || name != "") {
		writeFail(w, http.StatusBadRequest, "请选择办公专家来新建会话")
		return
	}
	if name != "" && s.sessionIsTUI(name) {
		writeFail(w, http.StatusBadRequest, "TUI 会话不能进入对话流程")
		return
	}
	if name == "" && s.acp != nil && body.AgentID != "" && body.AgentID != "native" && acp.IsExternal(body.AgentID) {
		for _, candidate := range s.acp.IdleSessions(s.acpHost(), body.AgentID, s.workspaceRoot()) {
			if len(s.sessionMessages(r.Context(), candidate)) == 0 {
				logging.Debugf("acp", "reuse idle draft session=%s agent=%s", candidate, body.AgentID)
				name = candidate
				break
			}
		}
	}
	if name == "" {
		if body.Office {
			var err error
			name, err = jsonl.NewOfficeID(s.agent.App())
			if err != nil {
				writeFail(w, http.StatusInternalServerError, "无法分配办公会话 ID")
				return
			}
		} else {
			name = "loopra-" + newUUIDv4()
		}
	}
	if body.AgentID != "" && body.AgentID != "native" {
		s.prepareExternalEngine(w, r, name, body.AgentID)
		return
	}
	if body.CustomAgentID != "" {
		bound := strOr(s.sessionMetaRead(name), "customAgentId", "")
		if bound != body.CustomAgentID && len(s.sessionMessages(r.Context(), name)) > 0 {
			if bound != "" {
				writeFail(w, http.StatusConflict, "会话已绑定其他智能体，请新建会话")
			} else {
				writeFail(w, http.StatusConflict, "会话已有内容，无法绑定智能体，请新建会话")
			}
			return
		}
	}
	_, existing := s.agent.Sessions.Get(r.Context(), getSessionRequest(s.agent, name))
	if _, err := s.resolveSessionSettings(name, nil); err != nil {
		writeFail(w, http.StatusBadRequest, err.Error())
		return
	}
	patch := map[string]any{"agentId": "native"}
	if body.CustomAgentID != "" {
		patch["customAgentId"] = body.CustomAgentID
	}
	s.sessionMetaSet(name, patch)
	if existing != nil {
		prefs := s.enginePreferencesRead()
		agents, _ := prefs["agents"].(map[string]any)
		values, _ := agents["native"].(map[string]any)
		for _, id := range []string{"model", "effort", "mode", "fast"} {
			if value, ok := values[id]; ok {
				_ = s.setNativeConfigOption(name, id, value)
			}
		}
	}
	out := map[string]any{
		"sessionName": name, "agentId": "native",
		"configOptions": s.nativeConfigOptions(name),
	}
	if jsonl.OfficeDir(s.home, s.agent.App(), name) != "" {
		out["office"] = true
	}
	if persona := strOr(s.sessionMetaRead(name), "customAgentId", ""); persona != "" {
		out["customAgentId"] = persona
	}
	writeOK(w, http.StatusOK, out)
}

// engineConfig 读取或更新某个会话的引擎配置；原生
// 引擎暴露 hitl 的 "mode" 选项。
func (s *Controller) engineConfig(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("sessionName")
	if r.Method == http.MethodPut {
		var body struct {
			WorkspaceHash string `json:"workspaceHash"`
			SessionName   string `json:"sessionName"`
			ConfigID      string `json:"configId"`
			Value         any    `json:"value"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.SessionName == "" ||
			body.ConfigID == "" {
			writeFail(w, http.StatusBadRequest, "请求参数不完整")
			return
		}
		if s.sessionIsTUI(body.SessionName) {
			writeFail(w, http.StatusBadRequest, "TUI 会话不能进入对话流程")
			return
		}
		agentID := s.migrateRetiredAgent(body.SessionName)
		if agentID == "" {
			agentID = "native"
		}
		if acp.IsExternal(agentID) {
			// 运行中允许直接作用于活动 ACP 客户端（Java AgentService）。
			options, err := s.setACPConfigOption(r.Context(), body.SessionName, body.ConfigID, body.Value)
			if err != nil {
				writeACPFailure(w, http.StatusBadRequest, err)
				return
			}
			s.persistAgentPreferences(body.SessionName, agentID)
			writeOK(w, http.StatusOK, map[string]any{"configOptions": options})
			return
		}
		if s.sessionRunning(body.SessionName) != "" {
			writeFail(w, http.StatusConflict, "请等待当前回复结束后再修改 Native 配置")
			return
		}
		if isFusionConfigOption(body.ConfigID) {
			value, ok := body.Value.(string)
			valid := false
			if ok && !s.chatScoped() {
				switch body.ConfigID {
				case fusionSidekickOption:
					_, _, modelExists := fusionModel(s.cfg, value)
					valid = value == fusionOff || modelExists
				case fusionEffortOption:
					meta := s.sessionMetaRead(body.SessionName)
					selection, _ := s.fusionSettings(meta, !s.sessionPersisted(body.SessionName))
					valid = value == fusionDefaultEffort || slices.Contains(s.fusionEffortLevels(selection), value)
				}
			}
			if !valid {
				writeFail(w, http.StatusBadRequest, "无效的 Agent 配置值")
				return
			}
			if err := s.setFusionConfigOption(body.SessionName, body.ConfigID, value); err != nil {
				status := http.StatusInternalServerError
				if errors.Is(err, errUnsupportedFusionEffort) {
					status = http.StatusBadRequest
				}
				writeFail(w, status, err.Error())
				return
			}
			writeOK(w, http.StatusOK, map[string]any{"configOptions": s.nativeConfigOptions(body.SessionName)})
			return
		}
		if err := s.setNativeConfigOption(body.SessionName, body.ConfigID, body.Value); err != nil {
			writeFail(w, http.StatusBadRequest, err.Error())
			return
		}
		if body.ConfigID != "plan" {
			s.state.files.Lock()
			prefs, err := s.loadEnginePreferences()
			if err != nil {
				s.state.files.Unlock()
				writeFail(w, http.StatusInternalServerError, err.Error())
				return
			}
			agents, values := nativeEnginePreferences(prefs)
			// 主强度选项在模型配置空目录时整体省略；先清掉旧值再按
			// 当前选项重建，避免快照里复活已不存在的强度。
			delete(values, "effort")
			for _, option := range s.nativeConfigOptions(body.SessionName) {
				if option["id"] != "plan" && !isFusionConfigOption(option["id"].(string)) {
					values[option["id"].(string)] = option["currentValue"]
				}
			}
			agents["native"] = values
			err = repository.WriteJSON(s.enginePreferencesPath(), prefs)
			s.state.files.Unlock()
			if err != nil {
				writeFail(w, http.StatusInternalServerError, err.Error())
				return
			}
		}
		writeOK(w, http.StatusOK, map[string]any{
			"configOptions": s.nativeConfigOptions(body.SessionName),
		})
		return
	}
	if name == "" {
		writeFail(w, http.StatusBadRequest, "sessionName 必填")
		return
	}
	if s.sessionIsTUI(name) {
		writeFail(w, http.StatusBadRequest, "TUI 会话不能进入对话流程")
		return
	}
	if acp.IsExternal(s.migrateRetiredAgent(name)) {
		options, err := s.acpConfigOptions(r.Context(), name)
		if err != nil {
			writeACPFailure(w, http.StatusServiceUnavailable, err)
			return
		}
		writeOK(w, http.StatusOK, map[string]any{"configOptions": options})
		return
	}
	writeOK(w, http.StatusOK, map[string]any{"configOptions": s.nativeConfigOptions(name)})
}

// newUUIDv4 返回用于引擎创建的会话名的随机 UUID。
func newUUIDv4() string {
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("%d", os.Getpid())
	}
	buf[6] = buf[6]&0x0f | 0x40
	buf[8] = buf[8]&0x3f | 0x80
	h := hex.EncodeToString(buf)
	return fmt.Sprintf("%s-%s-%s-%s-%s", h[0:8], h[8:12], h[12:16], h[16:20], h[20:32])
}
