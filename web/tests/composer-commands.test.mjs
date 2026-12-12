import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { reactI18nextStubUrl } from './i18n-test-utils.mjs';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://test.invalid' });
const globals = {
  window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element, File: dom.window.File, FileReader: dom.window.FileReader, IS_REACT_ACT_ENVIRONMENT: true,
  requestAnimationFrame: callback => { callback(); return 0; },
};
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(() => {
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

const reactUrl = import.meta.resolve('react');
const { act, createElement, useRef, useState } = await import(reactUrl);
const { createRoot } = await import('react-dom/client');
const { Simulate } = await import('react-dom/test-utils');
const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
async function sourceUrl(name, dependencies = {}) {
  const source = await readFile(new URL(`../src/${name}`, import.meta.url), 'utf8');
  let { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
  } });
  for (const [specifier, url] of Object.entries({ react: reactUrl, 'react-i18next': reactI18nextStubUrl, 'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), ...dependencies })) {
    outputText = outputText.replaceAll(`'${specifier}'`, JSON.stringify(url)).replaceAll(`"${specifier}"`, JSON.stringify(url));
  }
  return dataUrl(outputText);
}
const composerSource = await readFile(new URL('../src/components/Composer.tsx', import.meta.url), 'utf8');
const selectorSource = await readFile(new URL('../src/components/ModelReasoningSelector.tsx', import.meta.url), 'utf8');
const iconNames = [...new Set([...[composerSource, selectorSource].join('\n').matchAll(/import \{ ([^}]+) \} from 'lucide-react'/g)].flatMap(match => match[1].split(',').map(name => name.trim())))];
const icons = dataUrl([...iconNames, 'Brain', 'Bot'].map(name => `export const ${name}=()=>null;`).join('\n'));
const nextui = dataUrl(`
const { createElement, forwardRef } = await import(${JSON.stringify(reactUrl)});
export const Button = forwardRef(({children, onPress, isDisabled, isIconOnly, variant, color, size, className, startContent, ...props}, ref) =>
  createElement('button', {type:'button', ref, className, disabled:isDisabled, onClick:onPress, ...props}, startContent, children));
export const Chip = ({children, title, classNames, startContent, endContent}) => createElement('span', {title, className:classNames?.base}, startContent, children, endContent);
export const Tooltip = ({children}) => children;
export const Input = ({value, onValueChange, 'aria-label':label, autoFocus, isDisabled}) => createElement('input', {value, autoFocus, disabled:isDisabled, 'aria-label':label, onChange:event=>onValueChange(event.target.value)});
export const Slider = ({value, className}) => createElement('div', {className, 'data-value':value});
export const Switch = ({isSelected, isDisabled, onValueChange, 'aria-label':label, 'aria-labelledby':labelId}) => createElement('input', {type:'checkbox', checked:isSelected, disabled:isDisabled, 'aria-label':label, 'aria-labelledby':labelId, onChange:event=>onValueChange(event.target.checked)});
export const Checkbox = ({isSelected, onValueChange, children}) => createElement('label', null,
  createElement('input', {type:'checkbox', checked:isSelected, onChange:event=>onValueChange(event.target.checked)}), children);
export const Textarea = () => null, Spinner = () => null;
export const Modal = () => null, ModalBody = () => null, ModalContent = () => null, ModalFooter = () => null, ModalHeader = () => null;
`);
const lib = dataUrl(`
const React = await import(${JSON.stringify(reactUrl)});
export const useLocalState = (_key, initial) => React.useState(initial);
`);
const motion = dataUrl(`
const { createElement } = await import(${JSON.stringify(reactUrl)});
export const Popup = ({open, children, className}) => open ? createElement('div', {className}, children) : null;
export const Collapse = ({open, children}) => open ? children : null;
`);
const placeholder = dataUrl('export default () => null;');
const selectorDependencies = {
  '@nextui-org/react': nextui, 'lucide-react': icons, './Motion': motion,
  '../composer': await sourceUrl('composer.ts'), '../agent-config': await sourceUrl('agent-config.ts'),
  '../layout/menu-placement': await sourceUrl('layout/menu-placement.ts'),
};
const configControls = await sourceUrl('components/AgentConfigControls.tsx', { '@nextui-org/react': nextui, 'lucide-react': icons, '../agent-config': selectorDependencies['../agent-config'] });
const reasoning = await sourceUrl('components/ReasoningControl.tsx', selectorDependencies);
const agentIcon = await sourceUrl('components/AgentIcon.tsx', {
  'lucide-react': icons,
  './plugin-icons': dataUrl('export const lucideIcons = {};'),
  '../custom-agents': dataUrl(`export const isAgentIconImage = icon => icon.startsWith('data:image/');`),
});
const selector = await sourceUrl('components/ModelReasoningSelector.tsx', { ...selectorDependencies, './ReasoningControl': reasoning, './AgentIcon': agentIcon });
const remoteControls = await sourceUrl('components/RemoteControls.tsx', { '@nextui-org/react': nextui });
const mcpControls = await sourceUrl('components/AgentMcpControls.tsx', {
  '@nextui-org/react': nextui, 'lucide-react': icons,
  './RemoteControls': remoteControls,
  './ConnectorIcon': dataUrl('export const ConnectorIcon = () => null;'),
});
const Composer = (await import(await sourceUrl('components/Composer.tsx', {
  'react-dom': import.meta.resolve('react-dom'),
  '@nextui-org/react': nextui, 'lucide-react': icons, '../lib': lib, './Motion': motion,
  '../composer': await sourceUrl('composer.ts'), '../usage': await sourceUrl('usage.ts'),
  '../agent-config': await sourceUrl('agent-config.ts'),
  '../documents': dataUrl(`
    export const LARGE_PASTE_THRESHOLD_CHARS=10000, MAX_DOC_FILE_SIZE=1000000, MAX_IMAGE_COUNT=10, MAX_TEXT_FILE_SIZE=1000000, MAX_UPLOAD_FILES=10;
    export const attachmentLimitReached=()=>false, fileKind=(_, type)=>type.startsWith('image/') ? 'image' : 'text', extractDocumentText=()=>'', formatFileSize=()=>'';
  `),
  './PetCompanion': placeholder, './ModelReasoningSelector': selector, './AgentConfigControls': configControls, './AgentMcpControls': mcpControls, './ComposerQueue': placeholder,
  './KnowledgePicker': await sourceUrl('components/KnowledgePicker.tsx', { '@nextui-org/react': nextui, 'lucide-react': icons, './RemoteControls': remoteControls }),
  './RemoteControls': remoteControls,
  '../knowledge': await sourceUrl('knowledge.ts'),
  '../pets': dataUrl('export const petScale=()=>1;'),
  '../composer-resize': await sourceUrl('composer-resize.ts'),
  '../desktop-attachments': await sourceUrl('desktop-attachments.ts'),
  '../layout/menu-placement': await sourceUrl('layout/menu-placement.ts'),
}))).default;
const { parseSolonCodeQueueCommand } = await import(await sourceUrl('composer.ts'));

const advertised = [
  { name: 'clear', description: 'Clear Agent context' },
  { name: 'review', description: 'Review changes', inputHint: 'branch' },
];
const idle = () => {};
const fastModeSwitch = host => [...host.querySelectorAll('input[aria-labelledby]')]
  .find(input => document.getElementById(input.getAttribute('aria-labelledby'))?.textContent === '快速模式');
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}
async function mount(overrides = {}, requestCommands = () => Promise.resolve(advertised)) {
  const calls = [], sends = [], localActions = [];
  const api = { request(path, method, body, signal) {
    calls.push({ path, signal });
    if (path.startsWith('/agent/acp-state?')) return requestCommands(path).then(commands => ({ plan: [], commands }));
    if (path === '/agent/commands') return Promise.resolve([
      { cmd: '/compact', desc: 'Compact Native history' },
      { cmd: '/plugin', desc: 'Install plugins' }, { cmd: '/init', desc: 'Initialize project' },
    ]);
    if (path === '/agent/skills') return Promise.resolve([{ name: 'project-skill', description: 'Project skill' }]);
    return Promise.resolve([]);
  } };
  let props = {
    agentId: 'codex', connected: true, home: false, language: '中文', draft: '/', api, workspaceHash: 'workspace',
    sessionName: 'first', engines: [{ id: 'codex', name: 'Codex' }, { id: 'claude', name: 'Claude Code' }],
    options: { modelId: '', mode: '完全自动', effort: 'high', fast: false },
    context: { projects: [], skills: [], files: [] }, providers: [], workspaces: [], history: [],
    onOptions: idle, onContext: idle, notify: idle, pets: {}, petEnabled: false, skillOptions: [],
    systemPrompt: '', defaultModel: '', onDefaultModel: idle, queue: [],
    onClear: () => localActions.push('clear'), onNew: () => localActions.push('new'),
    onTerminal: () => localActions.push('terminal'),
    onStop: () => localActions.push('stop'), onStopRemote: () => localActions.push('stopRemote'),
    ...overrides,
  };
  function Harness() {
    const inputRef = useRef(null);
    const [draft, setDraft] = useState(props.draft);
    const [menu, setMenu] = useState(null);
    return createElement(Composer, { menu, onMenuChange: setMenu, ...props, inputRef, draft, onDraft: setDraft, onSend: () => sends.push(draft) });
  }
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Harness)));
  return {
    host, calls, sends, localActions,
    rows: () => [...host.querySelectorAll('.suggestions-list > button')].map(button => button.querySelector('strong').firstChild.textContent),
    async update(next) { props = { ...props, ...next }; await act(async () => root.render(createElement(Harness))); },
    async type(value) {
      const input = host.querySelector('textarea');
      await act(async () => Simulate.change(input, { target: { value } }));
    },
    async key(key) { await act(async () => Simulate.keyDown(host.querySelector('textarea'), { key })); },
    async close() { await act(async () => root.unmount()); host.remove(); },
  };
}

