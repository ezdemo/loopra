import { useEffect, useState } from 'react';
import type { FilePreviewKind } from '../file-preview';
import XgMediaPlayer from './XgMediaPlayer';

type Props = {
  kind: FilePreviewKind;
  src: string;
  fileName: string;
  revision?: number;
};

const ALLOWED_TAGS = new Set([
  'a', 'b', 'blockquote', 'br', 'code', 'col', 'colgroup', 'dd', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol', 'p', 'pre', 's', 'section', 'small', 'span', 'strong',
  'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul',
]);
const URI_ATTRIBUTES = new Set(['href', 'src']);

function safeUri(value: string, tag: string, attribute: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (tag === 'img' && attribute === 'src' && /^data:image\/(?:png|jpeg|gif|webp|bmp|avif);base64,[a-z0-9+/=]+$/i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (attribute === 'href' && (trimmed.startsWith('#') || /^mailto:/i.test(trimmed))) return trimmed;
  return '';
}

// Mammoth and SheetJS generate a small HTML subset, but the source documents are
// untrusted. Copy only formatting tags and inert attributes into a fresh tree.
export function sanitizePreviewHtml(html: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  const cleanNode = (node: Node): Node | DocumentFragment | null => {
    if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent || '');
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const source = node as Element;
    const tag = source.tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      const fragment = document.createDocumentFragment();
      for (const child of Array.from(source.childNodes)) {
        const cleaned = cleanNode(child);
        if (cleaned) fragment.append(cleaned);
      }
      return fragment;
    }
    const target = document.createElement(tag);
    for (const attribute of Array.from(source.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith('on') || name === 'style' || name === 'srcset') continue;
      if (URI_ATTRIBUTES.has(name)) {
        const value = safeUri(attribute.value, tag, name);
        if (value) target.setAttribute(name, value);
        continue;
      }
      if (['alt', 'title'].includes(name)) target.setAttribute(name, attribute.value);
      if (name === 'class' && tag === 'section' && attribute.value === 'file-preview-sheet') target.setAttribute(name, attribute.value);
      if (['colspan', 'rowspan', 'span'].includes(name) && /^[1-9]\d{0,1}$/.test(attribute.value)) target.setAttribute(name, attribute.value);
    }
    if (tag === 'a') {
      target.setAttribute('target', '_blank');
      target.setAttribute('rel', 'noopener noreferrer');
    }
    for (const child of Array.from(source.childNodes)) {
      const cleaned = cleanNode(child);
      if (cleaned) target.append(cleaned);
    }
    return target;
  };
  const output = document.createElement('div');
  for (const child of Array.from(template.content.childNodes)) {
    const cleaned = cleanNode(child);
    if (cleaned) output.append(cleaned);
  }
  return output.innerHTML;
}

type DocumentState = { loading: boolean; error: string; html?: string; slides?: { name: string; lines: string[] }[] };

async function documentHtml(kind: FilePreviewKind, data: ArrayBuffer): Promise<DocumentState> {
  if (kind === 'docx') {
    const mammoth = await import('mammoth/mammoth.browser');
    const result = await mammoth.convertToHtml({ arrayBuffer: data });
    return { loading: false, error: '', html: sanitizePreviewHtml(String(result?.value || '')) };
  }
  if (kind === 'xlsx') {
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(data, { type: 'array' });
    const html = workbook.SheetNames.map(name => {
      const body = XLSX.utils.sheet_to_html(workbook.Sheets[name], { header: '', footer: '' });
      return `<section class="file-preview-sheet"><h2></h2>${body}</section>`;
    }).join('');
    const clean = sanitizePreviewHtml(html);
    const container = document.createElement('div');
    container.innerHTML = clean;
    for (const [index, heading] of Array.from(container.querySelectorAll('.file-preview-sheet h2')).entries()) {
      heading.textContent = workbook.SheetNames[index] || `工作表 ${index + 1}`;
    }
    return { loading: false, error: '', html: container.innerHTML };
  }
  if (kind === 'pptx') {
    const JSZip = (await import('jszip')).default;
    const archive = await JSZip.loadAsync(data);
    const slideNames = Object.keys(archive.files)
      .filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => Number(a.match(/\d+/)?.[0] || 0) - Number(b.match(/\d+/)?.[0] || 0));
    const slides = [];
    for (const [index, name] of slideNames.entries()) {
      const xml = await archive.file(name)?.async('string');
      if (!xml) continue;
      const documentXml = new DOMParser().parseFromString(xml, 'application/xml');
      const lines = Array.from(documentXml.getElementsByTagNameNS('*', 't'))
        .map(node => (node.textContent || '').trim())
        .filter(Boolean);
      slides.push({ name: `第 ${index + 1} 页`, lines });
    }
    return { loading: false, error: '', slides };
  }
  return { loading: false, error: '不支持预览的文件格式' };
}

function OfficeDocumentPreview({ kind, src, fileName }: Props) {
  const [state, setState] = useState<DocumentState>({ loading: true, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true, error: '' });
    void fetch(src, { signal: controller.signal, referrerPolicy: 'no-referrer' })
      .then(async response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return documentHtml(kind, await response.arrayBuffer());
      })
      .then(next => { if (!controller.signal.aborted) setState(next); })
      .catch(cause => {
        if (!controller.signal.aborted) setState({ loading: false, error: cause instanceof Error && cause.message ? cause.message : '文档解析失败' });
      });
    return () => controller.abort();
  }, [kind, src]);

  if (state.loading) return <div className="file-preview-document"><p className="panel-empty" role="status">正在解析文档…</p></div>;
  if (state.error) return <div className="file-preview-document"><p className="panel-empty" role="alert">无法预览 {fileName}（{state.error}）</p></div>;
  if (state.slides) {
    return <div className="file-preview-document is-pptx">
      {state.slides.map(slide => <section className="file-preview-slide" key={slide.name}>
        <h2>{slide.name}</h2>
        {slide.lines.length ? slide.lines.map((line, index) => <p key={index}>{line}</p>) : <p className="file-preview-empty-slide">此页没有可提取的文本</p>}
      </section>)}
    </div>;
  }
  return <div className={`file-preview-document is-${kind}`} dangerouslySetInnerHTML={{ __html: state.html || '' }} />;
}

export default function FilePreview({ kind, src, fileName, revision = 0 }: Props) {
  if (kind === 'image') {
    return <div className="workspace-file-media-stage is-image"><img src={src} alt={fileName} referrerPolicy="no-referrer" /></div>;
  }
  if (kind === 'video' || kind === 'audio') {
    return <div className={`workspace-file-media-stage is-${kind}`}>
      <XgMediaPlayer key={`${src}:${revision}`} src={src} kind={kind} fileName={fileName} />
    </div>;
  }
  if (kind === 'pdf') {
    return <iframe className="file-preview-pdf" src={src} title={fileName} referrerPolicy="no-referrer" />;
  }
  return <OfficeDocumentPreview kind={kind} src={src} fileName={fileName} />;
}
