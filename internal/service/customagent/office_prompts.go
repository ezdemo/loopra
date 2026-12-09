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

// ReadOfficePrompts overlays local lists by agent ID. An empty list hides that
// agent's presets. The file is read on every request so edits need no restart.
func ReadOfficePrompts(home string) (map[string][]OfficePrompt, error) {
	var presets map[string][]OfficePrompt
	if err := json.Unmarshal(defaultOfficePrompts, &presets); err != nil {
		return nil, fmt.Errorf("读取内置办公提示词: %w", err)
	}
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
		for i, prompt := range prompts {
			prompt.Label = strings.TrimSpace(prompt.Label)
			prompt.Text = strings.TrimSpace(prompt.Text)
			prompt.LabelEn = strings.TrimSpace(prompt.LabelEn)
			prompt.TextEn = strings.TrimSpace(prompt.TextEn)
			if prompt.Label == "" || prompt.Text == "" {
				return nil, fmt.Errorf("office-prompts.json 中 %q 的第 %d 条提示词缺少 label 或 text", id, i+1)
			}
			prompts[i] = prompt
		}
		presets[id] = prompts
	}
	return presets, nil
}