test('the knowledge picker, attachment chips and toolbar count share the draft selection', async () => {
  const guide = { id: 'guide', name: '操作指南', description: '', defaultOpen: true, ready: 1 };
  const notes = { id: 'notes', name: '项目笔记', description: '', defaultOpen: false, ready: 1 };
  const api = { request: async path => path === '/knowledge' ? { usable: true, bases: [guide, notes] } : [] };
  const changes = [];
  const view = await mount({ agentId: 'native', draft: '', onOpenKnowledge: idle, onContext: next => changes.push(next), api });
  const button = () => view.host.querySelector('.composer-knowledge-button');
  const badge = () => button().querySelector('.composer-knowledge-count')?.textContent;
  const remove = name => view.host.querySelector(`button[aria-label="移除知识库：${name}"]`);
  const checkbox = name => [...view.host.querySelectorAll('.knowledge-picker-list > button')].find(button => button.textContent === name);
  try {
    assert.equal(badge(), '1');
    assert.ok(remove(guide.name));
    await act(async () => button().click());
    assert.equal(checkbox(guide.name).getAttribute('aria-checked'), 'true');
    await act(async () => checkbox(notes.name).click());
    await view.update({ context: changes.at(-1) });
    assert.deepEqual(changes.at(-1).knowledgeBaseIds, ['guide', 'notes']);
    assert.equal(badge(), '2');
    assert.equal(button().getAttribute('aria-label'), '选择知识库，已选 2 个');
    assert.ok(remove(notes.name));
    await act(async () => remove(guide.name).click());
    await view.update({ context: changes.at(-1) });
    assert.equal(checkbox(guide.name).getAttribute('aria-checked'), 'false');
    assert.equal(checkbox(notes.name).getAttribute('aria-checked'), 'true');
    assert.equal(badge(), '1');
    await act(async () => remove(notes.name).click());
    await view.update({ context: changes.at(-1) });
    assert.deepEqual(changes.at(-1).knowledgeBaseIds, []);
    assert.equal(badge(), undefined);
    assert.equal(remove(guide.name), null);
    assert.equal(checkbox(guide.name).getAttribute('aria-checked'), 'false');
    const reset = [...view.host.querySelectorAll('.popover-knowledge button')].find(button => button.textContent === '使用默认');
    await act(async () => reset.click());
    await view.update({ context: changes.at(-1) });
    assert.equal(changes.at(-1).knowledgeBaseIds, undefined);
    assert.equal(badge(), '1');
  } finally {
    await view.close();
  }
});

test('the Linux composer attaches an image when WebKit paste exposes no files', async () => {
  const calls = [];
  window.mygo = {
    platform: 'linux', on: () => idle, channel: () => { throw new Error('no drop expected'); },
    async call(method) {
      calls.push(method);
      return { name: 'clipboard.png', type: 'image/png', data: 'iVBORw==' };
    },
  };
  const attached = deferred();
  const view = await mount({ draft: '', onContext: attached.resolve });
  try {
    const input = view.host.querySelector('textarea');
    const paste = text => Simulate.paste(input, {
      clipboardData: { files: [], items: [], getData: () => text }, nativeEvent: { isTrusted: true },
    });
    await act(async () => paste('plain text'));
    assert.deepEqual(calls, []);
    await act(async () => {
      paste('');
      assert.deepEqual((await attached.promise).attachments, [{ name: 'clipboard.png', image: 'data:image/png;base64,iVBORw==', size: 4 }]);
    });
    assert.deepEqual(calls, ['DesktopAttachments.ReadClipboardImage']);
  } finally {
    await view.close();
    delete window.mygo;
  }
});

test('initial configuration loading reserves toolbar controls with skeletons and swaps in real options', async () => {
  const agentConfig = { busy: true, options: undefined, onChange: idle, onPrepare: idle };
  const view = await mount({ draft: '', agentConfig });
  try {
    assert.equal(view.host.querySelector('.composer-bottom').getAttribute('aria-busy'), 'true');
    assert.equal(view.host.querySelectorAll('.composer-skeleton').length, 8);
    assert.match(view.host.querySelector('[role="status"]').textContent, /正在加载输入栏配置/);
    assert.equal(view.host.querySelector('.composer-bottom button'), null, 'initial placeholders cannot trigger unready controls');
    const options = [
      { id: 'mode', category: 'mode', type: 'select', currentValue: 'safe', options: [{ value: 'safe', name: '按需审批' }] },
      { id: 'model', category: 'model', type: 'select', currentValue: 'raw/model-id', options: [{ value: 'raw/model-id', name: 'DeepSeek Flash' }] },
    ];
    await view.update({ agentConfig: { ...agentConfig, busy: false, options } });
    assert.equal(view.host.querySelector('.composer-skeleton'), null);
    assert.equal(view.host.querySelector('.composer-bottom').getAttribute('aria-busy'), null);
    assert.equal(view.host.querySelector('.composer-model > span').textContent, 'DeepSeek Flash');
    await view.update({ agentConfig: { ...agentConfig, options } });
    assert.equal(view.host.querySelector('.composer-skeleton'), null, 'reconnecting with cached options preserves the known controls');
    assert.equal(view.host.querySelector('.composer-model').disabled, true);
  } finally { await view.close(); }
});

