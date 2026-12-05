// Images also use bare filenames, spaces and non-ASCII paths, unlike file links.
export const LOCAL_IMAGE_SCHEME = 'loopra-image:';

export function localImagePath(source: string): string | null {
  let path = source;
  if (path.startsWith(LOCAL_IMAGE_SCHEME)) {
    try { path = decodeURIComponent(path.slice(LOCAL_IMAGE_SCHEME.length)); }
    catch { return null; }
  }
  if (!path.trim() || /[\u0000-\u001f\u007f]/.test(path) || /^[\\/]{2}/.test(path)) return null;
  path = path.replace(/\\/g, '/').replace(/^\/(?=[A-Za-z]:\/)/, '');
  if (!/^[A-Za-z]:\//.test(path) && /^[A-Za-z][\w+.-]*:/.test(path)) return null;
  if (/^[?#]/.test(path)) return null;
  return path;
}

export function isDirectImage(source: string): boolean {
  return /^https?:\/\//i.test(source) || /^data:image\/(?:png|jpeg|gif|webp|bmp|x-ms-bmp|avif);base64,[a-z0-9+/=]+$/i.test(source);
}

type MarkdownNode = {
  type: string; url?: string; children?: MarkdownNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
};

const MARKDOWN_PUNCTUATION = /[\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e]/;

function originalWindowsDestination(markdown: string, url: string): string | null {
  for (const opening of markdown.matchAll(/(?:\]\(|\]:)\s*<?/g)) {
    const start = opening.index + opening[0].length;
    let offset = start, index = 0;
    // Walk the raw spelling alongside the parsed URL, undoing only the escapes
    // CommonMark consumes while retaining the original directory separators.
    for (; index < url.length; index++, offset++) {
      if (markdown[offset] === '\\' && MARKDOWN_PUNCTUATION.test(markdown[offset + 1] || '')) offset++;
      if (markdown[offset] !== url[index]) break;
    }
    if (index === url.length && (offset === markdown.length || /[\s)>]/.test(markdown[offset]))) return markdown.slice(start, offset);
  }
  return null;
}

// CommonMark consumes backslashes before punctuation, so `C:\user\.loopra`
// becomes `C:\user.loopra` before rehype sees it. Recover only parsed Windows
// image and reference destinations from their source, leaving code and escaped
// image syntax alone. Shared definitions remain usable as ordinary file links.
export function remarkLocalImages() {
  return (tree: MarkdownNode, file: { value: unknown }) => {
    const source = String(file.value);
    const visit = (node: MarkdownNode) => {
      if ((node.type === 'image' || node.type === 'definition') && node.url && /^\/?[A-Za-z]:/.test(node.url)) {
        const start = node.position?.start.offset, end = node.position?.end.offset;
        if (start !== undefined && end !== undefined) {
          const raw = originalWindowsDestination(source.slice(start, end), node.url);
          if (raw && /^\/?[A-Za-z]:\\/.test(raw)) node.url = raw.replace(/\\+/g, '/');
        }
      }
      for (const child of node.children || []) visit(child);
    };
    visit(tree);
  };
}

type HastNode = { type?: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] };

export const IMAGE_GALLERY_ATTR = 'data-loopra-gallery';

export type MarkdownGalleryImage = {
  src: string;
  alt: string;
  title?: string;
};

const DATA_IMAGE_EXT: Record<string, string> = {
  png: 'png',
  jpeg: 'jpg',
  jpg: 'jpg',
  gif: 'gif',
  webp: 'webp',
  bmp: 'bmp',
  'x-ms-bmp': 'bmp',
  avif: 'avif',
};

const NON_IMAGE_MEDIA_EXT = /\.(?:mp4|m4v|webm|mov|ogv|mkv|mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)(?:[?#]|$)/i;

export function buildImageThumbnailUrl(url: string, maxWidth: number): string {
  if (!url || maxWidth <= 0 || /^(?:data:|blob:)/i.test(url)) return url;
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const parsed = new URL(url, base);
    if (parsed.pathname.endsWith('/files/image')) {
      parsed.searchParams.set('w', String(Math.round(maxWidth)));
      return /^https?:\/\//i.test(url) ? parsed.href : `${parsed.pathname}${parsed.search}`;
    }
  } catch { /* keep original */ }
  return url;
}

export function buildImageDownloadUrl(url: string): string {
  if (!url || /^(?:data:|blob:)/i.test(url)) return url;
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const parsed = new URL(url, base);
    if (parsed.pathname.endsWith('/files/image')) {
      parsed.searchParams.delete('w');
      parsed.searchParams.set('download', '1');
      return /^https?:\/\//i.test(url) ? parsed.href : `${parsed.pathname}${parsed.search}`;
    }
  } catch { /* keep original */ }
  return url;
}

