import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { reactI18nextStubUrl } from './i18n-test-utils.mjs';
import { nextUIControlStubs } from './helpers/nextui-controls.mjs';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, DOMParser: dom.window.DOMParser, IS_REACT_ACT_ENVIRONMENT: true };
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
after(() => { dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
const { act, createElement, useState } = await import('react');
const { createRoot } = await import('react-dom/client');
const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const nextUI = dataUrl(`import { createElement } from '${import.meta.resolve('react')}';${nextUIControlStubs}`);
async function compile(path, aliases = {}) {
  let { outputText } = ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } });
  for (const [specifier, url] of Object.entries({ react: import.meta.resolve('react'), 'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), 'lucide-react': import.meta.resolve('lucide-react'), 'react-i18next': reactI18nextStubUrl, '@nextui-org/react': nextUI, ...aliases })) outputText = outputText.replaceAll(`'${specifier}'`, JSON.stringify(url)).replaceAll(`"${specifier}"`, JSON.stringify(url));
  return dataUrl(outputText);
}
const modelUrl = await compile('../src/workspace-tabs.ts');
const model = await import(modelUrl);
const { emptyWorkspaceTabs, openWorkspaceFile, closeWorkspaceFile, updateWorkspaceFilePath, ensureSubAgentTab, openSubAgentTab, closeSubAgentTab, subAgentTabKey, tabsForSession } = model;
const { codeViewerStub } = await import('./helpers/highlight.mjs');
const events = await compile('../src/workspace-events.ts');
const controls = dataUrl(`export const errorText = cause => cause.message; export const query = values => new URLSearchParams(values).toString();`);
const subAgentView = dataUrl(`
const { createElement } = await import(${JSON.stringify(import.meta.resolve('react'))});
export default ({ subSessionId, label }) => createElement('div', { className: 'subagent-view-stub' }, label + ':' + subSessionId);
`);
const mediaUrl = await compile('../src/markdown-media.ts');
const filePreviewModel = await compile('../src/file-preview.ts', { './markdown-media': mediaUrl });
const documentPathModel = await compile('../src/document-path.ts');
const htmlPreviewModel = await compile('../src/html-preview.ts', { './document-path': documentPathModel });
const xgPlayerStub = dataUrl(`const { createElement } = await import(${JSON.stringify(import.meta.resolve('react'))});
export const downloadMedia = () => {};
export default ({ src, kind }) => createElement('div', { className: 'xg-player-stub', 'data-src': src, 'data-kind': kind });`);
const markdownStub = dataUrl(`const { createElement } = await import(${JSON.stringify(import.meta.resolve('react'))});
export default ({ text }) => createElement('div', { className: 'markdown-preview-stub' }, text);`);
const contextProviderStub = dataUrl(`export const ImageSourceProvider = ({ children }) => children;`);
const imagePreviewStub = dataUrl(`export const ImagePreviewProvider = ({ children }) => children;`);
const mediaProviderStub = dataUrl(`export const MediaSourceProvider = ({ children }) => children;`);
const filePreviewStub = dataUrl(`const { createElement } = await import(${JSON.stringify(import.meta.resolve('react'))});
export default ({ src, kind }) => createElement('div', { className: 'file-preview-stub', 'data-src': src, 'data-kind': kind });`);
const { default: WorkspaceTabs } = await import(await compile('../src/components/WorkspaceTabs.tsx', { './RemoteControls': controls, './CodeViewer': codeViewerStub, './SubAgentView': subAgentView, './XgMediaPlayer': xgPlayerStub, './Markdown': markdownStub, './ChatImage': contextProviderStub, './ImagePreview': imagePreviewStub, './MediaPreview': mediaProviderStub, './FilePreview': filePreviewStub, '../file-preview': filePreviewModel, '../document-path': documentPathModel, '../html-preview': htmlPreviewModel, '../markdown-media': mediaUrl, '../workspace-tabs': modelUrl, '../workspace-events': events }));
const click = async element => act(async () => element.click());
const tab = name => [...document.querySelectorAll('.workspace-tabs [role="tab"]')].find(element => element.textContent === name);

test('absolute workspace links select the same file tab as the file tree', () => {
  let state = openWorkspaceFile(emptyWorkspaceTabs, { path: 'web/src/styles.css', mode: 'content' });
  for (const path of ['C:/repo/web/src/styles.css', '/C:/repo/web/src/styles.css', 'c:\\REPO\\web\\src\\styles.css']) {
    state = openWorkspaceFile(state, { path, mode: 'content' }, 'C:\\repo\\');
    assert.equal(state.files.length, 1);
    assert.equal(state.active, 'web/src/styles.css');
  }
  const unix = openWorkspaceFile(emptyWorkspaceTabs, { path: '/home/user/repo/src/app.ts', mode: 'content' }, '/home/user/repo');
  assert.equal(unix.active, 'src/app.ts');
  const outside = openWorkspaceFile(emptyWorkspaceTabs, { path: 'C:/repo-other/src/app.ts', mode: 'content' }, 'C:/repo');
  assert.equal(outside.active, 'C:/repo-other/src/app.ts');
});

async function mount({ failRead = false, gitRead, fileRead, officeSessionName, workspaceHash = 'project', openExternal, notify = () => {} } = {}) {
  const calls = [];
  let update;
  let switchWorkspace;
  const api = { async request(path, method, body, signal) {
    calls.push(path);
    if (path.startsWith('/files/open?')) return openExternal?.(path, method, signal);
    if (failRead) { failRead = false; throw new Error('读取失败'); }
    if (path.includes('/diff-content')) return gitRead ? gitRead(path) : { diff: '@@ -1 +1 @@\n-old live\n+new live' };
    if (fileRead) return fileRead(path);
    return { exists: true, content: `content ${new URLSearchParams(path.split('?')[1]).get('path')}\nsecond line` };
  }, assetUrl: path => `/api${path}` };
  function Wrapper() {
    const [state, setState] = useState(emptyWorkspaceTabs); update = setState;
    const [hash, setHash] = useState(workspaceHash); switchWorkspace = setHash;
    return createElement(WorkspaceTabs, { api, workspaceHash: hash, officeSessionName, state, notify,
      onSelect: active => setState(current => ({ ...current, active })),
      onClose: path => setState(current => closeWorkspaceFile(current, path)),
      onCloseSubAgent: id => setState(current => closeSubAgentTab(current, id)),
      onOpen: file => setState(current => openWorkspaceFile(current, file)),
    }, createElement('textarea', { 'aria-label': '消息草稿', defaultValue: 'draft' }));
  }
  const container = document.createElement('div'); document.body.append(container); const root = createRoot(container);
  await act(async () => root.render(createElement(Wrapper)));
  return { calls,
    async open(file) { await act(async () => update(current => openWorkspaceFile(current, file))); },
    async openAgent(tab, select = false) { await act(async () => update(current => select ? openSubAgentTab(current, tab) : ensureSubAgentTab(current, tab))); },
    async workspace(hash) { await act(async () => switchWorkspace(hash)); },
    async close() { await act(async () => root.unmount()); container.remove(); } };
}

test('only the conversation has no tab bar; opening and closing the last file restores that layout', async () => {
  const view = await mount();
  try {
    assert.equal(document.querySelector('.workspace-tabs'), null);
    const draft = document.querySelector('textarea'); draft.value = 'unsent draft';
    await view.open({ path: 'README.txt', mode: 'content' });
    assert.equal(tab('会话').getAttribute('aria-selected'), 'false');
    assert.equal(document.querySelector('.workspace-chat-view').hidden, true);
    assert.match(document.querySelector('.workspace-code-editor').textContent, /content README.txt/);
    await click(document.querySelector('[aria-label="关闭 README.txt"]'));
    assert.equal(document.querySelector('.workspace-tabs'), null);
    assert.equal(document.querySelector('.workspace-chat-view').hidden, false);
    assert.equal(document.querySelector('textarea'), draft);
    assert.equal(draft.value, 'unsent draft');
  } finally { await view.close(); }
});

test('markdown files open the rendered preview by default and can switch to source', async () => {
  const view = await mount();
  try {
    await view.open({ path: 'docs/guide.md', mode: 'content' });
    assert.equal(document.querySelector('.workspace-code-editor'), null);
    assert.match(document.querySelector('.markdown-preview-stub').textContent, /content docs\/guide.md/);
    assert.equal(document.querySelector('[aria-pressed="true"]').textContent, '预览');
    await click([...document.querySelectorAll('.workspace-view-modes button')].find(button => button.textContent === '源码'));
    assert.match(document.querySelector('.workspace-code-editor').textContent, /content docs\/guide.md/);
    assert.equal(document.querySelector('.markdown-preview-stub'), null);
    await click([...document.querySelectorAll('.workspace-view-modes button')].find(button => button.textContent === '预览'));
    assert.equal(document.querySelector('.workspace-code-editor'), null);
    assert.ok(document.querySelector('.markdown-preview-stub'));
  } finally { await view.close(); }
});

test('HTML files open in a sandboxed preview by default and can switch to source', async () => {
  const view = await mount({ fileRead: () => ({ exists: true, content: '<!doctype html><html><body><h1>HTML_PREVIEW_MARKER</h1><script>alert(1)</script></body></html>' }) });
  try {
    await view.open({ path: 'docs/page.html', mode: 'content' });
    assert.equal(document.querySelector('.workspace-code-editor'), null);
    const frame = document.querySelector('iframe.workspace-html-preview');
    assert.ok(frame);
    assert.match(frame.getAttribute('srcdoc'), /HTML_PREVIEW_MARKER/);
    assert.equal(frame.getAttribute('sandbox'), '');
    assert.equal(document.querySelector('[aria-pressed="true"]').textContent, '预览');
    await click([...document.querySelectorAll('.workspace-view-modes button')].find(button => button.textContent === '源码'));
    assert.equal(document.querySelector('iframe.workspace-html-preview'), null);
    assert.match(document.querySelector('.workspace-code-editor').textContent, /HTML_PREVIEW_MARKER/);
    await click([...document.querySelectorAll('.workspace-view-modes button')].find(button => button.textContent === '预览'));
    assert.ok(document.querySelector('iframe.workspace-html-preview'));
  } finally { await view.close(); }
});

test('HTML preview inlines relative stylesheets and authenticates relative media', async () => {
  const view = await mount({ fileRead: path => {
    const name = new URLSearchParams(path.split('?')[1]).get('path');
    if (name === 'docs/style.css') return { exists: true, content: '.hero { background: url("../photos/red.png"); }' };
    return { exists: true, content: '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><img src="../photos/red.png" alt="relative"></body></html>' };
  } });
  try {
    await view.open({ path: 'docs/page.html', mode: 'content' });
    const frame = document.querySelector('iframe.workspace-html-preview');
    assert.ok(frame);
    const html = frame.getAttribute('srcdoc');
    assert.match(html, /<style>/);
    assert.match(html, /path=photos%2Fred\.png/);
    assert.match(html, /<img src="\/api\/files\/raw\?workspaceHash=project&amp;path=photos%2Fred\.png"/);
  } finally { await view.close(); }
});

test('an office file opens a session-scoped preview and downloads the original', async () => {
  const view = await mount({ officeSessionName: 'office-one' });
  try {
    await view.open({ path: 'report.txt', mode: 'content' });
    const endpoint = '/sessions/office-one/office-file?workspaceHash=project&path=report.txt';
    assert.deepEqual(view.calls, [endpoint]);
    assert.match(document.querySelector('.workspace-code-editor').textContent, /content report.txt/);
    assert.equal(document.querySelector('a[download]').getAttribute('href'), '/api' + endpoint + '&download=1');
  } finally { await view.close(); }
});

test('office documents use the session raw preview without reading them as text', async () => {
  const view = await mount({ officeSessionName: 'office-one' });
  try {
    await view.open({ path: 'report.docx', mode: 'content' });
    assert.deepEqual(view.calls, []);
    const preview = document.querySelector('.file-preview-stub');
    assert.equal(preview.getAttribute('data-kind'), 'docx');
    assert.equal(preview.getAttribute('data-src'), '/api/sessions/office-one/office-file?workspaceHash=project&path=report.docx&raw=1');
    assert.equal(document.querySelector('a[download]').getAttribute('href'), '/api/sessions/office-one/office-file?workspaceHash=project&path=report.docx&download=1');
    await click(document.querySelector('.workspace-open-external'));
    assert.deepEqual(view.calls, ['/files/open?workspaceHash=project&sessionName=office-one&path=report.docx']);
  } finally { await view.close(); }
});

test('opening the original in a worktree is explicit, handles failure and allows retry', async () => {
  const notices = [], requests = [];
  const view = await mount({ notify: message => notices.push(message), openExternal: (path, method) =>
    new Promise((resolve, reject) => requests.push({ path, method, resolve, reject })) });
  try {
    await view.open({ path: 'docs/Q1 & Q2.pdf', mode: 'content', environment: 'branch 1' });
    const button = document.querySelector('.workspace-open-external');
    assert.equal(button.textContent, '外部打开');
    assert.equal(requests.length, 0);
    await click(button);
    assert.ok(button.disabled);
    await click(button);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].path, '/files/open?workspaceHash=project&sessionName=branch+1&path=docs%2FQ1+%26+Q2.pdf');
    await act(async () => requests[0].reject(new Error('无法打开文件')));
    assert.deepEqual(notices, ['无法打开文件']);
    assert.ok(!button.disabled);
    await click(button);
    await act(async () => requests[1].resolve(true));
    assert.ok(!button.disabled);
    assert.ok(document.querySelector('.file-preview-stub'));
  } finally { await view.close(); }
});

