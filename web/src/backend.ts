import { mergeFileDiffs } from './diff';
import type { ChatBlock, Message } from './chat';
import type { Provider, Session } from './lib';
import type { AgentConfigOption } from './agent-config';
import type { ElicitationRequest } from './elicitation';

export const DEFAULT_SERVER = 'http://127.0.0.1:4567';
export const USER_STOPPED_REPLY = '{{用户主动打断}}';
export function acpStopMessage(reason?: string) {
  return ({ cancelled: '本次回复已停止', max_tokens: '已达到本轮输出上限，任务可能尚未完成', max_turn_requests: '已达到本轮请求次数上限，任务可能尚未完成', refusal: 'Agent 拒绝了本次请求' } as Record<string, string>)[reason || ''] || '';
}
export type ProjectLinks = { linkedProjectHashes: string[]; linkedProjectPaths: string[] };
export type ExpertKnowledgeFile = { path: string; title: string; excerpt: string; size: number; updatedAt: number };
export type ExpertSkillEntry = { name: string; description: string; scope: string; directoryName?: string; path?: string; mountAlias?: string };
/** 自定义智能体定义，与 /api/custom-agents 的 JSON 一致。tools/skills/connectors 为 null 表示不限制；icon 为空使用默认图标，否则是 Emoji/内置图标名或 data:image/ URL。 */
export type CustomAgent = { id: string; name: string; instruction: string; projectHash: string; icon?: string; tools: string[] | null; skills: string[] | null; skillPaths?: string[]; connectors: string[] | null; officePreset?: string; prompts?: OfficePrompt[]; dir?: string; knowledgeCount?: number; createdAt: number; updatedAt: number };
export type OfficePrompt = { label: string; text: string; labelEn?: string; textEn?: string };
export type CustomAgentCatalogTool = { name: string; description: string; readOnly: boolean };
export type CustomAgentCatalogSkill = { name: string; description: string; scope: string };
export type CustomAgentCatalogConnector = { id: string; name: string; description?: string; status?: string; custom?: boolean };
export type CustomAgentCatalog = { chatTools: CustomAgentCatalogTool[]; projectTools: CustomAgentCatalogTool[]; skills: CustomAgentCatalogSkill[]; connectors: CustomAgentCatalogConnector[] };
export type Workspace = { hash: string; name: string; path: string; displayName?: string | null; kind?: 'project' | 'chat' | 'agent'; agent?: CustomAgent; linkedProjectHashes?: string[]; linkedProjectPaths?: string[] };
/** Must match site.sorghum.loopra.bin.agent.environment.ChatMode.WORKSPACE_HASH. */
export const CHAT_WORKSPACE: Workspace = { hash: '__loopra_chat__', name: '纯聊天', path: '', kind: 'chat' };
export const isChatWorkspace = (workspace?: Pick<Workspace, 'hash'> | null) => workspace?.hash === CHAT_WORKSPACE.hash;
/** 自定义智能体的 id 就是它的工作区 hash。 */
export const agentWorkspace = (agent: CustomAgent): Workspace => ({ hash: agent.id, name: agent.name, path: '', kind: 'agent', agent });
export function withChatWorkspace(workspaces: Workspace[], agents: CustomAgent[] = []): Workspace[] {
  return [CHAT_WORKSPACE, ...agents.map(agentWorkspace), ...workspaces.filter(item => !isChatWorkspace(item)).map(item => ({ ...item, kind: item.kind || 'project' as const }))];
}
export type AgentEngine = { id: string; name: string; available: boolean; detail?: string; hidden?: boolean };
export type AcpPlanEntry = { content: string; status: 'pending' | 'in_progress' | 'completed'; priority?: string };
export type AcpCommand = { name: string; description?: string; inputHint?: string };
export type AcpSessionState = { plan: AcpPlanEntry[]; commands: AcpCommand[] };
export type RemoteSession = { name: string; title?: string; mtime: number; messageCount: number; current?: boolean; worktreeMode?: boolean; agentId?: string; customAgentId?: string; mode?: string; office?: boolean };
export type Channel = { id: string; name: string; baseUrl: string; apiKey: string; apiProtocol: string; specialCompatibility: string; models: { name: string; displayName?: string; contextTokens: number; maxTokens: number; imageInput: boolean; reasoningEfforts?: string[]; price?: Record<string, number> }[] };
export type RemoteConfig = { model: string; modelChannelId: string; modelChannels: Channel[]; reasoningEffort: string; hitl: string; fastMode: boolean; workspace: string; disabledTools: string[]; toolsRestrictWorkspace: boolean; imageUnderstandingModel: string; imageUnderstandingModelChannelId: string; toolModel: string; toolModelChannelId: string };
export type StreamEvent = { type: string; configOptions?: AgentConfigOption[]; toolCallId?: string; status?: string; async?: boolean; permissionRequestId?: string; optionId?: string; content?: string; token?: string; error?: string; reason?: string; name?: string; args?: unknown; arguments?: unknown; result?: unknown; resultDelta?: string; title?: string; question?: string; description?: string; options?: { title: string; value?: string; summary?: string }[]; changes?: { path: string; additions: number; deletions: number; created?: boolean; diff?: string }[]; subId?: string; subSessionId?: string; segmentId?: string; task?: string; duration?: number; msgId?: string; hasCodeSnapshot?: boolean; mode?: string; tokensPerSecond?: number; avgTokensPerSecond?: number; done?: boolean; completionTokens?: number; lastPromptTokens?: number; level?: string; message?: string; entries?: AcpPlanEntry[]; commands?: AcpCommand[]; stopReason?: string; elicitationRequestId?: string; schema?: ElicitationRequest['schema']; meta?: ElicitationRequest['meta'] };
export type ChatRequest = { message: string; requestId: string; workspaceHash: string; sessionName: string; agentId?: string; customAgentId?: string; model?: string; modelChannelId?: string; reasoningEffort?: string; fastMode?: boolean; linkedProjectHashes?: string[]; images?: string[]; connectors?: Record<string, boolean>; knowledgeBaseIds?: string[] };