test('configuration failures and running sessions keep retry and stop controls instead of skeletons', async () => {
  const view = await mount({ draft: '', agentConfig: { busy: true, error: 'offline', onPrepare: idle } });
  try {
    assert.ok(view.host.querySelector('[aria-label="重试加载 Agent 配置"]'));
    assert.equal(view.host.querySelector('.composer-skeleton'), null);
    await view.update({ agentConfig: { busy: true }, generating: true });
    assert.ok(view.host.querySelector('[aria-label="停止生成"]'));
    assert.equal(view.host.querySelector('.composer-skeleton'), null);
  } finally { await view.close(); }
});

test('configured display names render in the composer and choosing them retains the raw model identity', async () => {
  const name = 'remote-magpie/opendesign-plugin/deepseek-v4.1-flash';
  const modelId = `custom:${name}`;
  const changes = [];
  const view = await mount({ agentId: 'native', draft: '', providers: [{ id: 'custom', name: 'Custom', models: [{ name, displayName: 'DeepSeek Flash' }] }], options: { modelId, mode: '完全自动', effort: 'high', fast: false }, onOptions: value => changes.push(value.modelId) });
  try {
    assert.equal(view.host.querySelector('.composer-model > span').textContent, 'DeepSeek Flash');
    await act(async () => view.host.querySelector('.composer-model').click());
    await act(async () => view.host.querySelector('.model-reasoning-rows > button').click());
    const choice = view.host.querySelector('[role="radio"][aria-label="Custom / DeepSeek Flash"]');
    assert.ok(choice); assert.equal(choice.title, name);
    assert.equal(choice.querySelector('small').textContent, name);
    await act(async () => choice.click());
    assert.deepEqual(changes, [modelId]);
  } finally { await view.close(); }
});

test('Native ACP display names preserve the raw selection and default-model value', async () => {
  const changes = [], defaults = [];
  const value = 'main:namespace/raw-model';
  const view = await mount({ agentId: 'native', draft: '', defaultModel: value, onDefaultModel: id => defaults.push(id), agentConfig: { busy: false, onPrepare() {}, onChange: (...args) => changes.push(args), options: [{ id: 'model', name: '模型', type: 'select', category: 'model', currentValue: value, options: [{ value, name: 'Main / Flash / 中文名', description: 'namespace/raw-model' }] }] } });
  try {
    assert.equal(view.host.querySelector('.composer-model > span').textContent, 'Flash / 中文名');
    await act(async () => view.host.querySelector('.composer-model').click());
    await act(async () => view.host.querySelector('.model-reasoning-rows > button').click());
    const choice = view.host.querySelector('[role="radio"][aria-label="Main / Flash / 中文名"]');
    assert.equal(choice.querySelector('small').textContent, 'namespace/raw-model');
    await act(async () => view.host.querySelector('.model-star').click());
    assert.deepEqual(defaults, [value]);
    await act(async () => choice.click());
    assert.deepEqual(changes, [['model', value]]);
  } finally { await view.close(); }
});

test('ACP slash suggestions use advertised commands and insert without executing local namesakes', async () => {
  const view = await mount();
  try {
    assert.deepEqual(view.rows(), ['/clear', '/review']);
    assert.match(view.host.querySelector('.composer-suggestions').textContent, /Review changes · branch/);
    assert.equal(view.calls.some(call => call.path === '/agent/commands' || call.path === '/agent/skills'), false);
    await act(async () => view.host.querySelector('.suggestions-list > button').click());
    assert.equal(view.host.querySelector('textarea').value, '/clear ');
    assert.deepEqual(view.localActions, []);
    assert.deepEqual(view.sends, []);
    await view.type('/rev');
    assert.deepEqual(view.rows(), ['/review']);
    await view.key('Tab');
    assert.equal(view.host.querySelector('textarea').value, '/review ');
    await view.type('/review main');
    await view.key('Enter');
    assert.deepEqual(view.sends, ['/review main']);
  } finally { await view.close(); }
});

test('ACP suggestions support arrow selection and Escape dismissal', async () => {
  const view = await mount();
  try {
    await view.key('ArrowDown');
    assert.match(view.host.querySelector('.suggestions-list .is-selected').textContent, /review/);
    await view.key('Enter');
    assert.equal(view.host.querySelector('textarea').value, '/review ');
    await view.type('/');
    await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    assert.equal(view.host.querySelector('.composer-suggestions'), null);
    await view.type('/rev');
    assert.deepEqual(view.rows(), ['/review']);
  } finally { await view.close(); }
});

test('live ACP updates replace the command list, including an explicit empty list', async () => {
  const view = await mount({ generating: true, acpCommands: [{ name: 'plan' }] });
  try {
    assert.deepEqual(view.rows(), ['/plan']);
    await view.update({ acpCommands: [{ name: 'review' }] });
    assert.deepEqual(view.rows(), ['/review']);
    await view.update({ acpCommands: [] });
    assert.deepEqual(view.rows(), []);
    assert.match(view.host.querySelector('[role="status"]').textContent, /尚未提供可用指令/);
  } finally { await view.close(); }
});

test('switching Agent or session hides old commands and ignores a late discovery response', async () => {
  const old = deferred(), current = deferred();
  const view = await mount({}, path => path.includes('sessionName=first') ? old.promise : current.promise);
  try {
    assert.match(view.host.querySelector('[role="status"]').textContent, /正在读取/);
    await view.update({ agentId: 'claude', sessionName: 'second' });
    await act(async () => old.resolve([{ name: 'old-codex' }]));
    assert.deepEqual(view.rows(), []);
    await act(async () => current.resolve([{ name: 'claude-command' }]));
    assert.deepEqual(view.rows(), ['/claude-command']);
    assert.match(view.host.querySelector('.suggestions-heading').textContent, /Claude Code/);
  } finally { await view.close(); }
});

test('empty and failed discovery show a status and can retry without sending a message', async () => {
  let attempt = 0;
  const view = await mount({}, async () => {
    attempt++;
    if (attempt === 1) throw new Error('offline');
    return attempt === 2 ? [] : advertised;
  });
  try {
    assert.match(view.host.querySelector('[role="status"]').textContent, /读取 Agent 指令失败/);
    await act(async () => view.host.querySelector('.suggestions-status button').click());
    assert.match(view.host.querySelector('[role="status"]').textContent, /尚未提供可用指令/);
    await act(async () => view.host.querySelector('.suggestions-status button').click());
    assert.deepEqual(view.rows(), ['/clear', '/review']);
    assert.deepEqual(view.sends, []);
  } finally { await view.close(); }
});

test('opening slash suggestions re-reads delayed command announcements', async () => {
  let available = [];
  const view = await mount({ draft: '' }, () => Promise.resolve(available));
  try {
    available = advertised;
    await view.type('/');
    assert.deepEqual(view.rows(), ['/clear', '/review']);
    assert.equal(view.calls.filter(call => call.path.startsWith('/agent/acp-state?')).length, 2);
    await view.type('/missing');
    assert.match(view.host.querySelector('[role="status"]').textContent, /没有匹配/);
  } finally { await view.close(); }
});

