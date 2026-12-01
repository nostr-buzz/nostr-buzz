import { useCallback } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { safeMediaType } from '@/lib/media/blobs';

/** Keep the local preview available while the upload is in flight. Release it on removal or replacement. */
export function LocalMediaPreview({ file, uploadedUrl }: { file: File; uploadedUrl?: string }) {
  const kind = file.type.startsWith('video/') ? 'video' : 'image';
  const attach = useCallback((element: HTMLImageElement | HTMLVideoElement | null) => {
    if (!element) return;
    const url = URL.createObjectURL(file);
    element.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Other image formats go through the same safe remote image loader as a published post.
  if (safeMediaType(file.type, kind) === 'application/octet-stream') {
    return uploadedUrl && kind === 'image'
      ? <BlobImage src={uploadedUrl} alt={file.name} lazy={false} imgClassName="media-contain" />
      : null;
  }
  return kind === 'image'
    ? <img ref={attach} alt={file.name} className="media-contain" />
    : <video ref={attach} aria-label={file.name} controls playsInline preload="metadata" className="media-contain bg-black" />;
}
