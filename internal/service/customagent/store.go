// Package customagent 管理用户自定义智能体与专家定义的目录化持久化与校验。
// 每个专家保存在 <home>/experts/<id>/ 目录下，包含 expert.json、INSTRUCTIONS.md、
// prompts.json、knowledge/ 与 skills/；专家 id 同时是它的工作区 hash。
package customagent

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/ezdemo/looprax/internal/repository"
	"github.com/ezdemo/looprax/internal/service/tools"
)

// ErrNotFound 表示目标智能体不存在。
var ErrNotFound = errors.New("智能体不存在")

// ErrStorage 包装专家目录文件的读写与解析失败，调用方据此区分校验错误。
var ErrStorage = errors.New("智能体配置读写失败")

const (
	nameMaxRunes        = 40
	instructionMaxRunes = 20000
	reservedName        = "纯聊天"
	iconMaxBytes        = 128 << 10
	iconMaxRunes        = 32
	skillPathsMax       = 20

	expertsDirName       = "experts"
	manifestFileName     = "expert.json"
	instructionsFileName = "INSTRUCTIONS.md"
	promptsFileName      = "prompts.json"
	knowledgeDirName     = "knowledge"
	skillsDirName        = "skills"
)

var idPattern = regexp.MustCompile(`^agent_[0-9a-f]{12}$`)

// iconImagePattern 限定图标 data URL 的图片类型，覆盖 <img> 可渲染的常见格式；
// 图标经 <img> 渲染，SVG 中的脚本在该上下文不会执行。
var iconImagePattern = regexp.MustCompile(`^data:image/(?:png|jpeg|gif|webp|avif|apng|bmp|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,`)

// Agent 是一个自定义智能体/专家定义。Tools、Skills 与 Connectors 为 nil 表示不限制。
// Icon 为空表示使用默认图标，否则是 Emoji/内置图标名或 data URL 图片。
type Agent struct {
	ID             string         `json:"id"`
	Name           string         `json:"name"`
	Instruction    string         `json:"instruction"`
	ProjectHash    string         `json:"projectHash"`
	Icon           string         `json:"icon"`
	Tools          []string       `json:"tools"`
	Skills         []string       `json:"skills"`
	SkillPaths     []string       `json:"skillPaths,omitempty"`
	Connectors     []string       `json:"connectors"`
	OfficePreset   string         `json:"officePreset,omitempty"`
	Prompts        []OfficePrompt `json:"prompts,omitempty"`
	Dir            string         `json:"dir,omitempty"`
	KnowledgeCount int            `json:"knowledgeCount,omitempty"`
	CreatedAt      int64          `json:"createdAt"`
	UpdatedAt      int64          `json:"updatedAt"`
}

// expertManifest is the on-disk schema for <home>/experts/<id>/expert.json.
// Instruction is stored in INSTRUCTIONS.md; the field here is only a read fallback.
type expertManifest struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Instruction  string   `json:"instruction,omitempty"`
	ProjectHash  string   `json:"projectHash,omitempty"`
	Icon         string   `json:"icon,omitempty"`
	Tools        []string `json:"tools"`
	Skills       []string `json:"skills"`
	SkillPaths   []string `json:"skillPaths,omitempty"`
	Connectors   []string `json:"connectors"`
	OfficePreset string   `json:"officePreset,omitempty"`
	CreatedAt    int64    `json:"createdAt"`
	UpdatedAt    int64    `json:"updatedAt"`
}

// Input 是创建与全量替换共用的可编辑字段。
type Input struct {
	Name        string
	Instruction string
	ProjectHash string
	Icon        string
	Tools       []string
	Skills      []string
	SkillPaths  []string
	Connectors  []string
	// Prompts 为 nil 时，更新操作保留已有 prompts.json，创建操作写入空数组。
	Prompts *[]OfficePrompt
}

// IsID 报告字符串是否是自定义智能体或内置专家 id（同时作为工作区 hash 使用）。
func IsID(id string) bool {
	return idPattern.MatchString(id) || IsOfficePreset(id)
}

// CheckProject 校验绑定的项目 hash 是否能解析到已注册项目。
type CheckProject func(hash string) error

