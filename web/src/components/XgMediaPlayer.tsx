import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildMediaDownloadUrl, mediaDisplayName, type MediaKind } from '../markdown-media';

type XgPlayerInstance = {
  destroy: (isDelDom?: boolean) => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  getPlugin?: (name: string) => { download?: (event?: Event) => void; _handler?: (event?: Event) => void; unbind?: (events: string[], handler?: (event?: Event) => void) => void; bind?: (events: string[], handler: (event?: Event) => void) => void } | undefined;
};

type XgPlayerCtor = new (config: Record<string, unknown>) => XgPlayerInstance;

let xgplayerLoader: Promise<XgPlayerCtor> | null = null;

function loadXgPlayer(): Promise<XgPlayerCtor> {
  if (!xgplayerLoader) {
    xgplayerLoader = Promise.all([
      import('xgplayer'),
      import('xgplayer/dist/index.min.css'),
    ]).then(([mod]) => (mod.default ?? mod) as unknown as XgPlayerCtor);
  }
  return xgplayerLoader;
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

/**
 * Reliable media download:
 * - Local Loopra `/api/files/media` URLs stream directly via `?download=1`
 *   (Content-Disposition: attachment) with zero RAM buffering.
 * - `data:` / `blob:` URLs download directly via anchor.
 * - External URLs try fetch->blob when CORS permits, falling back to anchor download.
 */
export async function downloadMedia(url: string, fileName?: string) {
  if (!url) return;
  const name = fileName || mediaDisplayName(url);
  const target = buildMediaDownloadUrl(url);
  if (/^(?:data:|blob:)/i.test(target)) {
    triggerAnchorDownload(target, name);
    return;
  }
  let sameOrigin = false;
  try {
    const parsed = new URL(target, window.location.href);
    sameOrigin = parsed.origin === window.location.origin;
  } catch { /* treat as relative */ sameOrigin = true; }
  if (sameOrigin) {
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
  } catch {
    triggerAnchorDownload(target, name, true);
  }
}

export type XgMediaPlayerProps = {
  src: string;
  kind: MediaKind;
  fileName?: string;
  downloadUrl?: string;
  poster?: string;
  autoplay?: boolean;
  keyboard?: boolean;
  className?: string;
};

export default function XgMediaPlayer({
  src,
  kind,
  fileName,
  downloadUrl,
  poster,
  autoplay = false,
  keyboard = false,
  className = '',
}: XgMediaPlayerProps) {
  const { t, i18n } = useTranslation();
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const resolvedName = fileName || mediaDisplayName(src);
  const resolvedDownload = downloadUrl || src;

  useEffect(() => {
    let disposed = false;
    let instance: XgPlayerInstance | null = null;
    const host = hostRef.current;
    if (!host || !src) return;
    setStatus('loading');
    host.innerHTML = '';

    void loadXgPlayer().then(Player => {
      if (disposed || !hostRef.current) return;
      const isAudio = kind === 'audio';
      const lang = i18n.language?.toLowerCase().startsWith('en') ? 'en' : 'zh-cn';
      const player = new Player({
        el: hostRef.current,
        url: src,
        mediaType: isAudio ? 'audio' : 'video',
        lang,
        poster: !isAudio && poster ? poster : undefined,
        autoplay,
        playsinline: true,
        videoInit: !isAudio,
        videoFillMode: 'contain',
        width: '100%',
        height: isAudio ? 52 : '100%',
        volume: 0.8,
        playbackRate: [0.5, 0.75, 1, 1.25, 1.5, 2],
        download: true,
        pip: !isAudio,
        cssFullscreen: false,
        screenShot: false,
        rotate: false,
        keyShortcut: keyboard,
        closeVideoClick: isAudio,
        closeVideoDblclick: isAudio,
        controls: isAudio ? { mode: 'bottom', autoHide: false } : true,
        ignores: isAudio
          ? ['fullscreen', 'cssfullscreen', 'pip', 'screenShot', 'rotate', 'poster', 'start', 'replay']
          : ['cssfullscreen', 'screenShot', 'rotate'],
        commonStyle: {
          progressColor: 'rgba(255, 255, 255, 0.28)',
          playedColor: '#ffffff',
          cachedColor: 'rgba(255, 255, 255, 0.45)',
          volumeColor: '#ffffff',
        },
      });
      instance = player;

      // Replace xgplayer's XHR-only download handler with our streaming/CORS-safe helper.
      const downloadPlugin = player.getPlugin?.('download');
      if (downloadPlugin?.unbind && downloadPlugin?.bind) {
        const customDownload = (event?: Event) => {
          event?.preventDefault();
          event?.stopPropagation();
          void downloadMedia(resolvedDownload, resolvedName);
        };
        downloadPlugin.unbind(['click', 'touchend'], downloadPlugin._handler);
        downloadPlugin._handler = customDownload;
        downloadPlugin.download = customDownload;
        downloadPlugin.bind(['click', 'touchend'], customDownload);
      }

      player.on('error', () => {
        if (!disposed) setStatus('error');
      });
      setStatus('ready');
    }).catch(() => {
      if (!disposed) setStatus('error');
    });

    return () => {
      disposed = true;
      try { instance?.destroy(true); } catch { /* ignore cleanup error */ }
      instance = null;
    };
  }, [src, kind, poster, autoplay, keyboard, resolvedDownload, resolvedName, i18n.language, attempt]);

  return (
    <div className={`xg-media-player is-${kind}${className ? ` ${className}` : ''}`}>
      <div className="xg-media-host" ref={hostRef} />
      {status === 'loading' && (
        <div className="xg-media-status" role="status">{t('media.loading')}</div>
      )}
      {status === 'error' && (
        <div className="xg-media-status is-error" role="alert">
          <span>{t('media.loadFailed')}</span>
          <button type="button" onClick={() => setAttempt(v => v + 1)}>{t('media.retry')}</button>
        </div>
      )}
    </div>
  );
}