test('external opening excludes outside paths, executable files and missing text files', async () => {
  const view = await mount({ fileRead: () => ({ exists: false }) });
  try {
    for (const path of ['../outside.pdf', 'D:/outside.png', '/tmp/outside.xlsx', 'run.cmd', 'gone.md']) {
      await view.open({ path, mode: 'content' });
      assert.equal(document.querySelector('.workspace-open-external'), null);
    }
  } finally { await view.close(); }
});

test('project images and videos stream through the raw preview endpoint', async () => {
  const view = await mount();
  try {
    await view.open({ path: 'media/demo.mp4', mode: 'content' });
    let preview = document.querySelector('.file-preview-stub');
    assert.equal(preview.getAttribute('data-kind'), 'video');
    let url = new URL(preview.getAttribute('data-src'), 'http://loopra.test');
    assert.equal(url.pathname, '/api/files/raw');
    assert.equal(url.searchParams.get('path'), 'media/demo.mp4');
    assert.deepEqual(view.calls, []);
    await view.open({ path: 'photos/cover.png', mode: 'content' });
    preview = [...document.querySelectorAll('.file-preview-stub')].at(-1);
    assert.equal(preview.getAttribute('data-kind'), 'image');
    url = new URL(preview.getAttribute('data-src'), 'http://loopra.test');
    assert.equal(url.searchParams.get('path'), 'photos/cover.png');
    assert.deepEqual(view.calls, []);
  } finally { await view.close(); }
});

