export const LOCAL_MEDIA_SCHEME = 'loopra-media:';

export type MediaKind = 'video' | 'audio';

export const VIDEO_EXTENSIONS = new Set([
  'mp4', 'm4v', 'webm', 'mov', 'ogv', 'mkv',
]);

export const AUDIO_EXTENSIONS = new Set([
  'mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba',
]);

export function isDirectMedia(source: string): boolean {
  return /^https?:\/\//i.test(source) || /^data:(?:video|audio)\/[\w.+-]+;base64,[a-z0-9+/=]+$/i.test(source);
}

function extensionOf(value: string): string {
  const clean = value.split(/[?#]/, 1)[0].replace(/:\d+(?:-\d+)?$/, '');
  const base = clean.split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function mediaKindFromExtension(ext: string): MediaKind | null {
  const lower = ext.toLowerCase();
  if (VIDEO_EXTENSIONS.has(lower)) return 'video';
  if (AUDIO_EXTENSIONS.has(lower)) return 'audio';
  return null;
}

export function mediaKindFromSource(source?: string): MediaKind | null {
  if (!source) return null;
  const trimmed = source.trim();
  if (!trimmed) return null;
  if (/^data:video\//i.test(trimmed)) return 'video';
  if (/^data:audio\//i.test(trimmed)) return 'audio';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return mediaKindFromExtension(extensionOf(parsed.pathname));
    } catch {
      return null;
    }
  }
  const stripped = trimmed
    .replace(/^loopra-(?:media|file|image):/i, '');
  let decoded = stripped;
  try { decoded = decodeURIComponent(stripped); } catch { /* keep literal */ }
  return mediaKindFromExtension(extensionOf(decoded));
}

export function localMediaPath(source: string): string | null {
  let path = source;
  if (path.startsWith(LOCAL_MEDIA_SCHEME)) {
    try { path = decodeURIComponent(path.slice(LOCAL_MEDIA_SCHEME.length)); }
    catch { return null; }
  } else if (path.startsWith('loopra-file:')) {
    path = path.slice('loopra-file:'.length).replace(/:\d+(?:-\d+)?$/, '');
  } else if (path.startsWith('loopra-image:')) {
    try { path = decodeURIComponent(path.slice('loopra-image:'.length)); }
    catch { return null; }
  }
  if (!path.trim() || /[\u0000-\u001f\u007f]/.test(path) || /^[\\/]{2}/.test(path)) return null;
  path = path.replace(/\\/g, '/').replace(/^\/(?=[A-Za-z]:\/)/, '');
  if (!/^[A-Za-z]:\//.test(path) && /^[A-Za-z][\w+.-]*:/.test(path)) return null;
  if (/^[?#]/.test(path)) return null;
  return path;
}

export function mediaDisplayName(source: string, fallback = ''): string {
  const cleanFallback = fallback.trim();
  let candidate = source.trim();
  if (/^data:/i.test(candidate)) {
    return cleanFallback || (mediaKindFromSource(candidate) === 'audio' ? 'audio' : 'video');
  }
  if (/^https?:\/\//i.test(candidate) || candidate.startsWith('/')) {
    try {
      const parsed = new URL(candidate, 'http://localhost');
      const queryPath = parsed.pathname.endsWith('/files/media') ? parsed.searchParams.get('path') : null;
      candidate = queryPath || parsed.pathname;
    } catch { /* fall through */ }
  } else {
    candidate = localMediaPath(candidate) || candidate;
  }
  const segment = candidate.split(/[?#]/, 1)[0].split(/[\\/]/).filter(Boolean).pop() || '';
  if (segment) {
    try { return decodeURIComponent(segment); } catch { return segment; }
  }
  return cleanFallback || 'media';
}

export function buildMediaDownloadUrl(url: string): string {
  if (!url || /^data:|^blob:/i.test(url)) return url;
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const parsed = new URL(url, base);
    if (parsed.pathname.endsWith('/files/media')) {
      parsed.searchParams.set('download', '1');
      return /^https?:\/\//i.test(url) ? parsed.href : `${parsed.pathname}${parsed.search}`;
    }
  } catch { /* keep original */ }
  return url;
}

type HastNode = { type?: string; tagName?: string; properties?: Record<string, unknown>; children?: HastNode[] };

// Protect local media paths on <video>, <audio>, and <source> before rehype-sanitize.
export function rehypeLocalMedia() {
  const visit = (node: HastNode) => {
    const src = node.properties?.src;
    if (
      node.type === 'element'
      && (node.tagName === 'video' || node.tagName === 'audio' || node.tagName === 'source')
      && typeof src === 'string'
      && !isDirectMedia(src)
    ) {
      let decoded = src;
      if (!src.startsWith(LOCAL_MEDIA_SCHEME)) {
        try { decoded = decodeURIComponent(src); } catch { /* literal percent in filename */ }
      }
      const path = localMediaPath(decoded);
      node.properties!.src = path === null ? '' : `${LOCAL_MEDIA_SCHEME}${encodeURIComponent(path)}`;
    }
    for (const child of node.children || []) visit(child);
  };
  return (tree: HastNode) => visit(tree);
}
