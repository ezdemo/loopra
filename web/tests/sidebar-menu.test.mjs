import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { reactI18nextStubUrl } from './i18n-test-utils.mjs';

const dom = new JSDOM('<!doctype html><body><main></main></body>', { pretendToBeVisual: true });
const { window } = dom;
const { document, Element, HTMLElement } = window;
Object.assign(globalThis, { window, document, Element, HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
after(() => {
  window.close();
  for (const name of ['window', 'document', 'Element', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']) delete globalThis[name];
});
const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
async function compile(file, aliases = {}) {
  const source = await readFile(new URL('../src/' + file, import.meta.url), 'utf8');
  let { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
  } });
  const deps = { react: import.meta.resolve('react'), 'react-dom': import.meta.resolve('react-dom'),
    'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), 'lucide-react': import.meta.resolve('lucide-react'),
    'react-i18next': reactI18nextStubUrl, ...aliases };
  for (const [name, url] of Object.entries(deps)) {
    outputText = outputText.replaceAll("'" + name + "'", JSON.stringify(url)).replaceAll('"' + name + '"', JSON.stringify(url));
  }
  return dataUrl(outputText);
}
const aliases = {
  './SidebarMenu': await compile('layout/SidebarMenu.tsx', { './menu-placement': await compile('layout/menu-placement.ts') }),
  '../lib': dataUrl('export const useLocalState = (_, initial) => [initial, () => {}];'),
  '../components/AgentIcon': dataUrl('export const PersonaIcon = () => null; export default PersonaIcon;'),
  '../components/ui': dataUrl('export const IconButton = () => null, LoadingSkeleton = () => null;'),
  '../components/Motion': dataUrl('export const Collapse = ({ open, children }) => open ? children : null, SelectionIndicator = () => null;'),
  '../session-order': await compile('session-order.ts'),
  '../office-session-projects': await compile('office-session-projects.ts'),
  '../custom-agents': dataUrl('export const officeExpertName = agent => agent.name;'),
  '../components/RemoteControls': dataUrl('export const errorText = String, ConfirmAction = ({ children }) => children;'),
};
const { default: Sidebar } = await import(await compile('layout/Sidebar.tsx', aliases));
const { default: OfficeSidebar } = await import(await compile('layout/OfficeSidebar.tsx', aliases));
const { default: ActivityRail } = await import(await compile('layout/ActivityRail.tsx', {
  ...aliases,
  '../panel-resize': await compile('panel-resize.ts'),
  '../components/LocalProfile': dataUrl('export const ProfileAvatar = () => null;'),
  '../components/plugin-icons': dataUrl('export const PluginGlyph = () => null;'),
  '../components/ui': dataUrl('export const LoopraMark = () => null;'),
  '@nextui-org/react': dataUrl(`
    import { createElement } from '${import.meta.resolve('react')}';
    export const Button = ({ children, startContent, onPress }) => createElement('button', { onClick: onPress }, startContent, children);
    export const Tooltip = ({ children }) => children;
    export const Dropdown = () => null, DropdownTrigger = Dropdown, DropdownMenu = Dropdown, DropdownItem = Dropdown;
  `),
}));
const sessions = [{ id: 'p/a', title: 'A', workspaceHash: 'p', mode: 'tui' }, { id: 'p/b', title: 'B', workspaceHash: 'p' }];
const workspaces = [{ hash: 'bot', name: 'Bot', kind: 'agent' }, { hash: 'p', name: 'Demo', path: '/demo' }];
const query = selector => document.querySelector(selector);
const entries = () => [...document.querySelectorAll('[role=menuitem], [role=menuitemradio]')];
const names = () => entries().map(button => button.textContent);
const choose = label => act(async () => entries().find(button => button.textContent === label).click());
const key = (key, shiftKey = false) => act(async () => {
  document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
});
const right = target => act(async () => {
  const event = new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 120 });
  target.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
});
async function mount(t, Component, props) {
  const root = createRoot(query('main'));
  t.after(async () => act(async () => root.unmount()));
  const render = overrides => act(async () => root.render(createElement(Component, {
    sessions, activeId: 'p/a', workspaces, expanded: ['p'], ...props, ...overrides,
  })));
  await render();
  return render;
}