test('an open slash menu picks up an announcement arriving after an empty read', async () => {
  const refreshed = deferred();
  let reads = 0;
  const view = await mount({}, async () => ++reads === 1 ? [] : refreshed.promise);
  try {
    assert.deepEqual(view.rows(), []);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    assert.equal(reads, 2);
    await act(async () => refreshed.resolve(advertised));
    assert.deepEqual(view.rows(), ['/clear', '/review']);
    assert.deepEqual(view.sends, []);
  } finally { await view.close(); }
});

test('SolonCode composer actions stay local and preserve remote commands', async () => {
  const view = await mount({ agentId: 'soloncode' });
  const escape = () => act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  try {
    assert.deepEqual(view.rows(), ['/clear', '/interrupt', '/queue', '/review']);
    await act(async () => view.host.querySelector('.suggestions-list > button').click());
    assert.deepEqual(view.localActions, ['clear']);
    assert.deepEqual(view.sends, []);
    await view.update({ generating: true, acpCommands: [{ name: 'review' }] });
    await view.type('/clear');
    await escape();
    await view.key('Enter');
    assert.deepEqual(view.localActions, ['clear'], 'a busy session cannot be cleared');
    assert.equal(view.host.querySelector('textarea').value, '/clear');
    await view.type('/interrupt');
    await escape();
    await view.key('Enter');
    assert.deepEqual(view.localActions, ['clear', 'stop']);
    assert.deepEqual(view.sends, []);
    await view.update({ generating: false, remoteRunning: true });
    await view.type('/interrupt');
    await escape();
    await view.key('Enter');
    assert.deepEqual(view.localActions, ['clear', 'stop', 'stopRemote']);
    await view.update({ remoteRunning: false });
    await view.type('/queue');
    await act(async () => view.host.querySelector('.suggestions-list > button').click());
    assert.equal(view.host.querySelector('textarea').value, '/queue ');
    assert.deepEqual(view.sends, []);
    await view.type('/review main');
    await view.key('Enter');
    assert.deepEqual(view.sends, ['/review main']);
  } finally { await view.close(); }
});

test('SolonCode queue command parser separates controls and message text', () => {
  assert.deepEqual(parseSolonCodeQueueCommand('/queue'), { type: 'list' });
  assert.deepEqual(parseSolonCodeQueueCommand('/queue   '), { type: 'list' });
  assert.deepEqual(parseSolonCodeQueueCommand('/queue List'), { type: 'list' });
  assert.deepEqual(parseSolonCodeQueueCommand('/queue CLEAR'), { type: 'clear' });
  assert.deepEqual(parseSolonCodeQueueCommand('/queue cancel 2'), { type: 'cancel', target: '2' });
  assert.deepEqual(parseSolonCodeQueueCommand('/queue cancel'), { type: 'invalid' });
  assert.deepEqual(parseSolonCodeQueueCommand('/queue cancel 1 2'), { type: 'invalid' });
  assert.deepEqual(parseSolonCodeQueueCommand('/queue first line\nsecond line'), { type: 'enqueue', text: 'first line\nsecond line' });
  assert.equal(parseSolonCodeQueueCommand('/queueing'), undefined);
  assert.equal(parseSolonCodeQueueCommand('ordinary paragraph'), undefined);
});

test('Native waits for the service connection before loading commands, skills and presets', async () => {
  const view = await mount({ agentId: 'native', connected: false });
  try {
    assert.deepEqual(view.calls, []);
    await view.update({ connected: true });
    for (const path of ['/agent/commands', '/agent/skills', '/prompt-presets']) {
      assert.ok(view.calls.some(call => call.path === path), `missing ${path}`);
    }
    assert.ok(view.rows().includes('/compact'));
  } finally { await view.close(); }
});

test('welcome shortcuts focus the composer, respect chat scope and never send a draft', async () => {
  let searches = 0;
  const shortcutsTarget = document.createElement('div');
  const view = await mount({ agentId: 'native', home: true, shortcutsTarget, draft: '', onSearch: () => searches++ });
  const shortcuts = () => [...shortcutsTarget.querySelectorAll('button')];
  const input = view.host.querySelector('textarea');
  try {
    assert.equal(shortcuts().length, 3);
    await act(async () => shortcuts()[2].click());
    assert.equal(searches, 1);
    await act(async () => shortcuts()[0].click());
    assert.equal(input.value, '/');
    assert.ok(view.rows().includes('/new'));
    assert.equal(document.activeElement, input);
    assert.equal(shortcuts().length, 0);
    await view.type('');
    await act(async () => shortcuts()[1].click());
    assert.equal(input.value, '@');
    await view.type('draft');
    assert.equal(shortcuts().length, 0);
    await view.type('');
    await view.update({ chatMode: true });
    assert.equal(shortcuts().length, 2);
    assert.ok(!shortcutsTarget.textContent.includes('@'));
    await view.update({ home: false });
    assert.equal(shortcuts().length, 0);
    assert.deepEqual(view.sends, []);
  } finally { await view.close(); }
});

test('Native retains local actions and its own server-provided slash commands', async () => {
  const view = await mount({ agentId: 'native' });
  try {
    assert.ok(view.rows().includes('/new'));
    assert.ok(view.rows().includes('/compact'));
    assert.equal(view.calls.some(call => call.path.startsWith('/agent/acp-state?')), false);
    await view.type('/clear');
    await view.key('Enter');
    assert.deepEqual(view.localActions, ['clear']);
    assert.deepEqual(view.sends, []);
  } finally { await view.close(); }
});

test('pure chat offers skills and terminal commands while keeping project commands hidden', async () => {
  const view = await mount({ agentId: 'native', chatMode: true, workspaceHash: '__loopra_chat__' });
  try {
    assert.ok(view.rows().includes('/compact'));
    assert.equal(view.rows().includes('/plugin'), false);
    assert.equal(view.rows().includes('/init'), false);
    assert.ok(view.rows().includes('/skills'));
    assert.ok(view.rows().includes('/terminal'));
    assert.ok(view.rows().includes('/skill:project-skill'));
    assert.equal(view.calls.filter(call => call.path === '/agent/skills').length, 1);
    await view.update({ chatMode: false, workspaceHash: 'project' });
    assert.ok(view.rows().includes('/plugin'));
    assert.ok(view.rows().includes('/init'));
    assert.ok(view.rows().includes('/skill:project-skill'));
    assert.equal(view.calls.filter(call => call.path === '/agent/skills').length, 2);
    await view.update({ chatMode: true, workspaceHash: '__loopra_chat__' });
    assert.equal(view.rows().includes('/plugin'), false);
    assert.ok(view.rows().includes('/skill:project-skill'));
  } finally { await view.close(); }
});

test('pure chat terminal shortcut opens the terminal and skills can be selected', async () => {
  let selected;
  const view = await mount({ agentId: 'native', chatMode: true, draft: '/terminal', skillOptions: [{name:'helper',description:'Global helper'}], onContext: value => { selected = value; } });
  try {
    await view.key('Enter');
    assert.deepEqual(view.localActions, ['terminal']);
    await view.type('/skills');
    await view.key('Enter');
    const skill = view.host.querySelector('[role="checkbox"]');
    assert.match(skill.textContent, /helper/);
    await act(async () => skill.click());
    assert.deepEqual(selected.skills, ['helper']);
    assert.deepEqual(selected.projects, []);
  } finally { await view.close(); }
});


