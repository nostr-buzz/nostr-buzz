import { BlobImage } from '@/components/media/BlobMedia';
import { useLinkPreview } from '@/hooks/useLinkPreview';
import { previewImageUrl } from '@/lib/linkPreview';

/** Title, description and picture of a link, under the message text. Nothing shows until it loads. */
export function LinkPreviewCard({ url, fullMedia }: { url: string; fullMedia?: boolean }) {
  const data = useLinkPreview(url);
  if (!data) return null;
  const image = previewImageUrl(data.image);

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="mt-2 block min-w-0 overflow-hidden rounded-xl bg-black/5 hover:bg-black/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current motion-safe:transition-colors dark:bg-white/5 dark:hover:bg-white/10"
    >
      {image && (
        <BlobImage src={image} className="max-h-48 w-full" imgClassName={fullMedia ? 'max-h-48 w-full object-contain' : 'max-h-48 w-full object-cover'} fallback={<span className="hidden" />} />
      )}
      <span className="grid min-w-0 gap-1 px-3 py-2.5 text-start [overflow-wrap:anywhere]">
        {data.site && <span dir="auto" className="truncate text-xs font-medium opacity-80">{data.site}</span>}
        {data.title && <span dir="auto" className="line-clamp-2 text-[15px] leading-5 font-semibold">{data.title}</span>}
        {data.description && <span dir="auto" className="line-clamp-2 text-sm leading-5 opacity-80">{data.description}</span>}
      </span>
    </a>
  );
}
