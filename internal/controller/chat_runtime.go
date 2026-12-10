package controller

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"google.golang.org/adk/v2/tool"

	"github.com/ezdemo/looprax/adk/session/jsonl"
	"github.com/ezdemo/looprax/internal/infrastructure/gitops"
	"github.com/ezdemo/looprax/internal/service/acp"
	"github.com/ezdemo/looprax/internal/service/customagent"
	"github.com/ezdemo/looprax/internal/service/projectlinks"
	"github.com/ezdemo/looprax/internal/service/tools"
	"github.com/ezdemo/looprax/internal/service/toolsearch"
)

type chatJob struct {
	ID, Workspace, Session string
	mu                     sync.Mutex
	cancel                 context.CancelFunc
	cancelled              bool
	finished               bool
	stop                   func()
	runtime                *Controller // 由 runtimeState.mu 保护
}

func (j *chatJob) setCancel(cancel context.CancelFunc) {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.cancel = cancel
	if j.cancelled {
		cancel()
	}
}
func (j *chatJob) abort() bool {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.finished {
		return false
	}
	j.cancelled = true
	if j.cancel != nil {
		j.cancel()
	}
	if j.stop != nil {
		j.stop()
	}
	return true
}

type pendingChatAbort struct {
	Workspace, Session string
	Expires            time.Time
}

func (s *Controller) prunePendingAborts(now time.Time) {
	for id, pending := range s.state.pendingAborts {
		if !now.Before(pending.Expires) {
			delete(s.state.pendingAborts, id)
		}
	}
}

func (s *Controller) admitChat(req *chatRequest) (*chatJob, error) {
	if req.RequestID == "" {
		req.RequestID = newUUIDv4()
	}
	st := s.state
	st.mu.Lock()
	defer st.mu.Unlock()
	if _, ok := st.jobs[req.RequestID]; ok {
		return nil, fmt.Errorf("requestId 已有正在处理的聊天任务")
	}
	for _, job := range st.jobs {
		if job.Workspace == s.agent.App() && job.Session == req.SessionName {
			return nil, fmt.Errorf("当前会话已有正在处理的聊天任务")
		}
	}
	select {
	case st.admitted <- struct{}{}:
	default:
		return nil, fmt.Errorf("聊天任务已满，请稍后重试")
	}
	s.prunePendingAborts(time.Now())
	job := &chatJob{ID: req.RequestID, Workspace: s.agent.App(), Session: req.SessionName}
	if pending, ok := st.pendingAborts[job.ID]; ok &&
		(pending.Workspace == "" || pending.Workspace == job.Workspace) && (pending.Session == "" || pending.Session == job.Session) {
		job.cancelled = true
		delete(st.pendingAborts, job.ID)
	}
	job.stop = func() {
		tools.BashSessionTerminate("", tools.SessionOwner{Workspace: job.Workspace, Session: job.Session})
		s.permissions.Cancel(job.Session)
		s.elicitations.Cancel(job.Session)
		if acp.IsExternal(req.AgentID) {
			s.cancelACP(job.Session)
		}
	}
	st.jobs[job.ID] = job
	s.inflight.Store(job.ID, job)
	return job, nil
}

func (s *Controller) releaseChat(job *chatJob) {
	// Keep the session occupied until cancellation has finished killing its
	// processes, so a late cleanup cannot reach the replacement turn.
	job.mu.Lock()
	defer job.mu.Unlock()
	job.finished = true
	s.state.mu.Lock()
	delete(s.state.jobs, job.ID)
	s.inflight.Delete(job.ID)
	s.state.mu.Unlock()
	<-s.state.admitted
}

func (s *Controller) sessionRunning(name string) string {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	for _, job := range s.state.jobs {
		if job.Workspace == s.agent.App() && job.Session == name {
			return job.ID
		}
	}
	return ""
}

// sessionIdentityInstruction 把本轮内部会话标识显式交给模型。办公会话
// 的展示名、专家名与 sessionName 都不同，定时任务等工具必须使用后者。
func sessionIdentityInstruction(sessionName string) string {
	name := strings.TrimSpace(sessionName)
	if name == "" {
		return ""
	}
	return fmt.Sprintf("\n\n当前会话的内部标识 sessionName 是 %q（引号不是值的一部分）。它不是智能体名称或会话标题；涉及“当前会话”或“这个会话”的工具配置必须原样使用这个标识。schedule 工具也接受 current 表示此会话。", name)
}