// Store 串行化专家目录的读改写、内置专家释放与旧配置迁移。
type Store struct {
	mu   sync.Mutex
	home string
}

func New(home string) *Store {
	return &Store{home: home}
}

// ExpertsRoot 返回所有专家目录的根路径 <home>/experts。
func (s *Store) ExpertsRoot() string {
	return filepath.Join(s.home, expertsDirName)
}

// Dir 返回指定专家的根目录；非法 id 返回空串。
func (s *Store) Dir(id string) string {
	if !IsID(id) {
		return ""
	}
	return filepath.Join(s.home, expertsDirName, id)
}

// KnowledgeDir 返回专家专属 Markdown 知识库目录 <home>/experts/<id>/knowledge。
func (s *Store) KnowledgeDir(id string) string {
	dir := s.Dir(id)
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, knowledgeDirName)
}

// SkillsDir 返回专家目录内自带技能目录 <home>/experts/<id>/skills。
func (s *Store) SkillsDir(id string) string {
	dir := s.Dir(id)
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, skillsDirName)
}

func (s *Store) legacyPath() string {
	return filepath.Join(s.home, "agents.json")
}

// migrateLegacyLocked 把旧版 <home>/agents.json 迁移为 <home>/experts/<id>/ 目录结构。
func (s *Store) migrateLegacyLocked() error {
	legacy := s.legacyPath()
	data, err := os.ReadFile(legacy)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("%w: %w", ErrStorage, err)
	}
	var agents []*Agent
	if err := json.Unmarshal(data, &agents); err != nil {
		return fmt.Errorf("%w: %w", ErrStorage, err)
	}
	// Best-effort read of legacy office-prompts.json to migrate per-agent prompts.
	var legacyPrompts map[string][]OfficePrompt
	if raw, err := os.ReadFile(filepath.Join(s.home, "office-prompts.json")); err == nil {
		_ = json.Unmarshal(raw, &legacyPrompts)
	}
	for _, agent := range agents {
		if agent == nil || !IsID(agent.ID) {
			continue
		}
		if _, err := os.Stat(filepath.Join(s.Dir(agent.ID), manifestFileName)); err == nil {
			continue
		}
		prompts := []OfficePrompt{}
		if p, ok := legacyPrompts[agent.ID]; ok && p != nil {
			if normalized, err := normalizePrompts(p, ""); err == nil {
				prompts = normalized
			}
		}
		if err := s.writeAgentDirLocked(agent, prompts, true); err != nil {
			return err
		}
	}
	_ = os.Rename(legacy, legacy+".migrated")
	return nil
}

// ensureOfficePresetsLocked 确保内置 5 个办公专家释放到 <home>/experts/agent_office_<key>/。
func (s *Store) ensureOfficePresetsLocked() error {
	defaults, err := defaultPromptsMap()
	if err != nil {
		return fmt.Errorf("%w: %w", ErrStorage, err)
	}
	for _, role := range officeRoles {
		id := role.id()
		if _, err := os.Stat(filepath.Join(s.Dir(id), manifestFileName)); err == nil {
			agent, err := s.loadAgentDirLocked(id)
			if err != nil {
				return err
			}
			if agent.Icon != "" && (agent.Icon == officeLegacyIcons[role.key] || isReplacedOfficeIcon(role.key, agent.Icon)) {
				agent.Icon = role.icon
				if err := s.writeAgentDirLocked(agent, nil, false); err != nil {
					return err
				}
			}
			continue
		}
		prompts := defaults[id]
		if prompts == nil {
			prompts = []OfficePrompt{}
		}
		if err := s.writeAgentDirLocked(role.agent(), prompts, true); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) ensureAgentExistsLocked(id string) (*Agent, error) {
	if IsOfficePreset(id) {
		if err := s.ensureOfficePresetsLocked(); err != nil {
			return nil, err
		}
	} else {
		if err := s.migrateLegacyLocked(); err != nil {
			return nil, err
		}
	}
	agent, err := s.loadAgentDirLocked(id)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNotFound
	}
	return agent, err
}

