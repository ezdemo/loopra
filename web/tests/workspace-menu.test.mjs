import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { reactI18nextStubUrl } from './i18n-test-utils.mjs';

// The project switcher sits at the bottom of the welcome screen. Its menu used
// to always open upward without a height cap, so a long project list ran past
// the top of the window. It now opens upward by default, is capped to the room
// above (the list scrolls) and only flips below the switcher when that room is
// unusable. The heading and 「管理项目」stay fixed either way.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://test.invalid' });
const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, IS_REACT_ACT_ENVIRONMENT: true };
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(() => { dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });

const { act, createElement, useEffect, useState } = await import('react');
const { createRoot } = await import('react-dom/client');
const reactUrl = import.meta.resolve('react');
const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
async function sourceUrl(name, dependencies = {}) {
  const source = await readFile(new URL(`../src/${name}`, import.meta.url), 'utf8');
  let { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } });
  for (const [specifier, url] of Object.entries({ react: reactUrl, 'react-i18next': reactI18nextStubUrl, 'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), ...dependencies })) {
    outputText = outputText.replaceAll(`'${specifier}'`, JSON.stringify(url)).replaceAll(`"${specifier}"`, JSON.stringify(url));
  }
  return dataUrl(outputText);
}

const placementUrl = await sourceUrl('layout/menu-placement.ts');
const { computeMenuPlacement } = await import(placementUrl);
const iconStub = dataUrl(`
const { createElement } = await import(${JSON.stringify(reactUrl)});
const Icon = () => null;
export const Check = Icon;
export const ChevronDown = Icon;
export const ChevronLeft = Icon;
export const ChevronRight = Icon;
export const CornerDownLeft = Icon;
export const FileText = Icon;
export const Bot = Icon;
export const FolderClosed = Icon;
export const FolderPlus = Icon;
export const MessageCircle = Icon;
export const Keyboard = Icon;
export const MessageCirclePlus = Icon;
export const Plus = Icon;
export const RefreshCw = Icon;
export const UsersRound = Icon;
export const X = Icon;
`);
const motionStub = dataUrl(`
const { createElement } = await import(${JSON.stringify(reactUrl)});
export const Enter = ({ children }) => children;
export const Popup = ({ open, children, className }) => open ? createElement('div', { className }, children) : null;
export const SelectionIndicator = () => null;
`);
const uiStub = dataUrl('export const IconButton = () => null; export const LoopraMark = () => null; export const LoadingSkeleton = () => null; export const Segmented = () => null;');
const agentIconUrl = await sourceUrl('components/AgentIcon.tsx', {
  'lucide-react': iconStub,
  './plugin-icons': dataUrl('export const lucideIcons = {};'),
  '../custom-agents': dataUrl(`export const isAgentIconImage = icon => icon.startsWith('data:image/');`),
});
const switcherUrl = await sourceUrl('layout/AgentSwitcher.tsx', {
  'lucide-react': iconStub,
  '../components/Motion': motionStub,
  '../components/AgentIcon': agentIconUrl,
  './menu-placement': placementUrl,
});

const welcomeUrl = await sourceUrl('layout/WelcomeShell.tsx', { '../components/Motion': motionStub, '../components/ui': uiStub });
const homeDependencies = {
  'lucide-react': iconStub,
  '../components/Motion': motionStub,
  '../components/ui': uiStub,
  '../components/AgentIcon': agentIconUrl,
  './menu-placement': placementUrl,
  './WelcomeShell': welcomeUrl,
};
const homeUrl = await sourceUrl('layout/HomeView.tsx', { ...homeDependencies, './AgentSwitcher': switcherUrl });
const { default: HomeView } = await import(homeUrl);
const nextUIStub = dataUrl('export const Button = null, Modal = null, ModalBody = null, ModalContent = null, ModalFooter = null, ModalHeader = null, Spinner = null;');
const { OfficeHome } = await import(await sourceUrl('layout/OfficeWorkbench.tsx', {
  ...homeDependencies,
  '@nextui-org/react': nextUIStub,
  '../components/RemoteControls': await sourceUrl('components/RemoteControls.tsx', { '@nextui-org/react': nextUIStub }),
  '../office-diary': await sourceUrl('office-diary.ts'),
  './office-workbench.css': dataUrl(''),
  '../custom-agents': dataUrl(`export const officeExpertName = agent => agent.name; export const isAgentIconImage = icon => icon.startsWith('data:image/');`),
}));
const { appendPreset } = await import(await sourceUrl('composer.ts'));
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const appSource = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
const appAst = ts.createSourceFile('App.tsx', appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const app = appAst.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'App');
const dismissEffect = app.body.statements.find(node => ts.isExpressionStatement(node)
  && ts.isCallExpression(node.expression) && node.expression.expression.getText(appAst) === 'useEffect'
  && node.expression.arguments[0].getText(appAst).includes('function onPointer'));
const pointerFunction = dismissEffect.expression.arguments[0].body.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'onPointer');
const pointerCode = ts.transpileModule(pointerFunction.getText(appAst), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const bindPointer = new Function('menu', 'setMenu', `${pointerCode}; return onPointer;`);
const menuHandlerNames = ['toggleMenu', 'changeAgentMenu', 'changeComposerMenu'];
const menuHandlers = app.body.statements.filter(node => ts.isFunctionDeclaration(node) && menuHandlerNames.includes(node.name?.text));
const menuCode = ts.transpileModule(menuHandlers.map(node => node.getText(appAst)).join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const bindMenus = new Function('setMenu', 'setTerminal', `${menuCode}; return { ${menuHandlerNames.join(', ')} };`);

function ruleBody(css, selector) {
  const pattern = new RegExp('^[ \\t]*' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{([^}]*)\\}', 'm');
  const match = css.match(pattern);
  assert.ok(match, `missing CSS rule: ${selector}`);
  return match[1];
}

const workspaces = Array.from({ length: 20 }, (_, index) => ({ hash: `h${index}`, name: `project-${index}` }));

const rectOf = ({ top, bottom }) => ({ top, bottom, left: 0, right: 1500, width: 1500, height: bottom - top, x: 0, y: top, toJSON() {} });

async function mount(rect, viewportHeight, clip, overrides = {}) {
  const original = dom.window.Element.prototype.getBoundingClientRect;
  Object.defineProperty(dom.window, 'innerHeight', { configurable: true, value: viewportHeight });
  dom.window.Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    if (this.classList?.contains('workspace-selector')) return rectOf(rect);
    if (this.classList?.contains('clip-pane')) return rectOf(clip);
    return rectOf({ top: 0, bottom: viewportHeight });
  };
  const container = document.createElement('div');
  document.body.append(container);
  // Mirrors the home pane: an `overflow: hidden` ancestor whose top edge sits
  // below the header, which is what really limits an upward menu.
  const host = clip ? document.createElement('div') : container;
  if (clip) { host.className = 'clip-pane'; host.style.overflow = 'hidden'; container.append(host); }
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(HomeView, {
      workspaces, workspace: 'h0', workspaceName: 'project-0', menuOpen: true,
      onToggleMenu() {}, onSelect() {}, onManage() {}, engines: [], agentId: 'native', agentDisabled: false, onAgent() {}, agentMenuOpen: false, onAgentMenuChange() {},
      ...overrides,
    }, null)));
  } finally {
    dom.window.Element.prototype.getBoundingClientRect = original;
  }
  return {
    anchor: container.querySelector('.workspace-selector'),
    menu: container.querySelector('.popup.workspace-menu'),
    async close() { await act(async () => root.unmount()); container.remove(); },
  };
}

