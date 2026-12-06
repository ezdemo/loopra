import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { reactI18nextStubUrl } from './i18n-test-utils.mjs';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://test.invalid' });
const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(() => { dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });

const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const reactUrl = import.meta.resolve('react');
const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const transpile = (code, jsx = false) => ts.transpileModule(code, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, ...(jsx ? { jsx: ts.JsxEmit.ReactJSX } : {}) },
}).outputText;
const rewrite = (code, map) => Object.entries(map).reduce((out, [spec, url]) => out.replaceAll(`'${spec}'`, JSON.stringify(url)).replaceAll(`"${spec}"`, JSON.stringify(url)), code);

const jsxBase = {
  react: reactUrl,
  'react-i18next': reactI18nextStubUrl,
  '../i18n': reactI18nextStubUrl,
  'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'),
  'react-dom': import.meta.resolve('react-dom'),
  'lucide-react': import.meta.resolve('lucide-react'),
};

const imagesUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-images.ts', import.meta.url), 'utf8')));
const { buildImageDownloadUrl, buildImageThumbnailUrl, imageDisplayName } = await import(imagesUrl);
const mediaUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-media.ts', import.meta.url), 'utf8')));
const mathUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-math.ts', import.meta.url), 'utf8')));
const alertUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-alert.ts', import.meta.url), 'utf8')));
const linksUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-links.ts', import.meta.url), 'utf8')));
const schemaUrl = dataUrl(rewrite(transpile(await readFile(new URL('../src/markdown-schema.ts', import.meta.url), 'utf8')), { 'rehype-sanitize': import.meta.resolve('rehype-sanitize') }));
const previewUrl = dataUrl(rewrite(transpile(await readFile(new URL('../src/components/ImagePreview.tsx', import.meta.url), 'utf8'), true), { ...jsxBase, '../markdown-images': imagesUrl }));
const { ImagePreviewProvider } = await import(previewUrl);
const chatImageUrl = dataUrl(rewrite(transpile(await readFile(new URL('../src/components/ChatImage.tsx', import.meta.url), 'utf8'), true), { ...jsxBase, '../markdown-images': imagesUrl, './ImagePreview': previewUrl }));
const { SessionImageSourceProvider } = await import(chatImageUrl);
const galleryUrl = dataUrl(rewrite(transpile(await readFile(new URL('../src/components/ChatImageGallery.tsx', import.meta.url), 'utf8'), true), { ...jsxBase, '../markdown-images': imagesUrl, './ChatImage': chatImageUrl, './ImagePreview': previewUrl }));
const markdownUrl = dataUrl(rewrite(transpile(await readFile(new URL('../src/components/Markdown.tsx', import.meta.url), 'utf8'), true), {
  ...jsxBase,
  '../markdown-math': mathUrl,
  '../markdown-alert': alertUrl,
  '../markdown-links': linksUrl,
  '../markdown-images': imagesUrl,
  '../markdown-media': mediaUrl,
  '../markdown-schema': schemaUrl,
  '../markdown-reveal': dataUrl('export const rehypeStreamReveal = () => () => {};'),
  '../highlight': (await import('./helpers/highlight.mjs')).highlightStub,
  'react-markdown': import.meta.resolve('react-markdown'),
  'remark-gfm': import.meta.resolve('remark-gfm'),
  'remark-math': import.meta.resolve('remark-math'),
  'remark-breaks': import.meta.resolve('remark-breaks'),
  'rehype-raw': import.meta.resolve('rehype-raw'),
  'rehype-sanitize': import.meta.resolve('rehype-sanitize'),
  'rehype-katex': import.meta.resolve('rehype-katex'),
  'katex/dist/katex.min.css': dataUrl('export default {};'),
  './ChatImage': chatImageUrl,
  './ChatImageGallery': galleryUrl,
  './ChatMedia': dataUrl(`const { createElement } = await import(${JSON.stringify(reactUrl)});\nexport default ({ source, kind }) => createElement('div', { className: 'chat-media-stub', 'data-src': source, 'data-kind': kind });`),
  './MediaPreview': dataUrl('export const useMediaPreview = () => null; export const useMediaSource = () => null;'),
  './LinkPopover': dataUrl('export const LinkPopoverProvider = ({ children }) => children; export const useLinkPopover = () => ({ show() {}, scheduleHide() {} });'),
  './FileGlyph': dataUrl('export default () => null;'),
  './ui': dataUrl(`const { createElement } = await import(${JSON.stringify(reactUrl)});\nexport const IconButton = ({ children }) => createElement('button', null, children);`),
  './Motion': dataUrl('export const useCollapseAll = () => {};'),
}));
const { default: Markdown } = await import(markdownUrl);

