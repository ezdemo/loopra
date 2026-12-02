import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const dom = new JSDOM('<!doctype html><div id="composer"><textarea></textarea></div><aside></aside>');
const previous = new Map(['window', 'document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: dom.window });
Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: dom.window.document });
after(() => {
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});
const source = await readFile(new URL('../src/desktop-attachments.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
const { desktopAttachmentRuntime, readDesktopClipboardImage, subscribeDesktopAttachments } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

function runtimeWith(call) {
  let listener;
  return {
    platform: 'linux', call,
    channel() {
      let close;
      const closed = new Promise(resolve => { close = resolve; });
      const items = [];
      return { items, close, async *[Symbol.asyncIterator]() { await closed; yield* items; } };
    },
    on(name, callback) {
      assert.equal(name, 'loopra:attachment-drop');
      listener = callback;
      return () => { listener = undefined; };
    },
    emit(event) { listener?.(event); },
  };
}

test('detects the actual window.mygo runtime only on Linux', () => {
  const runtime = runtimeWith(async () => null);
  window.mygo = runtime;
  assert.equal(desktopAttachmentRuntime(), runtime);
  window.mygo = { ...runtime, platform: 'darwin' };
  assert.equal(desktopAttachmentRuntime(), null);
  window.mygo = { ...runtime, platform: 'windows' };
  assert.equal(desktopAttachmentRuntime(), null);
  delete window.mygo;
  assert.equal(desktopAttachmentRuntime(), null);
});

test('clipboard IPC decodes Go base64 into a binary File, including an empty clipboard', async () => {
  const bytes = Buffer.from([137, 80, 78, 71, 0, 255]);
  const runtime = runtimeWith(async method => {
    assert.equal(method, 'DesktopAttachments.ReadClipboardImage');
    return { name: 'clipboard.png', type: 'image/png', data: bytes.toString('base64') };
  });
  const file = await readDesktopClipboardImage(runtime);
  assert.equal(file.name, 'clipboard.png');
  assert.equal(file.type, 'image/png');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
  assert.equal(await readDesktopClipboardImage(runtimeWith(async () => null)), null);
  await assert.rejects(readDesktopClipboardImage(runtimeWith(async () => { throw new Error('unavailable'); })), /unavailable/);
});

test('native drops target the composer, preserve partial failures and clear hover on leave', async () => {
  const root = document.getElementById('composer');
  const calls = [], files = [], hovering = [], errors = [];
  document.elementFromPoint = x => x < 100 ? root.firstChild : document.querySelector('aside');
  const runtime = runtimeWith(async (method, id, stream) => {
    calls.push({ method, id });
    stream.items.push({ file: { name: '中文.txt', type: 'text/plain', data: Buffer.from('hello 中文').toString('base64') } }, { error: 'missing.txt：无法读取文件' });
    stream.close();
  });
  const off = subscribeDesktopAttachments(root, file => files.push(file), value => hovering.push(value), message => errors.push(message), runtime);
  runtime.emit({ kind: 'over', x: 1, y: 2 });
  assert.equal(hovering.at(-1), true);
  runtime.emit({ kind: 'leave' });
  assert.equal(hovering.at(-1), false);
  runtime.emit({ kind: 'drop', id: 'outside', x: 200, y: 2 });
  assert.equal(calls.length, 0);
  runtime.emit({ kind: 'drop', id: 'once', x: 1, y: 2 });
  await new Promise(done => setImmediate(done));
  assert.deepEqual(calls, [{ method: 'DesktopAttachments.ReadDroppedFiles', id: 'once' }]);
  assert.equal(hovering.at(-1), false);
  assert.equal(files[0].name, '中文.txt');
  assert.equal(await files[0].text(), 'hello 中文');
  assert.deepEqual(errors, ['missing.txt：无法读取文件']);
  off();
  runtime.emit({ kind: 'drop', id: 'after-close', x: 1, y: 2 });
  assert.equal(calls.length, 1);
});

test('closing a subscription ignores pending file reads and reports bridge failures', async () => {
  const root = document.getElementById('composer');
  document.elementFromPoint = () => root;
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const files = [], errors = [];
  const runtime = runtimeWith(async (_, _id, stream) => {
    await pending;
    stream.items.push({ error: 'stale' });
    stream.close();
  });
  const off = subscribeDesktopAttachments(root, file => files.push(file), () => {}, message => errors.push(message), runtime);
  runtime.emit({ kind: 'drop', id: 'old', x: 1, y: 2 });
  off();
  resolve();
  await pending;
  assert.deepEqual(errors, []);
  assert.deepEqual(files, []);
  const failed = runtimeWith(async () => { throw new Error('expired'); });
  const stop = subscribeDesktopAttachments(root, () => {}, () => {}, message => errors.push(message), failed);
  failed.emit({ kind: 'drop', id: 'expired', x: 1, y: 2 });
  await new Promise(done => setImmediate(done));
  assert.match(errors[0], /expired/);
  stop();
});
