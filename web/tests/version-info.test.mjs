import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { reactI18nextStubUrl } from './i18n-test-utils.mjs';

// Settings → 关于 used to be a placeholder; assert the About page reads the real
// /version endpoints and wires the update commands / auto-update callback.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://test.invalid' });
const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, HTMLSelectElement: dom.window.HTMLSelectElement, IS_REACT_ACT_ENVIRONMENT: true };
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(() => { dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });

const { act, createElement, useState } = await import('react');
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

const nextuiStub = dataUrl(`
const { createElement } = await import(${JSON.stringify(reactUrl)});
export const Button = ({ children, onPress, isLoading, isDisabled, isIconOnly, startContent, ...rest }) => createElement('button', { type: 'button', disabled: !!isLoading || !!isDisabled, onClick: onPress, ...rest }, startContent, children);
export const Modal = ({ isOpen, children, onClose, classNames, placement, scrollBehavior, hideCloseButton, isDismissable, isKeyboardDismissDisabled, size, ...rest }) => isOpen ? createElement('section', { role: 'dialog', ...rest }, children) : null;
export const ModalContent = ({ children }) => createElement('div', null, children);
export const ModalHeader = ({ children }) => createElement('header', null, children);
export const ModalBody = ({ children }) => createElement('div', null, children);
export const ModalFooter = ({ children }) => createElement('footer', null, children);
export const Progress = ({ value, ...rest }) => createElement('progress', { value, max: 100, ...rest });
`);
const iconsStub = dataUrl('export const ArrowRight=()=>null;export const ArrowUpRight=()=>null;export const Check=()=>null;export const CircleAlert=()=>null;export const CircleCheck=()=>null;export const CirclePause=()=>null;export const Copy=()=>null;export const Download=()=>null;export const FileText=()=>null;export const LoaderCircle=()=>null;export const RefreshCw=()=>null;export const Server=()=>null;export const Square=()=>null;export const Terminal=()=>null;');
const controlsStub = dataUrl(`export const errorText = cause => cause instanceof Error ? cause.message : String(cause);`);
const settingControlsStub = dataUrl(`
const { createElement } = await import(${JSON.stringify(reactUrl)});
export const PageActions = ({ title, children }) => createElement('header', null, createElement('h2', null, title), children);
export const SettingRow = ({ title, description, children }) => createElement('div', { className: 'row' }, createElement('span', { className: 'row-title' }, title), description ? createElement('small', null, description) : null, children);
export const SelectField = ({ label, value, onChange, options, disabled }) => createElement('select', { 'aria-label': label, value, disabled, onChange: event => onChange(event.target.value) },
  options.map(option => { const item = typeof option === 'string' ? { value: option, label: option } : option; return createElement('option', { key: item.value, value: item.value }, item.label); }));
`);
const updateScriptsUrl = await sourceUrl('update-scripts.ts');
const { MIRROR_SOURCES, UPDATE_SOURCE_NORMAL } = await import(updateScriptsUrl);
const releaseNotesPanelUrl = await sourceUrl('components/ReleaseNotes.tsx', {
  '@nextui-org/react': nextuiStub,
  'lucide-react': import.meta.resolve('lucide-react'),
  'react-markdown': import.meta.resolve('react-markdown'),
  'remark-gfm': import.meta.resolve('remark-gfm'),
  'rehype-raw': import.meta.resolve('rehype-raw'),
  'rehype-sanitize': import.meta.resolve('rehype-sanitize'),
  '../update-scripts': updateScriptsUrl,
});
const sharedDependencies = {
  '@nextui-org/react': nextuiStub,
  'lucide-react': iconsStub,
  './RemoteControls': controlsStub,
  '../update-scripts': updateScriptsUrl,
  './SettingControls': settingControlsStub,
  './ReleaseNotes': releaseNotesPanelUrl,
  '../release-notes': dataUrl('export const loadWebReleaseNotes = (...args) => globalThis.__loadWebReleaseNotes(...args);'),
};
const coreServiceUpdateUrl = await sourceUrl('components/CoreServiceUpdate.tsx', sharedDependencies);
const { CoreServiceUpdateDialog, useCoreServiceUpdate } = await import(coreServiceUpdateUrl);
const { default: VersionInfo, VersionInfoPanel } = await import(await sourceUrl('components/VersionInfo.tsx', {
  ...sharedDependencies,
  'lucide-react': import.meta.resolve('lucide-react'),
  './CoreServiceUpdate': coreServiceUpdateUrl,
  '../desktop-shell': await sourceUrl('desktop-shell.ts'),
  './SettingControls': settingControlsStub,
  '../update-scripts': updateScriptsUrl,
}));
const { default: Header } = await import(await sourceUrl('layout/Header.tsx', {
  'lucide-react': import.meta.resolve('lucide-react'),
  '../update-scripts': updateScriptsUrl,
  '../components/ui': dataUrl(`
    const { createElement } = await import(${JSON.stringify(reactUrl)});
    export const IconButton = ({ label, children, onClick }) => createElement('button', { 'aria-label': label, onClick }, children);
    export const LoadingSkeleton = () => createElement('span', { className: 'loading-skeleton' });
  `),
  '../components/Motion': dataUrl('export const Popup = () => null;'),
  '../components/DesktopTitleBar': dataUrl(`
    const { createElement } = await import(${JSON.stringify(reactUrl)});
    export const DesktopHeaderActions = ({ children }) => createElement('div', { className: 'header-actions' }, children);
  `),
}));
const { DesktopUpdateDialog, useDesktopUpdate } = await import(await sourceUrl('components/DesktopUpdate.tsx', {
  ...sharedDependencies,
  'lucide-react': import.meta.resolve('lucide-react'),
  'react-markdown': import.meta.resolve('react-markdown'),
  'remark-gfm': import.meta.resolve('remark-gfm'),
  'rehype-raw': import.meta.resolve('rehype-raw'),
  'rehype-sanitize': import.meta.resolve('rehype-sanitize'),
  '../desktop-shell': await sourceUrl('desktop-shell.ts'),
  '../desktop-update': await sourceUrl('desktop-update.ts'),
}));

