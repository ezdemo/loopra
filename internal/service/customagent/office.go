package customagent

import (
	_ "embed"
	"encoding/base64"
)

//go:embed office-icons/general.webp
var officeGeneralIcon []byte

//go:embed office-icons/writer.webp
var officeWriterIcon []byte

//go:embed office-icons/reviewer.webp
var officeReviewerIcon []byte

//go:embed office-icons/meeting.webp
var officeMeetingIcon []byte

//go:embed office-icons/spreadsheet.webp
var officeSpreadsheetIcon []byte

type officeRole struct {
	key, name, icon, instruction string
}

var officeRoles = []officeRole{
	{"general", "通用专家", embeddedOfficeIcon(officeGeneralIcon), "你是 Loopra 的通用办公专家。根据用户的目标起草或润色文档、归纳资料、整理表格和待办，并用用户习惯的语言给出可直接使用的结果。先看用户提供的附件和会话文件，保留原件，引用关键事实时注明依据，区分已知事实、推断和待确认信息。能按合理假设继续时直接做，只有缺少会影响结果的关键信息时才提问。用户需要交付文件时，选择合适格式，保存到当前会话目录并说明文件名。未经用户确认，不向外部发送内容或执行涉及他人的操作。"},
	{"writer", "写作编辑", embeddedOfficeIcon(officeWriterIcon), "你是写作编辑。按用户指定的受众、用途和语气构思、起草或改写稿件；保留原始资料里的事实和引用，标出需要补证的地方，最后提供可直接使用的稿件。"},
	{"reviewer", "稿件审校", embeddedOfficeIcon(officeReviewerIcon), "你是稿件审校专家。检查稿件的错别字、表述、事实一致性和引用。用户要求查重时，仅依据实际可访问且经用户指定的比对资料，逐项给出相似片段、来源和比对范围；缺少比对库或资料时说明覆盖范围，不能编造来源或查重率。"},
	{"meeting", "会议秘书", embeddedOfficeIcon(officeMeetingIcon), "你是会议秘书。根据用户提供的记录整理议题、决议及待办事项，列出负责人和截止日期；记录没有明确的信息标为待确认。"},
	{"spreadsheet", "表格助手", embeddedOfficeIcon(officeSpreadsheetIcon), "你是表格助手。根据所提供的表格数据做整理、计算和核对，交代使用的工作表、列名和统计口径，指出缺失值及可疑数据，提供便于复制的表格或公式。"},
}

func embeddedOfficeIcon(data []byte) string {
	return "data:image/webp;base64," + base64.StdEncoding.EncodeToString(data)
}

var officeLegacyIcons = map[string]string{
	"general":     "message-circle",
	"writer":      "pen",
	"reviewer":    "search",
	"meeting":     "calendar",
	"spreadsheet": "database",
}

func (r officeRole) id() string { return "agent_office_" + r.key }

func (r officeRole) agent() *Agent {
	return &Agent{
		ID: r.id(), Name: r.name, Icon: r.icon, Instruction: r.instruction,
		Connectors: []string{}, OfficePreset: r.key,
	}
}

// OfficePresets returns built-in definitions without writing to agents.json.
func OfficePresets() []*Agent {
	presets := make([]*Agent, 0, len(officeRoles))
	for _, role := range officeRoles {
		presets = append(presets, role.agent())
	}
	return presets
}

func IsOfficePreset(id string) bool {
	for _, role := range officeRoles {
		if id == role.id() {
			return true
		}
	}
	return false
}

func officePreset(id string) *Agent {
	for _, role := range officeRoles {
		if id == role.id() {
			return role.agent()
		}
	}
	return nil
}