func (s *Controller) turnRuntime(req *chatRequest) (*Controller, error) {
	if req.AgentID != "" && req.AgentID != "native" {
		return nil, fmt.Errorf("Agent 引擎不可用: %s", req.AgentID)
	}
	cfg := s.cfg.Clone()
	settings, err := s.resolveSessionSettings(req.SessionName, map[string]string{"model": req.Model, "modelChannelId": req.ModelChannelID, "reasoningEffort": req.ReasoningEffort})
	if err != nil {
		return nil, err
	}
	meta := s.sessionMetaRead(req.SessionName)
	if values, ok := meta["agentConfig"].(map[string]any); ok {
		if fast, ok := values["fast"].(string); ok {
			cfg.FastMode = fast == "on"
		}
	}
	model, channel, effort := settings["model"].(string), settings["modelChannelId"].(string), settings["reasoningEffort"].(string)
	chat := s.agent != nil && s.chatScoped()
	if chat {
		req.LinkedProjectHashes = nil
	}
	// Fusion 是原生项目会话的开关：非空选择必须能解析回目录中的
	// 渠道模型，失效值直接报错而不是静默退回父模型。首个真实轮次
	// 把当前默认固定到 .meta，之后不再跟随服务端默认值变化。
	var fusion fusionTurnSettings
	if !chat {
		fusion, err = s.fusionTurnSelection(req.SessionName, cfg)
		if err != nil {
			return nil, err
		}
	}
	projects, defaultCount, err := projectlinks.New(s.home, &s.state.files).ResolveForTurn(s.agent.App(), req.LinkedProjectHashes)
	if err != nil {
		return nil, err
	}
	defaults := projects[:defaultCount]
	linkedRoots := projectRoots(projects)
	// 作用域指纹绑定所选模型、epoch、运行时工作区与关联项目根；
	// 任一变化都让下一次委派从零开始而不是误续旧上下文。
	scope := ""
	if fusion.model != "" {
		scope = s.fusionScope(req.SessionName, fusion.model, fusion.epoch, fusion.channel, linkedRoots)
	}
	officeDir := jsonl.OfficeDir(s.home, s.agent.App(), req.SessionName)
	officeProjectTools := officeDir != ""
	instruction := s.systemInstructionFor(s.workspaceRoot(), s.agent.App(), defaults)
	if officeDir != "" {
		cfg.WorkspaceDir = officeDir
		instruction = s.chatInstructionFor(officeDir)
	}
	instruction = s.withMemoryInstruction(instruction)
	if fusion.model != "" {
		instruction += "\n\n" + fusionLeadInstruction
	}
	// 会话标识放在稳定系统提示末尾：前缀缓存仍能复用前面的共同部分。
	instruction += sessionIdentityInstruction(req.SessionName)
	knowledgeTool, err := s.turnKnowledgeTool(req.KnowledgeBaseIDs)
	if err != nil {
		return nil, err
	}
	expertKnowledgeTools := s.turnExpertKnowledgeTools()
	// 会话级角色不体现在工作区缓存 Agent 的指令与工具清单里，必须重建。
	sessionPersona := s.agent != nil && s.profile != nil && !customagent.IsID(s.agent.App())
	changed := sessionPersona || fusion.model != "" || model != cfg.Model || channel != cfg.ModelChannelID || effort != cfg.ReasoningEffort || cfg.FastMode != s.cfg.FastMode || req.FastMode != nil || len(linkedRoots) > 0 || len(s.linkedProjectRoots) > 0 || strings.TrimSpace(instruction) != s.agent.Instruction()
	changed = changed || knowledgeTool.Tool != nil || len(expertKnowledgeTools) > 0
	var turnSet *toolsearch.Set
	var closers []io.Closer
	if !chat || (s.profile != nil && len(s.profile.Connectors) > 0) {
		if len(req.Connectors) > 0 {
			s.mergeRequestConnectors(req.SessionName, req.Connectors)
		}
		turnSet, closers = s.turnMcpSets(req.SessionName)
		changed = changed || turnSet != nil
	}
	if !chat {
		// 在新建的轮次中纳入已更新的项目/用户指令。
		for _, path := range []string{filepath.Join(s.home, "loopra.md"), filepath.Join(s.workspaceRoot(), "loopra.md"), filepath.Join(s.workspaceRoot(), "AGENTS.md")} {
			if _, err := os.Stat(path); err == nil {
				changed = true
			}
		}
	}
	if !changed {
		return s, nil
	}
	cfg.Model, cfg.ModelChannelID, cfg.ReasoningEffort = model, channel, effort
	if req.FastMode != nil {
		cfg.FastMode = *req.FastMode
	}
	if _, ok := cfg.ChannelByID(channel); !ok {
		return nil, fmt.Errorf("模型渠道不存在")
	}
	view := *s
	view.cfg = cfg
	view.linkedProjectRoots = linkedRoots
	view.temporaryProjectContext = temporaryProjectContext(projects[defaultCount:])
	view.officeProjectTools = officeProjectTools
	view.turnClosers = closers
	view.turnSet = turnSet
	var sets []tool.Toolset
	if s.registry != nil || knowledgeTool.Tool != nil || len(expertKnowledgeTools) > 0 {
		view.registry = tools.NewRegistry()
		if s.registry != nil {
			view.registry = tools.NewRegistry(s.registry.Entries()...)
		}
		view.registry.SetChatScope(chat && !officeProjectTools)
		if officeDir != "" {
			for _, entry := range append(tools.FileTools(officeDir), tools.BashTools(officeDir)...) {
				view.registry.Add(entry)
			}
			for _, entry := range tools.SessionSearchTools(s.home) {
				view.registry.Add(entry)
			}
			view.attachPluginTools(view.registry)
		}
		if knowledgeTool.Tool != nil {
			view.registry.Add(knowledgeTool)
		}
		for _, entry := range expertKnowledgeTools {
			view.registry.Add(entry)
		}
		view.applyToolConfig()
		if view.profile != nil && view.profile.Tools != nil && (officeProjectTools || len(expertKnowledgeTools) > 0) {
			allowed := append([]string(nil), view.profile.Tools...)
			if officeProjectTools {
				allowed = append(allowed, "session_search")
			}
			if len(expertKnowledgeTools) > 0 {
				allowed = append(allowed, expertKnowledgeReadTool, expertKnowledgeSearchTool)
			}
			view.registry.SetAllowed(allowed)
		}
		sets = []tool.Toolset{view.registry}
	}
	if turnSet != nil {
		sets = append(sets, turnSet)
	}
	a, err := s.agent.Derive(s.agent.App(), cfg, sets, strings.TrimSpace(instruction))
	if err != nil {
		view.closeTurnTools()
		return nil, err
	}
	view.agent = a
	view.installApprovalPolicy()
	if !chat || officeProjectTools {
		view.installTurnSubRunner(fusion.model, fusion.effort, scope, defaults)
		if fusion.model != "" {
			// 自定义智能体限定工具清单时，允许 sub_agent 的角色
			// 同样获得同步委派能力；不允许的角色不会因此放宽。
			if view.registry != nil && view.profile != nil && view.profile.Tools != nil &&
				view.registry.Available("sub_agent") {
				view.registry.SetAllowed(append(append([]string(nil), view.profile.Tools...), fusionDelegateName, checklistUpdateName))
			}
			if view.registry == nil || !view.registry.Available("sub_agent") || !view.registry.Available(fusionDelegateName) || !view.registry.Available(checklistUpdateName) {
				view.closeTurnTools()
				return nil, fmt.Errorf("Fusion 需要启用子代理、待办清单和委派工具，请启用工具或关闭 Fusion")
			}
		}
		view.installControlTools()
	}
	return &view, nil
}

