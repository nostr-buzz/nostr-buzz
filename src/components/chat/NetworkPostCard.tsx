import { Heart, MessageCircle, Play, Repeat2 } from 'lucide-react';

import { BlobImage } from '@/components/media/BlobMedia';
import { SiteIcon } from '@/components/media/SiteIcon';
import { locale, t } from '@/lib/i18n';
import { type NetworkPost, previewImageUrl } from '@/lib/linkPreview';
import { compactCount } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

const frame = 'mt-2 block overflow-hidden rounded-xl border border-black/10 bg-black/[0.03] text-start dark:border-white/10 dark:bg-white/[0.04]';

/** Holds a post's place while the server asks for it. */
export function NetworkPostSkeleton() {
  return (
    <div className={cn(frame, 'space-y-3 p-3 animate-pulse motion-reduce:animate-none')} aria-hidden="true">
      <span className="flex items-center gap-2.5">
        <span className="size-9 rounded-full bg-black/10 dark:bg-white/10" />
        <span className="grid gap-1.5"><span className="h-3 w-28 rounded-full bg-black/10 dark:bg-white/10" /><span className="h-2.5 w-20 rounded-full bg-black/10 dark:bg-white/10" /></span>
      </span>
      <span className="grid gap-2"><span className="h-3 w-full rounded-full bg-black/10 dark:bg-white/10" /><span className="h-3 w-3/5 rounded-full bg-black/10 dark:bg-white/10" /></span>
    </div>
  );
}

/** A post from X, Bluesky, Mastodon or Reddit. Its pictures come through our server; nothing of theirs runs here. */
export function NetworkPostCard({ url, post }: { url: string; post: NetworkPost }) {
  const { network, name, handle, text, video, at } = post;
  const avatar = previewImageUrl(post.avatar);
  const images = post.images.flatMap((image) => previewImageUrl(image) ?? []);
  const counts = [
    { key: 'replies', Icon: MessageCircle, label: t('Replies'), value: post.replies },
    { key: 'reposts', Icon: Repeat2, label: t('Reposts'), value: post.reposts },
    { key: 'likes', Icon: Heart, label: t('Likes'), value: post.likes },
  ].filter(({ value }) => !!value);
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow"
      className={cn(frame, 'hover:bg-black/[0.05] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current motion-safe:transition-colors dark:hover:bg-white/[0.07]')}>
      <span className="grid gap-2.5 p-3">
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
            {avatar ? <BlobImage src={avatar} variant="avatar" className="size-full" imgClassName="size-full object-cover" fallback={<SiteIcon url={url} className="size-5" />} /> : <SiteIcon url={url} className="size-5" />}
          </span>
          <span className="grid min-w-0 flex-1 leading-tight">
            <span dir="auto" className="truncate text-sm font-semibold">{name}</span>
            {handle && <span dir="ltr" className="truncate text-xs opacity-75 rtl:text-end">{handle}</span>}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-xs opacity-75"><SiteIcon url={url} className="size-4" />{network}</span>
        </span>
        {text && <span dir="auto" className="line-clamp-6 text-[15px] leading-normal break-words whitespace-pre-line [overflow-wrap:anywhere]">{text}</span>}
      </span>
      {images.length > 0 && (
        <span className={cn('relative grid gap-0.5', images.length > 1 && 'grid-cols-2')}>
          {images.map((image, index) => (
            <span key={image} className={cn('relative block overflow-hidden bg-black/5 dark:bg-white/5', images.length === 1 ? 'aspect-video' : 'aspect-square', images.length === 3 && index === 0 && 'col-span-2 aspect-video')}>
              <BlobImage src={image} variant="original" className="absolute inset-0 size-full" imgClassName="size-full object-cover" fallback={<span />} />
            </span>
          ))}
          {video && <span aria-hidden="true" className="absolute inset-0 m-auto grid size-12 place-items-center rounded-full bg-black/60 text-white"><Play className="size-5 translate-x-px fill-current" /></span>}
        </span>
      )}
      {(at || counts.length > 0) && (
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-xs opacity-75">
          {counts.map(({ key, Icon, label, value }) => <span key={key} className="inline-flex items-center gap-1"><Icon aria-hidden="true" className="size-3.5" /><span className="sr-only">{label}</span>{compactCount(value!)}</span>)}
          {at && <time className="ms-auto" dateTime={new Date(at * 1000).toISOString()}>{new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(at * 1000)}</time>}
        </span>
      )}
    </a>
  );
}