test('pure chat exposes the capabilities toggle while full-page surfaces hide it', async () => {
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  let toggles = 0;
  const props = { sidebarOpen: true, isHome: false, chatMode: true, backend: {status: 'connected', ready: true, version: '1.0.0', error: ''}, server: 'local', applications: [], onToggleChanges: () => toggles++ };
  try {
    await act(async () => root.render(createElement(Header, {...props, changesOpen: false})));
    const toggle = container.querySelector('[aria-label="打开能力面板"]');
    assert.ok(toggle);
    assert.equal(container.querySelector('[aria-label="在系统应用中打开项目"]'), null);
    await act(async () => toggle.click());
    assert.equal(toggles, 1);
    await act(async () => root.render(createElement(Header, {...props, changesOpen: true})));
    assert.ok(container.querySelector('[aria-label="关闭能力面板"]'));
    await act(async () => root.render(createElement(Header, {...props, panelAvailable: false})));
    assert.equal(container.querySelector('[aria-label="打开能力面板"]'), null);
  } finally { await act(async () => root.unmount()); container.remove(); }
});

test('utility header offers return to chat rather than reopening the hidden sidebar', async () => {
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  let returned = 0;
  const props = { sidebarOpen: false, isHome: true, panelAvailable: false, backend: { status: 'connected', ready: true, version: '1.0.0', error: '' }, server: 'local', returnToChat: { label: '返回会话', onClick: () => returned++ } };
  try {
    await act(async () => root.render(createElement(Header, props)));
    assert.equal(container.querySelector('[aria-label="展开侧边栏"]'), null);
    assert.ok(container.querySelector('.backend-status'));
    const back = container.querySelector('[aria-label="返回会话"]');
    assert.ok(back);
    await act(async () => back.click());
    assert.equal(returned, 1);
    await act(async () => root.render(createElement(Header, { ...props, panelAvailable: true, returnToChat: undefined })));
    assert.ok(container.querySelector('[aria-label="展开侧边栏"]'));
    assert.equal(container.querySelector('[aria-label="返回会话"]'), null);
  } finally { await act(async () => root.unmount()); container.remove(); }
});

async function mount(initialCheck, Component = VersionInfo, scenario = {}) {
  globalThis.__calls = []; globalThis.__notify = []; globalThis.__copied = null;
  globalThis.__loadWebReleaseNotes = scenario.loadReleaseNotes || (async (currentVersion, latestVersion) => ({ currentVersion, latestVersion, releases: [], complete: true }));
  const idle = { running: false, state: 'idle', platform: '', target: '', logFile: '', log: '', message: '暂无更新任务' };
  const running = {
    running: true, state: 'running', platform: 'Windows', target: '桌面端核心服务',
    logFile: '/tmp/loopra-update.log', log: '[Loopra] 正在下载并安装新版本',
    message: '核心服务更新中',
  };
  const stopped = { ...running, running: false, state: 'stopped', log: '[Loopra] 更新已停止', message: '更新已停止' };
  let updateState = idle;
  dom.window.localStorage.clear();
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async text => { globalThis.__copied = text; } } });
  const api = {
    base: 'http://127.0.0.1:4567',
    request: (path, method = 'GET', body) => {
      const call = { path, method };
      if (body !== undefined) call.body = body;
      globalThis.__calls.push(call);
      if (path === '/version/') return Promise.resolve({ version: '26.9.91', name: 'Loopra' });
      if (path === '/version/check') {
        if (scenario.checkError) return Promise.reject(new Error(scenario.checkError));
        return Promise.resolve(scenario.versionCheck || { currentVersion: '26.9.91', latestVersion: '26.10.1', hasNewVersion: true, releaseUrl: 'https://github.com/ezdemo/loopra-release/releases/tag/v26.10.1', checkTime: '2026-10-13 09:00:00' });
      }
      if (path === '/version/update' && method === 'GET') return Promise.resolve(updateState);
      if (path === '/version/update' && method === 'POST') { updateState = running; return Promise.resolve(running); }
      if (path === '/version/update/stop') { updateState = stopped; return Promise.resolve(stopped); }
      return Promise.resolve(null);
    },
  };
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(Component, { api, initialCheck, notify: message => globalThis.__notify.push(message) })));
  return { container, root, async close() { await act(async () => root.unmount()); container.remove(); } };
}
const buttonIn = (element, text) => [...element.querySelectorAll('button')].find(candidate => candidate.textContent.includes(text));
async function click(element) { await act(async () => { element.click(); await Promise.resolve(); await Promise.resolve(); }); }

const desktopState = {
  supported: true, currentVersion: '26.10.2001', latestVersion: '26.10.2002',
  status: 'downloading', percent: 48.9, transferred: 48, total: 100, bytesPerSecond: 10,
  error: '', checkedAt: '', revision: 2, source: 'normal', changingSource: false,
};