test('reopening a file selects its existing tab and preserves mounted file and conversation views', async () => {
  const view = await mount();
  try {
    await view.open({ path: 'src/a.ts', mode: 'content' });
    const firstView = document.querySelector('.workspace-file-view'), body = firstView.querySelector('.workspace-file-body'); body.scrollTop = 75;
    await view.open({ path: 'src/b.ts', mode: 'content' });
    await view.open({ path: 'src\\a.ts', mode: 'content' });
    assert.equal(document.querySelectorAll('.workspace-file-tab').length, 2);
    assert.equal(document.querySelector('.workspace-file-view'), firstView);
    assert.equal(body.scrollTop, 75);
    await click(tab('会话'));
    assert.equal(document.querySelector('.workspace-chat-view').hidden, false);
    assert.equal(document.querySelectorAll('.workspace-file-tab').length, 2);
  } finally { await view.close(); }
});

test('switching workspace keeps the conversation mounted and reloads the file view', async () => {
  const view = await mount();
  try {
    const draft = document.querySelector('textarea');
    await view.open({ path: 'src/a.ts', mode: 'content' });
    const fileView = document.querySelector('.workspace-file-view');
    assert.match(fileView.querySelector('.workspace-file-body').textContent, /content src\/a\.ts/);
    view.calls.length = 0;
    await view.workspace('other-project');
    // The pane is not torn down, so the draft keeps its node and value.
    assert.equal(document.querySelector('textarea'), draft);
    // The same path in another workspace is another file, so it is read again.
    assert.notEqual(document.querySelector('.workspace-file-view'), fileView);
    assert.match(document.querySelector('.workspace-file-body').textContent, /content src\/a\.ts/);
    assert.ok(view.calls.some(path => path.includes('workspaceHash=other-project')), 'the new workspace is the one that is read');
    assert.ok(!view.calls.some(path => path.includes('workspaceHash=project')), 'the previous workspace is not read again');
  } finally { await view.close(); }
});

