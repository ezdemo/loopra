import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const globals = { DOMParser: dom.window.DOMParser };
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(() => { dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });

const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
async function compile(path, aliases = {}) {
  let { outputText } = ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  for (const [specifier, url] of Object.entries(aliases)) outputText = outputText.replaceAll(`'${specifier}'`, JSON.stringify(url)).replaceAll(`"${specifier}"`, JSON.stringify(url));
  return dataUrl(outputText);
}
const documentPathUrl = await compile('../src/document-path.ts');
const { prepareHtmlPreview } = await import(await compile('../src/html-preview.ts', { './document-path': documentPathUrl }));

function assetUrl(path) {
  return `https://loopra.test/api/files/raw?path=${encodeURIComponent(path)}`;
}

test('prepareHtmlPreview inline relative stylesheets and rewrites relative media', async () => {
  const reads = [];
  const prepared = await prepareHtmlPreview(`<!doctype html><html><head>
    <link rel="stylesheet" media="screen" href="style.css?v=1">
    <link rel="stylesheet" href="https://cdn.example.com/external.css">
  </head><body>
    <img src="../img/red.png" alt="red">
    <video src="../media/demo.mp4" poster="../img/cover.png"></video>
    <img src="https://example.com/remote.png" alt="remote">
  </body></html>`, 'docs/page.html', {
    async readText(path) {
      reads.push(path);
      if (path !== 'docs/style.css') return null;
      return '.hero{color:green;background:url("../img/bg.png")}';
    },
    assetUrl,
  });
  const preview = new JSDOM(prepared).window.document;
  assert.deepEqual(reads, ['docs/style.css']);
  const style = preview.querySelector('style');
  assert.equal(style.getAttribute('media'), 'screen');
  assert.match(style.textContent, /color:green/);
  assert.match(style.textContent, /path=img%2Fbg\.png/);
  assert.equal(preview.querySelector('link[href="style.css?v=1"]'), null);
  assert.ok(preview.querySelector('link[href="https://cdn.example.com/external.css"]'));
  assert.equal(preview.querySelector('img[alt="red"]').getAttribute('src'), 'https://loopra.test/api/files/raw?path=img%2Fred.png');
  assert.equal(preview.querySelector('video').getAttribute('src'), 'https://loopra.test/api/files/raw?path=media%2Fdemo.mp4');
  assert.equal(preview.querySelector('video').getAttribute('poster'), 'https://loopra.test/api/files/raw?path=img%2Fcover.png');
  assert.equal(preview.querySelector('img[alt="remote"]').getAttribute('src'), 'https://example.com/remote.png');
});

test('prepareHtmlPreview resolves nested CSS imports and srcset candidates', async () => {
  const files = new Map([
    ['docs/style.css', '@import url("nested/base.css"); .hero{color:green}'],
    ['docs/nested/base.css', '@import "deeper.css"; .nested{background:url("../img/nested.png")}'],
    ['docs/nested/deeper.css', '.deep{background:url("/root.png")}'],
  ]);
  const reads = [];
  const prepared = await prepareHtmlPreview('<html><head><link rel="stylesheet" href="style.css"></head><body><img srcset="../img/small.png 1x, ../img/large.png 2x"><source srcset="data:image/png;base64,aaaa 1x, ../img/red.png 2x"></body></html>', 'docs/page.html', {
    async readText(path) { reads.push(path); return files.get(path) || null; },
    assetUrl,
  });
  const preview = new JSDOM(prepared).window.document;
  const css = preview.querySelector('style').textContent;
  assert.deepEqual(reads, ['docs/style.css', 'docs/nested/base.css', 'docs/nested/deeper.css']);
  assert.doesNotMatch(css, /@import/);
  assert.match(css, /path=docs%2Fimg%2Fnested\.png/);
  assert.match(css, /path=root\.png/);
  assert.equal(preview.querySelector('img').getAttribute('srcset'), 'https://loopra.test/api/files/raw?path=img%2Fsmall.png 1x, https://loopra.test/api/files/raw?path=img%2Flarge.png 2x');
  assert.equal(preview.querySelector('source').getAttribute('srcset'), 'data:image/png;base64,aaaa 1x, https://loopra.test/api/files/raw?path=img%2Fred.png 2x');
});

test('prepareHtmlPreview leaves missing and remote resources unchanged', async () => {
  const prepared = await prepareHtmlPreview('<html><head><link rel="stylesheet" href="missing.css"></head><body><img src="data:image/png;base64,aaaa"><img src="/absolute.png" alt="absolute"><img src="//cdn.example.com/x.png"></body></html>', 'docs/page.html', {
    readText: async () => null,
    assetUrl,
  });
  const preview = new JSDOM(prepared).window.document;
  assert.ok(preview.querySelector('link[href="missing.css"]'));
  assert.equal(preview.querySelector('img').getAttribute('src'), 'data:image/png;base64,aaaa');
  assert.equal(preview.querySelector('img[alt="absolute"]').getAttribute('src'), 'https://loopra.test/api/files/raw?path=absolute.png');
  assert.equal(preview.querySelector('img[src="//cdn.example.com/x.png"]').getAttribute('src'), '//cdn.example.com/x.png');
});
