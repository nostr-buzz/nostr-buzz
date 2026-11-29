import { useState } from 'react';

import { useLinkPreview } from '@/hooks/useLinkPreview';
import { previewImageUrl } from '@/lib/linkPreview';

/** Title, description and picture of a link, under the message text. Nothing shows until it loads. */
export function LinkPreviewCard({ url }: { url: string }) {
  const data = useLinkPreview(url);
  const [imageFailed, setImageFailed] = useState(false);
  if (!data) return null;
  const image = imageFailed ? undefined : previewImageUrl(data.image);

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="mt-1.5 block overflow-hidden rounded-lg border-l-[3px] border-amber-500 bg-black/5 transition-colors hover:bg-black/10 dark:bg-white/5 dark:hover:bg-white/10"
    >
      {image && (
        <img
          src={image}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
          className="max-h-48 w-full object-cover"
        />
      )}
      <span className="block px-2.5 py-1.5" dir="auto">
        {data.site && <span className="block truncate text-xs font-semibold text-amber-700 dark:text-amber-400">{data.site}</span>}
        {data.title && <span className="line-clamp-2 text-sm font-semibold">{data.title}</span>}
        {data.description && <span className="mt-0.5 line-clamp-2 text-xs opacity-80">{data.description}</span>}
      </span>
    </a>
  );
}