test('file, Git and historical change links share the original file with inline Git changes', async () => {
  const view = await mount();
  try {
    await view.open({ path: 'a.txt', mode: 'diff', diff: '@@ -1 +1 @@\n-old saved\n+new saved' });
    const editor = document.querySelector('.workspace-code-editor');
    assert.match(editor.textContent, /content a.txt/);
    assert.match(editor.getAttribute('data-git-diff'), /old live/);
    assert.equal(document.querySelector('.unified-diff'), null);
    assert.equal(document.querySelector('.workspace-view-modes'), null);
    assert.deepEqual([...document.querySelectorAll('.workspace-file-toolbar button')].map(button => button.textContent), ['外部打开']);
    await click(document.querySelector('.workspace-open-external'));
    assert.equal(view.calls.at(-1), '/files/open?workspaceHash=project&path=a.txt');
    assert.equal(document.querySelector('.workspace-file-tab small'), null);
    await view.open({ path: 'a.txt', mode: 'content' });
    await view.open({ path: 'a.txt', mode: 'diff' });
    assert.equal(document.querySelector('.workspace-code-editor'), editor);
    assert.match(editor.getAttribute('data-git-diff'), /old live/);
    assert.equal(document.querySelectorAll('.workspace-file-tab').length, 1);
  } finally { await view.close(); }
});

