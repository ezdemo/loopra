import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { reactI18nextStubUrl } from './i18n-test-utils.mjs';

const dom = new JSDOM('<html><body></body></html>', { url: 'http://test.invalid' });
const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true };
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(() => { dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
async function moduleUrl(name, imports = {}) {
  const source = await readFile(new URL(`../src/${name}`, import.meta.url), 'utf8');
  let { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } });
  for (const [name, url] of Object.entries({ 'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), ...imports })) {
    outputText = outputText.replaceAll(`'${name}'`, JSON.stringify(url)).replaceAll(`"${name}"`, JSON.stringify(url));
  }
  return dataUrl(outputText);
}
const nextui = dataUrl(`
const { createElement, forwardRef } = await import(${JSON.stringify(import.meta.resolve('react'))});
export const Button = forwardRef(({children, onPress, isDisabled, isIconOnly, variant, color, size, className, ...props}, ref) =>
  createElement('button', {type:'button', ref, className, disabled:isDisabled, onClick:onPress, ...props}, children));
export const Switch = ({children, isSelected, isDisabled, onValueChange, title}) =>
  createElement('button', {type:'button', role:'switch', 'aria-checked':isSelected ? 'true' : 'false', disabled:isDisabled, title, onClick:()=>onValueChange(!isSelected)}, children);
`);
const agentConfigUrl = await moduleUrl('agent-config.ts');
const { default: Controls } = await import(await moduleUrl('components/AgentConfigControls.tsx', {
  react: import.meta.resolve('react'),
  'react-i18next': reactI18nextStubUrl,
  '@nextui-org/react': nextui,
  '../agent-config': agentConfigUrl,
  'lucide-react': import.meta.resolve('lucide-react'),
}));
const { agentEffortLevels, agentModelGroups, findAgentOption, isDangerousAgentMode, agentOptionLabel, agentOptionDescription } = await import(agentConfigUrl);

test('explicit ACP provider groups preserve display names containing slashes', () => {
  const groups = agentModelGroups({ options: [{ value: 'main:raw/model', name: 'Fast / 中文名', description: 'raw/model', group: 'Main' }] }, 'Native');
  assert.equal(groups[0].name, 'Main');
  assert.equal(groups[0].models[0].name, 'Fast / 中文名');
  assert.equal(groups[0].models[0].value, 'main:raw/model');
  const native = agentModelGroups({ options: [{ value: 'main:raw/model', name: 'Main / Fast / 中文名' }] }, 'Native');
  assert.equal(native[0].name, 'Main');
  assert.equal(native[0].models[0].name, 'Fast / 中文名');
});
test('config options without an options array degrade to the current value instead of crashing', () => {
  assert.deepEqual(agentModelGroups({ id: 'model', currentValue: 'gpt-x' }, 'Native'), []);
  assert.equal(agentOptionLabel({ id: 'model', currentValue: 'gpt-x' }), 'gpt-x');
  assert.equal(agentOptionDescription({ id: 'model', name: '模型', description: 'd' }), 'd');
  const state = { busy: false, onPrepare() {}, onChange() {}, options: [
    { id: 'model', name: '模型', type: 'select', currentValue: 'gpt-x' },
  ] };
  const view = render(state);
  try {
    const row = view.container.querySelector('[data-option-id="model"]');
    assert.match(row.textContent, /gpt-x/);
    click(row);
    assert.equal(view.container.querySelectorAll('.agent-config-choice').length, 1);
    assert.match(view.container.textContent, /gpt-x/);
  } finally { view.close(); }
});
function render(state, options = state.options) {
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  const update = (nextState, nextOptions = nextState.options) => act(() => root.render(createElement(Controls, { id: 'agent-config-test', state: nextState, options: nextOptions, onClose() {} })));
  update(state, options);
  return { container, update, close: () => { act(() => root.unmount()); container.remove(); } };
}
const click = element => act(() => element.click());

test('Agent-specific selects drill down from their current value and only change on click', () => {
  const changes = [];
  const state = { busy: false, onPrepare() {}, onChange: (...args) => changes.push(args), options: [
    { id: 'agent', name: 'Agent', category: 'agent', type: 'select', currentValue: 'standard', options: [{ value: 'standard', name: 'Standard', description: 'Default persona' }, { value: 'review', name: 'Reviewer', description: 'Read-only review' }] },
  ] };
  const view = render(state);
  try {
    assert.deepEqual(changes, []);
    assert.equal(view.container.querySelectorAll('select').length, 0, 'Agent options must reuse composer controls instead of raw selects');
    const row = view.container.querySelector('[data-option-id="agent"]');
    assert.match(row.textContent, /AgentStandard/);
    assert.equal(view.container.querySelectorAll('.agent-config-choice').length, 0, 'overview stays compact');
    click(row);
    const choices = view.container.querySelectorAll('.agent-config-choice');
    assert.equal(choices.length, 2);
    assert.equal(choices[0].getAttribute('aria-current'), 'true');
    assert.match(choices[0].textContent, /Standard/);
    assert.match(choices[0].textContent, /Default persona/);
    click(choices[1]);
    assert.deepEqual(changes, [['agent', 'review']]);
    assert.equal(view.container.querySelectorAll('.agent-config-choice').length, 0, 'choosing returns to the overview');
  } finally { view.close(); }
});

test('boolean options keep their type and pending requests disable every choice', () => {
  const changes = [];
  const state = { busy: false, onPrepare() {}, onChange: (...args) => changes.push(args), options: [
    { id: 'fast_mode', name: 'Fast mode', type: 'boolean', currentValue: false, options: [] },
  ] };
  const view = render(state);
  try {
    const toggle = view.container.querySelector('button[role="switch"]');
    assert.equal(toggle.getAttribute('aria-checked'), 'false');
    click(toggle);
    assert.deepEqual(changes, [['fast_mode', true]]);
    view.update({ ...state, busy: true }, [{ ...state.options[0], currentValue: true }]);
    assert.equal(view.container.querySelector('button[role="switch"]').getAttribute('aria-checked'), 'true');
    assert.equal(view.container.querySelector('button[role="switch"]').disabled, true);
  } finally { view.close(); }
});

test('an existing value outside the picker stays visible without silently choosing another', () => {
  const view = render({ busy: false, onPrepare() {}, onChange() { assert.fail('Must not change the Agent default'); }, options: [
    { id: 'agent', name: 'Agent', type: 'select', currentValue: 'custom-current', options: [{ value: 'other', name: 'Other' }] },
  ] });
  try {
    const row = view.container.querySelector('[data-option-id="agent"]');
    assert.match(row.textContent, /custom-current/);
    click(row);
    const selected = [...view.container.querySelectorAll('.agent-config-choice')].filter(button => button.getAttribute('aria-current') === 'true');
    assert.equal(selected.length, 1);
    assert.match(selected[0].textContent, /custom-current/);
  } finally { view.close(); }
});

test('ACP categories drive the shared permission, model and effort controls', () => {
  const options = [
    { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'bypassPermissions', options: [
      { value: 'default', name: 'Manual' }, { value: 'bypassPermissions', name: 'Bypass permissions' }] },
    { id: 'model-picker', name: 'Model', category: 'model', type: 'select', currentValue: 'opus', options: [
      { value: 'default', name: 'default' },
      { value: 'opus', name: 'Opus', group: 'Claude' },
      { value: 'sonnet', name: 'Sonnet', group: 'Claude' }] },
    { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: 'default', options: [
      { value: 'default', name: 'Default' }, { value: 'max', name: 'Max' }] },
  ];
  assert.equal(findAgentOption(options, 'model', 'model')?.id, 'model-picker');
  assert.equal(findAgentOption(options, 'not-there', 'mode')?.id, 'mode');
  const model = findAgentOption(options, 'model', 'model');
  assert.deepEqual(agentModelGroups(model, 'Claude Code').map(group => [group.name, group.models.map(value => value.name)]),
    [['Claude Code', ['default']], ['Claude', ['Opus', 'Sonnet']]]);
  assert.deepEqual(agentEffortLevels(findAgentOption(options, 'effort')).map(level => level.label), ['Default', 'Max']);
  assert.equal(agentOptionLabel(findAgentOption(options, 'mode')), 'Bypass permissions');
  assert.equal(isDangerousAgentMode(findAgentOption(options, 'mode')), true);
  assert.equal(isDangerousAgentMode({ ...findAgentOption(options, 'mode'), currentValue: 'default' }), false);
  assert.equal(isDangerousAgentMode({ ...findAgentOption(options, 'mode'), currentValue: 'agent-full-access' }), true);
  assert.equal(isDangerousAgentMode({ ...findAgentOption(options, 'mode'), currentValue: 'workspace-write' }), false);
});

test('Native channel and model names split into the same grouped model list', () => {
  const option = { id: 'model', name: '模型', category: 'model', type: 'select', currentValue: 'one:alpha', options: [
    { value: 'one:alpha', name: 'one / alpha' }, { value: 'one:beta', name: 'one / beta' }, { value: 'two:gamma', name: 'two / gamma' }] };
  assert.deepEqual(agentModelGroups(option, 'Loopra Native').map(group => [group.name, group.models.map(value => value.name)]),
    [['one', ['alpha', 'beta']], ['two', ['gamma']]]);
});

test('drafts use backend preferences without replaying origin-scoped local defaults', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /seedNewConfig|rememberNewConfig|new-session-config/);
  assert.match(app, /storeNewAgentConfig\(\{ key, options: prepared\.configOptions \}\)/);
  // The last preset is cached so the composer can show it disabled while the
  // Agent reconnects, then swap in the authoritative options.
  assert.match(app, /useLocalState<Record<string, AgentConfigOption\[\]>>\('agent-config-cache'/);
  // The cache is keyed per Agent and read back without its origin prefix, since the
  // desktop port changes on every start; `cachedAgentOptions` owns that fallback.
  assert.match(app, /newAgentConfig\?\.key === agentConfigKey \? newAgentConfig\.options : cachedAgentOptions\(agentId\)/);
  assert.match(app, /key\.endsWith\(suffix\) && options\.length/);
  assert.match(app, /!agentPreferencesReady \|\| agentSelectionBusy \|\| newAgentConfig\?\.key !== agentConfigKey/);
  assert.match(app, /busy: composerConfigBusy/);
  assert.match(app, /cacheAgentConfig\(prepared\.agentId, prepared\.configOptions\)/);
});

test('the agent switcher sits beside the project switcher and locks while running', async () => {
  const [home, welcome, switcher, app, composer] = await Promise.all([
    readFile(new URL('../src/layout/HomeView.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/layout/WelcomeShell.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/layout/AgentSwitcher.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/Composer.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(welcome, /className="welcome-switchers"/);
  assert.match(home, /<WelcomeShell switchers=/);
  assert.match(home, /<AgentSwitcher engines=\{engines\}/);
  assert.match(switcher, /disabled=\{disabled\}/);
  assert.match(switcher, /nav\.agentBusy/);
  assert.match(app, /agentDisabled=\{!!generatingId \|\| !!remoteRun \|\| !agentPreferencesReady \|\| agentSelectionBusy \|\| chatMode \|\| agentLocked\}/);
  assert.match(app, /if \(generatingId \|\| remoteRun\) \{ notify\('任务运行中，结束后才能切换 Agent'\); return; \}/);
  // Agent switching lives beside the project switcher on the home screen only.
  // A conversation keeps the Agent it was created with, so the composer has no switcher.
  assert.doesNotMatch(composer, /aria-label="选择 Agent"/);
  assert.doesNotMatch(composer, /menu === 'agents'/);
});

test('missing external runtimes offer provider-specific copyable install prompts', async () => {
  const [switcher, page, dialog, home, app] = await Promise.all([
    readFile(new URL('../src/layout/AgentSwitcher.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/ExternalAgentsPage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/AgentInstallDialog.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/layout/HomeView.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  ]);
  // The chooser only lists usable engines; visibility and install help live in settings.
  assert.match(switcher, /engine\.available && !engine\.hidden/);
  assert.match(page, /!engine\.available && !!agentAcpInstallPrompt\(engine\.id\)/);
  assert.match(page, /hiddenAgents/);
  assert.match(dialog, /复制提示词/);
  assert.match(dialog, /navigator\.clipboard\.writeText\(text\)/);
  // Unfocused Electron documents reject the async clipboard API; keep the
  // selection-based fallback so the copy action still works.
  assert.match(dialog, /document\.execCommand\('copy'\)/);
  // The backend detects runtimes per request, so opening the menu re-checks
  // whether the just-installed dependency is visible.
  assert.match(switcher, /onRefreshEngines\?\.\(\)/);
  assert.match(home, /onRefreshEngines=\{onRefreshEngines\}/);
  assert.match(app, /onEnginesChanged=\{\(\) => setEnginesRevision/);
  const { agentAcpInstallPrompt } = await import(await moduleUrl('agent-install.ts'));
  // Prompts stay scoped to dependency setup: the receiving Agent knows how to
  // detect and install its own ACP dependencies, then leaves the rest to the user.
  assert.equal(agentAcpInstallPrompt('claude-code'), '帮我安装好 Claude Code 和它的 ACP 适配器，让三方应用能通过 ACP 协议驱动它。安装完成即可，接口调用、登录校验、ACP 客户端配置让用户自行完成。');
  assert.equal(agentAcpInstallPrompt('codex'), '帮我安装好 Codex CLI 和它的 ACP 适配器，让三方应用能通过 ACP 协议驱动它。安装完成即可，接口调用、登录校验、ACP 客户端配置让用户自行完成。');
  assert.equal(agentAcpInstallPrompt('devin'), '帮我安装好 Devin CLI 和它的 ACP 适配器，让三方应用能通过 ACP 协议驱动它。安装完成即可，接口调用、登录校验、ACP 客户端配置让用户自行完成。');
  assert.equal(agentAcpInstallPrompt('native'), '');
  assert.equal(agentAcpInstallPrompt('unknown'), '');
});

test('a draft session can manage its isolation environment before the first message', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  // The prepared draft is a real backend session, so the Git tab can toggle its
  // worktree mode even though no message has been sent yet.
  assert.match(app, /sessionName=\{session\?\.name \|\| \(!officeMode && isHome \? preparedNewSession\.current\?\.target\.name : undefined\)\}/);
  // Switching isolation discards the draft's process, so selection must not race the
  // first prompt with a redundant configuration read that would report "正在运行".
  assert.match(app, /seededConfigAt\.current\[target!\.id\] = Date\.now\(\)/);
  assert.match(app, /Date\.now\(\) - seededAt < 5000/);
});
