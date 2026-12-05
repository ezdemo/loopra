import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { reactI18nextStubUrl } from './i18n-test-utils.mjs';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://test.invalid' });
const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true };
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(() => { dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });

const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const reactUrl = import.meta.resolve('react');
const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const transpile = (source, jsx = false) => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: jsx ? ts.JsxEmit.ReactJSX : undefined },
}).outputText;
const rewrite = (code, imports) => {
  let result = code;
  for (const [specifier, url] of Object.entries(imports)) {
    result = result.replaceAll(`'${specifier}'`, JSON.stringify(url)).replaceAll(`"${specifier}"`, JSON.stringify(url));
  }
  return result;
};

const mediaUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-media.ts', import.meta.url), 'utf8')));
const { buildMediaDownloadUrl, isDirectMedia, localMediaPath, mediaDisplayName, mediaKindFromSource } = await import(mediaUrl);

const xgStub = dataUrl(`
const { createElement } = await import(${JSON.stringify(reactUrl)});
export const downloadMedia = () => {};
export default ({ src, kind, fileName, autoplay }) => createElement('div', {
  className: 'xg-player-stub',
  'data-src': src,
  'data-kind': kind,
  'data-file-name': fileName || '',
  'data-autoplay': String(!!autoplay),
});
`);

const jsxBase = {
  react: reactUrl,
  'react-i18next': reactI18nextStubUrl,
  '../i18n': reactI18nextStubUrl,
  'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'),
  'react-dom': import.meta.resolve('react-dom'),
  'lucide-react': import.meta.resolve('lucide-react'),
};

const mediaPreviewUrl = dataUrl(rewrite(
  transpile(await readFile(new URL('../src/components/MediaPreview.tsx', import.meta.url), 'utf8'), true),
  { ...jsxBase, '../markdown-media': mediaUrl, './XgMediaPlayer': xgStub },
));
const { MediaPreviewProvider, SessionMediaSourceProvider } = await import(mediaPreviewUrl);

const chatMediaUrl = dataUrl(rewrite(
  transpile(await readFile(new URL('../src/components/ChatMedia.tsx', import.meta.url), 'utf8'), true),
  { ...jsxBase, '../markdown-media': mediaUrl, './MediaPreview': mediaPreviewUrl, './XgMediaPlayer': xgStub },
));

const schemaUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-schema.ts', import.meta.url), 'utf8'))
  .replaceAll("'rehype-sanitize'", JSON.stringify(import.meta.resolve('rehype-sanitize'))));
const linksUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-links.ts', import.meta.url), 'utf8')));
const imagesUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-images.ts', import.meta.url), 'utf8')));
const mathUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-math.ts', import.meta.url), 'utf8')));
const alertUrl = dataUrl(transpile(await readFile(new URL('../src/markdown-alert.ts', import.meta.url), 'utf8')));
const linkPureUrl = dataUrl(transpile(await readFile(new URL('../src/link-popover.ts', import.meta.url), 'utf8')));
const linkPopoverUrl = dataUrl(rewrite(
  transpile(await readFile(new URL('../src/components/LinkPopover.tsx', import.meta.url), 'utf8'), true),
  { ...jsxBase, '../link-popover': linkPureUrl },
));

const markdownUrl = dataUrl(rewrite(
  transpile(await readFile(new URL('../src/components/Markdown.tsx', import.meta.url), 'utf8'), true),
  {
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
    './ChatImage': dataUrl('export default () => null;'),
    './ChatImageGallery': dataUrl('export default () => null;'),
    './ChatMedia': chatMediaUrl,
    './MediaPreview': mediaPreviewUrl,
    './LinkPopover': linkPopoverUrl,
    './FileGlyph': dataUrl('export default () => null;'),
    './ui': dataUrl(`const { createElement } = await import(${JSON.stringify(reactUrl)});\nexport const IconButton = ({ children }) => createElement('button', null, children);`),
    './Motion': dataUrl('export const useCollapseAll = () => {};'),
  },
));
const { default: Markdown } = await import(markdownUrl);

