package controller

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/ezdemo/looprax/adk/session/jsonl"
	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/service/customagent"
	"github.com/ezdemo/looprax/internal/service/schedule"
)

const (
	scheduleInterval = 15 * time.Second
	officeWorkspace  = "__loopra_office__"
)

func (s *Controller) startScheduleTicker(interval time.Duration) {
	go func() {
		t := time.NewTicker(interval)
		defer t.Stop()
		for {
			select {
			case <-s.tasks.Ticker().Done():
				return
			case <-t.C:
				if s.agent == nil {
					continue
				}
				for _, project := range s.projectList() {
					hash, _ := project["hash"].(string)
					if view, err := s.projectRuntime(hash); err == nil {
						view.scheduleScan()
					}
				}
				s.officeScheduleRuntime().scheduleScan()
				s.scanPluginSchedules()
				s.scanRequirements()
			}
		}
	}()
}

func (s *Controller) scanPluginSchedules() {
	if s.plugins == nil || s.agent == nil || s.tasks == nil {
		return
	}
	now := time.Now().UnixMilli()
	for _, task := range s.plugins.ScheduledTasks() {
		if !task.Enabled || task.NextRunAt <= 0 || task.NextRunAt > now {
			continue
		}
		key := "plugin:" + task.ID
		if !s.tasks.TryStart(key) {
			continue
		}
		go func(task model.ScheduledTask, key string) {
			defer s.tasks.Finish(key)
			if !s.tasks.Ticker().Acquire() {
				return
			}
			defer s.tasks.Ticker().Release()
			s.executePluginSchedule(context.Background(), task)
		}(task, key)
	}
}

// officeScheduleRuntime 返回固定「办公」项目的定时任务视图。办公任务集中存储，
// 执行时再按会话 ID 委派给拥有该会话的办公专家。
func (s *Controller) officeScheduleRuntime() *Controller {
	st := s.state
	st.mu.Lock()
	store := st.schedules[officeWorkspace]
	if store == nil {
		store = schedule.NewStore(schedule.Path(s.home, officeWorkspace))
		st.schedules[officeWorkspace] = store
	}
	st.mu.Unlock()
	view := *s
	view.tasks = schedule.NewService(store, s.tasks.Ticker())
	view.scheduleScope = officeWorkspace
	return &view
}

func (s *Controller) scheduleKeyScope() string {
	if s.scheduleScope != "" {
		return s.scheduleScope
	}
	if s.agent != nil {
		return s.agent.App()
	}
	return ""
}

func (s *Controller) officeAgents() []*customagent.Agent {
	agents := customagent.OfficePresets()
	if s.agentStore == nil {
		return agents
	}
	custom, err := s.agentStore.List()
	if err != nil {
		return agents
	}
	for _, agent := range custom {
		if agent.ProjectHash == "" {
			agents = append(agents, agent)
		}
	}
	return agents
}

func (s *Controller) defaultOfficeWorkspace() string {
	agents := s.officeAgents()
	for _, agent := range agents {
		if agent.OfficePreset == "general" {
			return agent.ID
		}
	}
	if len(agents) > 0 {
		return agents[0].ID
	}
	return ""
}

func (s *Controller) officeSessionWorkspace(sessionName string) string {
	for _, agent := range s.officeAgents() {
		if jsonl.OfficeDir(s.home, agent.ID, sessionName) != "" {
			return agent.ID
		}
	}
	return ""
}

// scheduleScan 触发所有已启用且 nextRunAt 到期的任务。
func (s *Controller) scheduleScan() {
	s.tasks.Scan(s.scheduleKeyScope(), func(task model.ScheduledTask) {
		s.executeScheduledTask(context.Background(), task, false)
	})
}

// schedulesController 分发 /api/schedules 相关端点。
func (s *Controller) schedulesController(w http.ResponseWriter, r *http.Request) {
	rest := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/schedules"), "/")
	id, sub := rest, ""
	if i := strings.Index(rest, "/"); i >= 0 {
		id, sub = rest[:i], rest[i+1:]
	}
	switch {
	case id == "" && r.Method == http.MethodPost:
		s.schedulesCreate(w, r)
	case id == "":
		s.schedulesList(w)
	case sub == "" && r.Method == http.MethodPut:
		s.schedulesUpdate(w, r, id)
	case sub == "" && r.Method == http.MethodDelete:
		s.schedulesDelete(w, id)
	case sub == "" && r.Method == http.MethodGet:
		s.scheduleGet(w, id)
	case sub == "toggle" && r.Method == http.MethodPost:
		s.schedulesToggle(w, id)
	case sub == "run" && r.Method == http.MethodPost:
		s.schedulesRunNow(w, id)
	default:
		writeFail(w, http.StatusNotFound, "未找到路径")
	}
}

func (s *Controller) schedulesList(w http.ResponseWriter) {
	writeOK(w, http.StatusOK, s.tasks.List())
}

