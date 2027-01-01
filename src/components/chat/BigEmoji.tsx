import { useEffect, useRef, useState } from 'react';

import { EmojiImage } from '@/components/CustomEmoji';
import { useNearViewport } from '@/hooks/useBlobUrl';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useLessMotion } from '@/hooks/useLessMotion';
import type { AnimatedEmoji } from '@/lib/animatedEmoji';
import { customEmojiTextParts } from '@/lib/customEmoji';
import { unicodeEmojiMatches } from '@/lib/emojiLayout';
import { tf } from '@/lib/i18n';

/** After this long the plain emoji is shown, and stays. */
const PATIENCE_MS = 3000;

/** Made anew when motion is allowed again, so it looks afresh for when it comes into view. */
function MovingEmoji({ emoji }: { emoji: string }) {
  return useLessMotion() ? <span className="native-emoji">{emoji}</span> : <EmojiPlayer emoji={emoji} />;
}

/** An emoji that moves once when it comes into view, and again on a tap or with the keyboard. Without an animation, the plain emoji. */
function EmojiPlayer({ emoji }: { emoji: string }) {
  const box = useRef<HTMLButtonElement>(null);
  const player = useRef<AnimatedEmoji>(undefined);
  const near = useNearViewport(box, '400px');
  const [plain, setPlain] = useState(false);

  useEffect(() => {
    const container = box.current;
    if (plain || !near || !container) return;
    let active = true;
    let observer: IntersectionObserver | undefined;
    const give = () => {
      active = false;
      setPlain(true);
    };
    const timer = setTimeout(give, PATIENCE_MS);
    void (async () => {
      const { loadAnimatedEmoji, drawAnimatedEmoji } = await import('@/lib/animatedEmoji');
      const text = await loadAnimatedEmoji(emoji);
      if (!active) return;
      clearTimeout(timer);
      if (!text) return give();
      const item = drawAnimatedEmoji(container, text);
      player.current = item;
      observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer?.disconnect();
        item.play();
      }, { threshold: 0.6 });
      observer.observe(container);
    })().catch(() => { if (active) give(); });
    return () => {
      active = false;
      clearTimeout(timer);
      observer?.disconnect();
      player.current?.destroy();
      player.current = undefined;
    };
  }, [emoji, near, plain]);

  if (plain) return <span className="native-emoji">{emoji}</span>;
  return (
    <button ref={box} type="button" aria-label={tf('Play {title}', { title: emoji })}
      className="moving-emoji rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => player.current?.play()} />
  );
}

/** A message of one to three emoji, drawn large. */
export function BigEmoji({ text, tags = [] }: { text: string; tags?: readonly (readonly string[])[] }) {
  const { settings } = useChatSettings();
  return customEmojiTextParts(text, tags).flatMap((part, index) => typeof part === 'string'
    ? [...unicodeEmojiMatches(part)].map(({ 0: emoji, index: place }) => settings.movingEmoji
      ? <MovingEmoji key={`${index}:${place}:${emoji}`} emoji={emoji} />
      : <span key={`${index}:${place}`} className="native-emoji">{emoji}</span>)
    : [<EmojiImage key={`${index}:${part.shortcode}:${part.url}`} emoji={part} />]);
}
