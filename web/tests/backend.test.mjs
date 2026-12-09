import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const diffSource = await readFile(new URL('../src/diff.ts', import.meta.url), 'utf8');
const diffModuleUrl = 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(diffSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64');
const source = await readFile(new URL('../src/backend.ts', import.meta.url), 'utf8');
let { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
outputText = outputText.replaceAll("'./diff'", JSON.stringify(diffModuleUrl)).replaceAll('"./diff"', JSON.stringify(diffModuleUrl));
const { acpStopMessage, friendlyFailureText, SseParser, StreamEventBuffer, LoopraClient, LoopraApiError, isSessionOccupiedError, applyEvent, historyMessages, hasEncryptedReasoning, remoteSession, configProviders, providerChannels, sessionRoute, permissionLabel, permissionValue, CHAT_WORKSPACE, isChatWorkspace, withChatWorkspace } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
const chatSource = await readFile(new URL('../src/chat.ts', import.meta.url), 'utf8');
const chatUrl = 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(chatSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64');
const { runningBackgroundTools } = await import(chatUrl);
const webSource = await readFile(new URL('../src/web-sources.ts', import.meta.url), 'utf8');
const webSourceUrl = 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(webSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64');
const { messageWebSources } = await import(webSourceUrl);
const knowledgeSource = await readFile(new URL('../src/knowledge.ts', import.meta.url), 'utf8');
const knowledgeUrl = 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(knowledgeSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64');
const { messageKnowledgeSources } = await import(knowledgeUrl);

test('knowledge sources use the same tool result in live chat and restored history', () => {
  const source = { baseId: 'b1', base: '发布', documentId: 'd1', document: 'notes.md', chunk: 1, text: '截止日期为下周一。', score: 0.98 };
  const result = JSON.stringify({ sources: [source, source, { ...source, chunk: 'invalid' }] });
  const name = 'search_knowledge';
  const live = applyEvent(applyEvent({ id: 'reply', role: 'assistant', text: '', blocks: [] },
    { type: 'tool_call', toolCallId: 'knowledge', name }),
    { type: 'tool_result', toolCallId: 'knowledge', name, result, status: 'completed' });
  const restored = historyMessages([
    { role: 'user', content: '截止日期是什么？' },
    { role: 'assistant', tool_calls: [{ id: 'knowledge', name, arguments: { query: '截止日期' } }] },
    { role: 'tool', tool_call_id: 'knowledge', content: result },
  ]);
  assert.deepEqual(messageKnowledgeSources(live.blocks), [source]);
  assert.deepEqual(messageKnowledgeSources(restored.at(-1).blocks), [source]);
});

test('knowledge model downloads report progress and require a successful terminal event', async t => {
  let events = 'event: progress\ndata: {"percent":50}\n\nevent: done\ndata: {}\n\n';
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(new URL(url).pathname, '/api/knowledge/local-models/pull');
    assert.deepEqual(JSON.parse(request.body), { model: 'bge-m3' });
    const chunks = [events.slice(0, 31), events.slice(31)];
    return new Response(new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const api = new LoopraClient();
  const observed = [];
  const signal = new AbortController().signal;
  await api.pullKnowledgeModel('bge-m3', percent => observed.push(percent), signal);
  assert.deepEqual(observed, [50]);

  events = 'event: error\ndata: {"error":"Ollama is offline"}\n\n';
  await assert.rejects(api.pullKnowledgeModel('bge-m3', () => {}, signal), /Ollama is offline/);
  events = 'event: progress\ndata: {"percent":99}\n\n';
  await assert.rejects(api.pullKnowledgeModel('bge-m3', () => {}, signal), /连接已中断/);
});

test('tool output deltas append while snapshots and final results replace', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  const events = [
    { type: 'tool_call', toolCallId: 't1', name: 'shell' },
    { type: 'tool_update', toolCallId: 't1', resultDelta: '你' },
    { type: 'tool_update', toolCallId: 't1', resultDelta: '好' },
    { type: 'tool_update', toolCallId: 't1', name: 'Shell' },
    { type: 'tool_update', toolCallId: 't1', result: '' },
    { type: 'tool_update', toolCallId: 't1', resultDelta: 'new' },
    { type: 'tool_result', toolCallId: 't1', result: 'new\nExit code: 0', status: 'completed' },
  ];
  for (const [index, event] of events.entries()) {
    message = applyEvent(message, event);
    if (index === 3) assert.equal(message.blocks[0].result, '你好');
    if (index === 4) assert.equal(message.blocks[0].result, '');
  }
  assert.equal(message.blocks[0].result, 'new\nExit code: 0');
  assert.equal(message.blocks[0].status, '成功');
});

test('asynchronous tool history replaces running receipt without extra messages', () => {
  const history = [
    { role: 'user', content: 'run' },
    { role: 'assistant', tool_calls: [{ id: 'slow', name: 'shell', arguments: {} }] },
    { role: 'tool', tool_call_id: 'slow', content: '{"async":true,"status":"running","call_id":"slow"}', tool_status: 'running' },
  ];
  const running = historyMessages(history);
  assert.equal(running[1].blocks[0].status, '执行中');
  assert.equal(running[1].blocks[0].background, true);
  assert.deepEqual(runningBackgroundTools(running[1]), [{ callId: 'slow', name: 'shell' }]);
  const completed = historyMessages([...history,
    { role: 'assistant', content: 'Working on something independent.' },
    { role: 'tool', tool_call_id: 'slow', content: 'final evidence', tool_status: 'completed', async_tool_result: true },
    { role: 'assistant', content: 'done' },
  ]);
  assert.equal(completed.length, 2);
  assert.equal(completed[1].blocks.filter(block => block.type === 'tool_call').length, 1);
  assert.equal(completed[1].blocks[0].status, '成功');
  assert.equal(completed[1].blocks[0].result, 'final evidence');
  assert.equal(running[1].blocks[0].status, '执行中');
  const failed = historyMessages([...history, { role: 'tool', tool_call_id: 'slow', content: 'context canceled', tool_status: 'failed' }]);
  assert.equal(failed[1].blocks[0].status, '失败');
});

test('a stale background receipt does not mark another turn with the same call ID', () => {
  const call = { id: 'call_0', name: 'shell', arguments: {} };
  const history = [
    { role: 'user', content: 'old turn' },
    { role: 'assistant', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, tool_status: 'running', content: 'old receipt' },
    { role: 'user', content: 'new turn' },
    { role: 'assistant', tool_calls: [{ ...call }] },
  ];
  const messages = historyMessages(history);
  assert.deepEqual(runningBackgroundTools(messages[1]), [{ callId: call.id, name: call.name }]);
  assert.deepEqual(runningBackgroundTools(messages[3]), []);
  assert.equal(messages[3].blocks[0].result, undefined);
});

test('async tool updates mark only the detached call as background until its final result', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  const apply = event => { message = applyEvent(message, event); };
  const block = id => message.blocks.find(item => item.toolCallId === id);
  apply({ type: 'tool_call', toolCallId: 'sync-1', name: 'read' });
  apply({ type: 'tool_update', toolCallId: 'sync-1', resultDelta: 'partial' });
  apply({ type: 'tool_call', toolCallId: 'slow-1', name: 'shell' });
  apply({ type: 'tool_call', toolCallId: 'slow-2', name: 'rg' });
  apply({ type: 'tool_update', toolCallId: 'slow-1', async: true, status: 'running' });
  assert.equal(block('sync-1').background, undefined);
  assert.equal(block('slow-1').background, true);
  assert.equal(block('slow-2').background, undefined);
  assert.deepEqual(runningBackgroundTools(message), [{ callId: 'slow-1', name: 'shell' }]);
  apply({ type: 'tool_result', toolCallId: 'slow-1', result: 'done', status: 'completed' });
  assert.equal(block('slow-1').status, '成功');
  apply({ type: 'tool_update', toolCallId: 'slow-1', async: true, status: 'running' });
  assert.equal(block('slow-1').status, '成功');
  apply({ type: 'tool_update', toolCallId: 'slow-2', async: true, status: 'running' });
  apply({ type: 'tool_result', toolCallId: 'slow-2', result: 'context canceled', status: 'failed' });
  assert.equal(block('slow-2').status, '失败');
  assert.deepEqual(runningBackgroundTools(message), []);
});

test('a view cancellation signal does not disable request deadlines', async () => {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  let deadline;
  let deadlineMs;
  let receivedSignal;
  try {
    AbortSignal.timeout = ms => { deadlineMs = ms; deadline = new AbortController(); return deadline.signal; };
    globalThis.fetch = async (_url, init) => {
      receivedSignal = init.signal;
      return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
    };
    const view = new AbortController();
    const request = new LoopraClient().request('/agent-engines/config', 'GET', undefined, view.signal);
    assert.equal(deadlineMs, 65000);
    assert.notEqual(receivedSignal, view.signal);
    deadline.abort(new DOMException('Deadline exceeded', 'TimeoutError'));
    await assert.rejects(request, error => error.reason === 'request_timeout');
    const cancelled = new LoopraClient().request('/config', 'GET', undefined, view.signal);
    assert.equal(deadlineMs, 30000);
    view.abort();
    await assert.rejects(cancelled, error => error.name === 'AbortError');
  } finally { globalThis.fetch = originalFetch; AbortSignal.timeout = originalTimeout; }
});

test('fork and branch requests allow ACP startup time even with a caller signal', async () => {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  const deadlines = [];
  try {
    AbortSignal.timeout = ms => { deadlines.push(ms); return new AbortController().signal; };
    globalThis.fetch = async () => Response.json({ success: true, data: { sessionName: 'new-session' } });
    const client = new LoopraClient();
    for (const route of ['/sessions/source/fork?workspaceHash=project', '/sessions/source/branch?messageCount=2']) {
      await client.request(route, 'POST', undefined, new AbortController().signal);
    }
    await client.request('/sessions/source/title', 'PUT', { title: 'Title' });
    assert.deepEqual(deadlines, [65000, 65000, 30000]);
  } finally { globalThis.fetch = originalFetch; AbortSignal.timeout = originalTimeout; }
});

test('model display names round-trip independently of API names and can be cleared', () => {
  const channels = [{ id: 'main', name: 'Main', baseUrl: '', apiKey: '', apiProtocol: 'responses', specialCompatibility: '', models: [{ name: 'namespace/long-api-model-id', displayName: 'Flash', contextTokens: 128000, maxTokens: 32768, imageInput: true }] }];
  const providers = configProviders({ modelChannels: channels });
  assert.deepEqual(providerChannels(providers), channels);
  providers[0].models[0].displayName = '  新名称  ';
  assert.equal(providerChannels(providers)[0].models[0].displayName, '新名称');
  assert.equal(providerChannels(providers)[0].models[0].name, 'namespace/long-api-model-id');
  providers[0].models[0].displayName = '  ';
  assert.equal('displayName' in providerChannels(providers)[0].models[0], false);
});

test('HTTP and SSE preserve occupation reasons while ordinary conflicts stay distinct', async () => {
  const original = globalThis.fetch;
  const client = new LoopraClient();
  const signal = new AbortController().signal;
  try {
    globalThis.fetch = async () => Response.json({ success: false, error: 'Busy in another app', reason: 'thread_active_writer' }, { status: 409 });
    await assert.rejects(client.request('/agent-engines/config'), error =>
      isSessionOccupiedError(error) && error.status === 409 && error.message === 'Busy in another app');
    await assert.rejects(client.stream({}, () => {}, signal), isSessionOccupiedError);
    globalThis.fetch = async () => new Response('event: error\ndata: {"error":"Busy","reason":"thread_active_writer"}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    await assert.rejects(client.stream({}, () => {}, signal), isSessionOccupiedError);
    globalThis.fetch = async () => Response.json({ success: false, error: '会话已被占用' }, { status: 409 });
    await assert.rejects(client.request('/agent-engines/config'), error =>
      error instanceof LoopraApiError && !isSessionOccupiedError(error));
    assert.equal(isSessionOccupiedError(new Error('thread_active_writer')), false);
  } finally { globalThis.fetch = original; }
});

test('pure chat is a first-class workspace that never appears in project lists twice', () => {
  const projects = [{ hash: 'p1', name: 'Project', path: '/project' }, { ...CHAT_WORKSPACE }];
  const visible = withChatWorkspace(projects);
  assert.equal(visible[0].kind, 'chat');
  assert.equal(visible.filter(isChatWorkspace).length, 1);
  assert.equal(visible[1].kind, 'project');
});

test('ACP stop notices distinguish completion from cancellation and limits', () => {
  assert.equal(acpStopMessage('end_turn'), '');
  assert.equal(acpStopMessage(undefined), '');
  assert.match(acpStopMessage('cancelled'), /已停止/);
  assert.match(acpStopMessage('max_tokens'), /尚未完成/);
  assert.match(acpStopMessage('max_turn_requests'), /请求次数上限/);
  assert.match(acpStopMessage('refusal'), /拒绝/);
});

test('stopped Native replies retain their blocks and append the stop marker exactly once', () => {
  const marker = '{{用户主动打断}}';
  for (const initial of [
    [],
    [{ type: 'reasoning', content: '已生成的思考' }],
    [{ type: 'reasoning', content: '已生成的思考' }, { type: 'content', content: '部分回复' }],
    [{ type: 'content', content: '工具前的回复' }, { type: 'tool_call', toolCallId: 't1', name: 'read' }],
    [{ type: 'content', content: `部分回复\n\n${marker}` }],
    [{ type: 'content', content: '部分回复' }, { type: 'sub_start', subId: 'child', task: 'background' }, { type: 'content', content: `\n\n${marker}` }],
  ]) {
    let message = { id: 'stopped', role: 'assistant', text: '', blocks: [] };
    for (const event of initial) message = applyEvent(message, event);
    const before = message;
    message = applyEvent(message, { type: 'native_reply_stopped' });
    assert.ok(message.text.endsWith(marker));
    assert.equal(message.text.split(marker).length - 1, 1);
    for (let index = 0; index < before.blocks.length; index++) {
      const previous = before.blocks[index], current = message.blocks[index];
      if (previous.type === 'content') assert.ok(current.content.startsWith(previous.content));
      else assert.deepEqual(current, previous);
    }
    assert.deepEqual(applyEvent(message, { type: 'native_reply_stopped' }), message);
    assert.equal(applyEvent(before, { type: 'complete', stopReason: 'end_turn' }), before);
    assert.equal(applyEvent(before, { type: 'complete', stopReason: 'cancelled' }), before);
  }
});

test('SSE preserves fragmented UTF-8, CRLF, comments and multiline frames', () => {
  const events = [];
  const parser = new SseParser(event => events.push(event));
  const bytes = new TextEncoder().encode(': heartbeat\r\nevent: content\r\ndata: "连接成功"\r\n\r\nevent: tool_call\ndata: {"name":"read",\ndata: "args":{"path":"a.ts"}}\n\nevent: done\ndata: {}\n\n');
  const decoder = new TextDecoder();
  for (const byte of bytes) parser.push(decoder.decode(new Uint8Array([byte]), { stream: true }));
  parser.push(decoder.decode(), true);
  assert.deepEqual(events, [{ type: 'content', content: '连接成功' }, { type: 'tool_call', name: 'read', args: { path: 'a.ts' } }, { type: 'done' }]);
});

test('stream keeps tool names, empty results, retry boundaries and final text distinct', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  for (const event of [
    { type: 'tool_call', name: 'read', args: '{"path":"a"}' },
    { type: 'tool_call', name: 'search', args: {} },
    { type: 'tool_result', name: 'read', result: '' },
    { type: 'tool_result', name: 'search', result: 'found' },
    { type: 'reasoning', content: 'invalid' },
    { type: 'content', content: 'retry text' },
    { type: 'stream_reset' },
    { type: 'content', content: '正确' },
    { type: 'content', content: '回答' },
    { type: 'complete', content: '正确回答' },
  ]) message = applyEvent(message, event);
  assert.equal(message.text, '正确回答');
  assert.equal(message.blocks.length, 3);
  assert.equal(message.blocks[0].status, '成功');
  assert.equal(message.blocks[0].result, '');
  assert.equal(message.blocks[1].result, 'found');
  assert.deepEqual(message.blocks[0].args, { path: 'a' });
});

test('history merges assistant turns and tool results, preserving branch counts and hidden boundaries', () => {
  const history = historyMessages([
    { role: 'system', content: 'system' },
    { role: 'user', content: 'hello', timestamp: 1000 },
    { role: 'assistant', reasoning_content: 'thinking', tool_calls: [{ id: 'tc', function: { name: 'read', arguments: '{"path":"a"}' } }], timestamp: 1100 },
    { role: 'tool', tool_call_id: 'tc', content: 'file', tool_duration_ms: 20 },
    { role: 'assistant', content: 'done', timestamp: 2000 },
    { role: 'user', web_hidden: true, content: 'hidden' },
    { role: 'assistant', content: 'next', timestamp: 3000 },
  ]);
  assert.deepEqual(history.map(item => item.text), ['hello', 'done', 'next']);
  assert.equal(history[1].blocks[1].result, 'file');
  assert.equal(history[1].blocks[1].duration, '20ms');
  assert.equal(history[1].historyCount, 5);
  assert.equal(history[2].historyCount, 7);
  const toolTurn = historyMessages([{ role: 'assistant', tool_calls: [{ id: 'finish', function: { name: 'finish', arguments: {} } }] }, { role: 'tool', tool_call_id: 'finish', content: 'done' }]);
  assert.equal(toolTurn[0].historyCount, 2);
});

test('ACP child permissions keep their request identity and resolve in the parent conversation', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  message = applyEvent(message, { type: 'sub_choice', subId: 'codex-child', permissionRequestId: 'child-request', title: 'Read', options: [{ title: 'Allow once', value: 'allow' }] });
  assert.equal(message.blocks[0].permissionRequestId, 'child-request');
  assert.equal(message.blocks[0].subId, 'codex-child');
  message = applyEvent(message, { type: 'permission_resolved', permissionRequestId: 'child-request', optionId: 'allow' });
  assert.equal(message.blocks[0].selected, 'Allow once');
});

test('history reload keeps API contentParts images and text instead of replacing the live bubble with an empty one', () => {
  const images = ['data:image/png;base64,first', 'data:image/png;base64,second'];
  const [message] = historyMessages([{ role: 'user', content: '', contentParts: [
    { type: 'image_url', imageUrl: { url: images[0] } },
    { type: 'text', text: '看看这两张图' },
    { type: 'image_url', image_url: { url: images[1] } },
  ], timestamp: 1000, snapshot_id: 'snapshot', rollback_id: 'rollback' }]);
  assert.equal(message.text, '看看这两张图');
  assert.deepEqual(message.images, images);
  assert.equal(message.snapshotId, 'snapshot');
  assert.equal(message.rollbackId, 'rollback');
  assert.equal(message.historyCount, 1);
});

test('image-only history survives both API and JSONL formats, including after serialization', () => {
  const image = 'data:image/png;base64,image-only';
  for (const raw of [
    { role: 'user', content: null, contentParts: [{ type: 'image_url', imageUrl: { url: image } }] },
    { role: 'user', content: [{ type: 'image_url', image_url: { url: image } }] },
  ]) {
    const [message] = historyMessages(JSON.parse(JSON.stringify([raw])));
    assert.equal(message.text, '');
    assert.deepEqual(message.images, [image]);
  }
});

test('history keeps plain text when parts are empty and does not duplicate multimodal text', () => {
  const messages = historyMessages([
    { role: 'user', content: '普通文本', contentParts: [] },
    { role: 'user', content: '重复的摘要', contentParts: [{ type: 'text', text: '图片说明' }] },
    { role: 'user', contentParts: [{ type: 'text', text: '隐藏内容' }], web_hidden: true },
  ]);
  assert.deepEqual(messages.map(message => message.text), ['普通文本', '图片说明']);
});

test('session IDs isolate duplicate session names across workspaces and encode routes', () => {
  const a = remoteSession({ name: '会话/a?', title: 'A', mtime: 1 }, { hash: 'a', name: 'same' });
  const b = remoteSession({ name: '会话/a?', title: 'B', mtime: 1 }, { hash: 'b', name: 'same' });
  assert.notEqual(a.id, b.id);
  assert.equal(a.kind, 'remote');
  assert.equal(sessionRoute(a, '/title'), '/sessions/%E4%BC%9A%E8%AF%9D%2Fa%3F/title?workspaceHash=a');
});

test('channel round trip preserves actual protocols, masked credentials and pricing', () => {
  const channels = [{ id: 'channel', name: 'Channel', apiProtocol: 'responses', specialCompatibility: 'opencode', baseUrl: 'http://example.test/v1', apiKey: 'abc****xyz', models: [{ name: 'model', contextTokens: 128000, maxTokens: 4096, imageInput: true, price: { input: 1, cache: 0.1, output: 2 } }] }];
  assert.deepEqual(providerChannels(configProviders({ modelChannels: channels })), channels);
  for (const mode of ['free', 'approval', 'auto']) assert.equal(permissionValue(permissionLabel(mode)), mode);
});

test('remote model discovery probes unsaved fields and resolves masked keys on the server', async () => {
  const original = globalThis.fetch;
  const client = new LoopraClient();
  const calls = [];
  try {
    globalThis.fetch = async (url, options) => {
      calls.push({ url, method: options.method, body: JSON.parse(options.body) });
      return new Response(JSON.stringify({ success: true, data: [' z-model ', 'a-model', 'z-model', ''] }));
    };
    const saved = { id: 'saved-channel', baseUrl: 'http://127.0.0.1:3425/v1/', apiKey: 'abcd****wxyz', type: 'responses', compatibility: 'opencode' };
    assert.deepEqual(await client.remoteModels(saved), ['a-model', 'z-model']);
    assert.deepEqual(calls[0], { url: 'http://127.0.0.1:4567/api/remote-models', method: 'POST', body: { channelId: 'saved-channel', baseUrl: 'http://127.0.0.1:3425/v1', apiProtocol: 'responses', specialCompatibility: 'opencode' } });
    await client.remoteModels({ ...saved, id: '', apiKey: 'test-only-key', type: 'chat_completions', compatibility: '' });
    assert.equal(calls[1].body.apiKey, 'test-only-key');
    assert.equal(calls[1].body.apiProtocol, 'chat_completions');
    assert.equal(calls[1].body.channelId, undefined);
    await client.remoteModels({ ...saved, apiKey: '' });
    assert.equal(calls[2].body.apiKey, undefined);
    await assert.rejects(client.remoteModels({ ...saved, id: '', apiKey: '' }), /请先填写 API 密钥/);
    await assert.rejects(client.remoteModels({ ...saved, baseUrl: '' }), /请先填写 API 地址/);
    await assert.rejects(client.remoteModels({ ...saved, baseUrl: 'file:///tmp/models' }), /HTTP/);
    assert.equal(calls.length, 3);
  } finally { globalThis.fetch = original; }
});

test('remote model discovery surfaces upstream failures, invalid results and cancellation', async () => {
  const original = globalThis.fetch;
  const client = new LoopraClient();
  const provider = { id: 'saved-channel', baseUrl: 'http://127.0.0.1:3425', apiKey: '', type: 'responses' };
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ success: false, error: '远程 API 返回错误 (401)' }));
    await assert.rejects(client.remoteModels(provider), /401/);
    globalThis.fetch = async () => new Response(JSON.stringify({ success: true, data: [{ id: 'unexpected' }] }));
    await assert.rejects(client.remoteModels(provider), /无效的模型列表/);
    globalThis.fetch = async () => new Response(JSON.stringify({ success: true, data: [] }));
    assert.deepEqual(await client.remoteModels(provider), []);
    const controller = new AbortController(); controller.abort();
    globalThis.fetch = async (_url, options) => { options.signal.throwIfAborted(); };
    await assert.rejects(client.remoteModels(provider, controller.signal), error => error.name === 'AbortError');
  } finally { globalThis.fetch = original; }
});