test('desktop source selection offers core mirrors, restores the saved choice and uses only desktop IPC', async () => {
  let listener;
  const sources = [];
  dom.window.electronAPI = { desktopUpdate: {
    getState: async () => ({ ...desktopState, source: 'https://ghproxy.net/' }),
    onState: callback => { listener = callback; return () => {}; },
    setSource: async source => {
      sources.push(source);
      listener({ ...desktopState, source, revision: 3 + sources.length });
    },
  } };
  function Host() {
    const controller = useDesktopUpdate();
    return createElement('div', null, createElement('button', { onClick: controller.show }, '更新'), createElement(DesktopUpdateDialog, { controller }));
  }
  const view = await mount(undefined, Host);
  try {
    await click(buttonIn(view.container, '更新'));
    const select = view.container.querySelector('select[aria-label="桌面端更新源"]');
    assert.equal(select.value, 'https://ghproxy.net/');
    assert.equal(select.disabled, false);
    assert.deepEqual([...select.options].map(option => option.value), [
      UPDATE_SOURCE_NORMAL,
      ...MIRROR_SOURCES.map(mirror => mirror.value),
    ]);
    for (const source of ['https://gh-proxy.org/', 'normal']) {
      await act(async () => { select.value = source; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
      assert.equal(select.value, source);
    }
    assert.deepEqual(sources, ['https://gh-proxy.org/', 'normal']);
    assert.deepEqual(globalThis.__calls, []);
    await act(async () => listener({ ...desktopState, changingSource: true, revision: 8 }));
    assert.equal(select.disabled, true);
    assert.match(view.container.textContent, /正在切换更新源/);
    await act(async () => listener({ ...desktopState, status: 'downloaded', revision: 9 }));
    assert.equal(select.disabled, true);
  } finally { await view.close(); delete dom.window.electronAPI; }
});

test('desktop source failures keep the selected source and show a retryable error', async () => {
  dom.window.electronAPI = { desktopUpdate: {
    getState: async () => desktopState,
    onState: () => () => {},
    setSource: async () => { throw new Error('更新源保存失败'); },
  } };
  function Host() {
    const controller = useDesktopUpdate();
    return createElement('div', null, createElement('button', { onClick: controller.show }, '更新'), createElement(DesktopUpdateDialog, { controller }));
  }
  const view = await mount(undefined, Host);
  try {
    await click(buttonIn(view.container, '更新'));
    const select = view.container.querySelector('select[aria-label="桌面端更新源"]');
    await act(async () => { select.value = 'https://ghproxy.net/'; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    assert.match(view.container.querySelector('[role="alert"]').textContent, /更新源保存失败/);
    assert.equal(select.value, 'normal');
    assert.equal(select.disabled, false);
  } finally { await view.close(); delete dom.window.electronAPI; }
});

test('platform update dialog explains manual macOS updates, waits for verification, and shows Linux authorization', async () => {
  for (const state of [
    { ...desktopState, supported: false, status: 'unsupported', unsupportedReason: '此 macOS 版本未使用正式签名，请从发布页下载安装。' },
    { ...desktopState, status: 'verifying' },
    { ...desktopState, status: 'downloaded', packageType: 'deb', installHint: '安装更新时，系统可能要求管理员授权。' },
  ]) {
    const controller = { state, open: true, available: true, close() {}, show() {}, async check() {}, async install() {}, error: '', blockedReason: '' };
    function Host() { return createElement(DesktopUpdateDialog, { controller }); }
    const view = await mount(undefined, Host);
    try {
      if (state.status === 'unsupported') {
        assert.match(view.container.textContent, /macOS.*正式签名/);
        assert.equal(buttonIn(view.container, '重启并安装'), undefined);
      } else if (state.status === 'verifying') {
        assert.match(view.container.querySelector('[role="status"]').textContent, /正在验证更新/);
        assert.equal(buttonIn(view.container, '重启并安装'), undefined);
        assert.equal(buttonIn(view.container, '正在验证').disabled, true);
      } else {
        assert.match(view.container.textContent, /管理员授权/);
        assert.ok(buttonIn(view.container, '重启并安装'));
      }
    } finally { await view.close(); }
  }
});

test('desktop header shows download progress and a guarded restart without confusing the backend version', async () => {
  let listener; let installs = 0; let unsubscribed = false;
  dom.window.electronAPI = { desktopUpdate: {
    getState: async () => desktopState,
    onState: callback => { listener = callback; return () => { unsubscribed = true; }; },
    install: async () => { installs++; }, check: async () => desktopState,
  } };
  function Host() {
    const [running, setRunning] = useState(true);
    const controller = useDesktopUpdate(running ? '任务正在运行' : '');
    return createElement('div', null,
      createElement(Header, { sidebarOpen: true, isHome: true, menu: null,
        backend: { status: 'connected', ready: true, error: '', version: '26.9.91' },
        latestVersion: '26.99.1', desktopUpdate: controller.state, onVersion: controller.show }),
      createElement('button', { onClick: () => setRunning(false) }, '任务结束'),
      createElement(DesktopUpdateDialog, { controller }));
  }
  const view = await mount(undefined, Host);
  try {
    const header = view.container.querySelector('.app-version');
    assert.equal(header.textContent, '下载中 48%');
    assert.match(header.title, /桌面端 v26\.10\.2001/);
    assert.doesNotMatch(header.title, /26\.99/);
    assert.match(view.container.querySelector('.backend-status').title, /v26\.9\.91/);
    await click(header);
    assert.equal(view.container.querySelector('progress').value, 48.9);
    await act(async () => listener({ ...desktopState, status: 'downloaded', percent: 100, revision: 3 }));
    assert.equal(header.textContent, '重启并安装');
    const install = buttonIn(view.container.querySelector('[role="dialog"]'), '重启并安装');
    assert.equal(install.disabled, true);
    await click(install); assert.equal(installs, 0);
    await click(buttonIn(view.container, '任务结束'));
    assert.equal(install.disabled, false);
    await click(install); assert.equal(installs, 1);
  } finally { await view.close(); delete dom.window.electronAPI; }
  assert.equal(unsubscribed, true);
});

test('desktop release badges compare against the client version even when the core is already current', async () => {
  let opened = 0;
  const cases = [
    { status: 'unsupported', currentVersion: '26.9.91', latestVersion: '', release: '26.10.2014', highlighted: true },
    { status: 'idle', currentVersion: '26.9.91', latestVersion: '', release: '26.10.2014', highlighted: true },
    { status: 'idle', currentVersion: '26.9.91', latestVersion: '26.10.2014', release: undefined, highlighted: true },
    { status: 'unsupported', currentVersion: '26.10.2014', latestVersion: '', release: '26.10.2014', highlighted: false },
    { status: 'idle', currentVersion: '26.10.2015', latestVersion: '', release: '26.10.2014', highlighted: false },
    { status: 'idle', currentVersion: '26.9.91', latestVersion: '', release: undefined, highlighted: false },
    { status: 'unsupported', currentVersion: 'unknown', latestVersion: '', release: '26.10.2014', highlighted: false },
  ];
  for (const scenario of cases) {
    function Host() { return createElement(Header, { sidebarOpen: true, isHome: true, menu: null,
      backend: { status: 'connected', ready: true, error: '', version: '26.10.2014' },
      latestVersion: scenario.release, desktopUpdate: { ...desktopState, ...scenario }, onVersion: () => { opened++; } }); }
    const view = await mount(undefined, Host);
    try {
      const badge = view.container.querySelector('.app-version');
      assert.equal(badge.classList.contains('has-update'), scenario.highlighted, JSON.stringify(scenario));
      assert.equal(badge.textContent, scenario.highlighted ? '发现新版' : `v${scenario.currentVersion}`);
      if (scenario.highlighted) {
        assert.match(badge.title, /桌面端 v26\.9\.91.*最新 v26\.10\.2014/);
        await click(badge);
      }
    } finally { await view.close(); }
  }
  assert.equal(opened, 3);
});

test('native desktop update progress retains its label and target ahead of the release fallback', async () => {
  for (const [status, label] of [['available', '发现新版'], ['downloading', '下载中 48%'], ['verifying', '正在验证更新…'], ['downloaded', '重启并安装'], ['installing', '正在安装…'], ['error', '更新失败，重试']]) {
    function Host() { return createElement(Header, { sidebarOpen: true, isHome: true, menu: null,
      backend: { status: 'connected', ready: true, error: '', version: '26.9.91' },
      latestVersion: '26.99.1', desktopUpdate: { ...desktopState, status } }); }
    const view = await mount(undefined, Host);
    try {
      const badge = view.container.querySelector('.app-version');
      assert.equal(badge.classList.contains('has-update'), true);
      assert.equal(badge.textContent, label);
      assert.match(badge.title, /最新 v26\.10\.2002/);
      assert.doesNotMatch(badge.title, /26\.99/);
    } finally { await view.close(); }
  }
});

test('Web badges remain neutral for an equal or older latest version', async () => {
  for (const latestVersion of ['26.10.2014', '26.9.91', undefined]) {
    function Host() { return createElement(Header, { sidebarOpen: true, isHome: true, menu: null,
      backend: { status: 'connected', ready: true, error: '', version: '26.10.2014' }, latestVersion }); }
    const view = await mount(undefined, Host);
    try {
      const badge = view.container.querySelector('.app-version');
      assert.equal(badge.classList.contains('has-update'), false);
      assert.equal(badge.textContent, 'v26.10.2014');
    } finally { await view.close(); }
  }
});

test('a delayed initial desktop state cannot overwrite a newer update event', async () => {
  let listener; let resolveInitial;
  dom.window.electronAPI = { desktopUpdate: {
    getState: () => new Promise(resolve => { resolveInitial = resolve; }),
    onState: callback => { listener = callback; return () => {}; },
  } };
  function Host() {
    const controller = useDesktopUpdate();
    return createElement('span', null, controller.state?.status || 'waiting');
  }
  const view = await mount(undefined, Host);
  try {
    await act(async () => listener({ ...desktopState, status: 'downloaded', revision: 4 }));
    await act(async () => resolveInitial(desktopState));
    assert.equal(view.container.textContent, 'downloaded');
  } finally { await view.close(); delete dom.window.electronAPI; }
});

test('desktop errors remain actionable and retries do not invoke the core update API', async () => {
  let checks = 0;
  dom.window.electronAPI = { desktopUpdate: {
    getState: async () => ({ ...desktopState, status: 'error', error: '网络中断' }),
    onState: () => () => {},
    check: async () => { checks++; throw new Error('请检查网络'); },
  } };
  function Host() {
    const controller = useDesktopUpdate();
    return createElement('div', null, createElement('button', { onClick: controller.show }, '更新'), createElement(DesktopUpdateDialog, { controller }));
  }
  const view = await mount(undefined, Host);
  try {
    await click(buttonIn(view.container, '更新'));
    assert.match(view.container.querySelector('[role="alert"]').textContent, /网络中断/);
    await click(buttonIn(view.container, '重试更新'));
    assert.equal(checks, 1);
    assert.match(view.container.querySelector('[role="alert"]').textContent, /请检查网络/);
    assert.deepEqual(globalThis.__calls, []);
  } finally { await view.close(); delete dom.window.electronAPI; }
});

test('desktop changelog renders multiple releases, expandable Markdown, and sanitizes publisher HTML', async () => {
  let requests = 0;
  dom.window.electronAPI = { desktopUpdate: { getReleaseNotes: async () => {
    requests++;
    return { currentVersion: desktopState.currentVersion, latestVersion: desktopState.latestVersion, complete: true,
      releases: [
        { version: '26.10.2002', body: '### 新增\n\n- **更新日志**支持跨版本查看\n\n<details><summary>原始记录</summary>提交说明</details>\n\n<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">unsafe</a>', publishedAt: '2026-10-21T00:00:00Z', url: 'https://github.com/ezdemo/loopra-release/releases/tag/v26.10.2002' },
        { version: '26.10.2001', body: '### 修复\n\n- 修复下载问题', publishedAt: '2026-10-20T00:00:00Z', url: 'https://github.com/ezdemo/loopra-release/releases/tag/v26.10.2001' },
      ] };
  } } };
  const controller = { state: desktopState, open: true, close() {}, async check() {}, async install() {}, error: '', blockedReason: '' };
  function Host() { return createElement(DesktopUpdateDialog, { controller }); }
  const view = await mount(undefined, Host);
  try {
    assert.equal(requests, 1);
    assert.match(view.container.querySelector('.desktop-release-heading').textContent, /2 个版本/);
    assert.match(view.container.textContent, /从 v26.10.2001 到 v26.10.2002/);
    const entries = view.container.querySelectorAll('.desktop-release-entry');
    assert.equal(entries.length, 2);
    assert.equal(entries[0].open, true);
    assert.equal(entries[1].open, false);
    assert.equal(entries[0].querySelector('h3').textContent, '新增');
    assert.equal(entries[0].querySelector('strong').textContent, '更新日志');
    assert.ok(entries[0].querySelector('.desktop-release-content details summary'));
    assert.equal(view.container.querySelector('script,img,[onerror],a[href^="javascript:"]'), null);
    assert.equal(entries[0].querySelector('.desktop-release-original').rel, 'noopener noreferrer');
  } finally { await view.close(); delete dom.window.electronAPI; }
});

test('failed desktop changelog loading can retry independently of the installer', async () => {
  let requests = 0; let installs = 0;
  dom.window.electronAPI = { desktopUpdate: { getReleaseNotes: async () => {
    if (++requests === 1) throw new Error('发布服务暂时不可用');
    return { currentVersion: desktopState.currentVersion, latestVersion: desktopState.currentVersion, complete: true,
      releases: [{ version: desktopState.currentVersion, body: '', publishedAt: '', url: 'https://github.com/ezdemo/loopra-release/releases' }] };
  } } };
  const controller = { state: { ...desktopState, latestVersion: '', status: 'idle', checkedAt: '2026-10-21T01:00:00Z' }, open: true,
    close() {}, async check() {}, async install() { installs++; }, error: '', blockedReason: '' };
  function Host() { return createElement(DesktopUpdateDialog, { controller }); }
  const view = await mount(undefined, Host);
  try {
    assert.match(view.container.textContent, /发布服务暂时不可用/);
    await click(buttonIn(view.container, '重新加载'));
    assert.equal(requests, 2);
    assert.match(view.container.textContent, /此版本尚未提供更新说明/);
    assert.match(view.container.querySelector('.desktop-release-installed').textContent, /当前版本/);
    assert.equal(installs, 0);
  } finally { await view.close(); delete dom.window.electronAPI; }
});

test('closing a desktop dialog ignores a late release notes response', async () => {
  let finish;
  dom.window.electronAPI = { desktopUpdate: { getReleaseNotes: () => new Promise(resolve => { finish = resolve; }) } };
  function Host() {
    const [open, setOpen] = useState(true);
    return createElement('div', null, createElement('button', { onClick: () => setOpen(false) }, '关闭测试弹窗'),
      createElement(DesktopUpdateDialog, { controller: { state: desktopState, open, close() {}, async check() {}, async install() {}, error: '', blockedReason: '' } }));
  }
  const view = await mount(undefined, Host);
  try {
    assert.match(view.container.textContent, /正在加载更新日志/);
    await click(buttonIn(view.container, '关闭测试弹窗'));
    await act(async () => finish({ currentVersion: '', latestVersion: '', releases: [], complete: true }));
    assert.equal(view.container.querySelector('[role="dialog"]'), null);
  } finally { await view.close(); delete dom.window.electronAPI; }
});

test('Web update confirmation displays core release notes without an Electron bridge or starting installation', async () => {
  const requests = [];
  const view = await mount(undefined, VersionInfo, { loadReleaseNotes: async (currentVersion, latestVersion) => {
    requests.push({ currentVersion, latestVersion });
    return { currentVersion, latestVersion, complete: true, releases: [
      { version: '26.10.1', body: '### 新增\n\n- Web 环境支持查看版本更新记录', publishedAt: '2026-10-21T00:00:00Z', url: 'https://github.com/ezdemo/loopra-release/releases/tag/v26.10.1' },
      { version: '26.9.92', body: '### 修复\n\n- 修复会话连接问题', publishedAt: '2026-10-20T00:00:00Z', url: 'https://github.com/ezdemo/loopra-release/releases/tag/v26.9.92' },
    ] };
  } });
  try {
    assert.equal(dom.window.electronAPI, undefined);
    await click(buttonIn(view.container, '更新核心服务'));
    assert.deepEqual(requests, [{ currentVersion: '26.9.91', latestVersion: '26.10.1' }]);
    assert.match(view.container.querySelector('.desktop-release-heading').textContent, /2 个版本/);
    assert.match(view.container.textContent, /从 v26.9.91 到 v26.10.1/);
    assert.match(view.container.textContent, /Web 环境支持查看版本更新记录/);
    const entries = view.container.querySelectorAll('.desktop-release-entry');
    assert.equal(entries[0].open, true);
    assert.equal(entries[1].open, false);
    assert.equal(buttonIn(view.container, '开始更新').disabled, false);
    assert.equal(globalThis.__calls.some(call => call.method === 'POST'), false);
  } finally { await view.close(); }
});

test('Web release history failures are independently retryable and never block updating', async () => {
  let requests = 0;
  const view = await mount(undefined, VersionInfo, { loadReleaseNotes: async (currentVersion, latestVersion) => {
    if (++requests === 1) throw new Error('无法连接官方发布服务');
    return { currentVersion, latestVersion, complete: true, releases: [] };
  } });
  try {
    await click(buttonIn(view.container, '更新核心服务'));
    assert.match(view.container.textContent, /无法连接官方发布服务/);
    assert.equal(buttonIn(view.container, '开始更新').disabled, false);
    assert.equal(view.container.querySelector('.desktop-release-empty a').href, 'https://github.com/ezdemo/loopra-release/releases');
    await click(buttonIn(view.container, '重新加载'));
    assert.equal(requests, 2);
    assert.match(view.container.textContent, /暂无可展示的更新日志/);
    assert.equal(globalThis.__calls.some(call => call.method === 'POST'), false);
  } finally { await view.close(); }
});

test('reads the current version on mount', async () => {
  const view = await mount();
  try {
    assert.deepEqual(globalThis.__calls[0], { path: '/version/', method: 'GET' });
    assert.ok(view.container.textContent.includes('v26.9.91'));
    assert.equal(view.container.querySelector('.version-card[aria-label="核心服务"] [role="status"]').textContent, '未检查');
  } finally { await view.close(); }
});

test('checking reports the new version and links the release page', async () => {
  const view = await mount();
  try {
    await click(buttonIn(view.container, '检查更新'));
    assert.ok(globalThis.__calls.some(call => call.path === '/version/check'));
    assert.ok(view.container.textContent.includes('v26.10.1'));
    assert.ok(view.container.textContent.includes('新版'));
    assert.equal(view.container.querySelector('.version-link').getAttribute('href'), 'https://github.com/ezdemo/loopra-release/releases/tag/v26.10.1');
    assert.deepEqual(globalThis.__notify, ['发现新版本 v26.10.1']);
  } finally { await view.close(); }
});

test('shows the startup update result before another manual check', async () => {
  const view = await mount({
    currentVersion: '26.9.91',
    latestVersion: '26.10.1',
    hasNewVersion: true,
    releaseUrl: 'https://github.com/ezdemo/loopra-release/releases/tag/v26.10.1',
  });
  try {
    assert.ok(view.container.textContent.includes('v26.10.1'));
    assert.ok(view.container.textContent.includes('新版'));
    assert.ok(!globalThis.__calls.some(call => call.path === '/version/check'));
  } finally { await view.close(); }
});

test('copies the update command and switches the download source', async () => {
  const view = await mount();
  try {
    const manual = view.container.querySelector('details.version-manual');
    assert.equal(manual.open, false);
    manual.open = true;
    await click(view.container.querySelectorAll('.version-command')[0]);
    assert.match(globalThis.__copied, /setup\.ps1 \| iex$/);
    assert.deepEqual(globalThis.__notify, ['已复制到剪贴板']);
    const select = view.container.querySelector('select[aria-label="更新源"]');
    await act(async () => { select.value = 'https://gh-proxy.org/'; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    assert.match(view.container.querySelectorAll('.version-command')[0].textContent, /LOOPRA_MIRROR=.*setup\.ps1/);
    assert.equal(dom.window.localStorage.getItem('loopra.updateSource'), 'https://gh-proxy.org/');
  } finally { await view.close(); }
});

test('desktop About retains core update checks and only installs through the desktop controller', async () => {
  let opened = 0;
  function Host(props) {
    return createElement(VersionInfo, { ...props, desktopUpdate: { state: { ...desktopState, status: 'downloading', percent: 47 }, show() { opened++; } } });
  }
  const view = await mount({ currentVersion: '26.10.2402', latestVersion: '26.10.2402', hasNewVersion: false }, Host);
  try {
    const desktop = view.container.querySelector('article[aria-label="桌面客户端"]');
    const core = view.container.querySelector('article[aria-label="核心服务"]');
    assert.match(desktop.textContent, /v26\.10\.2001/);
    assert.match(desktop.textContent, /v26\.10\.2002/);
    assert.equal(desktop.querySelector('[role="status"]').textContent, '下载中 47%');
    assert.equal(core.querySelector('[role="status"]').textContent, '已是最新');
    assert.match(core.textContent, /最新版本 v26\.10\.2402/);
    assert.match(core.textContent, /核心服务随桌面安装包更新/);
    assert.match(core.textContent, /v26\.9\.91/);
    assert.equal(buttonIn(core, '更新核心服务'), undefined);
    assert.ok(buttonIn(core, '检查更新'));
    assert.equal(view.container.querySelector('.version-tools'), null);
    assert.equal(view.container.querySelector('.version-command'), null);
    assert.equal(view.container.querySelector('select[aria-label="更新源"]'), null);
    await click(buttonIn(desktop, '桌面端更新'));
    assert.equal(opened, 1);
    assert.equal(globalThis.__calls.some(call => call.method === 'POST' || call.path === '/version/check' || call.path === '/version/update'), false);
    await click(buttonIn(core, '检查更新'));
    assert.ok(globalThis.__calls.some(call => call.path === '/version/check'));
    assert.match(core.textContent, /最新版本 v26\.10\.1/);
    assert.match(core.textContent, /上次检查：2026-10-13 09:00:00/);
    assert.equal(core.querySelector('[role="status"]').textContent, '发现新版');
    assert.equal(buttonIn(core, '更新核心服务'), undefined);
    assert.equal(globalThis.__calls.some(call => call.method === 'POST' || call.path === '/version/update'), false);
  } finally { await view.close(); }
});

test('desktop core stays read-only before updater state is available, including older preload bridges', async () => {
  for (const controller of [{ show() {} }, undefined]) {
    dom.window.electronAPI = { window: { minimize() {} } };
    function Host(props) { return createElement(VersionInfo, { ...props, desktopUpdate: controller }); }
    const view = await mount({ currentVersion: 'old', latestVersion: 'new', hasNewVersion: true }, Host);
    try {
      const core = view.container.querySelector('article[aria-label="核心服务"]');
      assert.match(core.textContent, /核心服务随桌面安装包更新/);
      assert.equal(buttonIn(core, '更新核心服务'), undefined);
      assert.ok(buttonIn(core, '检查更新'));
      assert.equal(view.container.querySelector('.version-tools'), null);
      assert.equal(view.container.querySelector('[role="dialog"]'), null);
      assert.deepEqual(globalThis.__calls, [{ path: '/version/', method: 'GET' }]);
    } finally { await view.close(); delete dom.window.electronAPI; }
  }
});

test('About gives manual desktop installs and failures their own actionable status', async () => {
  for (const state of [
    { ...desktopState, supported: false, status: 'unsupported' },
    { ...desktopState, status: 'error' },
    { ...desktopState, status: 'downloaded' },
  ]) {
    function Host(props) {
      const coreUpdate = useCoreServiceUpdate(props.api, props.notify);
      return createElement(VersionInfoPanel, { ...props, coreUpdate, desktopUpdate: { state, show() {} } });
    }
    const view = await mount(undefined, Host);
    try {
      const desktop = view.container.querySelector('article[aria-label="桌面客户端"]');
      assert.equal(desktop.querySelector('[role="status"]').textContent, { unsupported: '手动更新', error: '更新失败', downloaded: '待重启安装' }[state.status]);
      assert.ok(buttonIn(desktop, state.status === 'downloaded' ? '查看并安装' : '桌面端更新'));
      assert.equal(globalThis.__calls.some(call => call.method === 'POST'), false);
    } finally { await view.close(); }
  }
});

test('development desktop builds show release notes without release badges or installation controls', async () => {
  let notes = 0;
  dom.window.electronAPI = { desktopUpdate: { getReleaseNotes: async () => { notes++; return {currentVersion:'26.11.101',latestVersion:'26.11.102',complete:true,releases:[{version:'26.11.102',body:'### 修复\n- 开发环境也能查看日志'}]}; } } };
  const state = { ...desktopState, currentVersion: '26.11.101', latestVersion: '26.11.999', supported: false, development: true, status: 'unsupported', unsupportedReason: '开发构建不检查或安装正式版更新，请重新编译运行。' };
  const controller = { state, open: true, available: true, show() {}, close() {}, error: '', blockedReason: '' };
  let currentProps;
  function Host(props) {
    currentProps = props;
    return createElement('div', null,
      createElement(Header, { sidebarOpen: true, isHome: true, backend: {status:'connected',ready:true,version:'26.11.101',error:''}, desktopUpdate:state, latestVersion:'26.99.999' }),
      createElement(VersionInfo, { ...props, desktopUpdate:controller }),
      createElement(DesktopUpdateDialog, { controller }));
  }
  const view = await mount(undefined, Host);
  try {
    const header = view.container.querySelector('.app-version');
    assert.equal(header.textContent, 'v26.11.101');
    assert.equal(header.classList.contains('has-update'), false);
    assert.match(header.title, /开发构建/);
    const dialog = view.container.querySelector('[role="dialog"]');
    assert.match(dialog.textContent, /开发构建不检查或安装正式版更新/);
    assert.equal(buttonIn(dialog, '检查更新'), undefined);
    assert.equal(buttonIn(dialog, '重启并安装'), undefined);
    assert.equal(dialog.querySelector('select[aria-label="桌面端更新源"]'), null);
    assert.equal(notes, 1);
    assert.match(dialog.textContent, /开发环境也能查看日志/);
    const desktop = view.container.querySelector('article[aria-label="桌面客户端"]');
    assert.equal(desktop.querySelector('[role="status"]').textContent, '开发版本');
    assert.ok(buttonIn(desktop, '版本详情'));
    // A stale downloaded status still cannot offer installation in a dev window.
    await act(async () => { state.status = 'downloaded'; view.root.render(createElement(Host, currentProps)); });
    assert.equal(header.textContent, 'v26.11.101');
    assert.equal(buttonIn(view.container.querySelector('[role="dialog"]'), '重启并安装'), undefined);
  } finally { await view.close(); delete dom.window.electronAPI; }
});

test('the update button asks the Java service to update without creating an agent session', async () => {
  const view = await mount();
  try {
    await click(buttonIn(view.container, '更新核心服务'));
    assert.equal(view.container.querySelector('[role="dialog"]').getAttribute('aria-label'), '核心服务更新');
    assert.ok(view.container.querySelector('[aria-label="版本对比"]').textContent.includes('v26.9.91'));
    assert.ok(view.container.querySelector('[aria-label="版本对比"]').textContent.includes('v26.10.1'));
    assert.ok(!globalThis.__calls.some(call => call.path === '/version/update' && call.method === 'POST'));
    await click(buttonIn(view.container, '开始更新'));
    const request = globalThis.__calls.find(call => call.path === '/version/update' && call.method === 'POST');
    assert.deepEqual(request, { path: '/version/update', method: 'POST', body: { source: 'normal' } });
    assert.ok(buttonIn(view.container, '查看更新进度'));
    assert.equal(view.container.querySelector('[role="dialog"]').getAttribute('aria-label'), '核心服务更新日志');
    assert.ok(view.container.textContent.includes('/tmp/loopra-update.log'));
    assert.ok(view.container.textContent.includes('更新日志'));
    assert.ok(view.container.textContent.includes('正在下载并安装新版本'));
    assert.equal(view.container.querySelector('[role="dialog"] [role="status"]').dataset.state, 'running');
    assert.equal(view.container.querySelector('.version-update-line-count').textContent, '1 行');
    assert.deepEqual(globalThis.__notify, ['核心服务更新中']);

    await click(buttonIn(view.container, '复制日志'));
    assert.equal(globalThis.__copied, '[Loopra] 正在下载并安装新版本');
    await click(view.container.querySelector('[aria-label="复制日志路径"]'));
    assert.equal(globalThis.__copied, '/tmp/loopra-update.log');

    await click(buttonIn(view.container, '停止更新'));
    assert.ok(globalThis.__calls.some(call => call.path === '/version/update/stop' && call.method === 'POST'));
    assert.ok(!buttonIn(view.container, '停止更新'));
    assert.ok(view.container.textContent.includes('已停止'));
    assert.ok(view.container.textContent.includes('[Loopra] 更新已停止'));
    assert.equal(view.container.querySelector('[role="dialog"] [role="status"]').dataset.state, 'stopped');
  } finally { await view.close(); }
});

test('opening update progress closes settings without unmounting the update task', async () => {
  function SettingsHost({ api, notify }) {
    const [settingsOpen, setSettingsOpen] = useState(true);
    const controller = useCoreServiceUpdate(api, notify, () => setSettingsOpen(false), settingsOpen);
    return createElement('div', null,
      createElement('button', { onClick: () => setSettingsOpen(true) }, '打开设置'),
      settingsOpen && createElement('section', { 'aria-label': '设置' }, createElement(VersionInfoPanel, { api, notify, coreUpdate: controller })),
      createElement(CoreServiceUpdateDialog, { controller, notify }));
  }
  const view = await mount(undefined, SettingsHost);
  try {
    assert.ok(view.container.querySelector('[aria-label="设置"]'));
    await click(buttonIn(view.container, '更新核心服务'));
    assert.equal(view.container.querySelector('[aria-label="设置"]'), null);
    assert.ok(view.container.querySelector('[aria-label="核心服务更新"]'));
    assert.ok(!globalThis.__calls.some(call => call.path === '/version/update' && call.method === 'POST'));
    await click(buttonIn(view.container, '开始更新'));
    assert.ok(view.container.querySelector('[aria-label="核心服务更新日志"]'));
    assert.equal(view.container.querySelector('[role="status"]').dataset.state, 'running');

    await click(buttonIn(view.container, '关闭'));
    assert.equal(view.container.querySelector('[role="dialog"]'), null);
    assert.equal(view.container.querySelector('[aria-label="设置"]'), null);

    await click(buttonIn(view.container, '打开设置'));
    await click(buttonIn(view.container, '查看更新进度'));
    assert.equal(view.container.querySelector('[aria-label="设置"]'), null);
    assert.ok(view.container.textContent.includes('正在下载并安装新版本'));
    assert.equal(globalThis.__calls.filter(call => call.path === '/version/update' && call.method === 'POST').length, 1);
    await click(buttonIn(view.container, '停止更新'));
    assert.equal(view.container.querySelector('[role="status"]').dataset.state, 'stopped');
  } finally { await view.close(); }
});

test('closing the version preview never starts an update', async () => {
  const view = await mount();
  try {
    await click(buttonIn(view.container, '更新核心服务'));
    await click(buttonIn(view.container.querySelector('[role="dialog"]'), '关闭'));
    assert.equal(view.container.querySelector('[role="dialog"]'), null);
    assert.ok(!globalThis.__calls.some(call => call.path === '/version/update' && call.method === 'POST'));
  } finally { await view.close(); }
});

test('the top bar opens confirmation directly and shares its source and running task with settings', async () => {
  function HeaderHost({ api, notify }) {
    const [settingsOpen, setSettingsOpen] = useState(false);
    const controller = useCoreServiceUpdate(api, notify, () => setSettingsOpen(false), settingsOpen);
    return createElement('div', null,
      createElement(Header, {
        sidebarOpen: true, isHome: true, menu: null,
        backend: { status: 'connected', ready: true, error: '', version: '26.9.91' },
        latestVersion: '26.10.1',
        onVersion: () => controller.update?.running || controller.startingUpdate
          ? controller.show() : controller.prepare('26.9.91'),
      }),
      createElement('button', { onClick: () => setSettingsOpen(true) }, '打开设置'),
      settingsOpen && createElement('section', { 'aria-label': '设置' }, createElement(VersionInfoPanel, { api, notify, coreUpdate: controller })),
      createElement(CoreServiceUpdateDialog, { controller, notify }));
  }
  const view = await mount(undefined, HeaderHost);
  try {
    assert.equal(globalThis.__calls.length, 0);
    assert.equal(view.container.querySelector('.app-version').textContent, '发现新版');
    assert.equal(view.container.querySelector('.app-version-number'), null);
    assert.match(view.container.querySelector('.app-version').title, /v26\.9\.91.*v26\.10\.1/);
    await click(view.container.querySelector('.app-version'));
    let dialog = view.container.querySelector('[aria-label="核心服务更新"]');
    assert.ok(dialog);
    assert.equal(view.container.querySelector('[aria-label="设置"]'), null);
    assert.match(dialog.querySelector('[aria-label="版本对比"]').textContent, /v26\.9\.91.*v26\.10\.1/);
    assert.ok(!globalThis.__calls.some(call => call.method === 'POST'));

    const source = dialog.querySelector('select[aria-label="更新源"]');
    await act(async () => { source.value = 'https://gh-proxy.org/'; source.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    await click(buttonIn(dialog, '关闭'));
    assert.ok(!globalThis.__calls.some(call => call.method === 'POST'));
    await click(buttonIn(view.container, '打开设置'));
    assert.equal(view.container.querySelector('select[aria-label="更新源"]').value, 'https://gh-proxy.org/');

    await click(view.container.querySelector('.app-version'));
    assert.equal(view.container.querySelector('[aria-label="设置"]'), null);
    dialog = view.container.querySelector('[aria-label="核心服务更新"]');
    assert.equal(dialog.querySelector('select[aria-label="更新源"]').value, 'https://gh-proxy.org/');
    await click(buttonIn(dialog, '开始更新'));
    await click(buttonIn(view.container.querySelector('[role="dialog"]'), '关闭'));
    await click(view.container.querySelector('.app-version'));
    assert.ok(view.container.querySelector('[aria-label="核心服务更新日志"]'));
    assert.match(view.container.textContent, /正在下载并安装新版本/);
    assert.deepEqual(globalThis.__calls.filter(call => call.method === 'POST'), [
      { path: '/version/update', method: 'POST', body: { source: 'https://gh-proxy.org/' } },
    ]);
  } finally { await view.close(); }
});

test('version check failure can be retried before starting the update', async () => {
  const scenario = { checkError: '无法连接版本服务' };
  const view = await mount(undefined, VersionInfo, scenario);
  try {
    await click(buttonIn(view.container, '更新核心服务'));
    const dialog = view.container.querySelector('[role="dialog"]');
    assert.ok(dialog.querySelector('[role="alert"]').textContent.includes('无法连接版本服务'));
    assert.equal(buttonIn(dialog, '开始更新').disabled, true);
    assert.ok(!globalThis.__calls.some(call => call.path === '/version/update' && call.method === 'POST'));
    scenario.checkError = '';
    await click(buttonIn(dialog, '重新检查'));
    assert.equal(dialog.querySelector('[role="alert"]'), null);
    assert.equal(buttonIn(dialog, '开始更新').disabled, false);
    assert.ok(dialog.textContent.includes('v26.10.1'));
  } finally { await view.close(); }
});

test('manual confirmation uses the selected mirror and permits reinstalling the latest version', async () => {
  const view = await mount(undefined, VersionInfo, {
    versionCheck: { currentVersion: '26.10.1', latestVersion: '26.10.1', hasNewVersion: false },
  });
  try {
    const select = view.container.querySelector('select[aria-label="更新源"]');
    await act(async () => { select.value = 'https://gh-proxy.org/'; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    await click(buttonIn(view.container, '更新核心服务'));
    assert.ok(view.container.textContent.includes('当前已是最新版本'));
    assert.equal(view.container.querySelector('.version-update-source select').value, 'https://gh-proxy.org/');
    assert.ok(!globalThis.__calls.some(call => call.path === '/version/update' && call.method === 'POST'));
    await click(buttonIn(view.container, '开始更新'));
    assert.deepEqual(globalThis.__calls.find(call => call.path === '/version/update' && call.method === 'POST').body, { source: 'https://gh-proxy.org/' });
  } finally { await view.close(); }
});

test('switching the source in the confirmation dialog persists it without starting an update', async () => {
  const view = await mount();
  try {
    await click(buttonIn(view.container, '更新核心服务'));
    const sourceSelect = view.container.querySelector('[role="dialog"] select[aria-label="更新源"]');
    assert.equal(sourceSelect.value, 'normal');
    await act(async () => {
      sourceSelect.value = 'https://ghfast.top/';
      sourceSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(dom.window.localStorage.getItem('loopra.updateSource'), 'https://ghfast.top/');
    assert.ok(!globalThis.__calls.some(call => call.path === '/version/update' && call.method === 'POST'));
    await click(buttonIn(view.container.querySelector('[role="dialog"]'), '关闭'));
    assert.equal(view.container.querySelector('select[aria-label="更新源"]').value, 'https://ghfast.top/');
    await click(buttonIn(view.container, '更新核心服务'));
    assert.equal(view.container.querySelector('[role="dialog"] select[aria-label="更新源"]').value, 'https://ghfast.top/');
    await click(buttonIn(view.container, '开始更新'));
    assert.deepEqual(globalThis.__calls.find(call => call.path === '/version/update' && call.method === 'POST').body, { source: 'https://ghfast.top/' });
  } finally { await view.close(); }
});

test('switching from a mirror to direct download clears the saved mirror', async () => {
  const view = await mount();
  try {
    await click(buttonIn(view.container, '更新核心服务'));
    const select = view.container.querySelector('[role="dialog"] select[aria-label="更新源"]');
    for (const source of ['https://gh-proxy.org/', 'normal']) {
      await act(async () => { select.value = source; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    }
    assert.equal(dom.window.localStorage.getItem('loopra.updateSource'), null);
    assert.ok(!globalThis.__calls.some(call => call.path === '/version/update' && call.method === 'POST'));
    await click(buttonIn(view.container, '开始更新'));
    assert.deepEqual(globalThis.__calls.find(call => call.path === '/version/update' && call.method === 'POST').body, { source: 'normal' });
  } finally { await view.close(); }
});