export function imageDisplayName(source: string, fallback = ''): string {
  const cleanFallback = fallback.trim();
  let candidate = source.trim();
  const dataMatch = /^data:image\/([a-z0-9.+-]+);/i.exec(candidate);
  if (dataMatch) {
    const ext = DATA_IMAGE_EXT[dataMatch[1].toLowerCase()] || 'png';
    if (cleanFallback) return /\.[a-z0-9]{2,5}$/i.test(cleanFallback) ? cleanFallback : `${cleanFallback}.${ext}`;
    return `image.${ext}`;
  }
  if (/^https?:\/\//i.test(candidate) || candidate.startsWith('/')) {
    try {
      const parsed = new URL(candidate, 'http://localhost');
      const queryPath = parsed.pathname.endsWith('/files/image') ? parsed.searchParams.get('path') : null;
      candidate = queryPath || parsed.pathname;
    } catch { /* fall through */ }
  } else {
    candidate = localImagePath(candidate) || candidate;
  }
  const segment = candidate.split(/[?#]/, 1)[0].split(/[\\/]/).filter(Boolean).pop() || '';
  if (segment) {
    try { return decodeURIComponent(segment); } catch { return segment; }
  }
  return cleanFallback || 'image';
}

// Protect drive letters before sanitizing; the private scheme never reaches an
// img element. Markdown URI escaping is decoded once, then encoded for transport.
export function rehypeLocalImages() {
  const visit = (node: HastNode) => {
    const src = node.properties?.src;
    if (node.type === 'element' && node.tagName === 'img' && typeof src === 'string' && !isDirectImage(src)) {
      let decoded = src;
      if (!src.startsWith(LOCAL_IMAGE_SCHEME)) {
        try { decoded = decodeURIComponent(src); } catch { /* A literal percent is a valid filename character. */ }
      }
      const path = localImagePath(decoded);
      node.properties!.src = path === null ? '' : `${LOCAL_IMAGE_SCHEME}${encodeURIComponent(path)}`;
    }
    for (const child of node.children || []) visit(child);
  };
  return (tree: HastNode) => visit(tree);
}

const GALLERY_CONTAINERS = new Set(['div', 'blockquote', 'li', 'section', 'article', 'details']);

function isWhitespaceText(node: HastNode): boolean {
  return node.type === 'text' && !(node.value || '').trim();
}

function defaultIsMediaSource(src: string): boolean {
  if (/^(?:loopra-media:|data:(?:video|audio)\/)/i.test(src)) return true;
  let decoded = src.replace(/^loopra-image:/i, '');
  try { decoded = decodeURIComponent(decoded); } catch { /* keep literal */ }
  return NON_IMAGE_MEDIA_EXT.test(decoded);
}

function galleryImageFromNode(node: HastNode, isMedia: (src: string) => boolean): MarkdownGalleryImage | null {
  if (node.type !== 'element' || node.tagName !== 'img') return null;
  const src = typeof node.properties?.src === 'string' ? node.properties.src.trim() : '';
  if (!src || isMedia(src)) return null;
  const alt = typeof node.properties?.alt === 'string' ? node.properties.alt : '';
  const title = typeof node.properties?.title === 'string' && node.properties.title ? node.properties.title : undefined;
  return title ? { src, alt, title } : { src, alt };
}

function extractImageOnlyBlock(node: HastNode, isMedia: (src: string) => boolean): MarkdownGalleryImage[] | null {
  const single = galleryImageFromNode(node, isMedia);
  if (single) return [single];
  if (node.type !== 'element' || node.tagName !== 'p') return null;
  const images: MarkdownGalleryImage[] = [];
  for (const child of node.children || []) {
    if (isWhitespaceText(child)) continue;
    if (child.type === 'element' && child.tagName === 'br') continue;
    const img = galleryImageFromNode(child, isMedia);
    if (!img) return null;
    images.push(img);
  }
  return images.length > 0 ? images : null;
}

// Group consecutive image-only blocks (2+ images in one paragraph or across
// adjacent paragraphs) into a single gallery node so large image bursts render
// as a compact album grid instead of a tall vertical stack.
export function rehypeImageGallery(options?: { isMedia?: (src: string) => boolean }) {
  const isMedia = options?.isMedia ?? defaultIsMediaSource;
  const visit = (node: HastNode) => {
    const children = node.children;
    if (!children || children.length === 0) return;

    const canGroup = node.type === 'root' || (node.type === 'element' && GALLERY_CONTAINERS.has(node.tagName || ''));
    if (canGroup) {
      const next: HastNode[] = [];
      let i = 0;
      while (i < children.length) {
        const firstImages = extractImageOnlyBlock(children[i], isMedia);
        if (!firstImages) {
          visit(children[i]);
          next.push(children[i]);
          i += 1;
          continue;
        }
        const collected: MarkdownGalleryImage[] = [...firstImages];
        let lastImageBlockIndex = i;
        let j = i + 1;
        while (j < children.length) {
          if (isWhitespaceText(children[j])) {
            j += 1;
            continue;
          }
          const more = extractImageOnlyBlock(children[j], isMedia);
          if (!more) break;
          collected.push(...more);
          lastImageBlockIndex = j;
          j += 1;
        }
        if (collected.length >= 2) {
          next.push({
            type: 'element',
            tagName: 'div',
            properties: { [IMAGE_GALLERY_ATTR]: JSON.stringify(collected) },
            children: [],
          });
          i = lastImageBlockIndex + 1;
        } else {
          next.push(children[i]);
          i += 1;
        }
      }
      node.children = next;
      return;
    }

    for (const child of children) visit(child);
  };
  return (tree: HastNode) => visit(tree);
}

export function parseGalleryItems(raw: unknown): MarkdownGalleryImage[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const items: MarkdownGalleryImage[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      if (typeof record.src !== 'string' || !record.src) continue;
      items.push({
        src: record.src,
        alt: typeof record.alt === 'string' ? record.alt : '',
        title: typeof record.title === 'string' && record.title ? record.title : undefined,
      });
    }
    return items;
  } catch {
    return [];
  }
}