test('the entire navigation rail exposes theme, mode and pet actions without pressing a navigation button', async t => {
  const calls = [];
  const render = await mount(t, ActivityRail, {
    mode: 'icons', plugins: [], profile: {}, knowledge: {}, theme: '跟随系统', officeMode: false, petVisible: false,
    onThemeChange: theme => calls.push(theme), onWorkbenchModeChange: office => calls.push(['office', office]),
    onPetVisibilityChange: visible => calls.push(['pet', visible]), onSearch: () => calls.push('search'),
  });
  const rail = query('nav.activity-rail');
  await right(rail);
  assert.deepEqual(names(), ['切换主题', '切换到办公模式', '显示宠物']);
  await key('ArrowRight');
  assert.deepEqual(names(), ['返回', '浅色', '深色', '跟随系统']);
  assert.equal(query('[role=menuitemradio][aria-checked=true]').textContent, '跟随系统');
  await choose('深色');
  const search = query('nav button:nth-child(2)');
  await right(search.querySelector('svg'));
  await choose('切换到办公模式');
  assert.equal(document.activeElement, search);
  await key('F10', true);
  await choose('显示宠物');
  await render({ mode: 'labels', officeMode: true, petVisible: true, theme: '深色' });
  const grip = query('[role=separator]');
  await act(async () => grip.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 2 })));
  assert.ok(!rail.classList.contains('resizing'));
  await right(grip);
  assert.deepEqual(names(), ['切换主题', '切换到编程模式', '隐藏宠物']);
  await choose('隐藏宠物');
  await right(rail);
  await choose('切换到编程模式');
  await render({ petLoading: true });
  await right(rail);
  await choose('显示宠物');
  assert.deepEqual(calls, ['深色', ['office', true], ['pet', true], ['pet', false], ['office', false]]);
});

test('session actions address the clicked row without activating it and follow live updates', async t => {
  const calls = [];
  const render = await mount(t, Sidebar, {
    onSelectSession: id => calls.push(['select', id]), onRenameSession: item => calls.push(['rename', item.id]),
    onCopy: text => calls.push(['copy', text]), onDeleteSession: item => calls.push(['delete', item.id]),
    onReorderSessions: (...args) => calls.push(['move', ...args]),
  });
  const b = query('[data-session-key="p/b"] .session-item');
  for (const label of ['重命名会话', '移到顶部', '删除会话']) {
    await right(b);
    await choose(label);
    assert.equal(query('[role=menu]'), null);
  }
  await right(b);
  await render({ sessions: [sessions[0], { ...sessions[1], title: 'B2' }] });
  await choose('复制会话标题');
  assert.deepEqual(calls, [['rename', 'p/b'], ['move', 'p', 'p/b', 'p/a'], ['delete', 'p/b'], ['copy', 'B2']]);
  await right(b);
  await render({ sessions: [sessions[0]] });
  assert.equal(query('[role=menu]'), null);
  await right(query('.session-item'));
  assert.ok(!names().includes('刷新') && !names().includes('移到顶部'));
});

test('keyboard opening, wrapping, Escape and outside dismissal work for agent and project menus', async t => {
  let copied;
  await mount(t, Sidebar, { onEditAgent() {}, onCopy: value => { copied = value; } });
  const agent = query('.workspace-heading');
  agent.focus();
  await key('F10', true);
  assert.ok(names().includes('编辑智能体') && !names().includes('复制路径'));
  assert.equal(document.activeElement, entries()[0]);
  await key('ArrowUp');
  assert.equal(document.activeElement, entries().at(-1));
  await key('Escape');
  assert.equal(document.activeElement, agent);
  assert.equal(query('[role=menu]'), null);
  const project = query('[title="/demo"]');
  await right(project);
  assert.ok(!names().includes('编辑智能体'));
  await choose('复制路径');
  assert.equal(copied, '/demo');
  await right(project);
  await act(async () => document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true })));
  assert.equal(query('[role=menu]'), null);
  await right(project);
  await act(async () => query('.session-section').dispatchEvent(new window.Event('scroll')));
  assert.equal(query('[role=menu]'), null);
});

test('office menu persists ordering and moves between projects without deleting chats', async t => {
  const writes = [];
  const project = { id: 'osp_12345678', name: '计划' };
  const api = { request: async (path, method, body) => {
    if (method === 'GET') return { officeSessionProjects: { projects: [project] } };
    writes.push(body.officeSessionProjects);
    return body;
  } };
  await mount(t, OfficeSidebar, { api, experts: new Map([['p', { name: 'Expert' }]]) });
  const openB = () => right(query('[title="B · Expert"]'));
  await openB();
  await choose('移到顶部');
  assert.deepEqual(writes[0].sessionOrder, ['p/b', 'p/a']);
  await openB();
  await choose('移动到项目');
  assert.deepEqual(names(), ['返回', '计划']);
  await key('Escape');
  assert.ok(names().includes('移动到项目'));
  await choose('移动到项目');
  await choose('计划');
  assert.deepEqual(writes[1].assignments, { 'p/b': project.id });
  await openB();
  await choose('移动到项目');
  await choose('未分类');
  assert.deepEqual(writes[2].assignments, {});
  await right(query('[aria-label="折叠 计划"]'));
  await choose('删除项目');
  assert.equal(writes.length, 3, 'deletion waits for confirmation');
  assert.match(document.body.textContent, /计划.*未分类/);
});
