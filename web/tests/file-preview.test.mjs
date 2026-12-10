import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const globals = { window: dom.window, document: dom.window.document, Node: dom.window.Node, Element: dom.window.Element };
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(() => { dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });

const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
async function compile(path, aliases = {}) {
  let { outputText } = ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } });
  for (const [specifier, url] of Object.entries({ react: import.meta.resolve('react'), 'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), ...aliases })) outputText = outputText.replaceAll(`'${specifier}'`, JSON.stringify(url)).replaceAll(`"${specifier}"`, JSON.stringify(url));
  return dataUrl(outputText);
}
const mediaUrl = await compile('../src/markdown-media.ts');
const kinds = await import(await compile('../src/file-preview.ts', { './markdown-media': mediaUrl }));
const xgStub = dataUrl(`export default function XgMediaPlayer() { return null; }`);
const preview = await import(await compile('../src/components/FilePreview.tsx', { './XgMediaPlayer': xgStub, '../file-preview': await compile('../src/file-preview.ts', { './markdown-media': mediaUrl }) }));

test('filePreviewKind recognizes media, images and office documents', () => {
  assert.equal(kinds.filePreviewKind('photos/cover.PNG'), 'image');
  assert.equal(kinds.filePreviewKind('icons/logo.svg'), 'image');
  assert.equal(kinds.filePreviewKind('media/demo.mp4'), 'video');
  assert.equal(kinds.filePreviewKind('media/note.mp3'), 'audio');
  assert.equal(kinds.filePreviewKind('材料/稿件.docx'), 'docx');
  assert.equal(kinds.filePreviewKind('预算.xlsx'), 'xlsx');
  assert.equal(kinds.filePreviewKind('汇报.pptx'), 'pptx');
  assert.equal(kinds.filePreviewKind('说明书.pdf'), 'pdf');
  assert.equal(kinds.filePreviewKind('script.html'), null);
});

test('sanitizePreviewHtml keeps document formatting but removes executable markup', () => {
  const clean = preview.sanitizePreviewHtml(`
    <h1 onclick="alert(1)">标题</h1>
    <script>alert(1)</script>
    <p><a href="javascript:alert(1)">坏链接</a><a href="https://example.com/x">好链接</a></p>
    <img src="data:image/png;base64,aGVsbG8=" onerror="alert(1)" alt="图">
    <table><tr><td colspan="2">单元格</td></tr></table>
  `);
  assert.match(clean, /<h1>标题<\/h1>/);
  assert.doesNotMatch(clean, /script|onclick|onerror|javascript:/i);
  assert.match(clean, /href="https:\/\/example\.com\/x"/);
  assert.match(clean, /target="_blank"/);
  assert.match(clean, /src="data:image\/png;base64,aGVsbG8="/);
  assert.match(clean, /colspan="2"/);
  const sheet = preview.sanitizePreviewHtml('<section class="file-preview-sheet"><h2></h2><table><tr><td>值</td></tr></table></section>');
  assert.match(sheet, /<section class="file-preview-sheet"><h2><\/h2><table>/);
});
