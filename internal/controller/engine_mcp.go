package controller

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"

	"github.com/ezdemo/looprax/internal/repository"
	"github.com/ezdemo/looprax/internal/service/acp"
	"github.com/ezdemo/looprax/internal/service/connector"
)

type engineMcpPreferences struct {
	Agents map[string]map[string]bool `json:"agents"`
}

func (s *Controller) engineMcpPreferences() engineMcpPreferences {
	prefs := engineMcpPreferences{Agents: map[string]map[string]bool{}}
	raw, _ := os.ReadFile(filepath.Join(s.home, "agent-mcp.json"))
	_ = json.Unmarshal(raw, &prefs)
	if prefs.Agents == nil {
		prefs.Agents = map[string]map[string]bool{}
	}
	return prefs
}

type engineMcpEntry struct {
	Server      McpServer
	Source      string
	DisplayName string
	Icon        string
}

func (s *Controller) engineMcpEntries(agent string) map[string]engineMcpEntry {
	servers := map[string]engineMcpEntry{}
	for _, server := range s.mcpView() {
		servers[server.Name] = engineMcpEntry{Server: server, Source: "global"}
	}
	for _, server := range projectMcpServers(filepath.Join(s.workspaceRoot(), ".loopra", "mcp-servers.json")) {
		servers[server.Name] = engineMcpEntry{Server: server, Source: "project"}
	}
	if acp.IsExternal(agent) && s.connectors != nil {
		for _, conn := range s.connectors.Catalog().Connectors {
			if _, configured := servers[conn.ID]; configured || s.connectors.View(conn.ID).Status != connector.StatusConnected {
				continue
			}
			servers[conn.ID] = engineMcpEntry{Server: McpServer{Name: conn.ID, Type: "streamable"}, Source: "connector", DisplayName: conn.Name, Icon: conn.Icon}
		}
	}
	return servers
}

func (s *Controller) engineMcpSettings(w http.ResponseWriter, r *http.Request) {
	agent := r.URL.Query().Get("agentId")
	if agent == "" {
		agent = "native"
	}
	var servers map[string]engineMcpEntry
	if r.Method == http.MethodPut {
		var body struct {
			AgentID string `json:"agentId"`
			Name    string `json:"name"`
			Enabled *bool  `json:"enabled"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil || body.Name == "" || body.Enabled == nil {
			writeFail(w, http.StatusBadRequest, "MCP 配置不存在，请刷新后重试")
			return
		}
		if body.AgentID != "" {
			agent = body.AgentID
		}
		servers = s.engineMcpEntries(agent)
		if _, ok := servers[body.Name]; !ok {
			writeFail(w, http.StatusBadRequest, "MCP 配置不存在，请刷新后重试")
			return
		}
		s.state.files.Lock()
		prefs := s.engineMcpPreferences()
		if prefs.Agents[agent] == nil {
			prefs.Agents[agent] = map[string]bool{}
		}
		prefs.Agents[agent][body.Name] = *body.Enabled
		err := repository.WriteJSON(filepath.Join(s.home, "agent-mcp.json"), prefs)
		s.state.files.Unlock()
		if err != nil {
			writeFail(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	if servers == nil {
		servers = s.engineMcpEntries(agent)
	}
	choices := s.engineMcpPreferences().Agents[agent]
	useConfiguredDefault := !acp.IsExternal(agent)
	view := []map[string]any{}
	for _, entry := range servers {
		enabled, chosen := choices[entry.Server.Name]
		if !chosen && useConfiguredDefault {
			enabled = entry.Server.Enabled
		}
		item := map[string]any{"name": entry.Server.Name, "type": entry.Server.Type, "source": entry.Source, "configuredEnabled": entry.Server.Enabled, "enabled": enabled}
		if entry.Source == "connector" {
			item["displayName"], item["icon"] = entry.DisplayName, entry.Icon
		}
		view = append(view, item)
	}
	sort.Slice(view, func(i, j int) bool { return view[i]["name"].(string) < view[j]["name"].(string) })
	writeOK(w, http.StatusOK, view)
}