test('HTTP and SSE failures surface instead of inventing a mock response', async () => {
  const original = globalThis.fetch;
  const client = new LoopraClient('http://127.0.0.1:4567');
  const signal = new AbortController().signal;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ success: false, error: 'Agent 未就绪' }), { headers: { 'content-type': 'application/json' } });
    await assert.rejects(client.request('/config'), /Agent 未就绪/);
    await assert.rejects(client.stream({}, () => {}, signal), /Agent 未就绪/);
    globalThis.fetch = async () => new Response('event: content\ndata: "partial"\n\n', { headers: { 'content-type': 'text/event-stream' } });
    const received = [];
    await assert.rejects(client.stream({}, event => received.push(event), signal), /连接意外中断/);
    assert.equal(received[0].content, 'partial');
    globalThis.fetch = async () => new Response('event: error\ndata: {"error":"upstream unavailable"}\n\nevent: done\ndata: {}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    await assert.rejects(client.stream({}, () => {}, signal), /upstream unavailable/);
  } finally { globalThis.fetch = original; }
});

test('completion stops stream reading, and abort reaches fetch without a fallback', async () => {
  const original = globalThis.fetch;
  const client = new LoopraClient();
  try {
    globalThis.fetch = async () => new Response('event: content\ndata: "OK"\n\nevent: done\ndata: {}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    const events = [];
    await client.stream({}, event => events.push(event), new AbortController().signal);
    assert.equal(events[0].content, 'OK');
    const controller = new AbortController(); controller.abort();
    globalThis.fetch = async (_url, options) => { options.signal.throwIfAborted(); };
    await assert.rejects(client.stream({}, () => {}, controller.signal), error => error.name === 'AbortError');
  } finally { globalThis.fetch = original; }
});


test('Loopra terminal reply or approval accepts EOF while preserving trailing events and errors', async () => {
  const original = globalThis.fetch;
  const client = new LoopraClient();
  const signal = new AbortController().signal;
  try {
    const frame = 'event: complete\ndata: "Loopra 连接成功"\n\n';
    globalThis.fetch = async () => new Response(frame + 'event: usage\ndata: {"promptTokens":12}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    const events = [];
    await client.stream({}, event => events.push(event), signal);
    assert.deepEqual(events.map(event => event.type), ['complete', 'usage']);
    globalThis.fetch = async () => new Response('event: choice\ndata: {"title":"审批","options":[]}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    await client.stream({}, () => {}, signal);
    globalThis.fetch = async () => new Response(frame + 'event: error\ndata: {"error":"save failed"}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    await assert.rejects(client.stream({}, () => {}, signal), /save failed/);
    globalThis.fetch = async () => new Response(frame + 'event: stream_reset\ndata: {}\n\nevent: content\ndata: "partial retry"\n\n', { headers: { 'content-type': 'text/event-stream' } });
    await assert.rejects(client.stream({}, () => {}, signal), /连接意外中断/);
  } finally { globalThis.fetch = original; }
});

test('file change accumulation preserves the reversible patches', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  message = applyEvent(message, { type: 'file_changes', changes: [{ path: 'a.ts', additions: 2, deletions: 0, created: true, diff: 'patch1' }] });
  message = applyEvent(message, { type: 'file_changes', changes: [{ path: 'a.ts', additions: 1, deletions: 1, diff: 'patch2' }] });
  assert.deepEqual(message.blocks[0].changes, [{ path: 'a.ts', additions: 3, deletions: 1, created: true, diff: 'patch1\npatch2' }]);
});

test('tool output snapshots update running calls by ID and survive final results and history reload', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  for (const toolCallId of ['read', 'shell']) message = applyEvent(message, { type: 'tool_call', toolCallId, name: 'Read', args: { path: toolCallId } });
  message = applyEvent(message, { type: 'tool_update', toolCallId: 'read', result: 'first\n' });
  message = applyEvent(message, { type: 'tool_update', toolCallId: 'shell', result: 'error\n' });
  message = applyEvent(message, { type: 'tool_update', toolCallId: 'read', result: 'first\nsecond\n' });
  assert.equal(message.blocks[0].result, 'first\nsecond\n');
  assert.equal(message.blocks[0].status, '执行中');
  assert.equal(message.blocks[1].result, 'error\n');
  assert.deepEqual(message.blocks[0].args, { path: 'read' });
  const saved = 'first\nsecond\n\nExit code: 0';
  message = applyEvent(message, { type: 'tool_result', toolCallId: 'read', result: saved, status: 'completed' });
  message = applyEvent(message, { type: 'tool_result', toolCallId: 'shell', result: 'error\n\nExit code: 7', status: 'failed' });
  assert.equal(message.blocks[0].result, saved, 'the final snapshot replaces, rather than appends to, live output');
  assert.equal(message.blocks[1].status, '失败');
  const [reloaded] = historyMessages([
    { role: 'assistant', tool_calls: [{ id: 'read', function: { name: 'Read', arguments: '{}' } }, { id: 'shell', function: { name: 'Run', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'read', content: saved },
    { role: 'tool', tool_call_id: 'shell', content: '[failed] error\n\nExit code: 7' },
  ]);
  assert.equal(reloaded.blocks[0].result, saved);
  assert.equal(reloaded.blocks[1].status, '失败', 'persisted external-agent failures retain their status');
});

test('live child tool output stays isolated from a parent call with the same ID', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  message = applyEvent(message, { type: 'tool_call', toolCallId: 'read', name: 'Read' });
  message = applyEvent(message, { type: 'sub_start', subId: 'child', task: 'Explore' });
  message = applyEvent(message, { type: 'sub_tool_call', subId: 'child', toolCallId: 'read', name: 'Read' });
  message = applyEvent(message, { type: 'sub_tool_update', subId: 'child', toolCallId: 'read', result: 'child output' });
  assert.equal(message.blocks[0].result, undefined);
  assert.equal(message.blocks[1].blocks[0].result, 'child output');
  assert.equal(message.blocks[1].blocks[0].status, '执行中');
});

test('sub-agent output stays isolated and approvals preserve backend IDs and values', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  message = applyEvent(message, { type: 'sub_start', subId: 7, task: 'Explore' });
  message = applyEvent(message, { type: 'sub_content', subId: 7, token: 'result' });
  message = applyEvent(message, { type: 'sub_choice', subId: 7, options: [{ title: '同意', value: '/agree' }] });
  message = applyEvent(message, { type: 'sub_end', subId: 7 });
  assert.equal(message.blocks[0].name, 'Explore');
  assert.equal(message.blocks[0].blocks[0].content, 'result');
  assert.equal(message.blocks[0].status, '成功');
  assert.equal(message.blocks[1].subId, '7');
  assert.equal(message.blocks[1].options[0].value, '/agree');
  assert.equal(message.text, '');
});

test('background sub-agent blocks do not split the parent Markdown message', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  message = applyEvent(message, { type: 'content', content: '1. first\n' });
  // Claude flattens nested traffic onto the root stream, so the sub-agent block
  // appears in the middle of the parent's numbered list.
  message = applyEvent(message, { type: 'sub_start', subId: 'task-1', task: 'Explore' });
  message = applyEvent(message, { type: 'sub_content', subId: 'task-1', token: 'child' });
  message = applyEvent(message, { type: 'sub_end', subId: 'task-1', status: 'completed' });
  message = applyEvent(message, { type: 'content', content: '2. second' });
  const contents = message.blocks.filter(block => block.type === 'content');
  assert.equal(contents.length, 1);
  assert.equal(contents[0].content, '1. first\n2. second');
  assert.equal(message.text, '1. first\n2. second');
  assert.equal(message.blocks[1].type, 'sub_agent');
  assert.equal(message.blocks[1].status, '成功');

  message = applyEvent(message, { type: 'sub_end', subId: 'task-2', status: 'error' });
  assert.equal(message.blocks[2].status, '失败');
});

test('encrypted reasoning opens a slot that visible deltas replace', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  message = applyEvent(message, { type: 'reasoning_started' });
  assert.deepEqual(message.blocks, [{ id: 'reply-0', type: 'reasoning_started', content: '' }]);
  // Repeated starts collapse into one slot (legacy only pushes when the last
  // block is a different type).
  message = applyEvent(message, { type: 'reasoning_started' });
  assert.equal(message.blocks.length, 1);
  message = applyEvent(message, { type: 'reasoning', content: '可读思考' });
  assert.deepEqual(message.blocks, [{ id: 'reply-0', type: 'reasoning', content: '可读思考' }]);
  // A retry (stream_reset) also drops the empty encrypted slot.
  message = applyEvent(message, { type: 'reasoning_started' });
  message = applyEvent(message, { type: 'stream_reset' });
  assert.deepEqual(message.blocks, []);
});

test('history marks turns whose reasoning was encrypted', () => {
  assert.equal(hasEncryptedReasoning(undefined), false);
  assert.equal(hasEncryptedReasoning('not json'), false);
  assert.equal(hasEncryptedReasoning({ type: 'reasoning', encrypted_content: '' }), false);
  assert.equal(hasEncryptedReasoning({ type: 'reasoning', encrypted_content: 'gAAAA' }), true);
  assert.equal(hasEncryptedReasoning(JSON.stringify({ type: 'reasoning', encrypted_content: 'gAAAA' })), true);
  const messages = historyMessages([
    { role: 'user', content: '你好', timestamp: 1 },
    { role: 'assistant', content: '嗯', response_reasoning: { type: 'reasoning', encrypted_content: 'gAAAA' }, timestamp: 2 },
  ]);
  assert.deepEqual(messages[1].blocks.map(block => block.type), ['reasoning_started', 'content']);
  const plain = historyMessages([{ role: 'assistant', content: '嗯', response_reasoning: { type: 'reasoning', encrypted_content: '' } }]);
  assert.deepEqual(plain[0].blocks.map(block => block.type), ['content']);
});

test('successive full-file diffs of one path collapse into a single net diff', () => {
  const created = '@@ -1,0 +1,3 @@\n+a\n+b\n+c\n';
  const edited = '@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n';
  const message = { id: 'm', role: 'assistant', text: '', blocks: [] };
  const first = applyEvent(message, { type: 'file_changes', changes: [{ path: 'x.txt', additions: 3, deletions: 0, created: true, diff: created }] });
  const merged = applyEvent(first, { type: 'file_changes', changes: [{ path: 'x.txt', additions: 1, deletions: 1, diff: edited }] });
  const [change] = merged.blocks.find(block => block.type === 'file_changes').changes;
  assert.equal(change.created, true);
  assert.equal(change.additions, 3);
  assert.equal(change.deletions, 0);
  assert.equal(change.diff, '@@ -1,0 +1,3 @@\n+a\n+B\n+c\n');
});

test('native file changes retain reversible headers and newline markers after merging and history reload', () => {
  const changes = [
    { path: 'x.txt', additions: 2, deletions: 0, created: true, diff: '--- a/x.txt\n+++ b/x.txt\n@@ -1,0 +1,2 @@\n+a\r\n+b\n\\ No newline at end of file\n' },
    { path: 'x.txt', additions: 1, deletions: 1, created: false, diff: '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n a\r\n-b\n\\ No newline at end of file\n+B\n\\ No newline at end of file\n' },
  ];
  let live = { id: 'm', role: 'assistant', text: '', blocks: [] };
  for (const change of changes) live = applyEvent(live, { type: 'file_changes', changes: [change] });
  const history = historyMessages([
    { role: 'user', content: 'edit' },
    ...changes.map(change => ({ role: 'assistant', file_changes: [change] })),
  ])[1];
  const [merged] = live.blocks.find(block => block.type === 'file_changes').changes;
  assert.deepEqual(history.blocks.find(block => block.type === 'file_changes').changes, [merged]);
  assert.equal(merged.created, true);
  assert.equal(merged.additions, 2);
  assert.equal(merged.deletions, 0);
  assert.equal(merged.diff, '--- a/x.txt\n+++ b/x.txt\n@@ -1,0 +1,2 @@\n+a\r\n+B\n\\ No newline at end of file\n');
});


test('ACP tool IDs match concurrent identical tools and retain explicit status', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  for (const event of [
    { type: 'tool_call', toolCallId: 'a', name: 'read', args: { path: 'a' } },
    { type: 'tool_call', toolCallId: 'b', name: 'read', args: { path: 'b' } },
    { type: 'tool_result', toolCallId: 'b', name: 'read', result: 'plain failure', status: 'failed' },
    { type: 'tool_result', toolCallId: 'a', name: 'read', result: 'Error is just file text', status: 'completed' },
    { type: 'tool_result', toolCallId: 'unknown', name: 'read', result: 'wrong', status: 'failed' },
  ]) message = applyEvent(message, event);
  assert.equal(message.blocks[0].result, 'Error is just file text');
  assert.equal(message.blocks[0].status, '成功');
  assert.equal(message.blocks[1].result, 'plain failure');
  assert.equal(message.blocks[1].status, '失败');
});