export function serverAddress(value: string) {
  const url = new URL(value.trim() || DEFAULT_SERVER);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('请输入有效的 HTTP / HTTPS 服务地址');
  return url.href.replace(/\/+$/, '');
}

// ACP Agent 的 JSON-RPC 错误经 Go 的 RequestError.Error() 序列化后会以整个
// JSON 对象作为错误文本（可能带调用方前缀）。展示时只提取其中的 message；
// 结构化信息（errorKind、retryable 等）仍可从原始文本或 reason 获取。
export function friendlyFailureText(message: string): string {
  const start = message.indexOf('{"code"');
  if (start < 0) return message;
  let depth = 0;
  let end = -1;
  let inString = false;
  let escaped = false;
  for (let index = start; index < message.length; index += 1) {
    const char = message[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) { end = index; break; }
    }
  }
  if (end < 0) return message;
  try {
    const parsed = JSON.parse(message.slice(start, end + 1)) as { code?: unknown, message?: unknown };
    // JSON-RPC 错误码按规范为负数；正数的 code 多半是模型网关的 HTTP
    // 状态类错误，保留原文以免丢失状态码等上下文。
    if (typeof parsed.code === 'number' && parsed.code < 0 && typeof parsed.message === 'string' && parsed.message) return parsed.message;
  } catch { /* 保持原文 */ }
  return message;
}

export class LoopraApiError extends Error {
  constructor(message: string, readonly status?: number, readonly reason?: string) {
    super(friendlyFailureText(message));
    this.name = 'LoopraApiError';
  }
}

export function isSessionOccupiedError(error: unknown): boolean {
  return error instanceof LoopraApiError && error.reason === 'thread_active_writer';
}

