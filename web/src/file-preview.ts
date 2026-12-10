import { mediaKindFromSource, type MediaKind } from './markdown-media';

export type FilePreviewKind = 'image' | MediaKind | 'pdf' | 'docx' | 'xlsx' | 'pptx';

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg']);
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'docx', 'xlsx', 'pptx']);

function extensionOf(path: string): string {
  const clean = path.split(/[?#]/, 1)[0].replace(/\\/g, '/');
  const base = clean.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function filePreviewKind(path: string): FilePreviewKind | null {
  const ext = extensionOf(path);
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  const mediaKind = mediaKindFromSource(path);
  if (mediaKind) return mediaKind;
  if (DOCUMENT_EXTENSIONS.has(ext)) return ext as 'pdf' | 'docx' | 'xlsx' | 'pptx';
  return null;
}

export function isOfficeDocumentKind(kind: FilePreviewKind | null): boolean {
  return kind === 'pdf' || kind === 'docx' || kind === 'xlsx' || kind === 'pptx';
}
