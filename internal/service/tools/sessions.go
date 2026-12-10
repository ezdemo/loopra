package tools

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/ezdemo/looprax/adk/session/jsonl"
	adkagent "google.golang.org/adk/v2/agent"
	"google.golang.org/adk/v2/tool/functiontool"
)

// sessionRef 指向一个可检索的会话记录。Dir 仅办公会话有，
// 是用户文件（产出文档等）所在的工作目录。
type sessionRef struct {
	ID      string
	App     string
	Kind    string // office 或 workspace
	Title   string
	Path    string // .jsonl 路径
	Dir     string
	Updated time.Time
}

// discoverSessions 枚举 home 下所有工作区会话与办公会话。
// self 用于在结果里标注当前会话，不排除它。
func discoverSessions(home string) []sessionRef {
	var out []sessionRef
	seen := map[string]bool{}
	add := func(ref sessionRef) {
		if ref.ID == "" || seen[ref.Kind+"/"+ref.ID] {
			return
		}
		seen[ref.Kind+"/"+ref.ID] = true
		if info, err := os.Stat(ref.Path); err == nil {
			ref.Updated = info.ModTime()
		}
		if ref.Title == "" {
			ref.Title = readSessionTitle(ref.Path)
		}
		out = append(out, ref)
	}
	// 办公会话：<home>/work/office-*/.loopra/<id>.jsonl
	work := filepath.Join(home, "work")
	if entries, err := os.ReadDir(work); err == nil {
		for _, entry := range entries {
			if !entry.IsDir() || !strings.HasPrefix(entry.Name(), "office-") {
				continue
			}
			id := entry.Name()
			dir := filepath.Join(work, id)
			add(sessionRef{
				ID:   id,
				Kind: "office",
				Path: filepath.Join(dir, jsonl.OfficeStateDir, jsonl.SanitizeName(id)+".jsonl"),
				Dir:  dir,
			})
		}
	}
	// 工作区会话：<home>/workspace/<app>/sessions/<id>.jsonl
	ws := filepath.Join(home, "workspace")
	if apps, err := os.ReadDir(ws); err == nil {
		for _, app := range apps {
			if !app.IsDir() {
				continue
			}
			dir := filepath.Join(ws, app.Name(), "sessions")
			entries, err := os.ReadDir(dir)
			if err != nil {
				continue
			}
			for _, entry := range entries {
				if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".jsonl") {
					continue
				}
				id := strings.TrimSuffix(entry.Name(), ".jsonl")
				add(sessionRef{
					ID:   id,
					App:  app.Name(),
					Kind: "workspace",
					Path: filepath.Join(dir, entry.Name()),
				})
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Updated.After(out[j].Updated) })
	return out
}

func readSessionTitle(logPath string) string {
	metaPath := strings.TrimSuffix(logPath, ".jsonl") + ".meta"
	data, err := os.ReadFile(metaPath)
	if err != nil {
		return ""
	}
	var meta map[string]any
	if json.Unmarshal(data, &meta) != nil {
		return ""
	}
	title, _ := meta["title"].(string)
	return strings.TrimSpace(title)
}

type sessionRow struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// readSessionRows 读取可见对话行（跳过隐藏与无角色行），只保留 role/content 文本。
func readSessionRows(path string) ([]sessionRow, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var rows []sessionRow
	for _, line := range strings.Split(string(data), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var row map[string]any
		if json.Unmarshal([]byte(line), &row) != nil || row == nil {
			continue
		}
		if row["web_hidden"] == true {
			continue
		}
		role, _ := row["role"].(string)
		if role == "" {
			continue
		}
		content, _ := row["content"].(string)
		if content == "" {
			continue
		}
		rows = append(rows, sessionRow{Role: role, Content: content})
	}
	return rows, nil
}

func snippet(content, term string, width int) string {
	lower := strings.ToLower(content)
	idx := strings.Index(lower, strings.ToLower(term))
	if idx < 0 {
		return ""
	}
	start := max(0, idx-width/2)
	end := min(len(content), idx+len(term)+width/2)
	// 按 rune 边界截断，避免切断多字节字符。
	for start > 0 && (content[start]&0xC0) == 0x80 {
		start++
	}
	for end < len(content) && (content[end]&0xC0) == 0x80 {
		end++
	}
	out := content[start:end]
	if start > 0 {
		out = "…" + out
	}
	if end < len(content) {
		out += "…"
	}
	return out
}

const sessionSearchDescription = `检索本机其他会话的聊天记录与产出位置，用于了解别的会话聊了什么、产出了什么。
action=list（默认）：列出全部会话，含 id、kind（office/workspace）、标题、更新时间和办公会话的文件目录。
action=search：必须提供 query（空格分隔多个关键词），在所有会话的消息正文里检索，返回匹配的会话、角色和片段。
action=read：必须提供 id，按时间顺序返回该会话的对话正文（用户与助手消息），配合 offset/limit 分页，默认返回最近 20 条。
action=files：必须提供 id，列出办公会话工作目录里的用户文件（产出文档等）。`

type sessionSearchInput struct {
	Action string `json:"action,omitempty" jsonschema:"list、search、read 或 files，默认 list"`
	Query  string `json:"query,omitempty" jsonschema:"search 时必填，空格分隔的关键词，全部命中才算匹配"`
	ID     string `json:"id,omitempty" jsonschema:"read、files 时必填，使用 list 或 search 结果里的会话 id"`
	Offset int    `json:"offset,omitempty" jsonschema:"read 分页偏移（按消息条数），默认 0；负数表示从末尾倒数"`
	Limit  int    `json:"limit,omitempty" jsonschema:"read 每页条数，默认 20，最多 50"`
}

