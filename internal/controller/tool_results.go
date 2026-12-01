package controller

import (
	"sync"
	"time"

	agentpkg "github.com/ezdemo/looprax/internal/service/agent"
)

// sseToolResults 把单个工具完成的结果立即写入当前 SSE 流。
//
// ADK 会等一批并行函数调用全部结束后才把它们合并成一个事件交给
// Runner，因此快工具的结果原本要等慢工具一起上报。安装为
// agentpkg.ToolResultSink 后，工具一完成就发 tool_result；
// 合并事件随后到达时按 toolCallId 去重，避免重复。
type sseToolResults struct {
	sse    *sseWriter
	mu     sync.Mutex
	sent   map[string]bool
	starts map[string]time.Time
}

func newSSEToolResults(sse *sseWriter) *sseToolResults {
	return &sseToolResults{sse: sse, sent: map[string]bool{}, starts: map[string]time.Time{}}
}

// ToolStarted 记录聊天流发出 tool_call 的时间，用于计算执行耗时。
func (r *sseToolResults) ToolStarted(callID string) {
	if callID == "" {
		return
	}
	r.mu.Lock()
	if _, ok := r.starts[callID]; !ok {
		r.starts[callID] = time.Now()
	}
	r.mu.Unlock()
}

// Duration 返回并清除一次工具调用的耗时，供合并事件补发结果时使用。
func (r *sseToolResults) Duration(callID string) (int64, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.takeDuration(callID)
}

func (r *sseToolResults) takeDuration(callID string) (int64, bool) {
	started, ok := r.starts[callID]
	if !ok {
		return 0, false
	}
	delete(r.starts, callID)
	return time.Since(started).Milliseconds(), true
}

// ToolFinished 实现 agentpkg.ToolResultSink。
func (r *sseToolResults) ToolFinished(callID, name string, response map[string]any) {
	if callID == "" {
		return
	}
	r.mu.Lock()
	if r.sent[callID] {
		r.mu.Unlock()
		return
	}
	r.sent[callID] = true
	duration, hasDuration := r.takeDuration(callID)
	r.mu.Unlock()
	// sseWriter 自带互斥，多个工具并发完成时每帧仍然是完整的。
	status := "completed"
	// Fusion 委派把 aborted 状态原样装进结果信封；对界面而言
	// 中断的交接同样是一次失败的工具调用。
	if response["error"] != nil || response["status"] == "failed" || (name == fusionDelegateName && response["status"] == "aborted") {
		status = "failed"
	}
	payload := map[string]any{
		"toolCallId": callID,
		"name":       name,
		"result":     responseText(response),
		"status":     status,
	}
	if hasDuration {
		payload["duration"] = duration
	}
	r.sse.send("tool_result", payload)
}

// ToolBackgrounded 标记一次让出循环的后台执行；终态仍走 tool_result。
// 与 ToolFinished 共用同一把锁：终态先声明 sent 时该更新被抑制。
func (r *sseToolResults) ToolBackgrounded(callID, name string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if callID == "" || r.sent[callID] {
		return
	}
	r.sse.send("tool_update", map[string]any{"toolCallId": callID, "name": name, "async": true, "status": "running"})
}

// ToolResultSent 实现 agentpkg.ToolResultSink。
func (r *sseToolResults) ToolResultSent(callID string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.sent[callID]
}

var _ agentpkg.ToolResultSink = (*sseToolResults)(nil)