test('ACP permission keeps request ID and resolves on the original stream', () => {
  let message = applyEvent({ id: 'reply', role: 'assistant', text: '', blocks: [] }, {
    type: 'choice', permissionRequestId: 'request-1', title: 'write', options: [{ title: '允许一次', value: 'allow-once' }],
  });
  assert.equal(message.blocks[0].permissionRequestId, 'request-1');
  message = applyEvent(message, { type: 'permission_resolved', permissionRequestId: 'request-1', optionId: 'allow-once' });
  assert.equal(message.blocks[0].selected, '允许一次');
});

test('ACP approval event alone does not turn an interrupted stream into completion', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => new Response('event: choice\ndata: {"permissionRequestId":"p","options":[]}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  try {
    await assert.rejects(new LoopraClient().stream({ message: 'hi' }, () => {}, new AbortController().signal), /连接意外中断/);
  } finally { globalThis.fetch = previous; }
});

test('ACP delayed tool arguments update one card while retaining its result', () => {
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  for (const event of [
    { type: 'tool_call', toolCallId: 'write-1', name: 'Preparing file', args: {} },
    { type: 'tool_update', toolCallId: 'write-1', name: 'Write output.txt', args: '{"file_path":"output.txt"}' },
    { type: 'tool_result', toolCallId: 'write-1', name: 'Write output.txt', status: 'completed', result: 'written' },
    { type: 'tool_update', toolCallId: 'write-1', args: { file_path: 'output.txt', content: 'hello' } },
  ]) message = applyEvent(message, event);
  assert.equal(message.blocks.length, 1);
  assert.equal(message.blocks[0].name, 'Write output.txt');
  assert.deepEqual(message.blocks[0].args, { file_path: 'output.txt', content: 'hello' });
  assert.equal(message.blocks[0].status, '成功');
  assert.equal(message.blocks[0].result, 'written');
});

