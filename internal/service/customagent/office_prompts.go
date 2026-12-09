package customagent

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

//go:embed office_prompts.json
var defaultOfficePrompts []byte

// OfficePrompt is an editable draft shown on the office homepage.
type OfficePrompt struct {
	Label   string `json:"label"`
	Text    string `json:"text"`
	LabelEn string `json:"labelEn,omitempty"`
	TextEn  string `json:"textEn,omitempty"`
}

func defaultPromptsMap() (map[string][]OfficePrompt, error) {
	var presets map[string][]OfficePrompt
	if err := json.Unmarshal(defaultOfficePrompts, &presets); err != nil {
		return nil, fmt.Errorf("读取内置办公提示词: %w", err)
	}
	return presets, nil
}

func normalizePrompts(prompts []OfficePrompt, context string) ([]OfficePrompt, error) {
	if prompts == nil {
		return []OfficePrompt{}, nil
	}
	out := make([]OfficePrompt, 0, len(prompts))
	for i, prompt := range prompts {
		prompt.Label = strings.TrimSpace(prompt.Label)
		prompt.Text = strings.TrimSpace(prompt.Text)
		prompt.LabelEn = strings.TrimSpace(prompt.LabelEn)
		prompt.TextEn = strings.TrimSpace(prompt.TextEn)
		if prompt.Label == "" || prompt.Text == "" {
			return nil, fmt.Errorf("%s第 %d 条提示词缺少 label 或 text", context, i+1)
		}
		out = append(out, prompt)
	}
	return out, nil
}

func readExpertPromptsFile(path string) ([]OfficePrompt, bool, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("读取 %s: %w", filepath.Base(path), err)
	}
	var prompts []OfficePrompt
	if err := json.Unmarshal(data, &prompts); err != nil {
		return nil, false, fmt.Errorf("解析 %s: %w", filepath.Base(path), err)
	}
	if prompts == nil {
		return nil, false, fmt.Errorf("%s 必须是数组", filepath.Base(path))
	}
	normalized, err := normalizePrompts(prompts, filepath.Base(path)+" 中")
	if err != nil {
		return nil, false, err
	}
	return normalized, true, nil
}

// ReadOfficePrompts aggregates per-expert prompts.json files from <home>/experts/<id>/,
// seeded with built-in defaults, and still overlays legacy <home>/office-prompts.json if present.
func ReadOfficePrompts(home string) (map[string][]OfficePrompt, error) {
	presets, err := defaultPromptsMap()
	if err != nil {
		return nil, err
	}
	// Overlay per-expert prompts.json files.
	expertsDir := filepath.Join(home, "experts")
	if entries, err := os.ReadDir(expertsDir); err == nil {
		for _, entry := range entries {
			if !entry.IsDir() || !IsID(entry.Name()) {
				continue
			}
			prompts, exists, err := readExpertPromptsFile(filepath.Join(expertsDir, entry.Name(), promptsFileName))
			if err != nil {
				return nil, fmt.Errorf("专家 %s 的 %w", entry.Name(), err)
			}
			if exists {
				presets[entry.Name()] = prompts
			}
		}
	}
	// Legacy global override file remains supported for compatibility.
	data, err := os.ReadFile(filepath.Join(home, "office-prompts.json"))
	if errors.Is(err, os.ErrNotExist) {
		return presets, nil
	}
	if err != nil {
		return nil, fmt.Errorf("读取 office-prompts.json: %w", err)
	}

	var overrides map[string][]OfficePrompt
	if err := json.Unmarshal(data, &overrides); err != nil {
		return nil, fmt.Errorf("解析 office-prompts.json: %w", err)
	}
	if overrides == nil {
		return nil, errors.New("office-prompts.json 必须是以智能体 ID 为键的对象")
	}
	for id, prompts := range overrides {
		if !IsID(id) || prompts == nil {
			return nil, fmt.Errorf("office-prompts.json 中的键 %q 必须是智能体 ID，值须为数组", id)
		}
		normalized, err := normalizePrompts(prompts, fmt.Sprintf("office-prompts.json 中 %q 的", id))
		if err != nil {
			return nil, err
		}
		presets[id] = normalized
	}
	return presets, nil
}