// sessionPersona 校验待绑定到会话的自定义智能体 id 并返回定义。
func (s *Controller) sessionPersona(id string) (*customagent.Agent, error) {
	if s.agent != nil && s.agent.App() == chatWorkspace {
		return nil, fmt.Errorf("自定义智能体仅支持项目工作区")
	}
	if !customagent.IsID(id) {
		return nil, fmt.Errorf("智能体不存在")
	}
	return s.customAgent(id)
}

// turnProfile 返回会话 .meta 绑定的自定义智能体角色；智能体工作区的
// 角色由工作区自身决定（profile 已就位，每次轮次从目录刷新以感知文件修改），定义被删或损坏时退化为默认角色。
func (s *Controller) turnProfile(sessionName string) *customagent.Agent {
	if s.profile != nil {
		if s.agentStore != nil {
			if fresh, err := s.agentStore.Get(s.profile.ID); err == nil && fresh != nil {
				return fresh
			}
		}
		return s.profile
	}
	id := strOr(s.sessionMetaRead(sessionName), "customAgentId", "")
	if !customagent.IsID(id) || s.agentStore == nil {
		return nil
	}
	profile, err := s.agentStore.Get(id)
	if err != nil {
		return nil
	}
	return profile
}

func (s *Controller) prepareTurn(req *chatRequest) (*Controller, error) {
	// 会话级角色先于隔离分支与轮次派生就位：两处都会把
	// 角色块写进系统提示词，并把 tools/skills 允许清单应用到本轮注册表。
	view := *s
	view.profile = s.turnProfile(req.SessionName)
	prepared, err := view.prepareWorktree(req)
	if err != nil {
		return nil, err
	}
	return prepared.turnRuntime(req)
}

