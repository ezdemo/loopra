import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Download, ExternalLink, Film, Music, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LoopraClient } from '../backend';
import { mediaDisplayName, type MediaKind } from '../markdown-media';
import XgMediaPlayer, { downloadMedia } from './XgMediaPlayer';

export type MediaPreviewItem = {
  src: string;
  kind: MediaKind;
  title?: string;
  downloadUrl?: string;
  externalUrl?: string;
};

const MediaPreviewContext = createContext<((item: MediaPreviewItem) => void) | null>(null);
const MediaSourceContext = createContext<((path: string) => string) | null>(null);

export const MediaSourceProvider = MediaSourceContext.Provider;

export function useMediaPreview() {
  return useContext(MediaPreviewContext);
}

export function useMediaSource() {
  return useContext(MediaSourceContext);
}

export function SessionMediaSourceProvider({ api, workspaceHash, sessionName = '', children }: {
  api: LoopraClient; workspaceHash: string; sessionName?: string; children: ReactNode;
}) {
  const resolve = useCallback(
    (path: string) => api.assetUrl(`/files/media?${new URLSearchParams({ path, workspaceHash, sessionName })}`),
    [api, workspaceHash, sessionName],
  );
  return <MediaSourceProvider value={resolve}>{children}</MediaSourceProvider>;
}

export function MediaPreviewProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [item, setItem] = useState<MediaPreviewItem | null>(null);
  const close = useCallback(() => setItem(null), []);
  const preview = useCallback((next: MediaPreviewItem) => {
    if (next?.src) setItem(next);
  }, []);

  useEffect(() => {
    if (!item) return;
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKeydown, true);
    return () => window.removeEventListener('keydown', onKeydown, true);
  }, [item, close]);

  const title = item ? (item.title?.trim() || mediaDisplayName(item.src)) : '';
  const downloadTarget = item ? (item.downloadUrl || item.src) : '';

  return (
    <MediaPreviewContext.Provider value={preview}>
      {children}
      {item && createPortal(
        <div
          className="media-preview-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={item.kind === 'audio' ? t('media.audioTitle') : t('media.videoTitle')}
          onClick={event => { if (event.target === event.currentTarget) close(); }}
        >
          <div className={`media-preview-dialog is-${item.kind}`}>
            <header className="media-preview-header">
              <div className="media-preview-title">
                {item.kind === 'audio' ? <Music size="1rem" aria-hidden="true" /> : <Film size="1rem" aria-hidden="true" />}
                <span title={title}>{title}</span>
              </div>
              <div className="media-preview-actions">
                <button
                  type="button"
                  className="media-preview-btn"
                  title={t('media.download')}
                  aria-label={t('media.download')}
                  onClick={() => void downloadMedia(downloadTarget, title)}
                >
                  <Download size="0.9375rem" />
                  <span>{t('media.download')}</span>
                </button>
                {item.externalUrl && (
                  <a
                    className="media-preview-btn"
                    href={item.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={t('media.openExternal')}
                    aria-label={t('media.openExternal')}
                  >
                    <ExternalLink size="0.9375rem" />
                  </a>
                )}
                <button
                  type="button"
                  className="media-preview-btn is-icon"
                  title={t('media.close')}
                  aria-label={t('media.close')}
                  onClick={close}
                >
                  <X size="1rem" />
                </button>
              </div>
            </header>
            <div className="media-preview-body">
              <XgMediaPlayer
                src={item.src}
                kind={item.kind}
                fileName={title}
                downloadUrl={downloadTarget}
                autoplay
                keyboard
              />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </MediaPreviewContext.Provider>
  );
}