test('remote conversations preserve their Agent identity independently of model providers', () => {
  const session = remoteSession({ name: 'claude-chat', mtime: 1, messageCount: 2, agentId: 'claude-code' }, { hash: 'p', name: 'Project', path: '/project' });
  assert.equal(session.agentId, 'claude-code');
  assert.equal(session.id, 'p/claude-chat');
});

test('stream updates share untouched tools and never mutate previously rendered blocks', () => {
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  const events = [
    { type: 'tool_call', toolCallId: 'read', name: 'read', args: { path: 'large.txt' } },
    { type: 'tool_result', toolCallId: 'read', result: 'x'.repeat(100_000) },
    { type: 'content', content: 'first' }, { type: 'content', content: ' second' },
    { type: 'sub_start', subId: 'child', task: 'child' },
    { type: 'sub_tool_call', subId: 'child', toolCallId: 'child-tool', name: 'read' },
    { type: 'sub_tool_update', subId: 'child', toolCallId: 'child-tool', args: { path: 'a' } },
    { type: 'sub_tool_result', subId: 'child', toolCallId: 'child-tool', result: 'done' },
    { type: 'sub_content', subId: 'child', content: 'child text' }, { type: 'sub_end', subId: 'child' },
    { type: 'tool_update', toolCallId: 'read', name: 'updated' },
    { type: 'file_changes', changes: [{ path: 'a', additions: 1, deletions: 0, diff: 'first' }] },
    { type: 'file_changes', changes: [{ path: 'a', additions: 2, deletions: 0, diff: 'second' }] },
    { type: 'choice', permissionRequestId: 'approval', options: [{ title: 'Allow', value: 'yes' }] },
    { type: 'permission_resolved', permissionRequestId: 'approval', optionId: 'yes' },
    { type: 'stream_reset' },
  ];
  for (const event of events) {
    freeze(message); freeze(event);
    const previous = JSON.stringify(message);
    const next = applyEvent(message, event);
    assert.equal(JSON.stringify(message), previous);
    if (event.type === 'content') assert.equal(next.blocks[0], message.blocks[0], 'text leaves large tool output untouched');
    if (event.type.startsWith('sub_')) assert.equal(next.blocks[0], message.blocks[0], 'child events leave parent tools untouched');
    message = next;
  }
  assert.equal(message.text, 'first second');
  assert.equal(applyEvent(message, { type: 'usage' }), message, 'non-message metadata needs no new message');
});