test('combined model and reasoning menu supports overview, back, Escape and outside dismissal', async () => {
  const options = { modelId: 'custom:flash', mode: '完全自动', effort: 'max', fast: false };
  const view = await mount({ agentId: 'native', draft: '', options, providers: [{ id: 'custom', name: 'Custom', models: [{ name: 'flash', displayName: 'DeepSeek V4.1 Flash' }] }] });
  const click = selector => act(async () => view.host.querySelector(selector).click());
  try {
    assert.equal(view.host.querySelectorAll('.composer-model').length, 1);
    assert.equal(view.host.querySelector('.composer-effort'), null);
    assert.match(view.host.querySelector('.composer-model').textContent, /DeepSeek V4.1 Flash·最大/);
    await click('.composer-model');
    assert.deepEqual([...view.host.querySelectorAll('.model-reasoning-rows > button')].map(button => button.textContent), ['模型DeepSeek V4.1 Flash', '推理最大']);
    await click('.model-reasoning-rows > button');
    assert.ok(view.host.querySelector('[aria-label="搜索模型或供应商"]'));
    await click('[aria-label="收起设置面板"]');
    assert.ok(view.host.querySelector('.model-reasoning-rows'));
    await click('.model-reasoning-rows > button:last-child');
    await act(async () => Simulate.keyDown(view.host.querySelector('[role="dialog"]'), { key: 'Escape' }));
    assert.ok(view.host.querySelector('.model-reasoning-rows'));
    await act(async () => Simulate.keyDown(view.host.querySelector('[role="dialog"]'), { key: 'Escape' }));
    assert.equal(view.host.querySelector('[role="dialog"]'), null);
    assert.equal(document.activeElement, view.host.querySelector('.composer-model'));
    await click('.composer-model');
    await act(async () => view.host.querySelector('textarea').dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })));
    assert.equal(view.host.querySelector('[role="dialog"]'), null);
  } finally { await view.close(); }
});

test('more Agent settings shows current values, edits one option and restores focus on dismissal', async () => {
  const thinking = { id: 'thinking', name: 'Thinking mode', type: 'select', currentValue: 'auto', options: [{ value: 'auto', name: 'Auto' }, { value: 'on', name: 'On' }] };
  const history = { id: 'history', name: 'History mode', type: 'select', currentValue: 'default', options: [{ value: 'default', name: 'Server default' }, { value: 'simple', name: 'Simple' }] };
  const calls = [];
  const agentConfig = { busy: false, options: [thinking, history], onPrepare: idle, onChange: (...change) => calls.push(change) };
  const view = await mount({ draft: 'Keep this draft', agentConfig });
  const trigger = view.host.querySelector('[aria-label="更多 Agent 配置"]');
  const dialog = () => view.host.querySelector('[role="dialog"]');
  const row = id => view.host.querySelector(`[data-option-id="${id}"]`);
  const click = node => act(async () => node.click());
  const escape = () => act(async () => document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  try {
    await click(trigger);
    assert.match(row('thinking').textContent, /Thinking modeAuto/);
    assert.match(row('history').textContent, /History modeServer default/);
    assert.equal(dialog().querySelectorAll('.agent-config-choice').length, 0);
    await click(row('history'));
    assert.equal(document.activeElement.textContent, 'Server default');
    await escape();
    assert.equal(document.activeElement, row('history'));
    await click(row('thinking'));
    await click([...dialog().querySelectorAll('button')].find(button => button.textContent === 'On'));
    assert.deepEqual(calls, [['thinking', 'on']]);
    assert.equal(document.activeElement, row('thinking'));
    assert.match(row('thinking').textContent, /Auto/, 'Keep showing the confirmed value until Agent responds');
    await view.update({ agentConfig: { ...agentConfig, busy: true } });
    await click(row('thinking'));
    assert.ok([...dialog().querySelectorAll('.agent-config-choice')].every(button => button.disabled));
    await escape();
    await view.update({ agentConfig: { ...agentConfig, options: [{ ...thinking, currentValue: 'on' }, history] } });
    assert.match(row('thinking').textContent, /Thinking modeOn/);
    await escape();
    assert.equal(dialog(), null);
    assert.equal(document.activeElement, trigger);
    await click(trigger);
    await act(async () => document.body.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })));
    assert.equal(dialog(), null);
    await click(trigger);
    await click(row('history'));
    await view.update({ sessionName: 'second' });
    assert.equal(dialog(), null);
    assert.equal(view.host.querySelector('textarea').value, 'Keep this draft');
  } finally { await view.close(); }
});

test('composer popovers dismiss from the input, toolbar gaps and surrounding page on home and session views', async () => {
  const triggers = [
    '[aria-label="添加附件或工具"]',
    '.composer-permission',
    '[aria-label="常用要求"]',
    'button[aria-label="关联项目"]',
    '[aria-label="管理 MCP 服务"]',
    '[aria-label="查看上下文用量"]',
    '.composer-model',
  ];
  for (const home of [false, true]) {
    const view = await mount({ home, agentId: 'native', draft: '保留这段草稿' });
    try {
      for (const trigger of triggers) {
        for (const target of ['textarea', '.composer-bottom', '.composer-context-chips', '.rich-composer', 'body']) {
          await act(async () => view.host.querySelector(trigger).click());
          assert.ok(view.host.querySelector('[role="dialog"]'), `${trigger} opens`);
          const destination = target === 'body' ? document.body : view.host.querySelector(target);
          await act(async () => destination.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })));
          assert.ok(!view.host.querySelector('[role="dialog"]'), `${trigger} dismisses from ${target} on ${home ? 'home' : 'session'}`);
          assert.equal(view.host.querySelector('textarea').value, '保留这段草稿');
        }
      }
    } finally { await view.close(); }
  }
});

test('popover contents and active triggers remain interactive while switching between menus', async () => {
  let selectedContext;
  const view = await mount({ agentId: 'native', draft: '', workspaces: [{ hash: 'linked', name: 'Linked', path: '/linked' }], onContext: value => { selectedContext = value; } });
  const click = selector => act(async () => {
    const target = view.host.querySelector(selector);
    target.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
    target.click();
  });
  try {
    await click('[aria-label="常用要求"]');
    const panel = view.host.querySelector('[role="dialog"]');
    await act(async () => panel.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })));
    assert.equal(view.host.querySelector('[role="dialog"]'), panel);
    await click('[aria-label="常用要求"]');
    assert.ok(!view.host.querySelector('[role="dialog"]'), 'the active trigger toggles closed');
    await click('[aria-label="常用要求"]');
    await click('[aria-label="添加附件或工具"]');
    assert.equal(view.host.querySelector('[role="dialog"]').getAttribute('aria-label'), '输入工具');
    assert.doesNotMatch(view.host.querySelector('.composer-tool-list').textContent, /关联项目|权限模式|打开终端/);
    const projectTrigger = '.composer-left button[aria-label="关联项目"]';
    await click(projectTrigger);
    assert.equal(view.host.querySelector('[role="dialog"]').getAttribute('aria-label'), '关联项目');
    assert.equal(view.host.querySelector('[aria-label="返回输入工具"]'), null);
    await click('.popover-projects [role="checkbox"]');
    assert.deepEqual(selectedContext.projects, ['Linked']);
    await view.update({ context: selectedContext });
    assert.equal(view.host.querySelector('.popover-projects [role="checkbox"]').getAttribute('aria-checked'), 'true');
    await act(async () => view.host.querySelector('textarea').dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })));
    assert.ok(!view.host.querySelector('[role="dialog"]'));
    await click('[aria-label="添加附件或工具"]');
    const skills = [...view.host.querySelectorAll('.composer-tool-list > button')].find(button => button.textContent.includes('技能'));
    await act(async () => skills.click());
    assert.equal(view.host.querySelector('[role="dialog"]').getAttribute('aria-label'), '选择技能');
    await act(async () => view.host.querySelector('.composer-bottom').dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })));
    assert.ok(!view.host.querySelector('[role="dialog"]'));
    await view.update({ agentId: 'codex' });
    assert.ok(view.host.querySelector(projectTrigger));
    await view.update({ chatMode: true });
    assert.equal(view.host.querySelector(projectTrigger), null);
  } finally { await view.close(); }
});

