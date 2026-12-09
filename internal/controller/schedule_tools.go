package controller

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	agentctx "google.golang.org/adk/v2/agent"
	"google.golang.org/adk/v2/tool/functiontool"

	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/service/customagent"
	scheduleservice "github.com/ezdemo/looprax/internal/service/schedule"
	"github.com/ezdemo/looprax/internal/service/tools"
)

func officeScheduleAlias(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case officeWorkspace, "office", "办公":
		return true
	default:
		return false
	}
}

// scheduleToolRuntime 解析工具作用的定时任务域。项目 Agent 默认当前项目；
// 办公专家默认固定办公虚拟项目，纯聊天必须显式选择目标。
func (s *Controller) scheduleToolRuntime(raw string) (*Controller, string, error) {
	target := strings.TrimSpace(raw)
	if target != "" {
		if officeScheduleAlias(target) {
			return s.officeScheduleRuntime(), officeWorkspace, nil
		}
		currentProject := ""
		if s.profile != nil {
			currentProject = s.profile.ProjectHash
		} else if !customagent.IsID(s.agent.App()) && s.agent.App() != chatWorkspace {
			currentProject = s.agent.App()
		}
		known := target == currentProject
		for _, project := range s.projectList() {
			if project["hash"] == target {
				known = true
				break
			}
		}
		if !known {
			return nil, "", fmt.Errorf("执行项目不存在: %s", target)
		}
		view, err := s.projectRuntime(target)
		if err != nil {
			return nil, "", err
		}
		return view, view.agent.App(), nil
	}
	if s.agent == nil {
		return nil, "", fmt.Errorf("Agent 未初始化")
	}
	if s.scheduleScope == officeWorkspace {
		return s.officeScheduleRuntime(), officeWorkspace, nil
	}
	app := s.agent.App()
	if app == chatWorkspace {
		return nil, "", fmt.Errorf("纯聊天没有默认执行项目，请指定 workspaceHash；办公任务使用 office")
	}
	if customagent.IsID(app) {
		if s.profile != nil && s.profile.ProjectHash != "" {
			view, err := s.projectRuntime(s.profile.ProjectHash)
			if err != nil {
				return nil, "", err
			}
			return view, view.agent.App(), nil
		}
		return s.officeScheduleRuntime(), officeWorkspace, nil
	}
	return s, app, nil
}

func scheduleCurrentSessionAlias(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "current", "current_session", "当前会话", "这个会话":
		return true
	default:
		return false
	}
}

// resolveScheduleSessionName 把工具里的 current 解析为发起本轮的 Loopra
// 会话。MCP 导出等无会话上下文的调用不能猜测，必须显式传内部 sessionName。
func resolveScheduleSessionName(ctx agentctx.Context, raw string, defaultCurrent bool) (string, error) {
	name := strings.TrimSpace(raw)
	if (name == "" && defaultCurrent) || scheduleCurrentSessionAlias(name) {
		name = contextSessionName(ctx)
		if name == "" {
			return "", fmt.Errorf("无法确定当前会话，请填写目标会话的内部 sessionName")
		}
	}
	return name, nil
}

// validateScheduleSession 防止把智能体名或会话标题误存成执行目标。
func validateScheduleSession(ctx agentctx.Context, view *Controller, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil
	}
	if view.scheduleScope == officeWorkspace {
		hash := view.officeSessionWorkspace(name)
		if hash == "" {
			return fmt.Errorf("目标会话不存在: %s", name)
		}
		owner, err := view.projectRuntime(hash)
		if err != nil {
			return err
		}
		if !owner.sessionExists(ctx, name) {
			return fmt.Errorf("目标会话不存在: %s", name)
		}
		return nil
	}
	if !view.sessionExists(ctx, name) {
		return fmt.Errorf("目标会话不存在: %s", name)
	}
	return nil
}