test('buffered text preserves stream semantics, child ownership and control event order', () => {
  const events = [], failures = [];
  const buffer = new StreamEventBuffer(event => events.push(event), error => failures.push(error));
  const source = [
    { type: 'content', content: ' ' }, { type: 'content', content: 'first' },
    ...Array.from({ length: 100 }, () => ({ type: 'content', token: 'x' })),
    { type: 'token_speed', tokensPerSecond: 10 }, { type: 'token_speed', tokensPerSecond: 20 },
    { type: 'choice', permissionRequestId: 'approval', options: [{ title: 'Allow', value: 'yes' }] },
    { type: 'sub_content', subId: 'a', content: 'A' }, { type: 'sub_content', subId: 'b', content: 'B' },
    { type: 'sub_content', subId: 'a', content: '2' },
    { type: 'stream_reset' }, { type: 'reasoning', content: 'think' }, { type: 'content', content: 'final' },
    { type: 'complete' },
  ];
  for (const event of source) buffer.push(event);
  buffer.close();
  const seed = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  assert.deepEqual(events.reduce(applyEvent, seed), source.reduce(applyEvent, seed));
  assert.equal(events.filter(event => event.type === 'token_speed').length, 1);
  assert.equal(events.find(event => event.type === 'token_speed').tokensPerSecond, 20);
  assert.equal(events.filter(event => event.type === 'content').length, 4);
  assert.deepEqual(failures, []);
});