test('an open workbench menu hides composer suggestions without clearing the draft', async () => {
  const view = await mount({ agentId: 'native', draft: '/' });
  try {
    assert.ok(view.host.querySelector('.composer-suggestions'));
    await view.update({ otherMenuOpen: true });
    assert.equal(view.host.querySelector('.composer-suggestions'), null);
    assert.equal(view.host.querySelector('textarea').value, '/');
    await view.update({ otherMenuOpen: false });
    assert.ok(view.host.querySelector('.composer-suggestions'));
  } finally { await view.close(); }
});

test('preset editing and model search stay open for interactions inside their popovers', async () => {
  const view = await mount({ agentId: 'native', draft: '', connected: false });
  const pointer = target => act(async () => target.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })));
  try {
    await act(async () => view.host.querySelector('[aria-label="常用要求"]').click());
    const edit = view.host.querySelector('[aria-label^="编辑要求："]');
    assert.ok(edit);
    await pointer(edit);
    await act(async () => edit.click());
    const name = view.host.querySelector('[aria-label="常用要求名称"]');
    await pointer(name);
    await act(async () => Simulate.change(name, { target: { value: '修改后的要求' } }));
    assert.equal(view.host.querySelector('[aria-label="常用要求名称"]').value, '修改后的要求');
    await pointer(view.host.querySelector('textarea'));
    assert.ok(!view.host.querySelector('[role="dialog"]'));
    await act(async () => view.host.querySelector('.composer-model').click());
    const row = view.host.querySelector('.model-reasoning-rows > button');
    await pointer(row);
    await act(async () => row.click());
    const search = view.host.querySelector('[aria-label="搜索模型或供应商"]');
    await pointer(search);
    assert.ok(view.host.querySelector('.model-reasoning-flyout'));
    await pointer(view.host.querySelector('.composer-bottom'));
    assert.ok(!view.host.querySelector('[role="dialog"]'));
  } finally { await view.close(); }
});

test('additional Agent configuration dismisses when returning to the message input', async () => {
  const view = await mount({ draft: '', agentConfig: { busy: false, onChange: idle, options: [
    { id: 'persona', name: '角色', type: 'boolean', currentValue: false, options: [] },
  ] } });
  try {
    await act(async () => view.host.querySelector('[aria-label="更多 Agent 配置"]').click());
    assert.ok(view.host.querySelector('[role="dialog"]'));
    await act(async () => view.host.querySelector('textarea').dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })));
    assert.ok(!view.host.querySelector('[role="dialog"]'));
  } finally { await view.close(); }
});

test('combined selector saves Native reasoning and fast mode while preserving model options', async () => {
  const changes = [];
  const options = { modelId: 'custom:flash', mode: '完全自动', effort: 'max', fast: false };
  const view = await mount({ agentId: 'native', draft: '', options, onOptions: value => changes.push(value) });
  try {
    await act(async () => view.host.querySelector('.composer-model').click());
    await act(async () => view.host.querySelector('.model-reasoning-rows > button:last-child').click());
    await act(async () => view.host.querySelector('[aria-label="推理强度：低"]').click());
    assert.deepEqual(changes[0], { ...options, effort: 'low' });
    await view.update({ options: changes[0] });
    await act(async () => Simulate.change(fastModeSwitch(view.host), { target: { checked: true } }));
    assert.deepEqual(changes[1], { ...options, effort: 'low', fast: true });
    await view.update({ options: changes[1] });
    assert.equal(view.host.querySelector('.model-reasoning-effort').textContent, '低');
    assert.ok(view.host.querySelector('.effort-body'), 'saving keeps the reasoning panel mounted');
  } finally { await view.close(); }
});

test('external Agents expose only advertised reasoning choices and preserve custom option IDs', async () => {
  const changes = [];
  const view = await mount({ draft: '', agentConfig: { busy: false, onChange: (...args) => changes.push(args), options: [
    { id: 'thinking', category: 'thought_level', name: 'Thinking', type: 'select', currentValue: 'deep', options: [{ value: 'quick', name: 'Quick' }, { value: 'deep', name: 'Deep' }] },
  ] } });
  try {
    await act(async () => view.host.querySelector('.composer-model').click());
    const rows = view.host.querySelectorAll('.model-reasoning-rows > button');
    assert.equal(rows.length, 1); assert.equal(rows[0].textContent, '推理Deep');
    await act(async () => rows[0].click());
    assert.equal(view.host.querySelector('[aria-label="自定义推理强度"]'), null);
    assert.equal(view.host.querySelector('[aria-label="快速模式"]'), null);
    await act(async () => view.host.querySelector('[aria-label="推理强度：Quick"]').click());
    assert.deepEqual(changes, [['thinking', 'quick']]);
  } finally { await view.close(); }
});

test('combined selector still filters model aliases and raw IDs', async () => {
  const view = await mount({ agentId: 'native', draft: '', providers: [{ id: 'custom', name: 'Custom', models: [{ name: 'namespace/first', displayName: 'Flash' }, { name: 'namespace/second', displayName: 'Pro' }] }] });
  try {
    await act(async () => view.host.querySelector('.composer-model').click());
    await act(async () => view.host.querySelector('.model-reasoning-rows > button').click());
    const search = view.host.querySelector('[aria-label="搜索模型或供应商"]');
    await act(async () => Simulate.change(search, { target: { value: 'second' } }));
    assert.deepEqual([...view.host.querySelectorAll('[role="radio"]')].map(row => row.getAttribute('aria-label')), ['Custom / Pro']);
    await act(async () => Simulate.change(search, { target: { value: 'missing' } }));
    assert.match(view.host.querySelector('.composer-empty').textContent, /没有找到匹配的模型/);
  } finally { await view.close(); }
});


test('hover opens sibling flyouts and keeps the compact main menu visible', async () => {
  const view = await mount({ agentId: 'native', draft: '', providers: [{ id: 'custom', name: 'Custom', models: [{ name: 'first', displayName: 'Flash' }] }] });
  try {
    await act(async () => view.host.querySelector('.composer-model').click());
    const modelRow = view.host.querySelector('.model-reasoning-rows > button:first-child');
    const effortRow = view.host.querySelector('.model-reasoning-rows > button:last-child');
    await act(async () => Simulate.pointerEnter(modelRow, { pointerType: 'mouse' }));
    assert.ok(view.host.querySelector('.model-reasoning-flyout [aria-label="搜索模型或供应商"]'));
    assert.equal(view.host.querySelectorAll('.model-reasoning-rows > button').length, 2);
    assert.equal(modelRow.getAttribute('aria-expanded'), 'true');
    const search = view.host.querySelector('[aria-label="搜索模型或供应商"]');
    await act(async () => Simulate.change(search, { target: { value: 'Flash' } }));
    await act(async () => Simulate.pointerEnter(modelRow, { pointerType: 'mouse' }));
    assert.equal(search.value, 'Flash', 'reentering the same row preserves the model search');
    await act(async () => Simulate.pointerEnter(effortRow, { pointerType: 'mouse' }));
    assert.ok(view.host.querySelector('.model-reasoning-flyout .effort-body'));
    assert.equal(view.host.querySelector('[aria-label="搜索模型或供应商"]'), null);
    assert.equal(modelRow.getAttribute('aria-expanded'), 'false');
    assert.equal(effortRow.getAttribute('aria-expanded'), 'true');
    assert.equal(view.host.querySelectorAll('.model-reasoning-rows > button').length, 2);
    await act(async () => Simulate.pointerEnter(modelRow, { pointerType: 'touch' }));
    assert.ok(view.host.querySelector('.effort-body'), 'touch opens a submenu only on tap');
  } finally { await view.close(); }
});