// prepareWorktree 应用隔离分支模式并返回本轮的工作区视图；
// 原生与外部 ACP 引擎共用。
func (s *Controller) prepareWorktree(req *chatRequest) (*Controller, error) {
	if s.agent != nil && s.chatScoped() {
		return s, nil
	}
	meta := s.sessionMetaRead(req.SessionName)
	worktree := meta["worktreeMode"] == true
	if req.WorktreeMode != nil {
		worktree = *req.WorktreeMode
	}
	view := *s
	if worktree {
		main := s.workspaceRoot()
		if !gitops.IsRepo(main) {
			return nil, fmt.Errorf("项目不是 Git 仓库，无法使用隔离分支模式")
		}
		target := gitops.WorktreePath(s.worktreeBase(), s.agent.App(), req.SessionName)
		if !gitops.IsRegisteredWorktree(main, target) {
			if _, err := os.Stat(target); err == nil {
				return nil, fmt.Errorf("目标目录已存在但不是已注册的 worktree")
			}
			if err := gitops.CreateWorktree(main, target, gitops.SandboxBranch(s.agent.App(), req.SessionName)); err != nil {
				return nil, fmt.Errorf("创建隔离分支失败: %w", err)
			}
		}
		view.cfg = s.cfg.Clone()
		view.cfg.WorkspaceDir = target
		if s.agent != nil {
			view.registry = tools.NewRegistry(append(tools.FileTools(target), tools.BashTools(target)...)...)
			view.attachPluginTools(view.registry)
			projects, _ := view.linkedProjects(s.agent.App(), nil)
			a, err := s.agent.Derive(s.agent.App(), view.cfg, []tool.Toolset{view.registry}, view.systemInstructionFor(target, s.agent.App(), projects))
			if err != nil {
				return nil, err
			}
			view.agent = a
			view.installApprovalPolicy()
			view.installSubRunner(projects)
			view.installControlTools()
			view.applyToolConfig()
		}
	}
	patch := map[string]any{}
	if req.WorktreeMode != nil {
		patch["worktreeMode"] = *req.WorktreeMode
	}
	if req.MergeMode != "" {
		patch["mergeMode"] = req.MergeMode
	}
	if len(patch) > 0 {
		s.sessionMetaSet(req.SessionName, patch)
	}
	return &view, nil
}

// resolveLinkedProjects 为外部引擎合并项目默认关联与本轮临时关联。
func (s *Controller) resolveLinkedProjects(req *chatRequest) ([]string, error) {
	projects, err := s.linkedProjects(s.agent.App(), req.LinkedProjectHashes)
	return projectRoots(projects), err
}

func (s *Controller) worktreeBase() string {
	if s.cfg.WorktreeBaseDir != "" {
		return s.cfg.WorktreeBaseDir
	}
	return gitops.WorktreeBase(s.home)
}

func withTurnSnapshot(ctx context.Context, id string, hasCode bool) context.Context {
	ctx = jsonl.WithSnapshot(ctx, id)
	if hasCode {
		ctx = jsonl.WithCodeSnapshot(ctx, id)
	}
	return ctx
}
