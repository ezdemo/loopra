import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, ExternalLink, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { buildImageDownloadUrl, buildImageThumbnailUrl, imageDisplayName } from '../markdown-images';

export type ImagePreviewItem = {
  src: string;
  fullSrc?: string;
  downloadUrl?: string;
  externalUrl?: string;
  alt?: string;
  title?: string;
};

export type ImagePreviewOptions = {
  fullSrc?: string;
  downloadUrl?: string;
  externalUrl?: string;
  alt?: string;
  title?: string;
  items?: ImagePreviewItem[];
  index?: number;
};

export type ImagePreviewFn = (src: string, options?: ImagePreviewOptions) => void;

const ImagePreviewContext = createContext<ImagePreviewFn | null>(null);

// Returns null when no provider is mounted so callers can keep their default
// rendering (e.g. markdown images rendered outside the chat surface).
export function useImagePreview() {
  return useContext(ImagePreviewContext);
}

function triggerAnchorDownload(href: string, fileName: string, openBlank = false) {
  const anchor = document.createElement('a');
  anchor.href = href;
  if (fileName) anchor.download = fileName;
  if (openBlank) {
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
  }
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export async function downloadImage(url: string, fileName?: string) {
  if (!url) return;
  const target = buildImageDownloadUrl(url);
  const name = fileName || imageDisplayName(target);
  if (/^(?:data:|blob:)/i.test(target)) {
    triggerAnchorDownload(target, name);
    return;
  }
  // Workbench images (/api/files/image) need the X-Loopra-Key header that the
  // patched window.fetch adds. A plain <a href> download carries no header, so
  // the server answers 401 (the desktop WebView2 reports it as interrupt
  // reason 20, SERVER_UNAUTHORIZED). Download them through fetch and a blob.
  const authenticated = needsAuthenticatedFetch(target);
  let sameOrigin = false;
  try {
    const parsed = new URL(target, window.location.href);
    sameOrigin = parsed.origin === window.location.origin;
  } catch {
    sameOrigin = true;
  }
  if (sameOrigin && !authenticated) {
    triggerAnchorDownload(target, name);
    return;
  }
  try {
    const response = await fetch(target);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    triggerAnchorDownload(objectUrl, name);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
  } catch (error) {
    // Without the access key a direct link can only fail again.
    if (authenticated) {
      console.error('image download failed', error);
      return;
    }
    triggerAnchorDownload(target, name, true);
  }
}

function needsAuthenticatedFetch(url?: string): boolean {
  if (!url || /^(?:data:|blob:)/i.test(url)) return false;
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    return new URL(url, base).pathname.endsWith('/files/image');
  } catch {
    return false;
  }
}