test('MCP toolbar manages the current Agent, persists changes, and retains state on save failure', async () => {
  let servers = [
    { name: 'docs', type: 'stdio', source: 'global', configuredEnabled: true, enabled: false },
    { name: 'project', type: 'http', source: 'project', configuredEnabled: true, enabled: false },
    { name: 'context7', displayName: 'Context7', icon: 'context7', type: 'http', source: 'connector', enabled: false },
  ];
  const writes = []; let failure = false;
  const api = { async request(path, method, body) {
    if (!path.startsWith('/agent-engines/mcp')) return [];
    if (method === 'PUT') {
      writes.push(body);
      if (failure) throw new Error('保存失败');
      servers = servers.map(server => server.name === body.name ? { ...server, enabled: body.enabled } : server);
    }
    return servers;
  } };
  const view = await mount({ draft: '', api });
  try {
    const button = view.host.querySelector('[aria-label="管理 MCP 透传"]');
    assert.ok(button);
    await act(async () => button.click());
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.equal(view.host.querySelector('.composer-mcp-controls .composer-note'), null);
    assert.equal(view.host.querySelector('.composer-mcp-list small'), null);
    const projectToggle = () => view.host.querySelector('[aria-label="透传 MCP：project"]');
    assert.equal(projectToggle().disabled, false);
    assert.equal(projectToggle().checked, false);
    const toggle = () => view.host.querySelector('[aria-label="透传 MCP：docs"]');
    assert.equal(toggle().checked, false);
    await act(async () => Simulate.change(toggle(), { target: { checked: true } }));
    assert.deepEqual(writes, [{ agentId: 'codex', workspaceHash: 'workspace', name: 'docs', enabled: true }]);
    assert.equal(toggle().checked, true);
    assert.match(view.host.querySelector('.popover-footer').textContent, /下一轮生效/);
    await act(async () => Simulate.change(projectToggle(), { target: { checked: true } }));
    assert.deepEqual(writes.at(-1), { agentId: 'codex', workspaceHash: 'workspace', name: 'project', enabled: true });
    assert.equal(projectToggle().checked, true);
    const connectorToggle = () => view.host.querySelector('[aria-label="透传 MCP：Context7"]');
    assert.equal(connectorToggle().checked, false);
    await act(async () => Simulate.change(connectorToggle(), { target: { checked: true } }));
    assert.deepEqual(writes.at(-1), { agentId: 'codex', workspaceHash: 'workspace', name: 'context7', enabled: true });
    assert.equal(connectorToggle().checked, true);
    failure = true;
    await act(async () => Simulate.change(toggle(), { target: { checked: false } }));
    assert.equal(toggle().checked, true);
    assert.match(view.host.querySelector('[role="alert"]').textContent, /保存失败/);
    await view.update({ agentId: 'native' });
    assert.equal(view.host.querySelector('.composer-mcp-controls'), null, 'Agent switch closes stale controls');
    assert.ok(view.host.querySelector('[aria-label="管理 MCP 服务"]'));
    await view.update({ chatMode: true });
    assert.equal(view.host.querySelector('[aria-label="管理 MCP 服务"]'), null);
    assert.equal(view.host.querySelector('[aria-label="管理 MCP 透传"]'), null);
  } finally { await view.close(); }
});

test('Native MCP toolbar uses session overrides for connectors and configured servers', async () => {
  const reads = [], writes = [];
  let draftContext = { projects: [], skills: [], files: [] };
  const api = { async request(path, method, body) {
    if (!path.startsWith('/connectors/session')) return [];
    if (method === 'PUT') { writes.push(body); return; }
    reads.push(path);
    return [
      { id: 'context7', name: 'Context7', enabled: true },
      { id: 'project-tools', name: 'Project tools', custom: true, enabled: false },
      { id: 'hidden', name: 'Unavailable', enabled: false, allowed: false },
    ];
  } };
  const view = await mount({ agentId: 'native', sessionName: undefined, draft: '', api, onContext: context => { draftContext = context; } });
  try {
    const toggle = name => view.host.querySelector(`[aria-label="启用 ${name}"]`);
    const toolbar = () => view.host.querySelector('[aria-label="管理 MCP 服务"]');
    await act(async () => toolbar().click());
    assert.deepEqual(reads, ['/connectors/session?workspaceHash=workspace']);
    assert.equal(view.host.querySelector('[aria-label="MCP 服务"]').getAttribute('role'), 'dialog');
    assert.equal(toggle('Context7').checked, true);
    assert.equal(toggle('Unavailable').disabled, true);
    await act(async () => Simulate.change(toggle('Project tools'), { target: { checked: true } }));
    assert.deepEqual(draftContext.connectors, { 'project-tools': true });
    assert.deepEqual(writes, []);
    await view.update({ context: draftContext });
    assert.equal(toggle('Project tools').checked, true);
    await view.update({ sessionName: 'first' });
    assert.match(reads.at(-1), /sessionName=first$/);
    await act(async () => Simulate.change(toggle('Context7'), { target: { checked: false } }));
    assert.deepEqual(writes, [{ workspaceHash: 'workspace', sessionName: 'first', id: 'context7', enabled: false }]);
    assert.equal(toggle('Context7').checked, false);
    await act(async () => view.host.querySelector('[aria-label="添加附件或工具"]').click());
    assert.doesNotMatch(view.host.querySelector('.composer-tool-list').textContent, /连接器|MCP/);
  } finally { await view.close(); }
});

test('composer height changes notify the transcript without disturbing session restore', async t => {
  const observers = [];
  const previous = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback) { this.measure = height => callback([{ contentRect: { height } }]); }
    observe(element) { this.element = element; observers.push(this); }
    disconnect() { this.element = null; }
  };
  t.after(() => {
    if (previous) globalThis.ResizeObserver = previous;
    else delete globalThis.ResizeObserver;
  });
  let changes = 0;
  const view = await mount({ draft: '', onInputResize: () => changes++ });
  try {
    const first = observers.find(observer => observer.element === view.host.querySelector('.rich-composer'));
    first.measure(126);
    first.measure(126);
    assert.equal(changes, 0);
    first.measure(174);
    first.measure(126);
    assert.equal(changes, 2);
    await view.update({ sessionName: 'second' });
    assert.equal(first.element, null);
    observers.at(-1).measure(200);
    assert.equal(changes, 2);
  } finally { await view.close(); }
  assert.equal(observers.at(-1).element, null);
});

