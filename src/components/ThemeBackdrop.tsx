import { useSyncExternalStore } from 'react';

import { useBlobUrl } from '@/hooks/useBlobUrl';
import { drawBlurhash } from '@/lib/media/blurhash';
import { ownPicture } from '@/lib/social/themePresets';
import type { ThemeMedia } from '@/lib/social/themes';
import { stagedTheme, watchStage } from '@/lib/themeStage';

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches || window.matchMedia('(pointer: coarse)').matches;

function Media({ media }: { media: ThemeMedia }) {
  const own = ownPicture(media.url);
  const video = media.type.startsWith('video/');
  // A repeated picture keeps its own size; one over the page comes made smaller by our server.
  const picture = useBlobUrl(media.url, media.mode === 'tile' ? 'image' : 'photo', !own && !video);
  const src = own ?? picture.src;
  const appear = 'absolute inset-0 size-full motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-500';
  return (
    <>
      {media.blurhash && <canvas ref={(canvas) => { if (canvas) drawBlurhash(canvas, media.blurhash!); }} className="absolute inset-0 size-full" />}
      {video
        // Phones and people who asked for less motion keep the colours only.
        ? !calm() && <video src={media.url} autoPlay muted loop playsInline disablePictureInPicture className={`${appear} object-cover`} />
        : src && (media.mode === 'tile'
          ? <div className={appear} style={{ backgroundImage: `url("${src}")` }} />
          : <img src={src} alt="" draggable={false} decoding="async" className={`${appear} object-cover`} />)}
    </>
  );
}

/** The picture of the look on show, behind the whole page. */
export function ThemeBackdrop() {
  const theme = useSyncExternalStore(watchStage, stagedTheme);
  if (!theme?.media) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-background">
      <Media key={theme.media.url} media={theme.media} />
    </div>
  );
}