const mouse = async (element, type, button) => {
  let event;
  await act(async () => {
    event = new window.MouseEvent(type, { bubbles: true, cancelable: true, button });
    element.dispatchEvent(event);
  });
  return event;
};

test('middle click closes inactive and active file tabs without selecting the inactive file', async () => {
  const view = await mount();
  try {
    await view.open({ path: 'first.ts', mode: 'content' });
    await view.open({ path: 'second.ts', mode: 'content' });
    const first = tab('first.ts');
    assert.equal((await mouse(first, 'mousedown', 1)).defaultPrevented, true);
    assert.equal(document.querySelectorAll('.workspace-file-tab').length, 2);
    assert.equal((await mouse(first.querySelector('svg'), 'auxclick', 1)).defaultPrevented, true);
    assert.equal(tab('first.ts'), undefined);
    assert.equal(tab('second.ts').getAttribute('aria-selected'), 'true');
    await mouse(tab('second.ts'), 'auxclick', 2);
    assert.ok(tab('second.ts'), 'right click does not close the tab');
    await mouse(tab('会话'), 'auxclick', 1);
    assert.equal(tab('会话').getAttribute('aria-selected'), 'false');
    await mouse(document.querySelector('.workspace-tab-close'), 'auxclick', 1);
    assert.equal(document.querySelector('.workspace-tabs'), null);
    assert.equal(document.querySelector('.workspace-chat-view').hidden, false);
  } finally { await view.close(); }
});

