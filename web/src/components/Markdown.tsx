import { cloneElement, createContext, isValidElement, memo, useContext, useMemo, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import type { Components, Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkBreaks from 'remark-breaks';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { normalizeMathMarkdown } from '../markdown-math';
import { normalizeAlertMarkdown } from '../markdown-alert';
import { LOCAL_FILE_SCHEME, fileLineFromHref, localFilePath, rehypeLocalFileLinks } from '../markdown-links';
import { IMAGE_GALLERY_ATTR, isDirectImage, LOCAL_IMAGE_SCHEME, parseGalleryItems, rehypeImageGallery, rehypeLocalImages, remarkLocalImages } from '../markdown-images';
import { isDirectMedia, LOCAL_MEDIA_SCHEME, mediaDisplayName, mediaKindFromSource, rehypeLocalMedia } from '../markdown-media';
import { markdownSchema } from '../markdown-schema';
import { rehypeStreamReveal } from '../markdown-reveal';
import { useColorizedFence } from '../highlight';
import ChatImage from './ChatImage';
import ChatImageGallery from './ChatImageGallery';
import ChatMedia from './ChatMedia';
import FileGlyph from './FileGlyph';
import { LinkPopoverProvider, useLinkPopover } from './LinkPopover';
import { useMediaPreview, useMediaSource } from './MediaPreview';
import { Check, ChevronDown, Code2, Copy } from 'lucide-react';
import { IconButton } from './ui';
import { useCollapseAll } from './Motion';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';

const NoticeContext = createContext<(message: string) => void>(() => {});

// Markdown links that point at workspace files open the local preview instead
// of a browser tab; everything else keeps the new-tab behaviour.
const OpenFileContext = createContext<((path: string) => void) | null>(null);

export async function copyText(text: string, notify: (message: string) => void) {
  try { await navigator.clipboard.writeText(text); notify(i18n.t('markdown.copied')); return true; }
  catch { notify(i18n.t('markdown.copyFailed')); return false; }
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const { t } = useTranslation();
  const notify = useContext(NoticeContext);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  useCollapseAll(() => setExpanded(false));
  const lines = code.split('\n').length;
  // VS Code's tokenizer paints the block once Monaco is loaded; until then (and
  // for oversized blocks) the fence renders as plain text.
  const highlighted = useColorizedFence(code, language);
  return <div className={`code-block-wrap ${lines > 8 && !expanded ? 'collapsed' : ''}`}>
    <div className="code-block-top"><button type="button" className="code-block-toggle" aria-label={lines > 8 ? `${expanded ? t('markdown.collapse') : t('markdown.expand')} ${t('markdown.code', { language: language || 'text' })}` : t('markdown.code', { language: language || 'text' })} aria-expanded={lines > 8 ? expanded : undefined} disabled={lines <= 8} onClick={() => setExpanded(!expanded)}><Code2 size="0.875rem" /><span>{language || 'text'}</span><span className="code-block-meta">{t('markdown.lines', { count: lines })}</span>{lines > 8 && <ChevronDown size="0.875rem" className={expanded ? 'rotated' : ''} />}</button><IconButton label={t('markdown.copyCode')} onClick={() => { void copyText(code, notify).then(success => setCopied(success)); }}>{copied ? <Check size="0.875rem" /> : <Copy size="0.875rem" />}</IconButton></div>
    {/* The collapsed height lives in chat-blocks.css (`.collapsed .code-preview`)
        so the expand can transition; `interpolate-size` is what lets `height: auto`
        take part. */}
    <div className="code-preview"><pre>{highlighted === null ? <code>{code}</code> : <code dangerouslySetInnerHTML={{ __html: highlighted }} />}</pre></div>
    {lines > 8 && <button type="button" className="code-expand" onClick={() => setExpanded(!expanded)}>{expanded ? t('markdown.collapseCode') : t('markdown.expandCode', { count: lines })}<ChevronDown size="0.8125rem" className={expanded ? 'rotated' : ''} /></button>}
  </div>;
}

function MarkdownPre({ children }: { children?: ReactNode }) {
  if (!isValidElement<{ className?: string; children?: ReactNode }>(children)) return <pre>{children}</pre>;
  return <CodeBlock code={String(children.props.children || '').replace(/\n$/, '')} language={/language-([^\s]+)/.exec(children.props.className || '')?.[1] || ''} />;
}

function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const { t } = useTranslation();
  const openFile = useContext(OpenFileContext);
  const openMedia = useMediaPreview();
  const resolveMedia = useMediaSource();
  const { show, scheduleHide } = useLinkPopover();
  const path = localFilePath(href);
  if (path && (openFile || (openMedia && resolveMedia && mediaKindFromSource(path)))) {
    // The chip reads like a file header: type glyph, file name, then the line the
    // agent pointed at, e.g. `AttachmentBiz.java (line 25)`.
    const text = plainText(children).trim();
    const textLine = /\(line\s+(\d+)\)/i.exec(text)?.[1];
    const line = fileLineFromHref(href) ?? (textLine ? Number(textLine) : null);
    // The chip always shows the file name: a custom link text (`查看实现`) would hide
    // which file opens, so it stays in the tooltip next to the full path instead.
    const label = path.split('/').filter(Boolean).pop() || path;
    const pathTitle = line === null ? path : `${path} (line ${line})`;
    // A custom link text (`查看实现`) is worth keeping, but path-shaped text adds nothing.
    const extra = text && !/[\\/]/.test(text) && text.replace(/\s*\(line\s+\d+\)\s*$/i, '') !== label ? text : '';
    const title = extra ? `${pathTitle} · ${extra}` : pathTitle;
    const localMediaKind = mediaKindFromSource(path);
    if (localMediaKind && openMedia && resolveMedia) {
      const actionLabel = localMediaKind === 'audio' ? t('markdown.playAudio') : t('markdown.playVideo');
      return <a href="#" className="ai-link ai-file-link ai-media-link" title={`${actionLabel} · ${title}`} onClick={event => { event.preventDefault(); openMedia({ src: resolveMedia(path), kind: localMediaKind, title: mediaDisplayName(path, extra) }); }}><FileGlyph name={path} size="0.875rem" className="ai-file-glyph" mono /><span className="ai-file-name">{label}</span></a>;
    }
    if (openFile) {
      return <a href="#" className="ai-link ai-file-link" title={`${t('markdown.openFilePreview')} · ${title}`} onClick={event => { event.preventDefault(); openFile(path); }}><FileGlyph name={path} size="0.875rem" className="ai-file-glyph" mono /><span className="ai-file-name">{label}</span>{line !== null && <span className="ai-file-line">(line {line})</span>}</a>;
    }
  }
  const externalMediaKind = mediaKindFromSource(href);
  if (externalMediaKind && href && openMedia) {
    const label = mediaDisplayName(href, plainText(children).trim());
    const actionLabel = externalMediaKind === 'audio' ? t('markdown.playAudio') : t('markdown.playVideo');
    return <a href={href} className="ai-link ai-media-link" title={actionLabel} target="_blank" rel="noopener noreferrer" onClick={event => { event.preventDefault(); openMedia({ src: href, kind: externalMediaKind, title: label, externalUrl: href }); }} onMouseEnter={event => show(event.currentTarget)} onMouseLeave={scheduleHide}>{children}</a>;
  }
  // Hovering an external link offers the system browser action.
  return <a href={href} className="ai-link" target="_blank" rel="noopener noreferrer" onMouseEnter={event => show(event.currentTarget)} onMouseLeave={scheduleHide}>{children}</a>;
}

// Link text is React children; the chip needs the flat string to derive a file name.
function plainText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(plainText).join('');
  if (isValidElement(node)) return plainText((node.props as { children?: ReactNode }).children);
  return '';
}