test('first text and approvals are immediate, and cancellation discards pending deliveries', () => {
  const events = [];
  const buffer = new StreamEventBuffer(event => events.push(event), assert.fail);
  buffer.push({ type: 'content', content: 'first' });
  assert.equal(events.length, 1);
  buffer.push({ type: 'content', content: 'next' });
  assert.equal(events.length, 1);
  buffer.push({ type: 'elicitation', elicitationRequestId: 'question' });
  assert.deepEqual(events.map(event => event.type), ['content', 'content', 'elicitation']);
  buffer.push({ type: 'content', content: 'discard' });
  buffer.close(false); buffer.flush(); buffer.push({ type: 'content', content: 'late' });
  assert.equal(events.length, 3);
});

test('buffers deliver during an open stream and bound queued memory', async () => {
  let delivered;
  const ready = new Promise(resolve => { delivered = resolve; });
  const events = [];
  const buffer = new StreamEventBuffer(event => { events.push(event); if (event.content === 'later') delivered(); }, assert.fail, 1);
  try {
    buffer.push({ type: 'content', content: 'first' }); buffer.push({ type: 'content', content: 'later' });
    await ready;
    assert.equal(events.length, 2);
    buffer.push({ type: 'content', content: 'x'.repeat(32768) });
    assert.equal(events.length, 3, 'large bursts flush without retaining an unbounded queue');
  } finally { buffer.close(false); }
});

test('completion and upstream failure retain buffered partial text and close the timer', async () => {
  const original = globalThis.fetch;
  const frame = (type, data) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  try {
    for (const terminal of ['done', 'error', 'eof']) {
      globalThis.fetch = async () => new Response(frame('content', { content: 'first' }) + frame('content', { content: ' buffered' }) + (terminal === 'eof' ? '' : frame(terminal, { error: 'failed' })), { headers: { 'content-type': 'text/event-stream' } });
      const events = [];
      const pending = new LoopraClient().stream({}, event => events.push(event), new AbortController().signal);
      if (terminal === 'done') await pending;
      else await assert.rejects(pending, terminal === 'error' ? /failed/ : /连接意外中断/);
      assert.equal(events.map(event => event.content || '').join(''), 'first buffered');
    }
  } finally { globalThis.fetch = original; }
});

test('an async buffered callback failure cancels the reader and rejects the owning stream', async () => {
  const original = globalThis.fetch;
  let cancelled = false;
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('event: content\ndata: "first"\n\nevent: content\ndata: "buffered"\n\n')); },
    cancel() { cancelled = true; },
  }), { headers: { 'content-type': 'text/event-stream' } });
  try {
    await assert.rejects(new LoopraClient().stream({}, event => { if (event.content === 'buffered') throw new Error('render failed'); }, new AbortController().signal), /render failed/);
    assert.equal(cancelled, true);
  } finally { globalThis.fetch = original; }
});