type scheduleTaskView struct {
	ID          string `json:"id"`
	Name        string `json:"name,omitempty"`
	SessionName string `json:"sessionName,omitempty"`
	SessionMode string `json:"sessionMode,omitempty"`
	CronExpr    string `json:"cronExpr,omitempty"`
	IntervalSec int64  `json:"intervalSec,omitempty"`
	Message     string `json:"message"`
	Enabled     bool   `json:"enabled"`
	LastRunAt   int64  `json:"lastRunAt,omitempty"`
	NextRunAt   int64  `json:"nextRunAt,omitempty"`
	RunCount    int    `json:"runCount"`
	LastResult  string `json:"lastResult,omitempty"`
	LastError   string `json:"lastError,omitempty"`
	CreatedAt   int64  `json:"createdAt"`
	UpdatedAt   int64  `json:"updatedAt"`
}

func scheduleView(task model.ScheduledTask) scheduleTaskView {
	return scheduleTaskView{
		ID: task.ID, Name: task.Name, SessionName: task.SessionName, SessionMode: task.SessionMode,
		CronExpr: task.CronExpr, IntervalSec: task.IntervalSec, Message: task.Message,
		Enabled: task.Enabled, LastRunAt: task.LastRunAt, NextRunAt: task.NextRunAt,
		RunCount: task.RunCount, LastResult: task.LastResult, LastError: task.LastError,
		CreatedAt: task.CreatedAt, UpdatedAt: task.UpdatedAt,
	}
}

func scheduleViews(tasks []model.ScheduledTask) []scheduleTaskView {
	out := make([]scheduleTaskView, 0, len(tasks))
	for _, task := range tasks {
		out = append(out, scheduleView(task))
	}
	return out
}

func updateScheduleTask(service *scheduleservice.Service, id string, patch map[string]any) (model.ScheduledTask, error) {
	existing, err := service.Get(id)
	if err != nil {
		return model.ScheduledTask{}, err
	}
	raw, _ := json.Marshal(existing)
	merged := map[string]any{}
	if err := json.Unmarshal(raw, &merged); err != nil {
		return model.ScheduledTask{}, err
	}
	for key, value := range patch {
		merged[key] = value
	}
	raw, _ = json.Marshal(merged)
	return service.Update(id, raw)
}

