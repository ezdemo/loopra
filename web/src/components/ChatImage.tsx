import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LoopraClient } from '../backend';
import { buildImageDownloadUrl, buildImageThumbnailUrl, imageDisplayName, isDirectImage, localImagePath } from '../markdown-images';
import { useImagePreview } from './ImagePreview';

const ImageSourceContext = createContext<((path: string) => string) | null>(null);
export const ImageSourceProvider = ImageSourceContext.Provider;

export function useImageSource() {
  return useContext(ImageSourceContext);
}

export function SessionImageSourceProvider({ api, workspaceHash, sessionName = '', children }: {
  api: LoopraClient; workspaceHash: string; sessionName?: string; children: ReactNode;
}) {
  const resolve = useCallback((path: string) => api.assetUrl(`/files/image?${new URLSearchParams({ path, workspaceHash, sessionName })}`), [api, workspaceHash, sessionName]);
  return <ImageSourceProvider value={resolve}>{children}</ImageSourceProvider>;
}

export default function ChatImage({
  source = '',
  alt = '',
  title,
  className = 'markdown-image-button',
  thumbnailWidth = 960,
  onOpen,
  onLoaded,
  overlay,
  ariaLabel,
}: {
  source?: string;
  alt?: string;
  title?: string;
  className?: string;
  thumbnailWidth?: number;
  onOpen?: (resolvedSrc: string, meta: { resized: boolean; originalUrl: string }) => void;
  onLoaded?: (resolvedSrc: string, resized: boolean) => void;
  overlay?: ReactNode;
  ariaLabel?: string;
}) {
  const { t } = useTranslation();
  const preview = useImagePreview();
  const resolve = useContext(ImageSourceContext);
  const direct = isDirectImage(source);
  const path = direct ? null : localImagePath(source);
  const originalRequest = direct ? source : path !== null && resolve ? resolve(path) : '';
  const request = direct || !originalRequest ? originalRequest : buildImageThumbnailUrl(originalRequest, thumbnailWidth);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ request: string; attempt: number; url?: string; resized?: boolean; error?: boolean }>();
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  useEffect(() => {
    if (direct || !request) return;
    const controller = new AbortController();
    let objectUrl = '';
    void fetch(request, { signal: controller.signal }).then(async response => {
      if (!response.ok || !/^image\/(?:png|jpeg|gif|webp|bmp|x-ms-bmp|avif)(?:;|$)/i.test(response.headers.get('Content-Type') || '')) throw new Error('图片不可读取');
      const resized = response.headers.get('X-Loopra-Image-Resized') === '1';
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setLoaded({ request, attempt, url: objectUrl, resized });
      onLoadedRef.current?.(objectUrl, resized);
    }).catch(() => { if (!controller.signal.aborted) setLoaded({ request, attempt, error: true }); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [request, direct, attempt]);

  const state = loaded?.request === request && loaded.attempt === attempt ? loaded : undefined;
  const failed = !request || state?.error;
  const src = failed ? '' : direct ? request : state?.url;
  if (!src) {
    return (
      <span className="chat-image-state" role="status">
        {failed ? t('image.loadFailed') : t('image.loading')}
        {failed && request && <button type="button" onClick={() => setAttempt(value => value + 1)}>{t('image.retry')}</button>}
      </span>
    );
  }
  const image = (
    <img
      key={`${request}:${attempt}`}
      src={src}
      alt={alt}
      data-native-context-menu
      title={title}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setLoaded({ request, attempt, error: true })}
    />
  );
  if (!preview && !onOpen) {
    return overlay ? <span className="chat-image-static">{image}{overlay}</span> : image;
  }
  const handleClick = () => {
    if (onOpen) {
      onOpen(src, { resized: Boolean(state?.resized), originalUrl: originalRequest });
      return;
    }
    preview?.(src, {
      fullSrc: !direct && state?.resized ? originalRequest : undefined,
      downloadUrl: direct ? src : buildImageDownloadUrl(originalRequest),
      externalUrl: direct && /^https?:\/\//i.test(src) ? src : undefined,
      alt,
      title: imageDisplayName(source, title || alt),
    });
  };
  return (
    <button
      type="button"
      className={className}
      aria-label={ariaLabel || (alt ? `放大图片：${alt}` : '放大图片')}
      title={title || '放大图片'}
      onClick={handleClick}
    >
      {image}
      {overlay}
    </button>
  );
}