func (s *Store) loadAgentDirLocked(id string) (*Agent, error) {
	dir := s.Dir(id)
	if dir == "" {
		return nil, os.ErrNotExist
	}
	manifestPath := filepath.Join(dir, manifestFileName)
	data, err := os.ReadFile(manifestPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, os.ErrNotExist
		}
		return nil, fmt.Errorf("%w: %w", ErrStorage, err)
	}
	var m expertManifest
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, fmt.Errorf("%w: %w", ErrStorage, err)
	}
	instruction := m.Instruction
	if rawInst, err := os.ReadFile(filepath.Join(dir, instructionsFileName)); err == nil {
		instruction = string(rawInst)
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("%w: %w", ErrStorage, err)
	}
	prompts, exists, err := readExpertPromptsFile(filepath.Join(dir, promptsFileName))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrStorage, err)
	}
	if !exists {
		prompts = nil
	}
	knowledgeFiles, err := listKnowledgeDir(filepath.Join(dir, knowledgeDirName))
	if err != nil {
		return nil, err
	}
	return &Agent{
		ID:             id,
		Name:           m.Name,
		Instruction:    instruction,
		ProjectHash:    m.ProjectHash,
		Icon:           m.Icon,
		Tools:          m.Tools,
		Skills:         m.Skills,
		SkillPaths:     m.SkillPaths,
		Connectors:     m.Connectors,
		OfficePreset:   m.OfficePreset,
		Prompts:        prompts,
		Dir:            dir,
		KnowledgeCount: len(knowledgeFiles),
		CreatedAt:      m.CreatedAt,
		UpdatedAt:      m.UpdatedAt,
	}, nil
}

func (s *Store) writeAgentDirLocked(agent *Agent, prompts []OfficePrompt, writePrompts bool) error {
	dir := s.Dir(agent.ID)
	if dir == "" {
		return fmt.Errorf("%w: 无效专家 ID %q", ErrStorage, agent.ID)
	}
	for _, sub := range []string{dir, filepath.Join(dir, knowledgeDirName), filepath.Join(dir, skillsDirName)} {
		if err := os.MkdirAll(sub, 0o755); err != nil {
			return fmt.Errorf("%w: %w", ErrStorage, err)
		}
	}
	manifest := expertManifest{
		ID:           agent.ID,
		Name:         agent.Name,
		ProjectHash:  agent.ProjectHash,
		Icon:         agent.Icon,
		Tools:        agent.Tools,
		Skills:       agent.Skills,
		SkillPaths:   agent.SkillPaths,
		Connectors:   agent.Connectors,
		OfficePreset: agent.OfficePreset,
		CreatedAt:    agent.CreatedAt,
		UpdatedAt:    agent.UpdatedAt,
	}
	if err := repository.WriteJSON(filepath.Join(dir, manifestFileName), manifest); err != nil {
		return fmt.Errorf("%w: %w", ErrStorage, err)
	}
	if err := repository.WriteFile(filepath.Join(dir, instructionsFileName), []byte(agent.Instruction)); err != nil {
		return fmt.Errorf("%w: %w", ErrStorage, err)
	}
	if writePrompts {
		if prompts == nil {
			prompts = []OfficePrompt{}
		}
		if err := repository.WriteJSON(filepath.Join(dir, promptsFileName), prompts); err != nil {
			return fmt.Errorf("%w: %w", ErrStorage, err)
		}
	}
	return nil
}

func (s *Store) listCustomLocked() ([]*Agent, error) {
	if err := s.migrateLegacyLocked(); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(s.ExpertsRoot())
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrStorage, err)
	}
	var agents []*Agent
	for _, entry := range entries {
		if !entry.IsDir() || !idPattern.MatchString(entry.Name()) {
			continue
		}
		agent, err := s.loadAgentDirLocked(entry.Name())
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		agents = append(agents, agent)
	}
	sort.Slice(agents, func(i, j int) bool {
		if agents[i].CreatedAt != agents[j].CreatedAt {
			return agents[i].CreatedAt < agents[j].CreatedAt
		}
		return agents[i].ID < agents[j].ID
	})
	return agents, nil
}

