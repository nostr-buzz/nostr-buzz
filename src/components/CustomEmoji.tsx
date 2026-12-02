import { type ReactNode, useRef, useState, useSyncExternalStore } from 'react';

import { useBlobUrl, useNearViewport } from '@/hooks/useBlobUrl';
import { type CustomEmoji, customEmojiTextParts } from '@/lib/customEmoji';
import { unicodeEmojiMatches } from '@/lib/emojiLayout';

const motion = typeof window === 'undefined' ? undefined : window.matchMedia?.('(prefers-reduced-motion: reduce)');
function subscribeMotion(notify: () => void) {
  motion?.addEventListener('change', notify);
  return () => motion?.removeEventListener('change', notify);
}
const reducedMotion = () => motion?.matches ?? false;
const serverMotion = () => false;
const imageClass = 'custom-emoji-image';

/** `quiet` keeps a picture that failed to load as an empty box (for grids of emoji) in place of its shortcode. */
export function EmojiImage({ emoji, quiet = false }: { emoji: CustomEmoji; composing?: boolean; quiet?: boolean }) {
  const container = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useNearViewport(container);
  const media = useBlobUrl(emoji.url, 'emoji', near);
  // Some NIP-30 hosts allow images to be embedded but deny cross-origin fetches.
  const embed = media.networkError && new URL(emoji.url).origin !== window.location.origin;
  const src = media.src ?? (embed ? emoji.url : undefined);
  const [failed, setFailed] = useState<string>();
  const still = useSyncExternalStore(subscribeMotion, reducedMotion, serverMotion);
  const token = `:${emoji.shortcode}:`;
  // Until the picture is here, hold its place with a quiet box of the same size. Showing
  // the shortcode meanwhile made text jump in and out, and overlap in the emoji picker.
  if (!src && (!near || media.loading)) {
    return <span ref={container} className={`${imageClass} custom-emoji-pending`} aria-label={token} aria-busy="true" />;
  }
  if (!src || src === failed) {
    // In a grid of pictures a name would spill over its neighbours: keep the box, name on hover.
    return quiet
      ? <span ref={container} className={`${imageClass} custom-emoji-pending`} role="img" aria-label={token} title={token} />
      : <span ref={container}>{token}</span>;
  }
  return <span ref={container} className="relative">
    {still && <canvas ref={canvas} width={96} height={96} role="img" aria-label={token} className={imageClass} />}
    <img key={String(still)} src={src} alt={token} title={token} decoding="async" loading="lazy"
      referrerPolicy="no-referrer" draggable={false} aria-hidden={still || undefined}
      className={still ? 'pointer-events-none absolute inset-0 size-full opacity-0' : imageClass}
      onError={() => setFailed(src)} onLoad={e => {
        if (!still) return;
        const image = e.currentTarget;
        const context = canvas.current?.getContext('2d');
        if (!context || !image.naturalWidth || !image.naturalHeight) { setFailed(src); return; }
        const scale = 96 / Math.max(image.naturalWidth, image.naturalHeight);
        const width = image.naturalWidth * scale;
        const height = image.naturalHeight * scale;
        context.clearRect(0, 0, 96, 96);
        context.drawImage(image, (96 - width) / 2, (96 - height) / 2, width, height);
      }} />
  </span>;
}

function nativeEmojiText(text: string) {
  const nodes: ReactNode[] = [];
  let end = 0;
  for (const match of unicodeEmojiMatches(text)) {
    nodes.push(text.slice(end, match.index), <span key={match.index} className="native-emoji">{match[0]}</span>);
    end = match.index + match[0].length;
  }
  return nodes.length ? [...nodes, text.slice(end)] : text;
}

export function CustomEmojiText({ text, tags = [] }: { text: string; tags?: readonly (readonly string[])[] }) {
  return customEmojiTextParts(text, tags).map((part, index) => typeof part === 'string'
    ? nativeEmojiText(part)
    : <EmojiImage key={`${index}:${part.shortcode}:${part.url}`} emoji={part} />);
}