const windowBounds = height => ({ top: 0, bottom: height });
const horizontalRect = (left, right) => ({ left, right, width: right - left, top: 0, bottom: 0, height: 0, x: left, y: 0, toJSON() {} });

test('office experts are directly selectable and show their own prompts without replacing the draft', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const experts = [{ id: 'writer', name: 'Writer', icon: 'data:image/webp;base64,AAAA' }, { id: 'reviewer', name: 'Reviewer' }, { id: 'custom', name: 'Custom' }];
  const prompts = {
    writer: Array.from({ length: 5 }, (_, index) => ({ label: `Writing task ${index + 1}`, text: `Draft ${index + 1}` })),
    reviewer: [{ label: 'Proofread', text: 'Check my draft' }],
  };
  let resolvePrompts;
  const response = new Promise(resolve => { resolvePrompts = resolve; });
  const api = { request: async path => { assert.equal(path, '/office-prompts'); return response; } };
  function OfficeDraft({ loading }) {
    const [selected, setSelected] = useState(experts[0]);
    const [draft, setDraft] = useState('Draft');
    return createElement(OfficeHome, {
      api, connected: !loading, selected: loading ? undefined : selected, experts: loading ? [] : experts, loading,
      onSelect: id => setSelected(experts.find(expert => expert.id === id)),
      onPrompt: text => setDraft(current => appendPreset(current, text)),
    }, createElement('textarea', { key: selected.id, value: draft, readOnly: true }));
  }
  try {
    await act(async () => root.render(createElement(OfficeDraft, { loading: true })));
    const input = () => container.querySelector('textarea');
    assert.equal(input()?.value, 'Draft');
    assert.equal(container.querySelector('h1')?.textContent, 'Loopra');
    assert.ok(container.querySelector('[role="status"]'));
    const panel = container.querySelector('.office-home-panel');
    const scroll = panel.closest('.office-home-scroll');
    const composerArea = input().closest('.chat-composer-area');
    assert.ok(scroll.contains(composerArea));
    assert.equal(panel.nextElementSibling, composerArea);
    const promptArea = panel.querySelector('.office-home-prompts');
    const loadingPrompts = '[role="status"][aria-label="正在加载预制提示词"]';
    assert.equal(promptArea.querySelectorAll(`${loadingPrompts} li`).length, 4);
    await act(async () => root.render(createElement(OfficeDraft, { loading: false })));
    assert.ok(promptArea.querySelector(loadingPrompts), 'keep the skeleton until the server responds');
    await act(async () => resolvePrompts(prompts));
    assert.equal(promptArea.querySelector(loadingPrompts), null);
    const options = [...container.querySelectorAll('[role="group"] button')];
    assert.deepEqual(options.map(option => option.textContent), ['Writer', 'Reviewer', 'Custom']);
    const [writer, reviewer, custom] = options;
    assert.equal(writer.getAttribute('aria-pressed'), 'true');
    assert.equal(writer.querySelector('.persona-icon-image')?.style.width, 'var(--office-expert-image-size, 1rem)');
    assert.equal(reviewer.querySelector('.persona-icon-image'), null);
    const pickerCss = await readFile(new URL('../src/layout/office-workbench.css', import.meta.url), 'utf8');
    assert.match(ruleBody(pickerCss, '.office-expert-options'), /padding:\s*\.125rem\s+1\.25rem/);
    assert.match(ruleBody(pickerCss, '.office-expert-option[aria-pressed="true"]'), /--office-expert-image-size:\s*2\.375rem/);
    assert.match(ruleBody(pickerCss, '.office-expert-option[aria-pressed="true"] > .persona-icon-image'), /order:\s*2/);
    const promptButtons = () => [...container.querySelectorAll('button.office-prompt')];
    const promptLabels = () => promptButtons().map(button => button.querySelector('strong').textContent);
    const more = container.querySelector('.office-prompt-more');
    assert.deepEqual(promptLabels(), ['Writing task 1', 'Writing task 2', 'Writing task 3', 'Writing task 4']);
    assert.ok(promptArea.contains(more));
    await act(async () => more.click());
    assert.deepEqual(promptLabels(), ['Writing task 5']);
    await act(async () => promptButtons()[0].click());
    assert.equal(input().value, 'Draft\n\nDraft 5');
    await act(async () => reviewer.click());
    assert.equal(writer.getAttribute('aria-pressed'), 'false');
    assert.equal(reviewer.getAttribute('aria-pressed'), 'true');
    assert.equal(container.querySelectorAll('.office-prompts').length, 1);
    assert.equal(container.querySelectorAll('textarea').length, 1);
    assert.equal(input().closest('.chat-composer-area'), composerArea);
    assert.equal(input().value, 'Draft\n\nDraft 5');
    assert.deepEqual(promptLabels(), ['Proofread']);
    assert.equal(container.querySelector('.office-prompt-more'), null);
    await act(async () => promptButtons()[0].click());
    assert.equal(input().value, 'Draft\n\nDraft 5\n\nCheck my draft');
    await act(async () => custom.click());
    assert.equal(container.querySelector('.office-home-panel'), panel);
    assert.equal(panel.querySelector('.office-home-prompts'), promptArea);
    assert.equal(promptArea.querySelector('.office-prompt-state'), null);
    assert.equal(promptArea.childElementCount, 0);
    assert.deepEqual(promptLabels(), []);
    assert.equal(input().value, 'Draft\n\nDraft 5\n\nCheck my draft');
    await act(async () => writer.click());
    assert.equal(container.querySelectorAll('.office-prompts').length, 1);
    assert.deepEqual(promptLabels(), ['Writing task 1', 'Writing task 2', 'Writing task 3', 'Writing task 4']);
  } finally { await act(async () => root.unmount()); container.remove(); }
});