func (s *Controller) scheduleGet(w http.ResponseWriter, id string) {
	task, err := s.tasks.Get(id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeOK(w, http.StatusOK, task)
}

func (s *Controller) schedulesCreate(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	task, err := s.tasks.Create(body)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeOK(w, http.StatusOK, task)
}

func (s *Controller) schedulesUpdate(w http.ResponseWriter, r *http.Request, id string) {
	body, _ := io.ReadAll(r.Body)
	task, err := s.tasks.Update(id, body)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeOK(w, http.StatusOK, task)
}

func (s *Controller) schedulesDelete(w http.ResponseWriter, id string) {
	if err := s.tasks.Delete(id); err != nil {
		writeErr(w, err)
		return
	}
	writeOK(w, http.StatusOK, "已删除")
}

func (s *Controller) schedulesToggle(w http.ResponseWriter, id string) {
	task, err := s.tasks.Toggle(id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeOK(w, http.StatusOK, task)
}

// schedulesRunNow 同步执行一次并返回回复。
func (s *Controller) schedulesRunNow(w http.ResponseWriter, id string) {
	task, err := s.tasks.Get(id)
	if err != nil {
		writeErr(w, err)
		return
	}
	key := s.scheduleKeyScope() + ":" + id
	if !s.tasks.TryStart(key) {
		writeFail(w, http.StatusBadRequest, "定时任务正在执行")
		return
	}
	defer s.tasks.Finish(key)
	reply := s.executeScheduledTask(nil, task, true)
	writeOK(w, http.StatusOK, reply)
}

// scheduledExecution 解析本轮真正执行的工作区与会话。办公是虚拟项目：
// 已有会话按 office 会话 ID 回到创建它的专家，独立会话固定由通用办公专家承接。
func (s *Controller) scheduledExecution(task model.ScheduledTask, runID string) (*Controller, string, error) {
	if s.scheduleScope != officeWorkspace {
		if task.SessionMode == "independent" {
			return s, "automation-" + strings.ReplaceAll(runID, "-", ""), nil
		}
		return s, task.SessionName, nil
	}
	if task.SessionMode == "independent" {
		hash := s.defaultOfficeWorkspace()
		if hash == "" {
			return nil, "", fmt.Errorf("办公专家不可用")
		}
		sessionName, err := jsonl.NewOfficeID(hash)
		if err != nil {
			return nil, "", fmt.Errorf("无法分配办公会话 ID")
		}
		view, err := s.projectRuntime(hash)
		if err != nil {
			return nil, "", err
		}
		if _, err := view.resolveSessionSettings(sessionName, nil); err != nil {
			return nil, "", err
		}
		if _, err := view.materializeOffice(sessionName); err != nil {
			return nil, "", err
		}
		return view, sessionName, nil
	}
	hash := s.officeSessionWorkspace(task.SessionName)
	if hash == "" {
		return nil, "", fmt.Errorf("办公会话不存在或已删除")
	}
	view, err := s.projectRuntime(hash)
	return view, task.SessionName, err
}

// executeScheduledTask 执行一个任务轮次；手动运行与调度运行的区别
// 仅在于会返回回复。
func (s *Controller) executeScheduledTask(ctx context.Context, task model.ScheduledTask, manual bool) string {
	if ctx == nil {
		ctx = context.Background()
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	run := model.ScheduleRun{
		ID: schedule.NewID(), StartedAt: time.Now().UnixMilli(),
		Status: "running", Message: task.Message,
	}
	view, sessionName, err := s.scheduledExecution(task, run.ID)
	run.SessionName = sessionName
	var reply string
	if err == nil {
		if s.scheduleScope == officeWorkspace {
			run.WorkspaceHash = view.agent.App()
		}
		reply, err = view.runTurnQuiet(ctx, run.SessionName, task.Message)
	}
	run.FinishedAt = time.Now().UnixMilli()
	if err != nil {
		run.Status = "failed"
		run.Error = err.Error()
	} else {
		run.Status = "completed"
		run.Result = reply
	}
	s.tasks.Record(task.ID, run, reply, err)
	return reply
}

func (s *Controller) executePluginSchedule(ctx context.Context, task model.ScheduledTask) string {
	if ctx == nil {
		ctx = context.Background()
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	run := model.ScheduleRun{
		ID: schedule.NewID(), StartedAt: time.Now().UnixMilli(),
		Status: "running", Message: task.Message,
		SessionName: "automation-" + strings.ReplaceAll(task.ID, "-", ""),
	}
	view, err := s.projectRuntime(chatWorkspace)
	var reply string
	if err == nil {
		reply, err = view.runTurnQuiet(ctx, run.SessionName, task.Message)
	}
	run.FinishedAt = time.Now().UnixMilli()
	if err != nil {
		run.Status = "failed"
		run.Error = err.Error()
	} else {
		run.Status = "completed"
		run.Result = reply
	}
	if s.plugins != nil {
		s.plugins.RecordSchedule(task, run, reply, err)
	}
	return reply
}

func (s *Controller) runPluginSchedule(w http.ResponseWriter, r *http.Request, id string) {
	task, ok := s.pluginSchedule(id)
	if !ok {
		writeFail(w, http.StatusNotFound, "定时任务不存在: "+id)
		return
	}
	key := "plugin:" + id
	if s.tasks == nil || !s.tasks.TryStart(key) {
		writeFail(w, http.StatusBadRequest, "定时任务正在执行")
		return
	}
	defer s.tasks.Finish(key)
	reply := s.executePluginSchedule(r.Context(), task)
	writeOK(w, http.StatusOK, reply)
}

func (s *Controller) pluginSchedule(id string) (model.ScheduledTask, bool) {
	if s.plugins == nil {
		return model.ScheduledTask{}, false
	}
	for _, task := range s.plugins.ScheduledTasks() {
		if task.ID == id {
			return task, true
		}
	}
	return model.ScheduledTask{}, false
}

// explicitEnabled 报告原始请求体是否带有 enabled 键。
func explicitEnabled(body []byte) bool {
	var raw map[string]json.RawMessage
	if json.Unmarshal(body, &raw) != nil {
		return false
	}
	_, ok := raw["enabled"]
	return ok
}