test('checklist updates collapse into one shared checklist; failures keep the last plan', () => {
  const steps = (...rows) => ({ steps: rows });
  let message = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  const events = [
    { type: 'tool_call', toolCallId: 'p1', name: 'checklist_update', args: steps(
      { description: '梳理现状', status: 'done' },
      { description: '实现改动', status: 'active' }) },
    { type: 'tool_result', toolCallId: 'p1', name: 'checklist_update', result: '待办清单已更新', status: 'completed' },
    { type: 'tool_call', toolCallId: 'p2', name: 'checklist_update', args: steps(
      { description: '梳理现状', status: 'done' },
      { description: '实现改动', owner: 'sidekick', status: 'done' },
      { description: '审查并交付', owner: '', status: 'active' }) },
    // 工具调用与结果之间可能夹带其他调用；收敛删除中间行后新块 id 仍须唯一。
    { type: 'tool_call', toolCallId: 'batched-read', name: 'read', args: { path: 'a.ts' } },
    { type: 'tool_result', toolCallId: 'p2', name: 'checklist_update', result: '待办清单已更新', status: 'completed' },
    { type: 'content', content: '收尾' },
  ];
  for (const event of events) message = applyEvent(message, event);
  assert.equal(new Set(message.blocks.map(block => block.id)).size, message.blocks.length);
  const plans = message.blocks.filter(block => block.type === 'checklist');
  assert.equal(plans.length, 1);
  assert.equal(plans[0].title, '待办清单');
  assert.deepEqual(plans[0].steps, [
    { description: '梳理现状', status: 'done' },
    { description: '实现改动', owner: 'sidekick', status: 'done' },
    { description: '审查并交付', status: 'active' },
  ]);
  assert.equal(message.blocks.filter(block => block.type === 'tool_call' && block.name === 'checklist_update').length, 0);

  // 失败的更新保持普通工具行，不覆盖上一份清单。
  message = applyEvent(message, { type: 'tool_call', toolCallId: 'p3', name: 'checklist_update', args: steps({ description: 'x', owner: 'sidekick', status: 'active' }) });
  message = applyEvent(message, { type: 'tool_result', toolCallId: 'p3', name: 'checklist_update', result: '待办清单需要 1 到 12 个步骤', status: 'failed' });
  const surviving = message.blocks.filter(block => block.type === 'checklist');
  assert.equal(surviving.length, 1);
  assert.equal(surviving[0].steps.length, 3);
  const failedRow = message.blocks.find(block => block.type === 'tool_call' && block.toolCallId === 'p3');
  assert.equal(failedRow?.status, '失败');

  // JSONL 回放走同一归约：旧 fusion_plan 记录与新 checklist_update 顺序出现，
  // 最新一份清单胜出。
  const history = historyMessages([
    { role: 'user', content: '干活' },
    { role: 'assistant', tool_calls: [{ id: 'p1', name: 'fusion_plan', arguments: JSON.stringify(steps(
      { description: '梳理现状', owner: 'lead', status: 'done' },
      { description: '实现改动', owner: 'sidekick', status: 'active' })) }] },
    { role: 'tool', tool_call_id: 'p1', content: 'Fusion 计划已更新', tool_status: 'completed' },
    { role: 'assistant', tool_calls: [{ id: 'p2', name: 'checklist_update', arguments: steps(
      { description: '梳理现状', status: 'done' },
      { description: '实现改动', owner: 'sidekick', status: 'done' }) }] },
    { role: 'tool', tool_call_id: 'p2', content: '待办清单已更新', tool_status: 'completed' },
    { role: 'assistant', content: 'done' },
  ]);
  const restored = history[1].blocks.filter(block => block.type === 'checklist');
  assert.equal(restored.length, 1);
  assert.deepEqual(restored[0].steps.map(step => [step.owner, step.status]), [[undefined, 'done'], ['sidekick', 'done']]);
  assert.equal(history[1].blocks.filter(block => block.type === 'tool_call').length, 0);

  // 只有旧 fusion_plan 记录的历史会话也还原成清单。
  const legacy = historyMessages([
    { role: 'user', content: '干活' },
    { role: 'assistant', tool_calls: [{ id: 'p1', name: 'fusion_plan', arguments: steps(
      { description: '实现改动', owner: 'sidekick', status: 'active' }) }] },
    { role: 'tool', tool_call_id: 'p1', content: 'Fusion 计划已更新', tool_status: 'completed' },
    { role: 'assistant', content: 'done' },
  ]);
  const legacyPlan = legacy[1].blocks.filter(block => block.type === 'checklist');
  assert.equal(legacyPlan.length, 1);
  assert.deepEqual(legacyPlan[0].steps, [{ description: '实现改动', owner: 'sidekick', status: 'active' }]);

  // 没有清单调用的消息保持原样。
  const plain = historyMessages([
    { role: 'user', content: 'hi' },
    { role: 'assistant', tool_calls: [{ id: 't1', name: 'shell', arguments: {} }] },
    { role: 'tool', tool_call_id: 't1', content: 'ok', tool_status: 'completed' },
    { role: 'assistant', content: 'done' },
  ]);
  assert.equal(plain[1].blocks.filter(block => block.type === 'checklist').length, 0);
  assert.equal(plain[1].blocks[0].type, 'tool_call');
});