test('office expert scrolling includes the protruding image edge', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const experts = [{ id: 'writer', name: 'Writer', icon: 'data:image/webp;base64,AAAA' }];
  const original = dom.window.Element.prototype.getBoundingClientRect;
  dom.window.Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    if (this.classList?.contains('office-expert-viewport')) return horizontalRect(0, 200);
    if (this.classList?.contains('office-expert-option')) return horizontalRect(96, 196);
    return original.call(this);
  };
  try {
    await act(async () => root.render(createElement(OfficeHome, { experts, selected: experts[0], onSelect() {} })));
    assert.equal(container.querySelector('.office-expert-viewport').scrollLeft, 4);
  } finally {
    dom.window.Element.prototype.getBoundingClientRect = original;
    await act(async () => root.unmount());
    container.remove();
  }
});

test('office expert navigation buttons appear only when the options overflow', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const experts = [{ id: 'writer', name: 'Writer' }, { id: 'reviewer', name: 'Reviewer' }];
  const buttons = () => [...container.querySelectorAll('.office-expert-scroll')];
  try {
    await act(async () => root.render(createElement(OfficeHome, { experts, selected: experts[0], onSelect() {} })));
    const picker = container.querySelector('.office-expert-picker');
    const viewport = container.querySelector('.office-expert-viewport');
    Object.defineProperty(picker, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(viewport, 'clientWidth', { get: () => buttons().length ? 220 : 300 });
    Object.defineProperty(viewport, 'scrollWidth', { value: 300, configurable: true });
    const updateScroll = () => viewport.dispatchEvent(new window.Event('scroll'));
    await act(async () => updateScroll());
    assert.equal(buttons().length, 0);

    Object.defineProperty(viewport, 'scrollWidth', { value: 380, configurable: true });
    viewport.scrollBy = ({ left }) => {
      viewport.scrollLeft = Math.max(0, Math.min(viewport.scrollLeft + left, viewport.scrollWidth - viewport.clientWidth));
      updateScroll();
    };
    await act(async () => updateScroll());
    const [previous, next] = buttons();
    assert.equal(previous.disabled, true);
    assert.equal(next.disabled, false);
    await act(async () => next.click());
    assert.ok(viewport.scrollLeft > 0);
    assert.equal(previous.disabled, false);
    assert.equal(next.disabled, true);
    await act(async () => previous.click());
    assert.equal(viewport.scrollLeft, 0);

    Object.defineProperty(picker, 'clientWidth', { value: 400 });
    await act(async () => updateScroll());
    assert.equal(buttons().length, 0);
  } finally { await act(async () => root.unmount()); container.remove(); }
});