function sourceFromMediaChildren(node: ReactNode): string {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = sourceFromMediaChildren(child);
      if (found) return found;
    }
    return '';
  }
  if (isValidElement(node) && node.type === 'source') {
    const src = (node.props as { src?: unknown }).src;
    return typeof src === 'string' ? src : '';
  }
  return '';
}

function MarkdownImage({ src, alt, title }: { src?: string; alt?: string; title?: string }) {
  const mediaKind = mediaKindFromSource(src);
  if (mediaKind) return <ChatMedia source={src} kind={mediaKind} title={title || alt} />;
  return <ChatImage source={src} alt={alt} title={title} />;
}

function MarkdownVideo({ src, poster, title, children }: { src?: string; poster?: string; title?: string; children?: ReactNode }) {
  const resolved = src || sourceFromMediaChildren(children);
  return <ChatMedia source={resolved} kind="video" title={title} poster={poster} />;
}

function MarkdownAudio({ src, title, children }: { src?: string; title?: string; children?: ReactNode }) {
  const resolved = src || sourceFromMediaChildren(children);
  return <ChatMedia source={resolved} kind="audio" title={title} />;
}

function MarkdownDiv({ node: _node, ...props }: Record<string, unknown> & { node?: unknown; children?: ReactNode }) {
  const rawGallery = props[IMAGE_GALLERY_ATTR];
  if (typeof rawGallery === 'string') {
    const items = parseGalleryItems(rawGallery);
    if (items.length > 0) return <ChatImageGallery items={items} />;
  }
  return <div {...props} />;
}