test('middle click closes a sub-agent tab and leaves the selected file open', async () => {
  const view = await mount();
  try {
    await view.open({ path: 'first.ts', mode: 'content' });
    await view.openAgent({ subSessionId: 'run-1', sessionName: 'chat-1', label: '测试代理' });
    await mouse(tab('测试代理'), 'auxclick', 1);
    assert.equal(document.querySelector('.workspace-subagent-tab'), null);
    assert.equal(tab('first.ts').getAttribute('aria-selected'), 'true');
  } finally { await view.close(); }
});

test('original preview receives live Git changes from the matching environment', async () => {
  const view = await mount();
  try {
    await view.open({ path: 'src/demo.java', mode: 'content', environment: 'isolated-session' });
    const request = view.calls.find(path => path.startsWith('/git/environment/diff-content?'));
    assert.ok(request);
    const params = new URLSearchParams(request.split('?')[1]);
    assert.equal(params.get('sessionName'), 'isolated-session');
    assert.equal(params.get('path'), 'src/demo.java');
    assert.match(document.querySelector('.workspace-code-editor').getAttribute('data-git-diff'), /old live/);
    assert.equal(view.calls.some(path => path.startsWith('/git/diff-content?')), false);
  } finally { await view.close(); }
});

test('a pending Git read does not delay the file and a late result cannot update another environment', async () => {
  const pending = [];
  const view = await mount({ gitRead: () => new Promise(resolve => pending.push(resolve)) });
  try {
    await view.open({ path: 'first.ts', mode: 'content' });
    assert.match(document.querySelector('.workspace-code-editor').textContent, /content first.ts/);
    await view.open({ path: 'first.ts', mode: 'diff', environment: 'other-session' });
    await act(async () => pending[1]({ diff: 'new environment diff' }));
    await act(async () => pending[0]({ diff: 'stale environment diff' }));
    assert.equal(document.querySelector('.workspace-code-editor').getAttribute('data-git-diff'), 'new environment diff');
  } finally { await view.close(); }
});

test('files remain readable when Git is unavailable', async () => {
  const view = await mount({ gitRead: async () => { throw new Error('not a git repository'); } });
  try {
    await view.open({ path: 'first.ts', mode: 'content' });
    assert.match(document.querySelector('.workspace-code-editor').textContent, /content first.ts/);
    assert.equal(document.querySelector('[role="alert"]'), null);
  } finally { await view.close(); }
});

test('file read failures can retry and the conversation draft stays mounted', async () => {
  const view = await mount({ failRead: true });
  try {
    await view.open({ path: 'a.txt', mode: 'content' });
    assert.match(document.querySelector('[role="alert"]').textContent, /读取失败/);
    await click(document.querySelector('[role="alert"] button'));
    assert.match(document.querySelector('.workspace-code-editor').textContent, /content a.txt/);
    await click(tab('会话'));
    assert.equal(document.querySelector('.workspace-chat-view').hidden, false);
    assert.equal(document.querySelector('textarea').value, 'draft');
  } finally { await view.close(); }
});

