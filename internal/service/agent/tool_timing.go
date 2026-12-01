package agent

import (
	"errors"
	"sync"
	"time"

	"google.golang.org/adk/v2/agent"
	"google.golang.org/adk/v2/plugin"
	"google.golang.org/adk/v2/tool"
	"google.golang.org/adk/v2/tool/toolconfirmation"

	"github.com/ezdemo/looprax/adk/session/jsonl"
	"github.com/ezdemo/looprax/internal/service/tools"
)

// toolTimingPlugin 记录每次工具执行的耗时。耗时写进事件动作的临时
// 状态键，由 JSONL 会话服务落盘为 tool_duration_ms；这样并行工具的
// 结果合并成一个事件时，每个调用仍保留各自的执行时间。
type toolTimingPlugin struct {
	mu     sync.Mutex
	starts map[string]time.Time
}

func newToolTimingPlugin() (*plugin.Plugin, error) {
	timing := &toolTimingPlugin{starts: map[string]time.Time{}}
	return plugin.New(plugin.Config{
		Name:               "loopra-tool-timing",
		BeforeToolCallback: timing.beforeTool,
		AfterToolCallback:  timing.afterTool,
	})
}

func toolTimingKey(ctx agent.Context) string {
	if ctx == nil {
		return ""
	}
	return ctx.InvocationID() + "\x00" + ctx.FunctionCallID()
}

func (t *toolTimingPlugin) beforeTool(ctx agent.Context, target tool.Tool, _ map[string]any) (map[string]any, error) {
	if ctx == nil || target == nil || ctx.FunctionCallID() == "" || target.Name() == toolconfirmation.FunctionCallName {
		return nil, nil
	}
	key := toolTimingKey(ctx)
	t.mu.Lock()
	// 审批暂停后的恢复会再次进入工具；耗时从用户看到调用时开始计算，
	// 与 ACP 链路的 startedAt 语义保持一致。
	if _, ok := t.starts[key]; !ok {
		t.starts[key] = time.Now()
	}
	t.mu.Unlock()
	return nil, nil
}

func (t *toolTimingPlugin) forget(ctx agent.Context) {
	key := toolTimingKey(ctx)
	t.mu.Lock()
	delete(t.starts, key)
	t.mu.Unlock()
}

func (t *toolTimingPlugin) afterTool(ctx agent.Context, target tool.Tool, _, result map[string]any, err error) (map[string]any, error) {
	if ctx == nil || target == nil || ctx.FunctionCallID() == "" || target.Name() == toolconfirmation.FunctionCallName {
		return nil, nil
	}
	// 等待审批的结果由聊天层以 choice 呈现；恢复后的真实执行才计时。
	if errors.Is(err, tool.ErrConfirmationRequired) || errors.Is(err, tool.ErrConfirmationRejected) {
		t.forget(ctx)
		return nil, nil
	}
	// 让出循环的占位结果不是终态，最终耗时由异步结果事件记录。
	if tools.IsAsyncPlaceholder(ctx.FunctionCallID(), result) {
		t.forget(ctx)
		return nil, nil
	}
	key := toolTimingKey(ctx)
	t.mu.Lock()
	started, ok := t.starts[key]
	delete(t.starts, key)
	t.mu.Unlock()
	if !ok {
		return nil, nil
	}
	if actions := ctx.Actions(); actions != nil {
		if actions.StateDelta == nil {
			actions.StateDelta = map[string]any{}
		}
		actions.StateDelta[jsonl.ToolDurationStateKey(ctx.FunctionCallID())] = time.Since(started).Milliseconds()
	}
	return nil, nil
}