export class LoopraClient {
  readonly base: string;
  private readonly apiBase: string;
  constructor(base = DEFAULT_SERVER) {
    this.base = serverAddress(base);
    const localProxy = typeof window !== 'undefined' && ['3000', '5173'].includes(window.location.port) && this.base === DEFAULT_SERVER;
    const sameOrigin = typeof window !== 'undefined' && this.base === window.location.origin;
    this.apiBase = localProxy || sameOrigin ? '/api' : `${this.base}/api`;
  }
  assetUrl(path: string) {
    const url = `${this.apiBase}${path}`;
    return typeof window !== 'undefined' && window.loopraAssetUrl ? window.loopraAssetUrl(url) : url;
  }
  pluginPage(id: string) {
    return `${this.apiBase}/plugins/${encodeURIComponent(id)}/ui/`;
  }
  pluginSidebar(id: string) {
    return `${this.apiBase}/plugins/${encodeURIComponent(id)}/sidebar/`;
  }
  pluginPanel(id: string) {
    return `${this.apiBase}/plugins/${encodeURIComponent(id)}/panel/`;
  }
  pluginMenu(id: string, item = '') {
    const child = item ? `${encodeURIComponent(item)}/` : '';
    return `${this.apiBase}/plugins/${encodeURIComponent(id)}/menu/${child}`;
  }
  pluginIcon(id: string, key: string) {
    return `${this.apiBase}/plugins/${encodeURIComponent(id)}/icons/${encodeURIComponent(key)}`;
  }
  async request<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    // Opening or forking an ACP session may start an Agent process. Keep a
    // matching finite UI deadline even when a view supplies its own signal.
    const agentSetup = path.startsWith('/agent-engines/') || /^\/sessions\/[^/?]+\/(?:fork|branch)(?:\?|$)/.test(path);
    const documentIndex = path.startsWith('/knowledge/') && path.endsWith('/reindex');
    const timeout = AbortSignal.timeout(documentIndex ? 190000 : agentSetup ? 65000 : 30000);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const binary = body instanceof Blob;
    const multipart = body instanceof FormData;
    let response: Response;
    try {
      response = await fetch(`${this.apiBase}${path}`, {
        method, signal: requestSignal,
        headers: body === undefined || multipart ? {} : { 'Content-Type': binary ? 'application/octet-stream' : typeof body === 'string' ? 'text/plain' : 'application/json' },
        body: body === undefined ? undefined : binary || multipart || typeof body === 'string' ? body : JSON.stringify(body),
      });
    } catch (error) {
      if (timeout.aborted && !signal?.aborted) throw new LoopraApiError(path.startsWith('/agent-engines/') ? 'Agent 配置加载超时，请重试' : '请求超时，请重试', undefined, 'request_timeout');
      throw error;
    }
    const result = await response.json().catch(() => { throw new Error(`Loopra 返回了无效响应（HTTP ${response.status}）`); });
    if (!response.ok || result.success !== true) throw new LoopraApiError(result.error || result.message || `HTTP ${response.status}`, response.status, result.reason);
    return result.data as T;
  }
  async download(path: string, name: string) {
    const response = await fetch(`${this.apiBase}${path}`, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      const result = await response.json().catch(() => undefined);
      throw new LoopraApiError(result?.error || `HTTP ${response.status}`, response.status, result?.reason);
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async pullKnowledgeModel(model: string, onProgress: (percent: number) => void, signal: AbortSignal) {
    const response = await fetch(`${this.apiBase}/knowledge/local-models/pull`, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model }),
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
      const result = await response.json().catch(() => undefined);
      throw new LoopraApiError(result?.error || `HTTP ${response.status}`, response.status, result?.reason);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let completed = false;
    const parser = new SseParser(event => {
      if (event.type === 'error') throw new LoopraApiError(event.error || '向量模型下载失败');
      if (event.type === 'done') completed = true;
      if (event.type === 'progress' && 'percent' in event && typeof event.percent === 'number') onProgress(event.percent);
    });
    try {
      while (!completed) {
        const { value, done } = await reader.read();
        parser.push(decoder.decode(value, { stream: !done }), done);
        if (done && !completed) throw new Error('向量模型下载连接已中断，请重试');
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  async remoteModels(provider: Provider, signal?: AbortSignal): Promise<string[]> {
    if (!provider.baseUrl?.trim()) throw new Error('请先填写 API 地址');
    const baseUrl = serverAddress(provider.baseUrl);
    const apiKey = provider.apiKey?.trim() || '';
    if ((!apiKey || apiKey.includes('****')) && !provider.id) throw new Error('请先填写 API 密钥');
    // Resolve masked/blank keys on the backend; probe the form without saving it.
    const result = await this.request<unknown>('/remote-models', 'POST', {
      channelId: provider.id || undefined, baseUrl,
      ...(apiKey && !apiKey.includes('****') ? { apiKey } : {}),
      apiProtocol: provider.type, specialCompatibility: provider.compatibility || '',
    }, signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : undefined);
    if (!Array.isArray(result) || result.some(name => typeof name !== 'string')) throw new Error('Loopra 返回了无效的模型列表');
    return [...new Set((result as string[]).map(name => name.trim()).filter(Boolean))].sort();
  }
  async stream(body: ChatRequest, onEvent: (event: StreamEvent) => void, signal: AbortSignal) {
    const response = await fetch(`${this.apiBase}/chat/stream`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Request-ID': body.requestId }, body: JSON.stringify(body), signal });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) {
      const error = await response.json().catch(() => ({}));
      throw new LoopraApiError(error.error || error.message || `无法建立聊天流（HTTP ${response.status}）`, response.status, error.reason);
    }
    if (!response.body) throw new Error('浏览器未收到聊天流');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let dispatchFailed = false;
    let dispatchError: unknown;
    const updates = new StreamEventBuffer(onEvent, error => { dispatchFailed = true; dispatchError = error; void reader.cancel().catch(() => {}); });
    let completed = false;
    let terminalReply = false;
    const parser = new SseParser(event => {
      if (event.type === 'error') { updates.flush(); throw new LoopraApiError(event.error || event.content || '模型请求失败', undefined, event.reason); }
      if (event.type === 'done') { updates.flush(); completed = true; }
      else {
        // Loopra 26.9 sends complete (or a pending HITL choice), but its
        // emitter can close before writing done. Still read any trailing events.
        if (event.type === 'complete' || (event.type === 'choice' && !event.permissionRequestId)) terminalReply = true;
        if (event.type === 'stream_reset') terminalReply = false;
        updates.push(event);
      }
    });
    try {
      while (!completed) {
        const { value, done } = await reader.read();
        if (dispatchFailed) throw dispatchError;
        if (done) { parser.push(decoder.decode(), true); break; }
        parser.push(decoder.decode(value, { stream: true }));
      }
      if (!completed && !terminalReply) throw new Error('连接意外中断，回复可能不完整');
    } finally {
      try { updates.close(!signal.aborted && !dispatchFailed); }
      finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    }
  }
}

/** Bound streaming renders without delaying approvals, tool events or the first text. */
export class StreamEventBuffer {
  private pending: StreamEvent[] = [];
  private speed?: StreamEvent;
  private timer?: ReturnType<typeof setTimeout>;
  private chars = 0;
  private firstText = true;
  private closed = false;
  constructor(private emit: (event: StreamEvent) => void, private onError: (error: unknown) => void, private delay = 40) {}
  push(event: StreamEvent) {
    if (this.closed) return;
    const text = ['content', 'reasoning', 'sub_content', 'sub_reasoning'].includes(event.type);
    if (!text && (event.type !== 'token_speed' || event.done)) { this.flush(); this.emit(event); return; }
    if (text) {
      const content = event.content ?? event.token ?? '';
      if (this.firstText && content.trim()) { this.firstText = false; this.flush(); this.emit(event); return; }
      const last = this.pending.at(-1);
      // Keep whitespace-only leading deltas separate: the message reducer may
      // discard them before a content block exists (Markdown indentation matters).
      if (last?.type === event.type && last.subId === event.subId && last.task === event.task && last.segmentId === event.segmentId && last.content?.trim()) last.content += content;
      else this.pending.push({ ...event, content });
      this.chars += content.length;
    } else this.speed = event;
    if (this.chars >= 32768 || this.pending.length >= 128) { this.flush(); return; }
    this.timer ??= setTimeout(() => { this.timer = undefined; try { this.flush(); } catch (error) { this.close(false); this.onError(error); } }, this.delay);
  }
  flush() {
    clearTimeout(this.timer); this.timer = undefined;
    const pending = this.pending; const speed = this.speed;
    this.pending = []; this.speed = undefined; this.chars = 0;
    for (const event of pending) this.emit(event);
    if (speed) this.emit(speed);
  }
  close(flush = true) {
    try { if (flush) this.flush(); }
    finally { this.closed = true; clearTimeout(this.timer); this.timer = undefined; this.pending = []; this.speed = undefined; this.chars = 0; }
  }
}

// Keep partial lines and event frames across network chunks (including CRLF).
export class SseParser {
  private buffer = '';
  private type = '';
  private data: string[] = [];
  constructor(private emit: (event: StreamEvent) => void) {}
  push(chunk: string, end = false) {
    this.buffer += chunk;
    let index: number;
    while ((index = this.buffer.indexOf('\n')) >= 0) { this.line(this.buffer.slice(0, index).replace(/\r$/, '')); this.buffer = this.buffer.slice(index + 1); }
    if (end) { if (this.buffer) this.line(this.buffer.replace(/\r$/, '')); this.buffer = ''; this.line(''); }
  }
  private line(line: string) {
    if (!line) {
      if (this.data.length) {
        const raw = this.data.join('\n');
        let value: unknown;
        try { value = JSON.parse(raw); } catch { value = raw; }
        this.emit(raw === '[DONE]' ? { type: 'done' } : typeof value === 'object' && value !== null ? { ...value, type: this.type || 'content' } : { type: this.type || 'content', content: String(value) });
      }
      this.type = ''; this.data = []; return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const key = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (key === 'event') this.type = value;
    if (key === 'data') this.data.push(value);
  }
}

const stringify = (value: unknown) => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2);
const argsObject = (value: unknown): Record<string, unknown> => { try { const parsed = typeof value === 'string' ? JSON.parse(value) : value; return parsed && typeof parsed === 'object' ? parsed : { value }; } catch { return { value }; } };
// checklist_update 成功的工具结果没有 SSE 专有事件：把调用参数里的
// steps 收敛成 checklist 块，失败的调用仍按普通工具行展示。
const checklistSteps = (value: unknown): Extract<ChatBlock, { type: 'checklist' }>['steps'] => {
  if (!Array.isArray(value)) return [];
  return value.flatMap((step: unknown) => {
    const { description, owner: rawOwner, status } = argsObject(step);
    const owner = rawOwner === '' ? undefined : rawOwner;
    if (typeof description !== 'string' || !description.trim() || (owner !== undefined && owner !== 'lead' && owner !== 'sidekick') || (status !== 'pending' && status !== 'active' && status !== 'done')) return [];
    return [{ description: description.trim(), ...(owner !== undefined ? { owner } : {}), status }];
  });
};
export function applyEvent(message: Message, event: StreamEvent): Message {
  // Preserve completed tools/Markdown by identity. A delta must not copy all of
  // the (potentially megabytes of) tool output accumulated earlier in this turn.
  const previous = message.blocks || [];
  const blocks: ChatBlock[] = [...previous];
  const edit = <T extends ChatBlock>(block: T): T => { const copy = { ...block }; blocks[blocks.indexOf(block)] = copy; return copy; };
  // 清单收敛会删除中段的普通工具行，blocks.length 可能与保留的尾部
  // 块 id 冲突；向后找第一个未占用的序号。
  let sequence = blocks.length;
  while (blocks.some(block => block.id === `${message.id}-${sequence}`)) sequence++;
  const id = `${message.id}-${sequence}`;
  const content = event.content ?? event.token ?? '';
  if (event.type === 'sub_choice') {
    blocks.push({ id, type: 'choice', subId: String(event.subId), ...(event.permissionRequestId ? { permissionRequestId: event.permissionRequestId } : {}), question: event.title || '子代理工具调用需要审批', description: event.description, options: (event.options || []).map(option => ({ title: option.title, value: option.value, description: option.summary })) });
  } else if (event.type.startsWith('sub_')) {
    const subId = `${message.id}-sub-${event.subId || 'agent'}`;
    let sub = blocks.find(block => block.id === subId && block.type === 'sub_agent');
    if (!sub || sub.type !== 'sub_agent') { sub = { id: subId, type: 'sub_agent', name: event.task || '子代理', status: '执行中', blocks: [] }; blocks.push(sub); }
    else sub = edit(sub);
    if (event.task) sub.name = event.task;
    if (event.type === 'sub_end') sub.status = event.status === 'error' ? '失败' : event.status === 'aborted' ? '失败' : '成功';
    else if (event.type === 'sub_error') sub.status = '失败';
    else sub.blocks = applyEvent({ ...message, id: subId, blocks: sub.blocks }, { ...event, type: event.type.slice(4) }).blocks || [];
  } else if (event.type === 'reasoning_started') {
    // Encrypted reasoning opens a slot without any visible delta (legacy Chat.vue).
    if (blocks.at(-1)?.type !== 'reasoning_started') blocks.push({ id, type: 'reasoning_started', content: '' });
  } else if (event.type === 'content' || event.type === 'reasoning') {
    // A background subagent inserts its own block in the middle of the parent turn.
    // Keep extending the parent's previous Markdown block across it, otherwise the
    // list/paragraph would be split into two messages and render as broken text.
    let index = blocks.length - 1;
    if (blocks[index]?.type !== event.type) {
      while (index >= 0 && blocks[index].type === 'sub_agent') index--;
    }
    const target = index >= 0 ? blocks[index] : undefined;
    // A Fusion handoff streams the Sidekick's text/thinking inline; it keeps its
    // own Markdown block instead of concatenating the lead's surrounding text.
    const scoped = event.segmentId ? { segmentId: event.segmentId } : {};
    if (target?.type === 'content' && event.type === 'content' && target.segmentId === event.segmentId) blocks[index] = { ...target, content: target.content + content };
    else if (target?.type === 'reasoning' && event.type === 'reasoning' && target.segmentId === event.segmentId) blocks[index] = { ...target, content: target.content + content };
    else if (target?.type === 'reasoning_started' && event.type === 'reasoning' && target.segmentId === event.segmentId) blocks[index] = { id: target.id, type: 'reasoning', content, ...scoped };
    else if (content.trim()) blocks.push({ id, type: event.type, content, ...scoped });
  } else if (event.type === 'stream_reset') {
    // Retry invalidates only the current model segment, retaining completed tools.
    // Scoped Sidekick text already belongs to the finished delegate call.
    for (let last = blocks.at(-1); last && (last.type === 'content' || last.type === 'reasoning' || last.type === 'reasoning_started') && !last.segmentId; last = blocks.at(-1)) blocks.pop();
  } else if (event.type === 'tool_call') {
    const existing = event.toolCallId && blocks.find(block => block.type === 'tool_call' && block.toolCallId === event.toolCallId);
    if (!existing) blocks.push({ id, type: 'tool_call', ...(event.toolCallId ? { toolCallId: event.toolCallId } : {}), name: event.name || 'unknown', status: '执行中', args: argsObject(event.args ?? event.arguments) });
  }
  else if (event.type === 'tool_update') {
    let existing = blocks.find(block => block.type === 'tool_call' && block.toolCallId === event.toolCallId);
    if (existing?.type === 'tool_call') {
      existing = edit(existing);
      if (event.name) existing.name = event.name;
      if (event.args != null) existing.args = argsObject(event.args);
      if (event.result != null) existing.result = stringify(event.result);
      else if (event.resultDelta != null) existing.result = (existing.result || '') + event.resultDelta;
      if (event.async && event.status === 'running' && existing.status === '执行中') existing.background = true;
    }
  }
  else if (event.type === 'tool_result') {
    const found = [...blocks].reverse().find(block => block.type === 'tool_call' && (event.toolCallId ? block.toolCallId === event.toolCallId : block.status === '执行中' && (!event.name || block.name === event.name)));
    const result = stringify(event.result ?? content);
    // fusion_plan 已退役，仅在回放旧会话时命中；当前工具是 checklist_update。
    const isChecklistUpdate = (found?.type === 'tool_call' && ((found.name === 'checklist_update' && result === '待办清单已更新') || (found.name === 'fusion_plan' && result === 'Fusion 计划已更新')) && event.status !== 'failed' && event.status !== 'running');
    const steps = isChecklistUpdate ? checklistSteps(found.args?.steps) : [];
    if (found?.type === 'tool_call' && steps.length) {
      // 成功的清单更新只以 checklist 呈现；再次更新替换原位块，调用行不在聊天中重复显示。
      const plan: ChatBlock = { id: message.id + '-checklist', type: 'checklist', title: '待办清单', steps };
      const previousPlan = blocks.findIndex(block => block.id === plan.id);
      const callIndex = blocks.indexOf(found);
      if (previousPlan < 0) { blocks[callIndex] = plan; } else { blocks[previousPlan] = plan; blocks.splice(callIndex, 1); }
    } else if (found?.type === 'tool_call') { const target = edit(found); target.result = result; target.status = event.status === 'running' ? '执行中' : event.status ? (event.status === 'failed' ? '失败' : '成功') : /^(错误|Error|Exception|\[failed\])/i.test(target.result) ? '失败' : '成功'; if (event.duration) target.duration = `${event.duration}ms`; }
  } else if (event.type === 'file_changes' && event.changes?.length) {
    let summary = blocks.find(block => block.type === 'file_changes');
    if (!summary || summary.type !== 'file_changes') { summary = { id, type: 'file_changes', changes: [] }; blocks.push(summary); }
    else { summary = edit(summary); summary.changes = summary.changes.map(change => ({ ...change })); }
    for (const change of event.changes) { const old = summary.changes.find(item => item.path === change.path); if (old) {
      // Successive edits of one file collapse into a single net diff (not the file shown twice).
      const merged = mergeFileDiffs(old.diff, change.diff);
      if (merged) { old.diff = merged.diff; old.additions = merged.additions; old.deletions = merged.deletions; }
      else { old.additions += change.additions || 0; old.deletions += change.deletions || 0; old.diff = [old.diff, change.diff].filter(Boolean).join('\n'); }
      old.created ||= change.created;
    } else summary.changes.push(change); }
  } else if (event.type === 'choice' && event.options?.length) blocks.push({ id, type: 'choice', ...(event.permissionRequestId ? { permissionRequestId: event.permissionRequestId } : {}), question: event.title || event.question || '请选择', description: event.description, options: event.options.map(option => ({ title: option.title, value: option.value, description: option.summary })) });
  else if (event.type === 'permission_resolved') {
    for (const block of blocks) if (block.type === 'choice' && block.permissionRequestId === event.permissionRequestId) edit(block).selected = block.options.find(option => option.value === event.optionId)?.title || '已取消';
  }
  // Local fallback when stopping Native aborts fetch before its final SSE marker.
  else if (event.type === 'native_reply_stopped') {
    const lastContent = blocks.filter(block => block.type === 'content').at(-1);
    if (!(lastContent?.type === 'content' && lastContent.content.trimEnd().endsWith(USER_STOPPED_REPLY))) {
      const last = blocks.at(-1);
      if (last?.type === 'content') {
        blocks[blocks.length - 1] = { ...last, content: `${last.content}\n\n${USER_STOPPED_REPLY}` };
      } else blocks.push({ id: `${message.id}-${blocks.length}`, type: 'content', content: USER_STOPPED_REPLY });
    }
  }
  else if (event.type === 'complete' && content) {
    // Scoped Sidekick text is already finished; a non-streaming lead reply
    // after a Fusion call still lands as its own normal content block.
    for (let index = blocks.length - 1; index >= 0; index--) {
      const block = blocks[index];
      if (block.type === 'tool_call' && block.name === 'fusion_delegate') break;
      if (block.type === 'content' && !block.segmentId && block.content.trim()) return message;
    }
    blocks.push({ id, type: 'content', content });
  }
  if (blocks.length === previous.length && blocks.every((block, index) => block === previous[index])) return message;
  return { ...message, blocks, text: blocks.flatMap(block => block.type === 'content' ? [block.content] : []).join('\n\n') };
}

type HistoryContentPart = { type: string; text?: string; image_url?: { url: string }; imageUrl?: { url: string } };
export type HistoryMessage = { snapshot_id?: string; rollback_id?: string; role: string; content?: string | HistoryContentPart[] | null; contentParts?: HistoryContentPart[] | null; timestamp?: number; web_hidden?: boolean; webHidden?: boolean; reasoning_content?: string; response_reasoning?: unknown; responseReasoning?: unknown; tool_call_id?: string; tool_calls?: { id: string; function?: { name: string; arguments: unknown }; name?: string; arguments?: unknown }[]; file_changes?: StreamEvent['changes']; fileChanges?: StreamEvent['changes']; turn_started_at?: number; turn_finished_at?: number; tool_duration_ms?: number; tool_status?: 'running' | 'completed' | 'failed'; tool_name?: string; fusion_events?: StreamEvent[] };

/** Legacy `chatHistory.hasEncryptedReasoning`: does a stored turn hide reasoning? */
export function hasEncryptedReasoning(value: unknown) {
  if (!value) return false;
  try {
    const item = (typeof value === 'string' ? JSON.parse(value) : value) as { type?: string; encrypted_content?: string } | null;
    return item?.type === 'reasoning' && typeof item.encrypted_content === 'string' && item.encrypted_content.length > 0;
  } catch {
    return false;
  }
}

export function historyMessages(raw: HistoryMessage[]): Message[] {
  const messages: Message[] = [];
  // Providers may reuse call IDs across turns. Bind results (including late
  // async results and Fusion transcripts) to the originating call object.
  type HistoryToolCall = NonNullable<HistoryMessage['tool_calls']>[number];
  const callsById = new Map<string, HistoryToolCall>();
  const results = new Map<HistoryToolCall, HistoryMessage>();
  for (const entry of raw) {
    if (entry.role === 'user') callsById.clear();
    if (entry.role === 'assistant') for (const call of entry.tool_calls || []) callsById.set(call.id, call);
    if (entry.role !== 'tool' || !entry.tool_call_id) continue;
    const call = callsById.get(entry.tool_call_id);
    if (!call) continue;
    const name = call.function?.name || call.name;
    if (name === 'fusion_delegate' ? !entry.tool_name || entry.tool_name === name : entry.tool_name !== 'fusion_delegate') results.set(call, entry);
  }
  let current: Message | undefined;
  for (const [index, entry] of raw.entries()) {
    // The history API serializes ChatMessage.contentParts separately; JSONL uses content[].
    const parts = entry.contentParts?.length ? entry.contentParts : Array.isArray(entry.content) ? entry.content : undefined;
    const content = parts ? parts.filter(part => part.type === 'text').map(part => part.text || '').join('\n') : typeof entry.content === 'string' ? entry.content : '';
    const time = entry.timestamp ? new Date(entry.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '';
    if (entry.role === 'user') {
      current = undefined;
      if (!entry.web_hidden && !entry.webHidden) messages.push({ id: `history-${index}`, role: 'user', text: content, time, historyCount: index + 1, snapshotId: entry.snapshot_id, rollbackId: entry.rollback_id || entry.snapshot_id, rollbackTimestamp: entry.timestamp, images: (parts || []).flatMap(part => {
        const url = part.image_url?.url || part.imageUrl?.url;
        return part.type === 'image_url' && url ? [url] : [];
      }) });
    } else if (entry.role === 'tool') {
      if (current) current.historyCount = index + 1;
    } else if (entry.role === 'assistant') {
      if (!current) { current = { id: `history-${index}`, role: 'assistant', text: '', blocks: [], time, startedAt: entry.turn_started_at || entry.timestamp, finishedAt: entry.turn_finished_at || entry.timestamp }; messages.push(current); }
      const events: StreamEvent[] = [];
      if (entry.reasoning_content) events.push({ type: 'reasoning', content: entry.reasoning_content });
      if (hasEncryptedReasoning(entry.response_reasoning || entry.responseReasoning)) events.push({ type: 'reasoning_started' });
      const calls = entry.tool_calls || [];
      // Preamble streamed in the same model event as the delegate call belongs
      // before it; replaying tools first would reorder the lead's chronology.
      const delegates = calls.some(call => (call.function?.name || call.name) === 'fusion_delegate');
      if (delegates && content.trim()) events.push({ type: 'content', content });
      for (const call of calls) {
        const name = call.function?.name || call.name || 'unknown';
        events.push({ type: 'tool_call', toolCallId: call.id, name, args: call.function?.arguments ?? call.arguments });
        const result = results.get(call);
        // A Fusion handoff replays its inline transcript between the delegate
        // call and its result, in the same order the live stream produced.
        if (name === 'fusion_delegate' && result?.fusion_events) for (const fused of result.fusion_events) events.push(fused);
        if (result?.tool_status === 'running') events.push({ type: 'tool_update', toolCallId: call.id, async: true, status: 'running' });
        if (result) events.push({ type: 'tool_result', toolCallId: call.id, name, result: result.content, status: result.tool_status, duration: result.tool_duration_ms });
      }
      if (!delegates && content.trim()) events.push({ type: 'content', content });
      if (entry.file_changes || entry.fileChanges) events.push({ type: 'file_changes', changes: entry.file_changes || entry.fileChanges });
      for (const event of events) Object.assign(current, applyEvent(current, event));
      current.finishedAt = entry.turn_finished_at || entry.timestamp || current.finishedAt;
      current.historyCount = index + 1;
    }
  }
  return messages;
}
export function remoteSession(item: RemoteSession, workspace: Workspace): Session {
  return { id: `${workspace.hash}/${item.name}`, name: item.name, workspaceHash: workspace.hash, title: item.title || item.name, workspace: workspace.name, kind: 'remote', messages: [], mtime: item.mtime, messageCount: item.messageCount || 0, worktreeMode: !!item.worktreeMode, ...(item.agentId ? { agentId: item.agentId } : {}), ...(item.customAgentId ? { customAgentId: item.customAgentId } : {}), ...(item.mode ? { mode: item.mode } : {}), ...(item.office ? { office: true } : {}) };
}
export function configProviders(config: RemoteConfig): Provider[] {
  return (config.modelChannels || []).map(channel => ({ id: channel.id, name: channel.name, type: channel.apiProtocol, baseUrl: channel.baseUrl, apiKey: channel.apiKey, compatibility: channel.specialCompatibility, count: channel.models.length, enabled: true, models: channel.models.map(model => ({ ...model, priceEnabled: !!model.price, inputPrice: model.price?.input || 0, cachePrice: model.price?.cache || 0, outputPrice: model.price?.output || 0 })) }));
}
export function providerChannels(providers: Provider[]) {
  return providers.map(provider => ({ id: provider.id, name: provider.name, baseUrl: provider.baseUrl || '', apiKey: provider.apiKey || '', apiProtocol: provider.type, specialCompatibility: provider.compatibility || '', models: (provider.models || []).map(model => ({ name: model.name, ...(model.displayName?.trim() ? { displayName: model.displayName.trim() } : {}), contextTokens: model.contextTokens, maxTokens: model.maxTokens, imageInput: model.imageInput, ...(model.reasoningEfforts !== undefined ? { reasoningEfforts: model.reasoningEfforts } : {}), ...(model.priceEnabled ? { price: { input: model.inputPrice, cache: model.cachePrice, output: model.outputPrice } } : {}) })) }));
}
export function sessionQuery(session: Session) { return `workspaceHash=${encodeURIComponent(session.workspaceHash || '')}&sessionName=${encodeURIComponent(session.name || '')}`; }
export function sessionRoute(session: Session, suffix = '') { return `/sessions/${encodeURIComponent(session.name || '')}${suffix}?workspaceHash=${encodeURIComponent(session.workspaceHash || '')}`; }
export const permissionLabel = (hitl: string) => hitl === 'approval' ? '按需审批' : hitl === 'auto' ? '自动审批' : '完全自动';
export const permissionValue = (label: string) => label === '按需审批' ? 'approval' : label === '自动审批' ? 'auto' : 'free';