async function mountInteractive() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const selected = [];
  let managed = 0;
  function Harness() {
    const [menu, setMenu] = useState(null);
    const { toggleMenu, changeAgentMenu, changeComposerMenu } = bindMenus(setMenu, () => {});
    useEffect(() => {
      const pointer = bindPointer(menu, setMenu);
      document.addEventListener('pointerdown', pointer);
      return () => document.removeEventListener('pointerdown', pointer);
    }, [menu]);
    return createElement(HomeView, {
      workspaces, workspace: 'h0', workspaceName: 'project-0', menuOpen: menu === 'workspace',
      onToggleMenu: () => toggleMenu('workspace'),
      onSelect: hash => { selected.push(hash); setMenu(null); },
      onManage: () => { managed++; setMenu(null); },
      engines: [{ id: 'native', name: 'Loopra Native', available: true }],
      agentId: 'native', agentDisabled: false, onAgent() {}, agentMenuOpen: menu === 'agent', onAgentMenuChange: changeAgentMenu,
    }, createElement('div', { className: 'rich-composer', 'data-popover': '' },
      createElement('textarea', { 'aria-label': '输入消息' }),
      createElement('button', { 'aria-label': '常用要求' }, '要求'),
      createElement('button', { 'aria-label': '管理 MCP 服务', onClick: () => changeComposerMenu('mcp') }),
      menu?.composer === 'mcp' && createElement('section', { 'aria-label': 'MCP 服务' })));
  }
  await act(async () => root.render(createElement(Harness)));
  return {
    container, selected, managed: () => managed,
    menu: () => container.querySelector('.workspace-selector > .workspace-menu'),
    async activate(selector) { await act(async () => container.querySelector(selector).click()); },
    async pointer(target) { await act(async () => target.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }))); },
    async click(selector) {
      const target = container.querySelector(selector);
      await act(async () => target.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })));
      await act(async () => target.click());
    },
    async close() { await act(async () => root.unmount()); container.remove(); },
  };
}

