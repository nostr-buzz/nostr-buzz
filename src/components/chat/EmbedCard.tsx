import { ExternalLink, Play } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { useLinkPreviewState } from '@/hooks/useLinkPreview';
import { tf } from '@/lib/i18n';
import { previewImageUrl } from '@/lib/linkPreview';
import type { Embed } from '@/lib/media/embeds';
import { pauseEmbedOffscreen } from '@/lib/media/offscreen';
import { cn } from '@/lib/utils';

/**
 * A video or a song from another site, played in place. Its cover and title come through our
 * server; the site's own player loads only after a tap, so until then it learns nothing.
 */
export function EmbedCard({ embed, className }: { embed: Embed; className?: string }) {
  const [playing, setPlaying] = useState(false);
  const { data } = useLinkPreviewState(embed.url);
  // A page kept in the background must not go on playing.
  useEffect(() => () => setPlaying(false), []);

  const { provider, ratio, height } = embed;
  // A video stops when it's scrolled past; a song plays on.
  const watch = useCallback((frame: HTMLIFrameElement | null) => frame ? pauseEmbedOffscreen(frame, provider) : undefined, [provider]);
  const title = data?.title ?? provider;
  const by = data?.description;
  const cover = previewImageUrl(embed.cover ?? data?.image);
  const play = tf('Play on {site}', { site: provider });
  const video = ratio !== undefined;

  const player = playing && (
    <iframe
      ref={watch}
      src={embed.player}
      title={`${title} · ${provider}`}
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      allowFullScreen
      sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation allow-forms"
      referrerPolicy="strict-origin-when-cross-origin"
      className="absolute inset-0 size-full border-0"
    />
  );
  const about = (
    <a href={embed.url} target="_blank" rel="noopener noreferrer nofollow"
      className="group/link flex min-w-0 items-center gap-2 px-3 py-2.5 hover:bg-black/[0.04] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current motion-safe:transition-colors dark:hover:bg-white/[0.05]">
      <span className="grid min-w-0 flex-1">
        <span dir="auto" className="truncate text-sm leading-5 font-semibold">{title}</span>
        <span dir="auto" className="truncate text-xs leading-4 opacity-75">{[provider, by].filter(Boolean).join(' · ')}</span>
      </span>
      <ExternalLink aria-hidden="true" className="size-4 shrink-0 opacity-50 group-hover/link:opacity-100" />
    </a>
  );
  const frame = 'overflow-hidden rounded-xl border border-black/10 bg-black/[0.03] text-start dark:border-white/10 dark:bg-white/[0.04]';

  if (video) {
    return (
      // A tall video keeps to a phone's width; others take the whole post.
      <div className={cn(frame, ratio < 1 && 'max-w-80', className)}>
        <div className="relative w-full bg-black" style={{ aspectRatio: ratio }}>
          {player || (
            <button type="button" aria-label={`${play}: ${title}`} onClick={() => setPlaying(true)}
              className="group/play absolute inset-0 grid size-full place-items-center overflow-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
              {cover && <BlobImage src={cover} variant="original" className="absolute inset-0 size-full" imgClassName="size-full scale-[1.01] object-cover" fallback={<span />} />}
              <span className={cn('relative grid h-12 w-17 place-items-center rounded-2xl text-white shadow-lg motion-safe:transition-transform motion-safe:group-hover/play:scale-105', provider === 'YouTube' ? 'bg-red-600' : 'bg-black/70')}>
                <Play aria-hidden="true" className="size-6 translate-x-px fill-current" />
              </span>
            </button>
          )}
        </div>
        {about}
      </div>
    );
  }

  if (playing) return <div className={cn('relative overflow-hidden rounded-xl', className)} style={{ height }}>{player}</div>;
  return (
    <div className={cn(frame, 'flex h-20 items-stretch', className)}>
      <button type="button" aria-label={`${play}: ${title}`} onClick={() => setPlaying(true)}
        className="group/play relative grid w-20 shrink-0 place-items-center overflow-hidden bg-black/80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
        {cover && <BlobImage src={cover} variant="original" className="absolute inset-0 size-full" fallback={<span />} />}
        <span className="relative grid size-10 place-items-center rounded-full bg-black/65 text-white motion-safe:transition-transform motion-safe:group-hover/play:scale-105">
          <Play aria-hidden="true" className="size-4 translate-x-px fill-current" />
        </span>
      </button>
      <div className="grid min-w-0 flex-1 items-stretch">{about}</div>
    </div>
  );
}