// List 按创建顺序返回全部自定义智能体（不含内置办公专家）。
func (s *Store) List() ([]*Agent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.listCustomLocked()
}

// ListOfficePresets 释放并返回内置办公专家目录定义。
func (s *Store) ListOfficePresets() ([]*Agent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureOfficePresetsLocked(); err != nil {
		return nil, err
	}
	presets := make([]*Agent, 0, len(officeRoles))
	for _, role := range officeRoles {
		agent, err := s.loadAgentDirLocked(role.id())
		if err != nil {
			return nil, err
		}
		presets = append(presets, agent)
	}
	return presets, nil
}

// Get 返回指定智能体或内置专家；不存在返回 nil 且无错误。
func (s *Store) Get(id string) (*Agent, error) {
	if !IsID(id) {
		return nil, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if IsOfficePreset(id) {
		if err := s.ensureOfficePresetsLocked(); err != nil {
			return nil, err
		}
		agent, err := s.loadAgentDirLocked(id)
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return agent, err
	}
	if err := s.migrateLegacyLocked(); err != nil {
		return nil, err
	}
	agent, err := s.loadAgentDirLocked(id)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	return agent, err
}

// Create 校验并创建一个专家目录，id 与创建时间由 Store 生成。
func (s *Store) Create(in Input, now int64, check CheckProject) (*Agent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	agents, err := s.listCustomLocked()
	if err != nil {
		return nil, err
	}
	if err := validate(in, agents, "", check); err != nil {
		return nil, err
	}
	skillPaths, err := normalizeSkillPaths(in.SkillPaths)
	if err != nil {
		return nil, err
	}
	prompts := []OfficePrompt{}
	if in.Prompts != nil {
		prompts, err = normalizePrompts(*in.Prompts, "快速启动预设")
		if err != nil {
			return nil, err
		}
	}
	agent := &Agent{
		ID:          newID(),
		Name:        strings.TrimSpace(in.Name),
		Instruction: in.Instruction,
		ProjectHash: strings.TrimSpace(in.ProjectHash),
		Icon:        strings.TrimSpace(in.Icon),
		Tools:       normalizeNames(in.Tools, true),
		Skills:      normalizeNames(in.Skills, false),
		SkillPaths:  skillPaths,
		Connectors:  normalizeNames(in.Connectors, false),
		Prompts:     prompts,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	agent.Dir = s.Dir(agent.ID)
	if err := s.writeAgentDirLocked(agent, prompts, true); err != nil {
		return nil, err
	}
	return agent, nil
}

// Update 全量替换可编辑字段并刷新 updatedAt，id、officePreset 与 createdAt 保持不变。
func (s *Store) Update(id string, in Input, now int64, check CheckProject) (*Agent, error) {
	if !IsID(id) {
		return nil, ErrNotFound
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	existing, err := s.ensureAgentExistsLocked(id)
	if err != nil {
		return nil, err
	}
	peers, err := s.listCustomLocked()
	if err != nil {
		return nil, err
	}
	if existing.OfficePreset != "" {
		in.ProjectHash = ""
	}
	if err := validate(in, peers, id, check); err != nil {
		return nil, err
	}
	skillPaths, err := normalizeSkillPaths(in.SkillPaths)
	if err != nil {
		return nil, err
	}
	writePrompts := false
	prompts := existing.Prompts
	if in.Prompts != nil {
		prompts, err = normalizePrompts(*in.Prompts, "快速启动预设")
		if err != nil {
			return nil, err
		}
		writePrompts = true
	}
	existing.Name = strings.TrimSpace(in.Name)
	existing.Instruction = in.Instruction
	existing.ProjectHash = strings.TrimSpace(in.ProjectHash)
	existing.Icon = strings.TrimSpace(in.Icon)
	existing.Tools = normalizeNames(in.Tools, true)
	existing.Skills = normalizeNames(in.Skills, false)
	existing.SkillPaths = skillPaths
	existing.Connectors = normalizeNames(in.Connectors, false)
	existing.Prompts = prompts
	existing.UpdatedAt = now
	if err := s.writeAgentDirLocked(existing, prompts, writePrompts); err != nil {
		return nil, err
	}
	return existing, nil
}

// Delete 移除专家目录；不存在时返回 ErrNotFound。
func (s *Store) Delete(id string) error {
	if !IsID(id) {
		return ErrNotFound
	}
	if IsOfficePreset(id) {
		return errors.New("内置专家不可删除")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.migrateLegacyLocked(); err != nil {
		return err
	}
	dir := s.Dir(id)
	if _, err := os.Stat(filepath.Join(dir, manifestFileName)); errors.Is(err, os.ErrNotExist) {
		return ErrNotFound
	} else if err != nil {
		return fmt.Errorf("%w: %w", ErrStorage, err)
	}
	if err := os.RemoveAll(dir); err != nil {
		return fmt.Errorf("%w: %w", ErrStorage, err)
	}
	return nil
}

func validate(in Input, agents []*Agent, selfID string, check CheckProject) error {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return errors.New("名称不能为空")
	}
	if utf8.RuneCountInString(name) > nameMaxRunes {
		return fmt.Errorf("名称最长 %d 个字符", nameMaxRunes)
	}
	if name == reservedName {
		return fmt.Errorf("名称不能与内置智能体「%s」重复", reservedName)
	}
	for _, agent := range agents {
		if agent.ID != selfID && strings.EqualFold(agent.Name, name) {
			return fmt.Errorf("名称「%s」已被其他智能体使用", name)
		}
	}
	if utf8.RuneCountInString(in.Instruction) > instructionMaxRunes {
		return fmt.Errorf("角色与要求最长 %d 个字符", instructionMaxRunes)
	}
	if project := strings.TrimSpace(in.ProjectHash); project != "" && check != nil {
		if err := check(project); err != nil {
			return err
		}
	}
	return checkIcon(strings.TrimSpace(in.Icon))
}

func normalizeSkillPaths(paths []string) ([]string, error) {
	if len(paths) == 0 {
		return nil, nil
	}
	out := make([]string, 0, len(paths))
	seen := map[string]bool{}
	for _, raw := range paths {
		p := strings.TrimSpace(raw)
		if p == "" {
			continue
		}
		if strings.ContainsRune(p, 0) {
			return nil, errors.New("技能包路径包含非法字符")
		}
		if seen[p] {
			continue
		}
		seen[p] = true
		out = append(out, p)
		if len(out) > skillPathsMax {
			return nil, fmt.Errorf("技能包路径最多配置 %d 个", skillPathsMax)
		}
	}
	if len(out) == 0 {
		return nil, nil
	}
	return out, nil
}

// checkIcon 允许空值、Emoji 或内置图标名等短文本，以及一张不超过
// iconMaxBytes 的 data URL 图片。
func checkIcon(icon string) error {
	if icon == "" {
		return nil
	}
	if strings.HasPrefix(icon, "data:") {
		prefix := iconImagePattern.FindString(icon)
		if prefix == "" {
			return errors.New("图标仅支持 PNG / JPEG / GIF / WebP / AVIF / APNG / BMP / ICO / SVG 图片")
		}
		raw, err := base64.StdEncoding.DecodeString(icon[len(prefix):])
		if err != nil {
			return errors.New("图标图片不是有效的 base64 数据")
		}
		if len(raw) > iconMaxBytes {
			return fmt.Errorf("图标图片不能超过 %dKB", iconMaxBytes>>10)
		}
		return nil
	}
	if utf8.RuneCountInString(icon) > iconMaxRunes {
		return fmt.Errorf("图标文本最长 %d 个字符", iconMaxRunes)
	}
	return nil
}

// normalizeNames 去掉空白与重复项；resolve 为 true 时按工具名规范归一。
// nil 输入保持 nil，表示「不限制」。
func normalizeNames(names []string, resolve bool) []string {
	if names == nil {
		return nil
	}
	out := make([]string, 0, len(names))
	seen := map[string]bool{}
	for _, name := range names {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		if resolve {
			name = tools.ResolveName(name)
		}
		if seen[name] {
			continue
		}
		seen[name] = true
		out = append(out, name)
	}
	return out
}

func newID() string {
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		panic(err)
	}
	return "agent_" + hex.EncodeToString(buf)
}
