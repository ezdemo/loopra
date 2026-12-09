package controller

import (
	"embed"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	agentctx "google.golang.org/adk/v2/agent"
	"google.golang.org/adk/v2/tool/functiontool"

	"github.com/ezdemo/looprax/internal/infrastructure/fsutil"
	"github.com/ezdemo/looprax/internal/service/customagent"
	"github.com/ezdemo/looprax/internal/service/tools"
)

//go:embed builtin_skills/*/SKILL.md
var builtinSkills embed.FS

func (s *Controller) agentsSkillsRoot() string {
	if root := os.Getenv("LOOPRA_AGENTS_SKILLS_DIR"); root != "" {
		return root
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, ".agents", "skills")
}

func (s *Controller) globalSkillMetadata() []map[string]any {
	out := []map[string]any{}
	dirs, _ := builtinSkills.ReadDir("builtin_skills")
	for _, dir := range dirs {
		data, err := builtinSkills.ReadFile("builtin_skills/" + dir.Name() + "/SKILL.md")
		if err != nil {
			continue
		}
		name, description := skillFrontmatter(data, dir.Name())
		out = append(out, map[string]any{"name": name, "description": description, "scope": "@builtin-skills/" + dir.Name(), "runAs": "", "directoryName": dir.Name()})
	}
	for _, source := range []struct{ root, alias string }{{filepath.Join(s.home, "skills"), "@loopra-skills"}, {s.agentsSkillsRoot(), "@agents-skills"}} {
		if source.root == "" {
			continue
		}
		for _, entry := range scanSkills(source.root, source.alias) {
			out = append(out, map[string]any{"name": entry["name"], "description": entry["description"], "scope": entry["scope"], "runAs": "", "directoryName": entry["directoryName"]})
		}
	}
	if s.plugins != nil {
		for _, skill := range s.plugins.Skills() {
			out = append(out, map[string]any{"name": skill.Name, "description": skill.Description, "scope": "@plugin-skills/" + skill.PluginID, "runAs": "", "directoryName": skill.PluginID})
		}
	}
	kept := out[:0]
	for _, entry := range out {
		if s.skillAllowed(fmt.Sprint(entry["scope"])) {
			kept = append(kept, entry)
		}
	}
	if s.profile != nil {
		for _, entry := range s.expertSkillMetadataFor(s.profile) {
			kept = append(kept, map[string]any{
				"name": entry["name"], "description": entry["description"],
				"scope": entry["scope"], "runAs": "", "directoryName": entry["directoryName"],
			})
		}
	}
	return kept
}

func expandSkillPath(raw string) string {
	p := strings.TrimSpace(raw)
	if p == "" {
		return ""
	}
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if p == "~" {
				p = home
			} else {
				p = filepath.Join(home, p[2:])
			}
		}
	}
	return filepath.Clean(p)
}

// scanSkillSource scans either a single skill directory (containing SKILL.md directly)
// or a directory of skill subdirectories (containing */SKILL.md).
func scanSkillSource(root, alias string) []map[string]any {
	if root == "" {
		return nil
	}
	info, err := os.Stat(root)
	if err != nil || !info.IsDir() {
		return nil
	}
	if data, err := os.ReadFile(filepath.Join(root, "SKILL.md")); err == nil {
		dirName := filepath.Base(root)
		name, description := skillFrontmatter(data, dirName)
		return []map[string]any{{
			"name":          name,
			"description":   description,
			"scope":         alias + "/" + dirName,
			"runAs":         "",
			"directoryName": dirName,
			"path":          root,
			"mountAlias":    alias,
		}}
	}
	return scanSkills(root, alias)
}

func (s *Controller) expertSkillMetadataFor(profile *customagent.Agent) []map[string]any {
	if profile == nil {
		return []map[string]any{}
	}
	out := []map[string]any{}
	if s.agentStore != nil {
		if skillsDir := s.agentStore.SkillsDir(profile.ID); skillsDir != "" {
			out = append(out, scanSkills(skillsDir, "@expert-skills")...)
		}
	}
	for idx, raw := range profile.SkillPaths {
		root := expandSkillPath(raw)
		if root == "" {
			continue
		}
		alias := fmt.Sprintf("@expert-path-%d", idx)
		out = append(out, scanSkillSource(root, alias)...)
	}
	return out
}

func (s *Controller) expertSkillRootsFor(profile *customagent.Agent) []string {
	if profile == nil {
		return nil
	}
	var roots []string
	if s.agentStore != nil {
		if skillsDir := s.agentStore.SkillsDir(profile.ID); skillsDir != "" {
			if info, err := os.Stat(skillsDir); err == nil && info.IsDir() {
				roots = append(roots, skillsDir)
			}
		}
	}
	for _, raw := range profile.SkillPaths {
		if expanded := expandSkillPath(raw); expanded != "" {
			roots = append(roots, expanded)
		}
	}
	return roots
}