test('workspace menu dismisses from the message input, other composer controls and page', async () => {
  const view = await mountInteractive();
  try {
    for (const selector of ['textarea', '.rich-composer', '[aria-label="常用要求"]', '.welcome-switchers', 'body']) {
      await view.click('.workspace-selector > button');
      assert.ok(view.menu());
      await view.pointer(selector === 'body' ? document.body : view.container.querySelector(selector));
      assert.ok(!view.menu(), `clicking ${selector} dismisses the workspace menu`);
    }
  } finally { await view.close(); }
});

test('workspace menu preserves internal interactions and the trigger toggles instead of reopening', async () => {
  const view = await mountInteractive();
  try {
    await view.click('.workspace-selector > button');
    await view.pointer(view.menu().querySelector('h3'));
    await view.pointer(view.menu().querySelector('.workspace-menu-list'));
    assert.ok(view.menu(), 'heading and scrolling list are inside the current menu');
    await view.click('.workspace-selector > button');
    assert.ok(!view.menu(), 'pressing the active trigger closes the menu');
    await view.click('.workspace-selector > button');
    await view.click('.workspace-menu-list > button:nth-child(2)');
    assert.deepEqual(view.selected, ['h1']);
    assert.ok(!view.menu());
    await view.click('.workspace-selector > button');
    await view.click('.workspace-selector > .workspace-menu > button');
    assert.equal(view.managed(), 1);
    assert.ok(!view.menu());
  } finally { await view.close(); }
});

test('switching between workspace and Agent menus leaves only the clicked menu open', async () => {
  const view = await mountInteractive();
  try {
    await view.click('.workspace-selector > button');
    await view.click('[aria-label="选择 Agent"]');
    assert.ok(!view.menu(), 'the Agent trigger is outside the workspace menu');
    assert.ok(view.container.querySelector('.agent-menu'));
    await view.click('.workspace-selector > button');
    assert.ok(view.menu());
    assert.ok(!view.container.querySelector('.agent-menu'), 'the workspace trigger is outside the Agent menu');
  } finally { await view.close(); }
});

test('keyboard activation replaces the Agent and MCP menus in both directions', async () => {
  const view = await mountInteractive();
  const agent = () => view.container.querySelector('.agent-menu');
  const mcp = () => view.container.querySelector('[aria-label="MCP 服务"]');
  try {
    await view.activate('[aria-label="管理 MCP 服务"]');
    assert.ok(mcp());
    await view.activate('[aria-label="选择 Agent"]');
    assert.ok(agent());
    assert.equal(mcp(), null);
    await view.activate('[aria-label="管理 MCP 服务"]');
    assert.ok(mcp());
    assert.equal(agent(), null);
  } finally { await view.close(); }
});

test('placement prefers the top and only flips down when it cannot be used', () => {
  // The switcher sits low in a 753px window, but the room above still fits a
  // usable menu, so it keeps opening upward with a scrollable, capped list.
  assert.deepEqual(computeMenuPlacement({ top: 324, bottom: 340 }, windowBounds(753)), { side: 'top', maxHeight: 309 });
  // With plenty of room above the menu stays above it.
  assert.deepEqual(computeMenuPlacement({ top: 700, bottom: 720 }, windowBounds(753)), { side: 'top', maxHeight: 685 });
  // Near the top of the window the space above is unusable, so it flips down.
  assert.deepEqual(computeMenuPlacement({ top: 60, bottom: 80 }, windowBounds(753)), { side: 'bottom', maxHeight: 658 });
  // …unless the space below is even smaller, in which case the top still wins.
  assert.deepEqual(computeMenuPlacement({ top: 100, bottom: 300 }, windowBounds(320)), { side: 'top', maxHeight: 85 });
  // Never hand back negative space on a viewport shorter than the anchor; a tie
  // keeps the historical upward direction.
  assert.deepEqual(computeMenuPlacement({ top: 4, bottom: 4 }, windowBounds(10)), { side: 'top', maxHeight: 0 });
  // The home pane clips at 48px (below the header) and ends at 660px: the menu
  // must fit between those edges, not between the window edges.
  assert.deepEqual(computeMenuPlacement({ top: 324, bottom: 340 }, { top: 48, bottom: 660 }), { side: 'top', maxHeight: 261 });
});