const components: Components = {
  pre: MarkdownPre,
  a: MarkdownLink,
  img: MarkdownImage,
  div: MarkdownDiv as Components['div'],
  video: MarkdownVideo,
  audio: MarkdownAudio,
  table: ({ children }) => <div className="markdown-table-scroll"><table>{children}</table></div>,
  blockquote: ({ children }) => <AlertQuote>{children}</AlertQuote>,
};

const ALERT_MARKER = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i;

// react-markdown blanks any href whose "protocol" is not http/https/mailto/...,
// which kills Windows drive paths (`C:\repo\a.ts`) before we can turn them into
// file previews. Keep those verbatim; everything else still goes through the
// default transform and the sanitize schema.
const urlTransform: NonNullable<Options['urlTransform']> = (url, key, node) => {
  if (key === 'src' && (node.tagName === 'video' || node.tagName === 'audio' || node.tagName === 'source')) {
    return url.startsWith(LOCAL_MEDIA_SCHEME) || isDirectMedia(url) ? url : '';
  }
  if (key === 'src' && node.tagName === 'img') {
    return url.startsWith(LOCAL_IMAGE_SCHEME) || url.startsWith(LOCAL_MEDIA_SCHEME) || isDirectImage(url) || isDirectMedia(url) ? url : '';
  }
  return url.startsWith(LOCAL_FILE_SCHEME) || localFilePath(url) ? url : defaultUrlTransform(url);
};

function firstText(node: ReactNode): string | null {
  // Markdown emits whitespace-only text nodes between blocks; skip those so the
  // alert marker at the start of the real content is what we inspect.
  if (typeof node === 'string') return node.trim() ? node : null;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) { for (const child of node) { const found = firstText(child); if (found !== null) return found; } return null; }
  if (isValidElement(node)) return firstText((node.props as { children?: ReactNode }).children);
  return null;
}

function replaceFirstText(node: ReactNode, replace: (text: string) => string, state: { done: boolean }): ReactNode {
  if (state.done) return node;
  if (typeof node === 'string') { if (!node.trim()) return node; state.done = true; return replace(node); }
  if (Array.isArray(node)) return node.map(child => replaceFirstText(child, replace, state));
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode };
    if (props.children === undefined) return node;
    return cloneElement(node as ReactElement<{ children?: ReactNode }>, { children: replaceFirstText(props.children, replace, state) });
  }
  return node;
}

// GitHub `> [!NOTE]` blockquotes become colored alert cards; plain quotes keep
// the default blockquote styling.
function AlertQuote({ children }: { children?: ReactNode }) {
  const text = firstText(children);
  const type = text ? ALERT_MARKER.exec(text)?.[1].toLowerCase() : undefined;
  if (!type) return <blockquote>{children}</blockquote>;
  const stripped = replaceFirstText(children, value => value.replace(ALERT_MARKER, ''), { done: false });
  return <div className={`markdown-alert markdown-alert-${type}`}>{stripped}</div>;
}

export default memo(function Markdown({ text, notify, onOpenFile, streaming = false, includeBareFileLinks = false }: { text: string; notify: (message: string) => void; onOpenFile?: (path: string) => void; streaming?: boolean; includeBareFileLinks?: boolean }) {
  const source = useMemo(() => normalizeAlertMarkdown(normalizeMathMarkdown(text)), [text]);
  // The reveal pass is appended only while the turn is live. Both arrays keep a
  // stable identity across deltas: a new plugin list per token would hand
  // react-markdown fresh props for no benefit.
  const rehypePlugins = useMemo<NonNullable<Options['rehypePlugins']>>(() => {
    const galleryPlugin: NonNullable<Options['rehypePlugins']>[number] = [rehypeImageGallery, { isMedia: (src: string) => Boolean(mediaKindFromSource(src)) }];
    const fileLinksPlugin: NonNullable<Options['rehypePlugins']>[number] = [rehypeLocalFileLinks, { includeBareFileLinks }];
    return streaming
      ? [rehypeRaw, fileLinksPlugin, rehypeLocalImages, rehypeLocalMedia, [rehypeSanitize, markdownSchema], galleryPlugin, rehypeKatex, rehypeStreamReveal]
      : [rehypeRaw, fileLinksPlugin, rehypeLocalImages, rehypeLocalMedia, [rehypeSanitize, markdownSchema], galleryPlugin, rehypeKatex];
  }, [streaming, includeBareFileLinks]);
  const remarkPlugins = useMemo<NonNullable<Options['remarkPlugins']>>(() => [remarkGfm, remarkMath, remarkBreaks, remarkLocalImages], []);
  return <LinkPopoverProvider><NoticeContext.Provider value={notify}><OpenFileContext.Provider value={onOpenFile ?? null}><div className="block-content"><ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} urlTransform={urlTransform} components={components}>{source}</ReactMarkdown></div></OpenFileContext.Provider></NoticeContext.Provider></LinkPopoverProvider>;
});