test('mediaKindFromSource detects video and audio across URLs, data URIs and local paths', () => {
  assert.equal(mediaKindFromSource('https://cdn.example.com/demo/intro.mp4?token=123#t=5'), 'video');
  assert.equal(mediaKindFromSource('https://cdn.example.com/audio/podcast.MP3?v=1'), 'audio');
  assert.equal(mediaKindFromSource('output/render.webm'), 'video');
  assert.equal(mediaKindFromSource('loopra-file:assets/voice.m4a'), 'audio');
  assert.equal(mediaKindFromSource('data:video/mp4;base64,AAAA'), 'video');
  assert.equal(mediaKindFromSource('data:audio/mpeg;base64,AAAA'), 'audio');
  assert.equal(mediaKindFromSource('https://example.com/docs/guide.html'), null);
  assert.equal(mediaKindFromSource('src/App.tsx'), null);
  assert.equal(isDirectMedia('https://example.com/a.mp4'), true);
  assert.equal(isDirectMedia('output/a.mp4'), false);
  assert.equal(localMediaPath('loopra-media:assets%2Fdemo.mp4'), 'assets/demo.mp4');
  assert.equal(mediaDisplayName('https://cdn.example.com/path/%E6%BC%94%E7%A4%BA.mp4?a=1'), '演示.mp4');
  assert.equal(mediaDisplayName('/api/files/media?path=media%2Fdemo.mp4&rk=key'), 'demo.mp4');
  assert.equal(buildMediaDownloadUrl('/api/files/media?path=demo.mp4'), '/api/files/media?path=demo.mp4&download=1');
  assert.equal(buildMediaDownloadUrl('https://cdn.example.com/demo.mp4'), 'https://cdn.example.com/demo.mp4');
});

test('clicking external video or audio link opens the xgplayer modal', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const api = { assetUrl: path => `/api${path}` };

  await act(async () => root.render(
    createElement(MediaPreviewProvider, null,
      createElement(SessionMediaSourceProvider, { api, workspaceHash: 'ws1', sessionName: 's1' },
        createElement(Markdown, {
          text: '查看视频 [演示视频](https://cdn.example.com/clips/demo.mp4?sig=1) 和音频 [语音](https://cdn.example.com/audio/note.mp3)',
          notify: () => {},
        }),
      ),
    ),
  ));

  const links = [...container.querySelectorAll('a.ai-media-link')];
  assert.equal(links.length, 2);

  await act(async () => {
    links[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  let player = document.querySelector('.media-preview-overlay .xg-player-stub');
  assert.ok(player, 'video modal should mount xgplayer');
  assert.equal(player.getAttribute('data-src'), 'https://cdn.example.com/clips/demo.mp4?sig=1');
  assert.equal(player.getAttribute('data-kind'), 'video');
  assert.equal(player.getAttribute('data-autoplay'), 'true');

  // Escape closes the modal
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  assert.equal(document.querySelector('.media-preview-overlay'), null);

  // Clicking audio link opens audio modal
  await act(async () => {
    links[1].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  player = document.querySelector('.media-preview-overlay .xg-player-stub');
  assert.ok(player, 'audio modal should mount xgplayer');
  assert.equal(player.getAttribute('data-kind'), 'audio');

  await act(async () => root.unmount());
  container.remove();
});

test('clicking local video link and rendering inline video/audio tags uses /api/files/media', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const api = { assetUrl: path => `/api${path}` };

  await act(async () => root.render(
    createElement(MediaPreviewProvider, null,
      createElement(SessionMediaSourceProvider, { api, workspaceHash: 'ws1', sessionName: 's1' },
        createElement(Markdown, {
          text: [
            '本地文件：[output/demo.mp4](output/demo.mp4)',
            '',
            '<video src="output/inline.mp4"></video>',
            '',
            '<audio src="output/voice.mp3"></audio>',
          ].join('\n'),
          notify: () => {},
          onOpenFile: () => { throw new Error('local media link should open player, not text editor'); },
        }),
      ),
    ),
  ));

  const inlinePlayers = [...container.querySelectorAll('.chat-media-card .xg-player-stub')];
  assert.equal(inlinePlayers.length, 2);
  assert.equal(inlinePlayers[0].getAttribute('data-kind'), 'video');
  assert.match(inlinePlayers[0].getAttribute('data-src'), /^\/api\/files\/media\?path=output%2Finline\.mp4/);
  assert.equal(inlinePlayers[1].getAttribute('data-kind'), 'audio');
  assert.match(inlinePlayers[1].getAttribute('data-src'), /^\/api\/files\/media\?path=output%2Fvoice\.mp3/);

  const localLink = container.querySelector('a.ai-file-link.ai-media-link');
  assert.ok(localLink);
  await act(async () => {
    localLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  const modalPlayer = document.querySelector('.media-preview-overlay .xg-player-stub');
  assert.ok(modalPlayer);
  assert.match(modalPlayer.getAttribute('data-src'), /^\/api\/files\/media\?path=output%2Fdemo\.mp4/);

  await act(async () => root.unmount());
  container.remove();
});
