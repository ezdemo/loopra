import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildImageDownloadUrl,
  imageDisplayName,
  isDirectImage,
  localImagePath,
  type MarkdownGalleryImage,
} from '../markdown-images';
import ChatImage, { useImageSource } from './ChatImage';
import { useImagePreview, type ImagePreviewItem } from './ImagePreview';

export const GALLERY_MAX_VISIBLE = 6;

export default function ChatImageGallery({ items }: { items: MarkdownGalleryImage[] }) {
  const { t } = useTranslation();
  const preview = useImagePreview();
  const resolve = useImageSource();
  const loadedRef = useRef<Map<number, { url: string; resized: boolean }>>(new Map());

  const handleLoaded = useCallback((index: number, url: string, resized: boolean) => {
    loadedRef.current.set(index, { url, resized });
  }, []);

  const openAt = useCallback((index: number, clickedSrc?: string, meta?: { resized: boolean; originalUrl: string }) => {
    if (!preview) return;
    const previewItems: ImagePreviewItem[] = items.map((item, idx) => {
      const direct = isDirectImage(item.src);
      const path = direct ? null : localImagePath(item.src);
      const original = direct ? item.src : path !== null && resolve ? resolve(path) : '';
      const cached = loadedRef.current.get(idx);
      const thumbSrc = idx === index && clickedSrc ? clickedSrc : (direct ? item.src : (cached?.url || ''));
      const isResized = idx === index && meta ? meta.resized : Boolean(cached?.resized);
      const needsFull = !direct && (!thumbSrc || isResized);
      return {
        src: thumbSrc,
        fullSrc: needsFull ? original : undefined,
        downloadUrl: direct ? item.src : buildImageDownloadUrl(original),
        externalUrl: direct && /^https?:\/\//i.test(item.src) ? item.src : undefined,
        alt: item.alt,
        title: imageDisplayName(item.src, item.title || item.alt),
      };
    });
    const target = previewItems[index];
    preview(target?.src || target?.fullSrc || '', { items: previewItems, index });
  }, [items, preview, resolve]);

  const total = items.length;
  const visible = items.slice(0, GALLERY_MAX_VISIBLE);
  const overflow = total - visible.length;
  const colsClass = visible.length === 2 || visible.length === 4 ? 'is-cols-2' : 'is-cols-3';

  return (
    <div
      className={`image-gallery ${colsClass}`}
      role="group"
      aria-label={t('image.galleryLabel', { count: total })}
    >
      {visible.map((item, index) => {
        const isLastOverflow = overflow > 0 && index === visible.length - 1;
        return (
          <div className="image-gallery-cell" key={`${item.src}-${index}`}>
            <ChatImage
              source={item.src}
              alt={item.alt}
              title={item.title}
              className="image-gallery-tile"
              thumbnailWidth={480}
              ariaLabel={isLastOverflow ? t('image.moreImages', { count: total }) : undefined}
              onLoaded={(url, resized) => handleLoaded(index, url, resized)}
              onOpen={preview ? (resolvedSrc, meta) => openAt(index, resolvedSrc, meta) : undefined}
              overlay={isLastOverflow ? (
                <span className="image-gallery-more" aria-hidden="true">+{overflow}</span>
              ) : undefined}
            />
          </div>
        );
      })}
    </div>
  );
}