test('workspace notifications refresh the original content and inline Git changes automatically', async () => {
  let content = 'before refresh', diff = 'first diff';
  const view = await mount({ fileRead: () => ({ exists: true, content }), gitRead: () => ({ diff }) });
  try {
    await view.open({ path: 'first.ts', mode: 'content' });
    const editor = document.querySelector('.workspace-code-editor');
    content = 'after refresh'; diff = 'updated diff';
    await act(async () => window.dispatchEvent(new window.CustomEvent('loopra:workspace-changed', { detail: { workspaceHash: 'project' } })));
    assert.equal(document.querySelector('.workspace-code-editor'), editor);
    assert.equal(editor.textContent, 'after refresh');
    assert.equal(editor.getAttribute('data-git-diff'), 'updated diff');
  } finally { await view.close(); }
});

test('the tab refresh button reloads only its file and Git changes without selecting it', async () => {
  let version = 1;
  const view = await mount({
    fileRead: path => ({ exists: true, content: `${new URLSearchParams(path.split('?')[1]).get('path')} version ${version}` }),
    gitRead: () => ({ diff: `diff version ${version}` }),
  });
  try {
    await view.open({ path: 'first.ts', mode: 'content' });
    const editor = document.querySelector('.workspace-code-editor');
    await view.open({ path: 'second.ts', mode: 'content' });
    const before = view.calls.length;
    version = 2;
    await click(document.querySelector('[aria-label="刷新 first.ts"]'));
    assert.equal(tab('second.ts').getAttribute('aria-selected'), 'true');
    assert.equal(document.querySelectorAll('.workspace-file-tab').length, 2);
    assert.equal(document.querySelector('.workspace-code-editor'), editor);
    assert.equal(editor.textContent, 'first.ts version 2');
    assert.equal(editor.getAttribute('data-git-diff'), 'diff version 2');
    const requests = view.calls.slice(before);
    assert.equal(requests.length, 2);
    assert.ok(requests.every(path => new URLSearchParams(path.split('?')[1]).get('path') === 'first.ts'));
  } finally { await view.close(); }
});

test('deleted Git files remain inspectable through the inline preview on an empty original', async () => {
  const diff = '@@ -1,2 +0,0 @@\n-deleted first\n-deleted second';
  const view = await mount({ fileRead: () => ({ exists: false, content: null }), gitRead: () => ({ diff }) });
  try {
    await view.open({ path: 'removed.ts', mode: 'diff' });
    const editor = document.querySelector('.workspace-code-editor');
    assert.ok(editor);
    assert.equal(editor.textContent, '');
    assert.equal(editor.getAttribute('data-git-diff'), diff);
  } finally { await view.close(); }
});
test('sub-agent runs open in the tab bar next to the conversation without stealing focus', async () => {
  const view = await mount();
  try {
    await view.openAgent({ subSessionId: 'run-1', sessionName: 'chat-1', label: '小瓜：修复登录' });
    const label = tab('小瓜：修复登录');
    assert.ok(label, 'a live sub-agent run gets its own tab');
    assert.equal(document.querySelector('.workspace-subagent-tab').getAttribute('data-active'), 'false');
    assert.equal(document.querySelector('.workspace-chat-view').hidden, false);
    await click(label);
    assert.equal(document.querySelector('.workspace-subagent-tab').getAttribute('data-active'), 'true');
    assert.equal(document.querySelector('.workspace-chat-view').hidden, true);
    assert.match(document.querySelector('.subagent-view-stub').textContent, /小瓜：修复登录:run-1/);
    await click(document.querySelector('[aria-label="关闭 小瓜：修复登录"]'));
    assert.equal(document.querySelector('.workspace-tabs'), null);
    assert.equal(document.querySelector('.workspace-chat-view').hidden, false);
  } finally { await view.close(); }
});

