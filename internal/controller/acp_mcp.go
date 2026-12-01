package controller

import (
	"maps"
	"slices"

	"github.com/ezdemo/looprax/internal/infrastructure/logging"
)

// acpMcpServers 只透传该 Agent 明确启用且可转换的 MCP 定义。
func (s *Controller) acpMcpServers(agentID string) []any {
	choices := s.engineMcpPreferences().Agents[agentID]
	if len(choices) == 0 {
		return []any{}
	}
	merged := s.engineMcpEntries(agentID)
	out := make([]any, 0, len(merged))
	for _, name := range slices.Sorted(maps.Keys(merged)) {
		if !choices[name] {
			continue
		}
		entry := merged[name]
		if entry.Source == "connector" {
			definition, err := s.state.connectorRelay.definition(s.state.root, agentID, name)
			if err != nil {
				logging.Warnf("acp", "connector relay %s: %v", name, err)
				continue
			}
			out = append(out, definition)
			continue
		}
		if definition, ok := acpMcpDefinition(name, entry.Server); ok {
			out = append(out, definition)
		}
	}
	return out
}

// acpMcpDefinition 把 Loopra 的 MCP 定义转换成 ACP 会话参数
// （Java AcpMcpServers.toAcp）。
func acpMcpDefinition(name string, server McpServer) (map[string]any, bool) {
	if name == "" {
		return nil, false
	}
	kind := server.Type
	if kind == "" {
		if server.Command == "" {
			kind = "http"
		} else {
			kind = "stdio"
		}
	}
	switch kind {
	case "stdio":
		if server.Command == "" {
			return nil, false
		}
		definition := map[string]any{
			"name": name, "command": server.Command,
			"args": append([]string{}, server.Args...),
		}
		if len(server.Env) > 0 {
			definition["env"] = mcpKeyValues(server.Env)
		}
		return definition, true
	case "http", "streamable", "streamable-http", "streamable_stateless":
		if server.URL == "" {
			return nil, false
		}
		return map[string]any{
			"type": "http", "name": name, "url": server.URL,
			"headers": mcpKeyValues(server.Headers),
		}, true
	case "sse":
		if server.URL == "" {
			return nil, false
		}
		return map[string]any{
			"type": "sse", "name": name, "url": server.URL,
			"headers": mcpKeyValues(server.Headers),
		}, true
	default:
		return nil, false
	}
}

// mcpKeyValues 把 map 渲染成 ACP 的 [{name,value}] 数组。
func mcpKeyValues(values map[string]string) []any {
	out := make([]any, 0, len(values))
	for _, key := range slices.Sorted(maps.Keys(values)) {
		out = append(out, map[string]any{"name": key, "value": values[key]})
	}
	return out
}