async function mount(text, wrapper) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const tree = createElement(Markdown, { text, notify: () => {} });
  await act(async () => root.render(wrapper ? createElement(wrapper, null, tree) : tree));
  return {
    container,
    async unmount() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test('image URL builders add thumbnail width, strip width for download, and derive display names', () => {
  assert.equal(
    buildImageThumbnailUrl('/api/files/image?path=shots%2Fa.png&rk=abc', 480),
    '/api/files/image?path=shots%2Fa.png&rk=abc&w=480',
  );
  assert.equal(
    buildImageDownloadUrl('/api/files/image?path=shots%2Fa.png&w=480&rk=abc'),
    '/api/files/image?path=shots%2Fa.png&rk=abc&download=1',
  );
  assert.equal(imageDisplayName('/api/files/image?path=shots%2F%E6%88%AA%E5%9B%BE.png&w=480'), '截图.png');
  assert.equal(imageDisplayName('data:image/webp;base64,AAAA', 'banner'), 'banner.webp');
});

test('consecutive markdown images group into an album grid while single images and videos stay separate', async () => {
  const md = [
    '![单图](https://example.com/single.png)',
    '',
    '中间文字说明',
    '',
    '![一](https://example.com/1.png)',
    '',
    '![二](https://example.com/2.png)',
    '',
    '![三](https://example.com/3.png)',
    '',
    '![视频](https://example.com/demo.mp4)',
  ].join('\n');
  const view = await mount(md, ImagePreviewProvider);
  try {
    assert.equal(view.container.querySelectorAll('.markdown-image-button').length, 1);
    const gallery = view.container.querySelector('.image-gallery.is-cols-3');
    assert.ok(gallery, '3 consecutive images should render a 3-column album');
    assert.equal(gallery.querySelectorAll('.image-gallery-tile').length, 3);
    assert.ok(view.container.querySelector('.chat-media-stub[data-kind="video"]'), 'video must not be grouped into image gallery');
  } finally {
    await view.unmount();
  }
});

test('large image bursts cap inline tiles at 6 with +N badge, lazy-load hidden tiles, navigate, and download original', async () => {
  const originalFetch = globalThis.fetch;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const originalClick = window.HTMLAnchorElement.prototype.click;
  const requests = [];
  const downloads = [];
  let blobSeq = 0;

  globalThis.fetch = async url => {
    const parsed = new URL(String(url), 'http://test.invalid');
    requests.push(parsed);
    const headers = { 'Content-Type': 'image/png' };
    if (parsed.searchParams.has('w')) headers['X-Loopra-Image-Resized'] = '1';
    return new Response(new Uint8Array([137, 80, 78, 71]), { headers });
  };
  URL.createObjectURL = () => `blob:gallery-${++blobSeq}`;
  URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function click() {
    downloads.push({ href: this.getAttribute('href'), download: this.getAttribute('download') });
  };

  const api = { assetUrl: path => `/api${path}` };
  const wrap = ({ children }) => createElement(
    ImagePreviewProvider,
    null,
    createElement(SessionImageSourceProvider, { api, workspaceHash: 'ws', sessionName: 's1' }, children),
  );

  const md = Array.from({ length: 8 }, (_, idx) => `![图 ${idx + 1}](photos/p${idx + 1}.png)`).join('\n\n');
  const view = await mount(md, wrap);
  try {
    const tiles = view.container.querySelectorAll('.image-gallery-tile');
    assert.equal(tiles.length, 6, 'should cap inline tiles at 6');
    assert.equal(view.container.querySelector('.image-gallery-more')?.textContent, '+2');
    assert.equal(requests.length, 6, 'should only fetch thumbnails for the 6 visible tiles');
    assert.ok(requests.every(req => req.searchParams.get('w') === '480'), 'gallery tiles should request w=480 thumbnails');

    // Click the 6th tile (+2): opens lightbox at index 5 (6 / 8) and upgrades to full-res without w=.
    await act(async () => tiles[5].click());
    assert.equal(document.querySelector('.image-preview-counter')?.textContent, '6 / 8');
    assert.ok(
      requests.some(req => req.searchParams.get('path') === 'photos/p6.png' && !req.searchParams.has('w')),
      'opening a resized thumbnail should fetch full-resolution original in lightbox',
    );

    // Navigate right to hidden image 7/8 -> fetches photos/p7.png full-resolution.
    await act(async () => window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight' })));
    assert.equal(document.querySelector('.image-preview-counter')?.textContent, '7 / 8');
    assert.ok(
      requests.some(req => req.searchParams.get('path') === 'photos/p7.png' && !req.searchParams.has('w')),
      'navigating to hidden image should load its full-resolution source on demand',
    );

    // Click download -> fetches ?download=1 (no w=) with the access-key fetch and saves the blob,
    // since a plain link to /api/files/image carries no X-Loopra-Key and gets 401.
    const downloadBtn = document.querySelector('.image-preview-actions button[aria-label="下载原图"]');
    assert.ok(downloadBtn, 'download button should be rendered in lightbox');
    await act(async () => downloadBtn.click());
    assert.equal(downloads.length, 1);
    assert.match(downloads[0].href, /^blob:gallery-/);
    assert.equal(downloads[0].download, 'p7.png');
    const dlUrl = requests.at(-1);
    assert.equal(dlUrl.pathname, '/api/files/image');
    assert.equal(dlUrl.searchParams.get('path'), 'photos/p7.png');
    assert.equal(dlUrl.searchParams.get('download'), '1');
    assert.equal(dlUrl.searchParams.has('w'), false);

    // Close with Escape.
    await act(async () => window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })));
    assert.equal(document.querySelector('.image-preview-overlay'), null);
  } finally {
    await view.unmount();
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    window.HTMLAnchorElement.prototype.click = originalClick;
  }
});