function StripThumb({ item, active, index, onSelect }: {
  item: ImagePreviewItem;
  active: boolean;
  index: number;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const [blobUrl, setBlobUrl] = useState('');
  const localUrl = !item.src && needsAuthenticatedFetch(item.fullSrc) ? buildImageThumbnailUrl(item.fullSrc!, 160) : '';

  useEffect(() => {
    if (!localUrl) return;
    const controller = new AbortController();
    let objectUrl = '';
    void fetch(localUrl, { signal: controller.signal }).then(async response => {
      if (!response.ok || !/^image\/(?:png|jpeg|gif|webp|bmp|x-ms-bmp|avif)(?:;|$)/i.test(response.headers.get('Content-Type') || '')) return;
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setBlobUrl(objectUrl);
    }).catch(() => {});
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [localUrl]);

  const thumbSrc = item.src || (!needsAuthenticatedFetch(item.fullSrc) ? item.fullSrc || '' : blobUrl);
  const label = item.alt || item.title || `${t('image.previewTitle')} ${index + 1}`;
  return (
    <button
      type="button"
      className={`image-preview-strip-item${active ? ' is-active' : ''}`}
      aria-label={label}
      aria-current={active ? 'true' : undefined}
      onClick={onSelect}
    >
      {thumbSrc ? <img src={thumbSrc} alt="" data-native-context-menu loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <span className="image-preview-strip-placeholder">{index + 1}</span>}
    </button>
  );
}

// Lightbox overlay with album navigation, progressive full-resolution upgrade,
// zoom toggle, and original-file download (Portal to body).
export function ImagePreviewProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [gallery, setGallery] = useState<{ items: ImagePreviewItem[]; index: number } | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadedFull, setLoadedFull] = useState<{ key: string; url?: string; error?: boolean }>();

  const close = useCallback(() => {
    setGallery(null);
    setZoomed(false);
  }, []);

  const preview = useCallback<ImagePreviewFn>((next, options) => {
    if (options?.items && options.items.length > 0) {
      const clamped = Math.max(0, Math.min(options.index ?? 0, options.items.length - 1));
      setGallery({ items: options.items, index: clamped });
      setZoomed(false);
      setAttempt(0);
      return;
    }
    if (!next && !options?.fullSrc) return;
    setGallery({
      items: [{
        src: next,
        fullSrc: options?.fullSrc,
        downloadUrl: options?.downloadUrl,
        externalUrl: options?.externalUrl,
        alt: options?.alt,
        title: options?.title,
      }],
      index: 0,
    });
    setZoomed(false);
    setAttempt(0);
  }, []);

  const step = useCallback((delta: number) => {
    setGallery(current => {
      if (!current || current.items.length <= 1) return current;
      const count = current.items.length;
      return { ...current, index: (current.index + delta + count) % count };
    });
    setZoomed(false);
    setAttempt(0);
  }, []);

  const selectIndex = useCallback((index: number) => {
    setGallery(current => {
      if (!current || index < 0 || index >= current.items.length) return current;
      return { ...current, index };
    });
    setZoomed(false);
    setAttempt(0);
  }, []);

  const current = gallery ? gallery.items[gallery.index] : null;
  const fetchFullUrl = current && needsAuthenticatedFetch(current.fullSrc) ? current.fullSrc! : '';
  const fetchKey = fetchFullUrl ? `${fetchFullUrl}:${attempt}` : '';

  useEffect(() => {
    if (!fetchFullUrl || !fetchKey) return;
    const controller = new AbortController();
    let objectUrl = '';
    void fetch(fetchFullUrl, { signal: controller.signal }).then(async response => {
      if (!response.ok || !/^image\/(?:png|jpeg|gif|webp|bmp|x-ms-bmp|avif)(?:;|$)/i.test(response.headers.get('Content-Type') || '')) {
        throw new Error('image unavailable');
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setLoadedFull({ key: fetchKey, url: objectUrl });
    }).catch(() => {
      if (!controller.signal.aborted) setLoadedFull({ key: fetchKey, error: true });
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fetchFullUrl, fetchKey]);

  useEffect(() => {
    if (!gallery) return;
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'ArrowLeft' && gallery.items.length > 1) {
        event.preventDefault();
        step(-1);
      } else if (event.key === 'ArrowRight' && gallery.items.length > 1) {
        event.preventDefault();
        step(1);
      }
    };
    window.addEventListener('keydown', onKeydown, true);
    return () => window.removeEventListener('keydown', onKeydown, true);
  }, [gallery, close, step]);

  const activeFull = loadedFull?.key === fetchKey ? loadedFull : undefined;
  const directFull = current && current.fullSrc && !needsAuthenticatedFetch(current.fullSrc) ? current.fullSrc : '';
  const displaySrc = activeFull?.url || directFull || current?.src || '';
  const downloadTarget = current ? (current.downloadUrl || current.fullSrc || displaySrc) : '';
  const displayTitle = current
    ? (current.title?.trim() || current.alt?.trim() || imageDisplayName(downloadTarget || displaySrc))
    : '';
  const externalUrl = current?.externalUrl || (current && /^https?:\/\//i.test(displaySrc) && !needsAuthenticatedFetch(displaySrc) ? displaySrc : undefined);
  const total = gallery?.items.length ?? 0;
  const currentIndex = gallery?.index ?? 0;

  return (
    <ImagePreviewContext.Provider value={preview}>
      {children}
      {gallery && current && createPortal(
        <div
          className="image-preview-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={t('image.previewTitle')}
          onClick={event => { if (event.target === event.currentTarget) close(); }}
        >
          <header className="image-preview-topbar">
            <div className="image-preview-meta">
              {total > 1 && <span className="image-preview-counter">{currentIndex + 1} / {total}</span>}
              {displayTitle && <span className="image-preview-name" title={displayTitle}>{displayTitle}</span>}
            </div>
            <div className="image-preview-actions">
              {displaySrc && (
                <button
                  type="button"
                  className="image-preview-btn is-icon"
                  title={zoomed ? t('image.zoomOut') : t('image.zoomIn')}
                  aria-label={zoomed ? t('image.zoomOut') : t('image.zoomIn')}
                  onClick={() => setZoomed(value => !value)}
                >
                  {zoomed ? <ZoomOut size="1rem" /> : <ZoomIn size="1rem" />}
                </button>
              )}
              {downloadTarget && (
                <button
                  type="button"
                  className="image-preview-btn"
                  title={t('image.download')}
                  aria-label={t('image.download')}
                  onClick={() => void downloadImage(downloadTarget, imageDisplayName(downloadTarget, displayTitle))}
                >
                  <Download size="0.9375rem" />
                  <span>{t('image.download')}</span>
                </button>
              )}
              {externalUrl && (
                <a
                  className="image-preview-btn is-icon"
                  href={externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={t('image.openExternal')}
                  aria-label={t('image.openExternal')}
                >
                  <ExternalLink size="0.9375rem" />
                </a>
              )}
              <button
                type="button"
                className="image-preview-close"
                aria-label={t('image.close')}
                title={t('image.close')}
                onClick={close}
              >
                <X size="1.125rem" />
              </button>
            </div>
          </header>

          <div
            className={`image-preview-stage${zoomed ? ' is-zoomed' : ''}`}
            onClick={event => { if (event.target === event.currentTarget) close(); }}
          >
            {total > 1 && (
              <button
                type="button"
                className="image-preview-nav is-prev"
                aria-label={t('image.prev')}
                title={t('image.prev')}
                onClick={event => { event.stopPropagation(); step(-1); }}
              >
                <ChevronLeft size="1.375rem" />
              </button>
            )}

            {displaySrc ? (
              <img
                className={`image-preview-full${zoomed ? ' is-zoomed' : ''}`}
                src={displaySrc}
                alt={current.alt || t('image.previewTitle')}
                decoding="async"
                referrerPolicy="no-referrer"
                onClick={event => { event.stopPropagation(); setZoomed(value => !value); }}
              />
            ) : (
              <div className="image-preview-status" role="status">
                {activeFull?.error ? (
                  <>
                    <span>{t('image.loadFailed')}</span>
                    <button type="button" className="image-preview-btn" onClick={() => setAttempt(value => value + 1)}>
                      {t('image.retry')}
                    </button>
                  </>
                ) : (
                  <span>{t('image.loading')}</span>
                )}
              </div>
            )}

            {total > 1 && (
              <button
                type="button"
                className="image-preview-nav is-next"
                aria-label={t('image.next')}
                title={t('image.next')}
                onClick={event => { event.stopPropagation(); step(1); }}
              >
                <ChevronRight size="1.375rem" />
              </button>
            )}
          </div>

          {total > 1 && (
            <div className="image-preview-strip" role="list" aria-label={t('image.galleryLabel', { count: total })}>
              {gallery.items.map((item, idx) => (
                <StripThumb
                  key={`${item.fullSrc || item.src}-${idx}`}
                  item={item}
                  active={idx === currentIndex}
                  index={idx}
                  onSelect={() => selectIndex(idx)}
                />
              ))}
            </div>
          )}
        </div>,
        document.body,
      )}
    </ImagePreviewContext.Provider>
  );
}
