import { useCallback, useRef } from 'react';
import { buildImageDownloadUrl, imageDisplayName, isDirectImage, localImagePath } from '../markdown-images';
import ChatImage, { useImageSource } from './ChatImage';
import { useImagePreview, type ImagePreviewItem } from './ImagePreview';

export default function ToolImageResult({ images }: { images: string[] }) {
  const preview = useImagePreview();
  const resolve = useImageSource();
  const loadedRef = useRef<Map<number, { url: string; resized: boolean }>>(new Map());

  const openAt = useCallback((index: number, clickedSrc: string, meta: { resized: boolean; originalUrl: string }) => {
    if (!preview) return;
    if (images.length <= 1) {
      const source = images[0] || '';
      const direct = isDirectImage(source);
      preview(clickedSrc, {
        fullSrc: !direct && meta.resized ? meta.originalUrl : undefined,
        downloadUrl: direct ? clickedSrc : buildImageDownloadUrl(meta.originalUrl),
        externalUrl: direct && /^https?:\/\//i.test(clickedSrc) ? clickedSrc : undefined,
        alt: '已查看的图像 1',
        title: imageDisplayName(source, '已查看的图像 1'),
      });
      return;
    }
    const items: ImagePreviewItem[] = images.map((source, idx) => {
      const direct = isDirectImage(source);
      const path = direct ? null : localImagePath(source);
      const original = direct ? source : path !== null && resolve ? resolve(path) : '';
      const cached = loadedRef.current.get(idx);
      const thumbSrc = idx === index ? clickedSrc : (direct ? source : (cached?.url || ''));
      const isResized = idx === index ? meta.resized : Boolean(cached?.resized);
      return {
        src: thumbSrc,
        fullSrc: !direct && (!thumbSrc || isResized) ? original : undefined,
        downloadUrl: direct ? source : buildImageDownloadUrl(original),
        externalUrl: direct && /^https?:\/\//i.test(source) ? source : undefined,
        alt: `已查看的图像 ${idx + 1}`,
        title: imageDisplayName(source, `已查看的图像 ${idx + 1}`),
      };
    });
    const target = items[index];
    preview(target?.src || target?.fullSrc || '', { items, index });
  }, [images, preview, resolve]);

  return (
    <section className="tool-image-result" aria-label={`已查看 ${images.length} 张图像`}>
      <div className="tool-image-thumbnails">
        {images.map((source, index) => (
          <ChatImage
            key={`${source}-${index}`}
            source={source}
            alt={`已查看的图像 ${index + 1}`}
            className="tool-image-thumbnail"
            thumbnailWidth={480}
            onLoaded={(url, resized) => loadedRef.current.set(index, { url, resized })}
            onOpen={preview ? (resolvedSrc, meta) => openAt(index, resolvedSrc, meta) : undefined}
          />
        ))}
      </div>
    </section>
  );
}