// installScheduleTools 注册定时任务配置工具。它们进入普通工作区与办公
// 智能体的工具注册表，因此也会随 MCP 导出按现有工具开关暴露给外部 Agent。
func (s *Controller) installScheduleTools() {
	if s.registry == nil || s.tasks == nil || s.agent == nil {
		return
	}

	type listInput struct {
		WorkspaceHash string `json:"workspaceHash,omitempty" jsonschema:"执行项目 hash；office、办公或 __loopra_office__ 表示固定办公项目。省略时使用当前工作区：项目 Agent 为当前项目，办公专家为固定办公项目"`
	}
	list, _ := functiontool.New[listInput, map[string]any](functiontool.Config{
		Name:        "schedule_list",
		Description: "列出定时任务的配置与执行状态，不包含历史运行明细。用户询问已有定时任务、准备修改或删除任务、避免重复创建时使用。",
	}, func(_ agentctx.Context, in listInput) (map[string]any, error) {
		view, hash, err := s.scheduleToolRuntime(in.WorkspaceHash)
		if err != nil {
			return nil, err
		}
		tasks := view.tasks.List()
		return map[string]any{"workspaceHash": hash, "count": len(tasks), "tasks": scheduleViews(tasks)}, nil
	})
	s.registry.Add(tools.Tool{Tool: list, Meta: tools.Metadata{Name: list.Name(), Description: list.Description(), ReadOnly: true, AutoApprove: true, Chat: true}})

	type writeInput struct {
		Action        string  `json:"action" jsonschema:"create 创建；update 部分更新；delete 删除；set_enabled 启用或暂停；run 立即后台执行一次"`
		WorkspaceHash string  `json:"workspaceHash,omitempty" jsonschema:"执行项目 hash；office、办公或 __loopra_office__ 表示固定办公项目。省略时使用当前工作区：项目 Agent 为当前项目，办公专家为固定办公项目"`
		ID            string  `json:"id,omitempty" jsonschema:"update、delete、set_enabled、run 必填，使用 schedule_list 返回的 id"`
		Name          *string `json:"name,omitempty" jsonschema:"create 必填；update 可选。简短任务名称"`
		SessionMode   *string `json:"sessionMode,omitempty" jsonschema:"independent 每次新建独立会话（create 默认）或 existing 使用已有会话"`
		SessionName   *string `json:"sessionName,omitempty" jsonschema:"当 sessionMode 为 existing 时使用目标执行项目中的已有会话内部 sessionName；current 表示当前会话，不要填写智能体名称或会话标题。create 或切换为 existing 时省略默认 current（仅 Loopra 会话内可用）"`
		CronExpr      *string `json:"cronExpr,omitempty" jsonschema:"6 字段 cron（秒 分 时 日 月 周），例如每天 9 点为 0 0 9 * * ?；与 intervalSec 至少一项"`
		IntervalSec   *int64  `json:"intervalSec,omitempty" jsonschema:"固定间隔秒数，必须大于 0；与 cronExpr 至少一项"`
		Message       *string `json:"message,omitempty" jsonschema:"create 必填。每次执行时发送给 Agent 的完整任务内容"`
		Enabled       *bool   `json:"enabled,omitempty" jsonschema:"create 默认 true；set_enabled 必填；update 可选"`
	}
	write, _ := functiontool.New[writeInput, map[string]any](functiontool.Config{
		Name: "schedule",
		Description: "创建、更新、删除、启停或立即运行定时任务。用户要求每天、每周、固定间隔或按计划自动执行工作时使用；" +
			"先用 schedule_list 检查是否已有同类任务，优先更新而不是重复创建。会话方式默认 independent，只有用户明确要沿用某个已有会话时才使用 existing。",
	}, func(ctx agentctx.Context, in writeInput) (map[string]any, error) {
		view, hash, err := s.scheduleToolRuntime(in.WorkspaceHash)
		if err != nil {
			return nil, err
		}
		service := view.tasks
		switch strings.TrimSpace(in.Action) {
		case "create":
			if in.Name == nil || strings.TrimSpace(*in.Name) == "" {
				return nil, fmt.Errorf("任务名称不能为空")
			}
			if in.Message == nil || strings.TrimSpace(*in.Message) == "" {
				return nil, fmt.Errorf("消息内容不能为空")
			}
			mode := "independent"
			if in.SessionMode != nil && strings.TrimSpace(*in.SessionMode) != "" {
				mode = strings.TrimSpace(*in.SessionMode)
			}
			enabled := true
			if in.Enabled != nil {
				enabled = *in.Enabled
			}
			body := map[string]any{
				"name": strings.TrimSpace(*in.Name), "message": *in.Message,
				"sessionMode": mode, "enabled": enabled,
			}
			if in.SessionName != nil {
				body["sessionName"] = strings.TrimSpace(*in.SessionName)
			}
			if mode == "existing" {
				sessionName, err := resolveScheduleSessionName(ctx, strOr(body, "sessionName", ""), true)
				if err != nil {
					return nil, err
				}
				body["sessionName"] = sessionName
				if err := validateScheduleSession(ctx, view, sessionName); err != nil {
					return nil, err
				}
			}
			if in.CronExpr != nil {
				body["cronExpr"] = strings.TrimSpace(*in.CronExpr)
			}
			if in.IntervalSec != nil {
				body["intervalSec"] = *in.IntervalSec
			}
			raw, _ := json.Marshal(body)
			task, err := service.Create(raw)
			if err != nil {
				return nil, err
			}
			return map[string]any{"action": "create", "workspaceHash": hash, "task": scheduleView(task)}, nil
		case "update":
			if strings.TrimSpace(in.ID) == "" {
				return nil, fmt.Errorf("update 需要 id")
			}
			patch := map[string]any{}
			if in.Name != nil {
				if strings.TrimSpace(*in.Name) == "" {
					return nil, fmt.Errorf("任务名称不能为空")
				}
				patch["name"] = strings.TrimSpace(*in.Name)
			}
			if in.SessionMode != nil {
				patch["sessionMode"] = strings.TrimSpace(*in.SessionMode)
			}
			if in.SessionName != nil {
				sessionName, err := resolveScheduleSessionName(ctx, *in.SessionName, false)
				if err != nil {
					return nil, err
				}
				patch["sessionName"] = sessionName
			}
			if in.CronExpr != nil {
				patch["cronExpr"] = strings.TrimSpace(*in.CronExpr)
			}
			if in.IntervalSec != nil {
				patch["intervalSec"] = *in.IntervalSec
			}
			if in.Message != nil {
				patch["message"] = *in.Message
			}
			if in.Enabled != nil {
				patch["enabled"] = *in.Enabled
			}
			if len(patch) == 0 {
				return nil, fmt.Errorf("update 至少需要一个配置字段")
			}
			id := strings.TrimSpace(in.ID)
			if in.SessionMode != nil || in.SessionName != nil {
				existing, err := service.Get(id)
				if err != nil {
					return nil, err
				}
				mode := existing.SessionMode
				if value, ok := patch["sessionMode"].(string); ok {
					mode = value
				}
				sessionName := existing.SessionName
				if value, ok := patch["sessionName"].(string); ok {
					sessionName = value
				}
				if mode == "existing" && in.SessionName == nil && strings.TrimSpace(sessionName) == "" {
					resolved, err := resolveScheduleSessionName(ctx, "", true)
					if err != nil {
						return nil, err
					}
					patch["sessionName"] = resolved
					sessionName = resolved
				}
				if mode == "existing" {
					if err := validateScheduleSession(ctx, view, sessionName); err != nil {
						return nil, err
					}
				}
			}
			task, err := updateScheduleTask(service, id, patch)
			if err != nil {
				return nil, err
			}
			return map[string]any{"action": "update", "workspaceHash": hash, "task": scheduleView(task)}, nil
		case "set_enabled":
			if strings.TrimSpace(in.ID) == "" {
				return nil, fmt.Errorf("set_enabled 需要 id")
			}
			if in.Enabled == nil {
				return nil, fmt.Errorf("set_enabled 需要 enabled")
			}
			task, err := updateScheduleTask(service, strings.TrimSpace(in.ID), map[string]any{"enabled": *in.Enabled})
			if err != nil {
				return nil, err
			}
			return map[string]any{"action": "set_enabled", "workspaceHash": hash, "task": scheduleView(task)}, nil
		case "run":
			id := strings.TrimSpace(in.ID)
			if id == "" {
				return nil, fmt.Errorf("run 需要 id")
			}
			task, err := service.Get(id)
			if err != nil {
				return nil, err
			}
			key := view.scheduleKeyScope() + ":" + id
			if !service.TryStart(key) {
				return nil, fmt.Errorf("定时任务正在执行")
			}
			go func() {
				defer service.Finish(key)
				view.executeScheduledTask(context.Background(), task, true)
			}()
			return map[string]any{"action": "run", "workspaceHash": hash, "id": id, "status": "started"}, nil
		case "delete":
			id := strings.TrimSpace(in.ID)
			if id == "" {
				return nil, fmt.Errorf("delete 需要 id")
			}
			if _, err := service.Get(id); err != nil {
				return nil, err
			}
			if err := service.Delete(id); err != nil {
				return nil, err
			}
			return map[string]any{"action": "delete", "workspaceHash": hash, "deleted": id}, nil
		default:
			return nil, fmt.Errorf("action 必须为 create、update、delete、set_enabled 或 run")
		}
	})
	s.registry.Add(tools.Tool{Tool: write, Meta: tools.Metadata{Name: write.Name(), Description: write.Description(), Chat: true}})
}