// skillAllowed 应用自定义智能体的技能允许清单；scope 为 nil（未设置清单）时全部放行。
// 专家目录自带技能（@expert-skills/*）与配置的技能包路径（@expert-path-*/*）始终放行。
func (s *Controller) skillAllowed(scope string) bool {
	if strings.HasPrefix(scope, "@expert-skills/") || strings.HasPrefix(scope, "@expert-path-") {
		return true
	}
	if s.profile == nil || s.profile.Skills == nil {
		return true
	}
	for _, allowed := range s.profile.Skills {
		if allowed == scope {
			return true
		}
	}
	return false
}

func (s *Controller) availableSkillMetadata() []map[string]any {
	out := s.globalSkillMetadata()
	if s.chatScoped() {
		return out
	}
	for _, entry := range scanSkills(filepath.Join(s.workspaceRoot(), ".loopra", "skills"), "@project-skills") {
		if !s.skillAllowed(fmt.Sprint(entry["scope"])) {
			continue
		}
		out = append(out, map[string]any{"name": entry["name"], "description": entry["description"], "scope": entry["scope"], "runAs": "", "directoryName": entry["directoryName"]})
	}
	return out
}

func (s *Controller) readSkill(name, path string) (string, error) {
	alias, relative, ok := strings.Cut(name, "/")
	if !ok || relative == "" || strings.ContainsAny(relative, `/\`) || relative == "." || relative == ".." {
		return "", fmt.Errorf("请使用技能清单中的完整标识")
	}
	if path == "" {
		path = "SKILL.md"
	}
	if alias == "@builtin-skills" {
		if path != "SKILL.md" {
			return "", fmt.Errorf("内置技能资源不存在")
		}
		data, err := builtinSkills.ReadFile("builtin_skills/" + relative + "/SKILL.md")
		return string(data), err
	}
	root := ""
	directDir := ""
	switch {
	case alias == "@loopra-skills":
		root = filepath.Join(s.home, "skills")
	case alias == "@agents-skills":
		root = s.agentsSkillsRoot()
	case alias == "@project-skills":
		root = filepath.Join(s.workspaceRoot(), ".loopra", "skills")
	case alias == "@expert-skills":
		if s.profile == nil || s.agentStore == nil {
			return "", fmt.Errorf("技能来源不存在")
		}
		root = s.agentStore.SkillsDir(s.profile.ID)
	case strings.HasPrefix(alias, "@expert-path-"):
		if s.profile == nil {
			return "", fmt.Errorf("技能来源不存在")
		}
		idx, err := strconv.Atoi(strings.TrimPrefix(alias, "@expert-path-"))
		if err != nil || idx < 0 || idx >= len(s.profile.SkillPaths) {
			return "", fmt.Errorf("技能来源不存在")
		}
		candidate := expandSkillPath(s.profile.SkillPaths[idx])
		if _, err := os.Stat(filepath.Join(candidate, "SKILL.md")); err == nil && filepath.Base(candidate) == relative {
			directDir = candidate
		} else {
			root = candidate
		}
	case alias == "@plugin-skills":
		if s.plugins == nil {
			return "", fmt.Errorf("技能来源不存在")
		}
		return s.plugins.ReadSkill(relative, path)
	default:
		return "", fmt.Errorf("技能来源不存在")
	}
	var directory string
	if directDir != "" {
		directory = directDir
	} else {
		if root == "" {
			return "", fmt.Errorf("技能来源不可用")
		}
		var err error
		directory, err = fsutil.MountedDirectory(root, relative)
		if err != nil {
			return "", err
		}
	}
	target, err := fsutil.SafeJoin(directory, path)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(target)
	if err != nil {
		if os.IsNotExist(err) {
			return "", missingSkillFile(directory, path)
		}
		return "", fmt.Errorf("技能文件 %q 不可读取", path)
	}
	if !info.Mode().IsRegular() {
		return "", missingSkillFile(directory, path)
	}
	if info.Size() > 4<<20 {
		return "", fmt.Errorf("技能文件超过 4 MiB")
	}
	data, err := os.ReadFile(target)
	return string(data), err
}

func (s *Controller) installSkillTools() {
	s.installMemoryTools()
	type readInput struct {
		Name string `json:"name" jsonschema:"清单中的完整标识，例如 @loopra-skills/find-skills"`
		Path string `json:"path,omitempty" jsonschema:"可选。省略则读取 SKILL.md。只能填该技能目录里已有文件的相对路径，例如 README.md 或 references/guide.txt。不要填目录，也不要猜测 SKILL.md 没点名的路径"`
	}
	read, _ := functiontool.New[readInput, map[string]any](functiontool.Config{Name: "skillread", Description: skillReadDescription}, func(ctx agentctx.Context, in readInput) (map[string]any, error) {
		if !s.skillAllowed(in.Name) {
			return nil, fmt.Errorf("技能 %s 不在当前智能体的可用范围", in.Name)
		}
		text, err := s.readSkill(in.Name, in.Path)
		if err != nil {
			return nil, err
		}
		return map[string]any{"name": in.Name, "content": text}, nil
	})
	list, _ := functiontool.New[struct{}, []map[string]any](functiontool.Config{Name: "skilllist", Description: "列出当前可用的内置、用户、通用和项目技能。"}, func(agentctx.Context, struct{}) ([]map[string]any, error) { return s.availableSkillMetadata(), nil })
	type searchInput struct {
		Query string `json:"query"`
	}
	search, _ := functiontool.New[searchInput, []map[string]any](functiontool.Config{Name: "skillsearch", Description: "按名称、描述和完整标识搜索当前可用技能。"}, func(ctx agentctx.Context, in searchInput) ([]map[string]any, error) {
		out := []map[string]any{}
		for _, entry := range s.availableSkillMetadata() {
			haystack := strings.ToLower(fmt.Sprint(entry["name"], " ", entry["description"], " ", entry["scope"]))
			match := true
			for _, word := range strings.Fields(strings.ToLower(in.Query)) {
				if !strings.Contains(haystack, word) {
					match = false
					break
				}
			}
			if match {
				out = append(out, entry)
			}
		}
		return out, nil
	})
	refresh, _ := functiontool.New[struct{}, []map[string]any](functiontool.Config{Name: "skillrefresh", Description: "重新扫描技能目录并返回最新清单。"}, func(agentctx.Context, struct{}) ([]map[string]any, error) { return s.availableSkillMetadata(), nil })
	for _, entry := range []tools.Tool{
		{Tool: read, Meta: tools.Metadata{Name: read.Name(), Description: read.Description(), ReadOnly: true, AutoApprove: true}},
		{Tool: list, Meta: tools.Metadata{Name: list.Name(), Description: list.Description(), ReadOnly: true, AutoApprove: true}},
		{Tool: search, Meta: tools.Metadata{Name: search.Name(), Description: search.Description(), ReadOnly: true, AutoApprove: true}},
		{Tool: refresh, Meta: tools.Metadata{Name: refresh.Name(), Description: refresh.Description(), ReadOnly: true, AutoApprove: true}},
	} {
		s.registry.Add(entry)
	}
}

const skillReadDescription = "读取技能规约。name 用清单中的完整标识。省略 path 读取 SKILL.md。path 只能是该技能目录内已存在的文件相对路径，且仅当 SKILL.md 点名了该文件时才传；必须是文件，不能是目录，不要猜测 references 这类路径。"

func missingSkillFile(directory, path string) error {
	names := skillFiles(directory)
	if len(names) == 0 {
		return fmt.Errorf("技能内没有文件 %q。省略 path 读取 SKILL.md；path 必须是技能目录内已存在的文件，不能是目录，不要猜测路径", path)
	}
	return fmt.Errorf("技能内没有文件 %q。可读取：%s。省略 path 即读取 SKILL.md；path 必须是其中的文件，不能是目录", path, strings.Join(names, ", "))
}

func skillFiles(directory string) []string {
	names := []string{}
	var walk func(string)
	walk = func(dir string) {
		if len(names) >= 40 {
			return
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, entry := range entries {
			if len(names) >= 40 {
				return
			}
			next := filepath.Join(dir, entry.Name())
			if entry.IsDir() {
				walk(next)
				continue
			}
			rel, err := filepath.Rel(directory, next)
			if err != nil {
				continue
			}
			names = append(names, filepath.ToSlash(rel))
		}
	}
	walk(directory)
	sort.Strings(names)
	return names
}

func nativeCommandMetadata() []map[string]any {
	out := []map[string]any{}
	for _, command := range []struct{ cmd, desc, args string }{
		{"/agree", "批准 HITL 待执行的工具调用", ""},
		{"/compact", "折叠历史消息（语义摘要）", ""},
		{"/continue", "让 AI 继续生成/推理（HITL 模式下等同于 /agree）", ""},
		{"/deny", "拒绝 HITL 待执行的工具调用", ""},
		{"/goal", "<create|status|pause|resume|done|block|complete|cancel>  管理当前会话 Goal", "create <目标> | status | done <步骤号> <证据>"},
		{"/help", "显示此帮助信息", ""},
		{"/hitl", "切换 HITL 模式（free/approval/auto）", ""},
		{"/init", "自动分析项目生成 loopra.md", ""},
		{"/plugin", "打开技能与插件中的插件页。来源是 npm 包名或 GitHub 地址，由 moejs 执行。插件可以提供工具和对话钩子，也可以 fetch 或用 node:fs 读写本机文件", "left-pad | @scope/pkg | github:owner/repo"},
		{"/sessions", "列出历史会话", ""},
	} {
		entry := map[string]any{"cmd": command.cmd, "desc": command.desc}
		if command.args != "" {
			entry["args"] = command.args
		}
		out = append(out, entry)
	}
	return out
}
