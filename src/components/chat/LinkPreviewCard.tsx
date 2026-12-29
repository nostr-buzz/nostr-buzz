import { NetworkPostCard, NetworkPostSkeleton } from '@/components/chat/NetworkPostCard';
import { FramedImage } from '@/components/media/BlobMedia';
import { SiteIcon } from '@/components/media/SiteIcon';
import { useLinkPreviewState } from '@/hooks/useLinkPreview';
import { isNetworkPost, previewImageUrl } from '@/lib/linkPreview';
import { cn } from '@/lib/utils';

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

// Colors follow the surrounding text, so the card reads well in a post and in either chat bubble.
const card = 'mt-2 flex h-20 min-w-0 items-stretch overflow-hidden rounded-xl border border-black/10 bg-black/[0.03] text-start dark:border-white/10 dark:bg-white/[0.04]';

/**
 * Title, description and picture of a link, under the message text. The card has one fixed
 * height from the start (a placeholder while it loads), so the post or message never grows
 * when the preview arrives.
 */
export function LinkPreviewCard({ url }: { url: string; fullMedia?: boolean }) {
  const { data, loading } = useLinkPreviewState(url);
  if (loading && isNetworkPost(url)) return <NetworkPostSkeleton />;
  if (loading) {
    return (
      <div className={cn(card, 'animate-pulse motion-reduce:animate-none')} aria-hidden="true">
        <span className="w-20 shrink-0 bg-black/5 dark:bg-white/5" />
        <span className="grid min-w-0 flex-1 content-center gap-2 px-3">
          <span className="h-2.5 w-1/3 rounded-full bg-black/10 dark:bg-white/10" />
          <span className="h-3 w-4/5 rounded-full bg-black/10 dark:bg-white/10" />
          <span className="h-3 w-3/5 rounded-full bg-black/10 dark:bg-white/10" />
        </span>
      </div>
    );
  }
  if (!data) return null;
  if (data.post) return <NetworkPostCard url={url} post={data.post} />;
  const image = previewImageUrl(data.image);
  const site = data.site || hostOf(url);

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={cn(card, 'hover:bg-black/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current motion-safe:transition-colors dark:hover:bg-white/[0.08]')}
    >
      <span className="relative w-20 shrink-0 bg-black/5 dark:bg-white/5">
        {image ? (
          <FramedImage src={image} ratio={1} fit="cover" className="absolute inset-0 size-full" />
        ) : (
          <SiteIcon url={url} className="absolute inset-0 m-auto size-8" />
        )}
      </span>
      <span className="grid min-w-0 flex-1 content-center gap-0.5 px-3 [overflow-wrap:anywhere]">
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium">{image && <SiteIcon url={url} className="size-3.5" />}<span dir="auto" className="truncate opacity-75">{site}</span></span>
        {data.title && <span dir="auto" className={cn('text-sm leading-5 font-semibold', data.description ? 'truncate' : 'line-clamp-2')}>{data.title}</span>}
        {data.description && <span dir="auto" className="line-clamp-1 text-sm leading-5 opacity-80">{data.description}</span>}
      </span>
    </a>
  );
}
