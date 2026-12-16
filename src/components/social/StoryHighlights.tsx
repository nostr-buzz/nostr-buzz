import { ScrollArea } from '@/components/ui/scroll-area';
import { Bookmark, BookmarkCheck, Image, Play, Type } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { StoryViewer } from '@/components/social/StoryViewer';
import { useStoryHighlights } from '@/hooks/useStories';
import { t, tf } from '@/lib/i18n';
import type { StorySlide } from '@/lib/social/stories';

export function HighlightToggle({ slide, account, highlights }: {
  slide: StorySlide;
  account?: string;
  highlights: ReturnType<typeof useStoryHighlights>;
}) {
  const busy = useRef(false);
  const [failed, setFailed] = useState(false);
  if (slide.pubkey !== account || slide.private || !slide.event) return null;
  const saved = highlights.slides.some(item => item.id === slide.id);
  const Icon = saved ? BookmarkCheck : Bookmark;

  async function toggle() {
    if (busy.current || highlights.isPending) return;
    busy.current = true;
    setFailed(false);
    try {
      if (saved) await highlights.remove(slide);
      else await highlights.add(slide);
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
    }
  }

  return <>
    <button type="button" className="social-story-action" aria-pressed={saved} disabled={highlights.isPending}
      onClick={() => void toggle()}>
      <Icon aria-hidden="true" />{saved ? t('Remove from highlights') : t('Add to highlights')}
    </button>
    {failed && <span role="alert" className="basis-full text-center">{t('Could not update highlights. Try again.')}</span>}
  </>;
}

const ignoreHighlightView = () => {};

export function ProfileStoryHighlights({ pubkey, mine }: { pubkey: string; mine: boolean }) {
  const highlights = useStoryHighlights(pubkey);
  const slides = useMemo(() => highlights.slides.filter(slide => slide.pubkey === pubkey && !slide.private), [highlights.slides, pubkey]);
  const [selected, setSelected] = useState<string>();
  if (!mine && !slides.length && !selected) return null;

  return <section aria-label={t('Highlights')} data-testid="story-highlights" className="mt-4">
    <h3 className="mb-2 font-display text-base font-semibold">{t('Highlights')}</h3>
    {slides.length ? <ScrollArea asChild axis="x">
      <ul className="social-stories-strip">
        {slides.map((slide, index) => {
          const Icon = slide.media?.type === 'video' ? Play : slide.media ? Image : Type;
          const label = slide.warning !== undefined ? t('Sensitive content') : slide.text || slide.caption || slide.alt || t('Highlight');
          return <li key={slide.id}>
            <button type="button" data-highlight-id={slide.id} aria-label={tf('Open highlight {n}', { n: index + 1 })}
              title={label} className="social-story-highlight" onClick={() => setSelected(slide.id)}>
              <span className="social-story-highlight-icon"><Icon aria-hidden="true" className="size-5" /></span>
              <span dir="auto" className="block w-full truncate text-xs font-medium">{label}</span>
            </button>
          </li>;
        })}
      </ul>
    </ScrollArea> : <p className="rounded-xl border border-dashed px-3 py-2 text-sm text-muted-foreground">
      {t('Open one of your public stories to add it here.')}
    </p>}
    {selected && <StoryViewer highlight stories={slides} initialId={selected} onSeen={ignoreHighlightView}
      onClose={() => setSelected(undefined)}
      renderActions={mine ? slide => <HighlightToggle slide={slide} account={pubkey} highlights={highlights} /> : undefined} />}
  </section>;
}