// SessionSearchTools 提供跨会话检索工具，供办公模式了解其他会话的
// 聊天内容与产出。所有操作只读。
func SessionSearchTools(home string) []Tool {
	search, _ := functiontool.New[sessionSearchInput, map[string]any](
		functiontool.Config{Name: "session_search", Description: sessionSearchDescription},
		func(ctx adkagent.Context, in sessionSearchInput) (map[string]any, error) {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			return runSessionSearch(home, in)
		})
	return []Tool{{search, Metadata{
		Name:        "session_search",
		Description: "检索其他会话的聊天记录与产出文件",
		ReadOnly:    true,
		AutoApprove: true,
		Chat:        true,
	}}}
}

type sessionFileEntry struct {
	Path    string `json:"path"`
	Size    int64  `json:"size"`
	Updated string `json:"updated"`
}

func runSessionSearch(home string, in sessionSearchInput) (map[string]any, error) {
	action := in.Action
	if action == "" {
		action = "list"
	}
	if in.Offset < 0 && action != "read" || in.Limit < 0 || in.Limit > 50 {
		return nil, fmt.Errorf("offset/limit 参数不合法")
	}
	sessions := discoverSessions(home)
	find := func(id string) *sessionRef {
		for i := range sessions {
			if sessions[i].ID == id {
				return &sessions[i]
			}
		}
		return nil
	}
	switch action {
	case "list":
		type entry struct {
			ID      string `json:"id"`
			Kind    string `json:"kind"`
			Title   string `json:"title,omitempty"`
			Updated string `json:"updated,omitempty"`
			Dir     string `json:"dir,omitempty"`
		}
		out := make([]entry, 0, len(sessions))
		for _, ref := range sessions {
			e := entry{ID: ref.ID, Kind: ref.Kind, Title: ref.Title, Dir: ref.Dir}
			if !ref.Updated.IsZero() {
				e.Updated = ref.Updated.Format("2006-01-02 15:04")
			}
			out = append(out, e)
		}
		return map[string]any{"sessions": out, "total": len(out)}, nil
	case "search":
		query := strings.TrimSpace(in.Query)
		if query == "" {
			return nil, fmt.Errorf("search 必须提供 query")
		}
		terms := strings.Fields(query)
		type match struct {
			ID      string `json:"id"`
			Kind    string `json:"kind"`
			Title   string `json:"title,omitempty"`
			Role    string `json:"role"`
			Snippet string `json:"snippet"`
		}
		var matches []match
		hitSessions := map[string]int{}
		for _, ref := range sessions {
			rows, err := readSessionRows(ref.Path)
			if err != nil {
				continue
			}
			for _, row := range rows {
				matchedAll := true
				var snip string
				for _, term := range terms {
					s := snippet(row.Content, term, 120)
					if s == "" {
						matchedAll = false
						break
					}
					if snip == "" {
						snip = s
					}
				}
				if !matchedAll {
					continue
				}
				if hitSessions[ref.ID] >= 3 {
					continue // 每个会话最多 3 条，避免单会话刷屏
				}
				hitSessions[ref.ID]++
				matches = append(matches, match{ID: ref.ID, Kind: ref.Kind, Title: ref.Title, Role: row.Role, Snippet: snip})
				if len(matches) >= 30 {
					break
				}
			}
			if len(matches) >= 30 {
				break
			}
		}
		return map[string]any{"matches": matches, "total": len(matches), "hint": "用 action=read 加 id 查看完整对话"}, nil
	case "read":
		ref := find(in.ID)
		if ref == nil {
			return nil, fmt.Errorf("会话不存在: %s", in.ID)
		}
		rows, err := readSessionRows(ref.Path)
		if err != nil {
			return nil, err
		}
		limit := in.Limit
		if limit == 0 {
			limit = 20
		}
		total := len(rows)
		start := in.Offset
		if start < 0 {
			start = max(0, total+start)
		}
		if in.Offset == 0 {
			// 默认读最近的一页。
			start = max(0, total-limit)
		}
		start = min(start, total)
		end := min(total, start+limit)
		out := map[string]any{
			"id": ref.ID, "kind": ref.Kind, "title": ref.Title,
			"messages": rows[start:end],
			"total":    total, "start": start, "end": end,
		}
		if ref.Dir != "" {
			out["dir"] = ref.Dir
		}
		return out, nil
	case "files":
		ref := find(in.ID)
		if ref == nil {
			return nil, fmt.Errorf("会话不存在: %s", in.ID)
		}
		if ref.Dir == "" {
			return nil, fmt.Errorf("该会话不是办公会话，没有工作目录")
		}
		var files []sessionFileEntry
		root := filepath.Clean(ref.Dir)
		err := filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
			if err != nil {
				return nil
			}
			rel, _ := filepath.Rel(root, path)
			if info.IsDir() {
				if info.Name() == jsonl.OfficeStateDir || strings.HasPrefix(info.Name(), ".") {
					return filepath.SkipDir
				}
				return nil
			}
			if strings.HasPrefix(info.Name(), ".") {
				return nil
			}
			files = append(files, sessionFileEntry{Path: rel, Size: info.Size(), Updated: info.ModTime().Format("2006-01-02 15:04")})
			if len(files) >= 100 {
				return fmt.Errorf("stop")
			}
			return nil
		})
		if err != nil && err.Error() != "stop" {
			return nil, err
		}
		return map[string]any{"id": ref.ID, "dir": ref.Dir, "files": files, "hint": "用 read 工具以绝对路径读取文件内容"}, nil
	}
	return nil, fmt.Errorf("未知 action: %s（支持 list/search/read/files）", action)
}
