import { useState } from 'react';

import { useCustomEmoji } from '@/hooks/useCustomEmoji';
import { type CustomEmoji, emojiTagsForText } from '@/lib/customEmoji';
import { tokenizeEmojiMessage } from '@/lib/messageParts';

/** A deliberate picker choice takes precedence over another pack's identical shortcode. */
export function useComposerEmoji(initial: readonly CustomEmoji[] = []) {
  const pack = useCustomEmoji();
  const [picked, setPicked] = useState<CustomEmoji[]>(() => [...initial]);
  return {
    remember(emoji?: CustomEmoji) {
      if (emoji) setPicked(previous => [emoji, ...previous.filter(item => item.shortcode !== emoji.shortcode)]);
    },
    tags(text: string) {
      if (!text.includes(':')) return [];
      const prose = tokenizeEmojiMessage(text).filter(part => part.type === 'text').map(part => part.value).join('\n');
      return emojiTagsForText(prose, [...picked, ...pack]);
    },
    clear: () => setPicked([]),
    /** Start over with these (a reopened draft's own emoji). */
    replace: (list: readonly CustomEmoji[]) => setPicked([...list]),
  };
}