test('the menu mounts upward when that side is usable and caps itself to it', async () => {
  const view = await mount({ top: 324, bottom: 340 }, 753);
  try {
    assert.equal(view.anchor.dataset.placement, 'top');
    assert.equal(view.anchor.style.getPropertyValue('--menu-max-height'), '309px');
    const list = view.menu.querySelector('.workspace-menu-list');
    assert.equal(list.querySelectorAll('button').length, workspaces.length);
    // The footer action and divider stay outside the scrolling region.
    const manage = [...view.menu.querySelectorAll('button')].find(button => button.textContent.includes('管理项目'));
    assert.equal(manage.parentElement, view.menu);
    assert.equal(view.menu.querySelector('hr').parentElement, view.menu);
    assert.equal(view.menu.querySelector('h3').parentElement, view.menu);
  } finally { await view.close(); }
});

test('an overflow-hidden pane bounds the menu so its heading is never clipped', async () => {
  // The home pane starts 48px below the window top; measuring against the
  // window let the heading slide under that clip.
  const view = await mount({ top: 324, bottom: 340 }, 753, { top: 48, bottom: 660 });
  try {
    assert.equal(view.anchor.dataset.placement, 'top');
    assert.equal(view.anchor.style.getPropertyValue('--menu-max-height'), '261px');
  } finally { await view.close(); }
});

test('pure chat keeps project management reachable even without any projects', async () => {
  let managed = false;
  const view = await mount({ top: 324, bottom: 340 }, 753, undefined, {
    chatMode: true, workspace: 'chat', workspaceName: '纯聊天',
    workspaces: [{ hash: 'chat', name: '纯聊天', path: '', kind: 'chat' }],
    onManage: () => { managed = true; },
  });
  try {
    assert.equal(view.menu.querySelectorAll('.workspace-menu-list button').length, 1);
    const manage = [...view.menu.querySelectorAll('button')].find(button => button.textContent.includes('管理项目'));
    assert.ok(manage);
    await act(async () => manage.click());
    assert.equal(managed, true);
    assert.ok(view.menu.querySelector('hr'));
  } finally { await view.close(); }
});

test('a low switcher keeps the menu above it', async () => {
  const view = await mount({ top: 700, bottom: 720 }, 753);
  try {
    assert.equal(view.anchor.dataset.placement, 'top');
    assert.equal(view.anchor.style.getPropertyValue('--menu-max-height'), '685px');
  } finally { await view.close(); }
});

test('a switcher with no usable room above flips the menu below', async () => {
  const view = await mount({ top: 40, bottom: 60 }, 300);
  try {
    assert.equal(view.anchor.dataset.placement, 'bottom');
    assert.equal(view.anchor.style.getPropertyValue('--menu-max-height'), '225px');
  } finally { await view.close(); }
});

test('the popup is a capped column and only the list scrolls', () => {
  const menu = ruleBody(styles, '.workspace-menu');
  assert.match(menu, /max-height:\s*var\(--menu-max-height/);
  assert.match(menu, /display:\s*flex/);
  assert.match(menu, /flex-direction:\s*column/);
  // Shared by the project and Agent switchers: both are `menu-anchor`s.
  const flipped = ruleBody(styles, '.menu-anchor[data-placement="bottom"] > .workspace-menu');
  assert.match(flipped, /top:\s*calc\(100% \+ 0\.4375rem\)/);
  assert.match(flipped, /bottom:\s*auto/);
  // The composer sits in a z-index:12 stacking context, so the open anchor has
  // to outrank it or the flipped menu is painted underneath the input box.
  assert.match(ruleBody(styles, '.menu-anchor:has(> .workspace-menu)'), /z-index:\s*20/);
  const list = ruleBody(styles, '.workspace-menu-list');
  assert.match(list, /flex:\s*1 1 auto/);
  assert.match(list, /min-height:\s*0/);
  assert.match(list, /overflow-y:\s*auto/);
  assert.match(list, /overscroll-behavior:\s*contain/);
});
