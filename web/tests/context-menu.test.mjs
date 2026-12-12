import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const source = await readFile(new URL('../src/context-menu.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
const { installWorkspaceContextMenu } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
const { window } = new JSDOM('<main></main>');
const { document } = window;
const globals = ['Element', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement'];
for (const name of globals) globalThis[name] = window[name];
after(() => {
  window.close();
  for (const name of globals) delete globalThis[name];
});

function mount(t, markup) {
  document.body.innerHTML = markup;
  const remove = installWorkspaceContextMenu(document);
  t.after(remove);
  return remove;
}

function allowsMenu(selector, init = {}) {
  return document.querySelector(selector).dispatchEvent(new window.MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, button: 2, ...init,
  }));
}

test('workbench chrome and decorative icons suppress the browser menu, including in portals', t => {
  const remove = mount(t, `<main><button><svg></svg></button><img alt=""><input type="checkbox">
    <a href="#"><span>Local file</span></a></main><aside role="dialog"><input type="range"></aside>`);
  for (const selector of ['body', 'main', 'svg', 'img', '[type=checkbox]', 'a span', 'aside', '[type=range]']) {
    assert.equal(allowsMenu(selector), false, selector);
  }
  remove();
  assert.equal(allowsMenu('main'), true);
});

test('text fields, links, content media and editor surfaces retain their native actions', t => {
  mount(t, `<input readonly><input type="password"><input type="search"><textarea></textarea>
    <a href="https://example.org"><span>Docs</span></a><img alt="Preview"><button><img alt="" data-native-context-menu></button>
    <video></video><audio></audio><div class="monaco-editor"><code></code></div><div class="xterm"><canvas></canvas></div>`);
  for (const selector of ['[readonly]', '[type=password]', '[type=search]', 'textarea', 'a span', 'img', 'button img', 'video', 'audio', 'code', 'canvas']) {
    assert.equal(allowsMenu(selector), true, selector);
  }
});

test('a text selection only enables the menu over its lines or via the keyboard', t => {
  mount(t, '<p>Selected text and more</p><button>Elsewhere</button>');
  const selection = document.getSelection();
  const range = document.createRange();
  const text = document.querySelector('p').firstChild;
  range.setStart(text, 0);
  range.setEnd(text, 13);
  // jsdom does not lay out text. Model a selection wrapping onto a shorter line.
  range.getClientRects = () => [
    { left: 0, top: 0, right: 80, bottom: 16 },
    { left: 0, top: 16, right: 30, bottom: 32 },
  ];
  selection.addRange(range);
  assert.equal(allowsMenu('p', { clientX: 15, clientY: 24 }), true);
  assert.equal(allowsMenu('p', { clientX: 50, clientY: 24 }), false);
  assert.equal(allowsMenu('button', { clientX: 15, clientY: 24 }), false);
  assert.equal(allowsMenu('p', { button: 0 }), true);
  selection.removeAllRanges();
  assert.equal(allowsMenu('p', { clientX: 15, clientY: 24 }), false);
});

test('custom menus get the event before the document fallback', t => {
  mount(t, '<button>Session</button>');
  const calls = [];
  document.querySelector('button').addEventListener('contextmenu', event => {
    calls.push(event.defaultPrevented);
    event.preventDefault();
  });
  assert.equal(allowsMenu('button'), false);
  assert.deepEqual(calls, [false]);
});