test('fusion sidekick transcript renders inline scoped blocks live and from history', () => {
  const segment = 'sub-f01';
  const fused = [
    { type: 'reasoning', content: 'Sidekick 先读文件', segmentId: segment },
    { type: 'tool_call', toolCallId: `fusion:${segment}:read-1`, name: 'read', args: '{"file_path":"a.go"}' },
    { type: 'tool_result', toolCallId: `fusion:${segment}:read-1`, name: 'read', result: 'file body', status: 'completed' },
    { type: 'content', content: '执行模型已完成实现', segmentId: segment },
  ];
  const live = [
    { type: 'content', content: '先调查' },
    { type: 'tool_call', toolCallId: 'delegate-1', name: 'fusion_delegate', args: { profile: 'implement', task: '实现' } },
    ...fused,
    { type: 'tool_result', toolCallId: 'delegate-1', name: 'fusion_delegate', result: '执行模型已完成实现', status: 'completed' },
    { type: 'content', content: '已核对改动，可以交付' },
  ];
  const seed = () => ({ id: 'reply', role: 'assistant', text: '', blocks: [] });
  const liveMessage = live.reduce(applyEvent, seed());
  const segment2 = 'sub-f02';
  const fused2 = [
    { type: 'content', content: '第二段执行完成', segmentId: segment2 },
  ];
  const history = historyMessages([
    { role: 'user', content: '实现' },
    { role: 'assistant', content: '先调查', tool_calls: [{ id: 'delegate-1', name: 'fusion_delegate', arguments: { profile: 'implement', task: '实现' } }] },
    { role: 'tool', tool_call_id: 'delegate-1', tool_name: 'fusion_delegate', content: '执行模型已完成实现', tool_status: 'completed', fusion_events: fused },
    { role: 'assistant', content: '已核对改动，可以交付' },
    { role: 'user', content: '再核对一遍' },
    // Provider reuses the same call id; this turn must replay its own transcript.
    { role: 'assistant', tool_calls: [{ id: 'delegate-1', name: 'fusion_delegate', arguments: { profile: 'test', task: '核对' } }] },
    { role: 'tool', tool_call_id: 'delegate-1', tool_name: 'fusion_delegate', content: '第二段执行完成', tool_status: 'completed', fusion_events: fused2 },
    { role: 'assistant', content: '全部通过' },
  ]);
  const semantic = message => message.blocks.map(block => [
    block.type,
    block.type === 'tool_call' ? block.name : block.content ?? '',
    block.result ?? '',
    block.status ?? '',
  ]);
  assert.deepEqual(semantic(history[1]), semantic(liveMessage));
  assert.equal(liveMessage.blocks.filter(block => block.type === 'sub_agent').length, 0);
  const texts = liveMessage.blocks.filter(block => block.type === 'content');
  assert.deepEqual(texts.map(block => block.content), ['先调查', '执行模型已完成实现', '已核对改动，可以交付']);
  assert.equal(liveMessage.text, '先调查\n\n执行模型已完成实现\n\n已核对改动，可以交付');
  const second = history[3];
  assert.deepEqual(second.blocks.filter(block => block.segmentId === segment).length, 0);
  assert.deepEqual(second.blocks.filter(block => block.segmentId === segment2).map(block => block.content), ['第二段执行完成']);

  // A non-streaming lead reply lands after the delegate as normal content;
  // a complete echoing already-streamed text is not duplicated.
  const withoutFinal = live.slice(0, -1);
  const completed = applyEvent(withoutFinal.reduce(applyEvent, seed()), { type: 'complete', content: '已核对改动，可以交付' });
  assert.deepEqual(completed.blocks.filter(block => block.type === 'content').map(block => block.content),
    ['先调查', '执行模型已完成实现', '已核对改动，可以交付']);
  const doubled = applyEvent(liveMessage, { type: 'complete', content: '已核对改动，可以交付' });
  assert.equal(doubled, liveMessage);

  // stream_reset drops only the unscoped tail; committed scoped text stays.
  const reset = applyEvent(liveMessage, { type: 'stream_reset' });
  assert.deepEqual(reset.blocks.filter(block => block.type === 'content').map(block => [block.content, block.segmentId]),
    [['先调查', undefined], ['执行模型已完成实现', segment]]);

  // Scoped deltas never merge into the lead's surrounding buffered text.
  const emitted = [];
  const buffer = new StreamEventBuffer(event => emitted.push(event), assert.fail);
  buffer.push({ type: 'content', content: 'lead ' });
  buffer.push({ type: 'content', content: 'scoped', segmentId: segment });
  buffer.push({ type: 'content', content: '-more', segmentId: segment });
  buffer.push({ type: 'content', content: 'tail' });
  buffer.flush();
  buffer.close(false);
  assert.deepEqual(emitted.map(event => [event.content, event.segmentId]),
    [['lead ', undefined], ['scoped-more', segment], ['tail', undefined]]);
});

test('live and replayed web tool results expose the same turn sources', () => {
  const fetchArgs = { action: 'fetch', url: 'https://EXAMPLE.com/docs#setup' };
  const searchArgs = { action: 'search' };
  const fetchResult = 'Read the docs at https://unrelated-fetch-body.example/ for more.';
  const searchResult = 'Title: Example docs\r\nURL: https://example.com/docs\r\nPublished: N/A\r\nAuthor: N/A\r\nHighlights:\r\nURL: https://unrelated.example/\r\n---\r\n\r\nTitle: N/A\r\nURL: https://react.dev/reference/react/useId\r\nPublished: N/A\r\nHighlights:';
  const expected = [
    { url: 'https://example.com/docs#setup', hostname: 'example.com', title: 'Example docs' },
    { url: 'https://react.dev/reference/react/useId', hostname: 'react.dev' },
  ];
  const replayed = historyMessages([
    { role: 'user', content: 'look up the docs' },
    { role: 'assistant', tool_calls: [
      { id: 'web-fetch', name: 'web', arguments: fetchArgs },
      { id: 'web-search', name: 'web', arguments: searchArgs },
    ] },
    { role: 'tool', tool_call_id: 'web-fetch', content: fetchResult, tool_status: 'completed' },
    { role: 'tool', tool_call_id: 'web-search', content: searchResult, tool_status: 'completed' },
    { role: 'assistant', content: 'final answer' },
  ]);
  assert.deepEqual(messageWebSources(replayed[1].blocks), expected);
  let live = { id: 'reply', role: 'assistant', text: '', blocks: [] };
  live = applyEvent(live, { type: 'tool_call', toolCallId: 'web-fetch', name: 'web', args: fetchArgs });
  live = applyEvent(live, { type: 'tool_call', toolCallId: 'web-search', name: 'web', args: searchArgs });
  assert.deepEqual(messageWebSources(live.blocks), []);
  live = applyEvent(live, { type: 'tool_result', toolCallId: 'web-fetch', result: '{"async":true,"status":"running","call_id":"web-fetch"}', status: 'running' });
  assert.deepEqual(messageWebSources(live.blocks), []);
  live = applyEvent(live, { type: 'tool_result', toolCallId: 'web-fetch', result: fetchResult, status: 'completed' });
  live = applyEvent(live, { type: 'tool_result', toolCallId: 'web-search', result: searchResult, status: 'completed' });
  assert.deepEqual(messageWebSources(live.blocks), expected);
});

test('web sources skip failed, unrelated and unsafe URLs and include nested code results', () => {
  const tool = (name, status, args, result) => ({ type: 'tool_call', name, status, args, result });
  const blocks = [
    tool('web', '失败', { action: 'fetch', url: 'https://failed.example/' }, 'network error'),
    tool('read', '成功', { action: 'fetch', url: 'https://not-web.example/' }, 'file body'),
    tool('web', '成功', { action: 'fetch', url: 'javascript:alert(1)' }, 'done'),
    { type: 'sub_agent', name: 'researcher', status: '成功', blocks: [
      tool('web', '成功', { action: ' CodeSearch ' }, 'Title: URL Standard\nURL: https://url.spec.whatwg.org/?expr=(a)&b=2\nCode/Highlights:\nexample'),
    ] },
    { type: 'content', content: 'See https://answer-body.example/ for details.' },
  ];
  assert.deepEqual(messageWebSources(blocks), [
    { url: 'https://url.spec.whatwg.org/?expr=(a)&b=2', hostname: 'url.spec.whatwg.org', title: 'URL Standard' },
  ]);
});

test('friendlyFailureText extracts the message from serialized JSON-RPC errors', () => {
  const raw = '{"code":-32015,"message":"Session \'careful-education\' is already open in another process. Close the other instance before opening it here.","data":{"cognition.ai/errorKind":"session_locked","cognition.ai/retryable":true}}';
  assert.equal(friendlyFailureText(raw), "Session 'careful-education' is already open in another process. Close the other instance before opening it here.");
  assert.equal(friendlyFailureText(`load config: ${raw}`), "Session 'careful-education' is already open in another process. Close the other instance before opening it here.");
  assert.equal(new LoopraApiError(raw).message.includes('session_locked'), false);
});

test('friendlyFailureText keeps ordinary and malformed messages unchanged', () => {
  assert.equal(friendlyFailureText('offline'), 'offline');
  assert.equal(friendlyFailureText('{"code":-32015,"message":'), '{"code":-32015,"message":');
  assert.equal(friendlyFailureText('{"code":1,"data":{"nested":{}}}'), '{"code":1,"data":{"nested":{}}}');
  // 正数 code 多为网关 HTTP 状态类错误，不做 JSON-RPC 折叠
  assert.equal(friendlyFailureText('{"code":429,"message":"rate limited"}'), '{"code":429,"message":"rate limited"}');
});