test('the composer exposes a centred drag handle and only grows from the default height', async () => {
  const view = await mount({ draft: '' });
  try {
    const handle = view.host.querySelector('.composer-resize-handle');
    assert.ok(handle, 'the composer exposes a drag handle');
    assert.equal(handle.getAttribute('role'), 'separator');
    assert.equal(handle.getAttribute('aria-orientation'), 'horizontal');
    assert.equal(handle.getAttribute('aria-label'), '拖动调整输入框高度');
    const composer = view.host.querySelector('.rich-composer');
    const height = () => composer.style.getPropertyValue('--composer-height');
    // The stylesheet default is the smallest size: nothing is pinned until a drag.
    assert.equal(composer.className.includes('is-resized'), false);
    assert.equal(height(), '');
    // jsdom reports no rendered sizes, so the drag starts at the 6.5rem floor.
    await act(async () => Simulate.pointerDown(handle, { button: 0, pointerId: 1, clientY: 200 }));
    assert.match(composer.className, /is-resizing/);
    await act(async () => Simulate.pointerMove(handle, { pointerId: 1, clientY: 100 }));
    assert.equal(parseFloat(height()), 12.75, 'a 100px upward drag adds 6.25rem to the 6.5rem floor');
    await act(async () => Simulate.pointerUp(handle, { pointerId: 1, clientY: 100 }));
    assert.equal(composer.className.includes('is-resizing'), false);
    assert.equal(composer.className.includes('is-resized'), true);
    assert.equal(parseFloat(height()), 12.75, 'releasing keeps the dragged height');
    // Dragging back down never shrinks below the default.
    await act(async () => Simulate.pointerDown(handle, { button: 0, pointerId: 2, clientY: 200 }));
    await act(async () => Simulate.pointerMove(handle, { pointerId: 2, clientY: 900 }));
    assert.equal(parseFloat(height()), 6.5, 'the shipped height is the floor');
    await act(async () => Simulate.pointerUp(handle, { pointerId: 2, clientY: 900 }));
    // A height back at the floor is dropped, so the card returns to its default.
    assert.equal(height(), '');
    assert.equal(composer.className.includes('is-resized'), false);
  } finally { await view.close(); }
});

test('the resize handle is keyboard operable inside the same range', async () => {
  const view = await mount({ draft: '' });
  try {
    const handle = view.host.querySelector('.composer-resize-handle');
    const composer = view.host.querySelector('.rich-composer');
    const height = () => parseFloat(composer.style.getPropertyValue('--composer-height'));
    await act(async () => Simulate.keyDown(handle, { key: 'ArrowUp' }));
    assert.equal(height(), 7.5, 'one step up from the 6.5rem floor');
    await act(async () => Simulate.keyDown(handle, { key: 'ArrowUp' }));
    assert.equal(height(), 8.5);
    await act(async () => Simulate.keyDown(handle, { key: 'ArrowDown' }));
    assert.equal(height(), 7.5);
    // Repeated ArrowDown presses stop at the default instead of collapsing.
    for (let index = 0; index < 4; index++) await act(async () => Simulate.keyDown(handle, { key: 'ArrowDown' }));
    assert.equal(composer.style.getPropertyValue('--composer-height'), '');
    // ArrowUp followed by a double-click restores the default.
    await act(async () => Simulate.keyDown(handle, { key: 'ArrowUp' }));
    await act(async () => Simulate.doubleClick(handle));
    assert.equal(composer.style.getPropertyValue('--composer-height'), '');
  } finally { await view.close(); }
});

test('Native composer ignores saved plan state and offers no plan control', async () => {
  const view = await mount({ agentId: 'native', draft: '', options: { modelId: '', mode: '完全自动', effort: 'high', fast: false, plan: true } });
  try {
    assert.equal(view.host.textContent.includes('计划模式'), false);
    await act(async () => view.host.querySelector('[aria-label="添加附件或工具"]').click());
    assert.ok(view.host.querySelector('.composer-tool-list'));
    assert.equal(view.host.querySelector('[aria-label="计划模式"]'), null);
    assert.equal(view.host.textContent.includes('计划模式'), false);
  } finally { await view.close(); }
});

test('external ACP plan settings retain their own configuration IDs and values', async () => {
  for (const [id, currentValue, nextValue] of [['plan', 'on', 'off'], ['collaboration_mode', 'plan', 'default']]) {
    const changes = [];
    const view = await mount({ draft: '', agentConfig: { busy: false, onChange: (...args) => changes.push(args), options: [
      { id, name: '计划模式', type: 'select', currentValue, options: [{ value: currentValue, name: '计划' }, { value: nextValue, name: '执行' }] },
    ] } });
    try {
      assert.match(view.host.textContent, /计划模式/);
      await act(async () => view.host.querySelector('[aria-label="添加附件或工具"]').click());
      const toggle = view.host.querySelector('[aria-label="计划模式"]');
      assert.equal(toggle.checked, true);
      await act(async () => Simulate.change(toggle, { target: { checked: false } }));
      assert.deepEqual(changes, [[id, nextValue]]);
    } finally { await view.close(); }
  }
});

test('native API displays and commits configured non-catalog effort choices', async () => {
  const changes = [];
  const agentConfig = { busy: false, onPrepare: idle, onChange: (...args) => changes.push(args), options: [
    { id: 'model', category: 'model', type: 'select', name: '模型', currentValue: 'custom:flash', options: [{ value: 'custom:flash', name: 'Custom / Flash' }] },
    { id: 'fast', category: 'model_config', type: 'select', name: '快速模式', currentValue: 'off', options: [{ value: 'off', name: '关闭' }, { value: 'on', name: '开启' }] },
    { id: 'effort', category: 'thought_level', type: 'select', name: '思考强度', currentValue: 'minimal', options: [{ value: 'minimal', name: 'minimal' }, { value: 'Turbo', name: 'Turbo' }] },
  ] };
  const view = await mount({ agentId: 'native', draft: '', options: { modelId: '', mode: '完全自动', effort: '', fast: false }, agentConfig });
  try {
    await act(async () => view.host.querySelector('.composer-model').click());
    await act(async () => view.host.querySelector('.model-reasoning-rows > button:last-child').click());
    assert.ok(view.host.querySelector('[aria-label="推理强度：Turbo"]'), 'custom catalog value is advertised');
    assert.ok(view.host.querySelector('[aria-label="推理强度：最小"]'));
    assert.equal(view.host.querySelector('[aria-label="自定义推理强度"]'), null, 'configured catalogs are closed sets');
    await act(async () => view.host.querySelector('[aria-label="推理强度：Turbo"]').click());
    assert.deepEqual(changes, [['effort', 'Turbo']]);
  } finally { await view.close(); }
});

test('a model with an empty effort catalog keeps fast mode without effort choices', async () => {
  const changes = [];
  const agentConfig = { busy: false, onPrepare: idle, onChange: (...args) => changes.push(args), options: [
    { id: 'model', category: 'model', type: 'select', name: '模型', currentValue: 'custom:quiet', options: [{ value: 'custom:quiet', name: 'Custom / Quiet' }] },
    { id: 'fast', category: 'model_config', type: 'select', name: '快速模式', currentValue: 'off', options: [{ value: 'off', name: '关闭' }, { value: 'on', name: '开启' }] },
  ] };
  const view = await mount({ agentId: 'native', draft: '', options: { modelId: '', mode: '完全自动', effort: '', fast: false }, agentConfig });
  try {
    assert.equal(view.host.querySelector('.model-reasoning-effort').textContent, '默认');
    await act(async () => view.host.querySelector('.composer-model').click());
    await act(async () => view.host.querySelector('.model-reasoning-rows > button:last-child').click());
    assert.equal(view.host.querySelector('.effort-levels'), null, 'omitted effort option renders no picker');
    assert.ok(fastModeSwitch(view.host), 'fast mode stays available');
    await act(async () => Simulate.change(fastModeSwitch(view.host), { target: { checked: true } }));
    assert.deepEqual(changes, [['fast', 'on']]);
  } finally { await view.close(); }
});
