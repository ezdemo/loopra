import { Download, Film, Maximize2, Music } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isDirectMedia, localMediaPath, mediaDisplayName, type MediaKind } from '../markdown-media';
import { useMediaPreview, useMediaSource } from './MediaPreview';
import XgMediaPlayer, { downloadMedia } from './XgMediaPlayer';

export default function ChatMedia({
  source = '',
  kind,
  title = '',
  poster,
}: {
  source?: string;
  kind: MediaKind;
  title?: string;
  poster?: string;
}) {
  const { t } = useTranslation();
  const preview = useMediaPreview();
  const resolve = useMediaSource();
  const direct = isDirectMedia(source);
  const path = direct ? null : localMediaPath(source);
  const url = direct ? source : path !== null && resolve ? resolve(path) : '';
  const displayName = mediaDisplayName(source, title);

  if (!url) {
    return <span className="chat-image-state" role="status">{t('media.loadFailed')}</span>;
  }

  return (
    <div className={`chat-media-card is-${kind}`}>
      <div className="chat-media-bar">
        <span className="chat-media-name" title={displayName}>
          {kind === 'audio' ? <Music size="0.875rem" aria-hidden="true" /> : <Film size="0.875rem" aria-hidden="true" />}
          <span>{displayName}</span>
        </span>
        <div className="chat-media-actions">
          <button
            type="button"
            className="chat-media-action"
            title={t('media.download')}
            aria-label={t('media.download')}
            onClick={() => void downloadMedia(url, displayName)}
          >
            <Download size="0.875rem" />
          </button>
          {preview && (
            <button
              type="button"
              className="chat-media-action"
              title={t('media.openModal')}
              aria-label={t('media.openModal')}
              onClick={() => preview({ src: url, kind, title: displayName, externalUrl: direct && /^https?:\/\//i.test(url) ? url : undefined })}
            >
              <Maximize2 size="0.875rem" />
            </button>
          )}
        </div>
      </div>
      <div className="chat-media-stage">
        <XgMediaPlayer src={url} kind={kind} fileName={displayName} poster={poster} />
      </div>
    </div>
  );
}