test('sub-agent tabs coexist with file tabs', async () => {
  const view = await mount();
  try {
    await view.open({ path: 'src/a.ts', mode: 'content' });
    await view.openAgent({ subSessionId: 'run-1', sessionName: 'chat-1', label: '测试代理' }, true);
    assert.equal(document.querySelectorAll('.workspace-file-tab').length, 2);
    assert.equal(document.querySelector('.workspace-subagent-tab').getAttribute('data-active'), 'true');
    await view.open({ path: 'src/b.ts', mode: 'content' });
    assert.equal(document.querySelectorAll('.workspace-subagent-tab').length, 1);
  } finally { await view.close(); }
});

test('sub-agent tab helpers refresh, focus and pick a neighbour on close', () => {
  let state = emptyWorkspaceTabs;
  state = ensureSubAgentTab(state, { subSessionId: 'a', sessionName: 's', label: 'A' });
  state = ensureSubAgentTab(state, { subSessionId: 'b', sessionName: 's', label: 'B' });
  assert.equal(state.active, null, 'background runs must not steal the active view');
  assert.deepEqual(state.agents.map(agent => agent.label), ['A', 'B']);
  state = openSubAgentTab(state, { subSessionId: 'a', sessionName: 's', label: 'A2' });
  assert.equal(state.active, subAgentTabKey('a'));
  assert.equal(state.agents[0].label, 'A2');
  assert.equal(state.agents.length, 2);
  state = closeSubAgentTab(state, 'a');
  assert.equal(state.active, subAgentTabKey('b'), 'closing the active tab selects its neighbour');
  state = closeSubAgentTab(state, 'b');
  assert.deepEqual(state, emptyWorkspaceTabs);
});

test('closing tabs selects a neighbor and renaming or deleting a directory updates descendant tabs', () => {
  let state = openWorkspaceFile(emptyWorkspaceTabs, { path: 'src/a.ts', mode: 'content' });
  state = openWorkspaceFile(state, { path: 'src/b.ts', mode: 'content' });
  state = openWorkspaceFile(state, { path: 'other.ts', mode: 'content' });
  state = closeWorkspaceFile(state, 'other.ts');
  assert.equal(state.active, 'src/b.ts');
  state = updateWorkspaceFilePath(state, 'src', 'app');
  assert.deepEqual(state.files.map(file => file.path), ['app/a.ts', 'app/b.ts']);
  assert.equal(state.active, 'app/b.ts');
  state = updateWorkspaceFilePath(state, 'app');
  assert.deepEqual(state, emptyWorkspaceTabs);
});

test('tabsForSession scopes sub-agent tabs to the owning session while files stay project-wide', () => {
  const file = { path: 'src/a.ts', mode: 'content' };
  const state = { files: [file], agents: [
    { subSessionId: 'run-1', sessionName: 'chat-1', label: 'A' },
    { subSessionId: 'run-2', sessionName: 'chat-2', label: 'B' },
  ], active: 'src/a.ts' };
  const scoped = tabsForSession(state, 'chat-1');
  assert.deepEqual(scoped.agents.map(agent => agent.subSessionId), ['run-1']);
  assert.equal(scoped.files, state.files, 'file tabs are shared across sessions');
  assert.equal(tabsForSession(state, undefined).agents.length, 0, 'no session means no sub-agent tabs');

  const focused = { ...state, active: subAgentTabKey('run-2') };
  assert.equal(tabsForSession(focused, 'chat-1').active, null, 'a filtered-out active sub-agent falls back to the conversation');
  assert.equal(tabsForSession(focused, 'chat-2').active, subAgentTabKey('run-2'));
  assert.equal(tabsForSession(state, 'chat-1').active, 'src/a.ts', 'an active file tab is unchanged');

  const own = { ...state, agents: [{ subSessionId: 'run-1', sessionName: 'chat-1', label: 'A' }] };
  assert.equal(tabsForSession(own, 'chat-1'), own, 'nothing filtered out keeps the same reference');
  assert.equal(tabsForSession(emptyWorkspaceTabs, 'chat-1'), emptyWorkspaceTabs);
});
