import { ScrollArea } from '@/components/ui/scroll-area';
import { Ban, Sparkles, UserRound } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { BACKGROUNDS, FACE_FILTERS, hasVideoEffects, LOOKS, type BackgroundEffect, type FaceFilter, type LookName, type VideoEffects } from '@/lib/calls/videoEffects';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';

const BACKGROUND_LABELS: Record<BackgroundEffect, () => string> = { off: () => t('Off'), soft: () => t('Slight'), blur: () => t('Blur') };
const BACKGROUND_BLUR: Record<BackgroundEffect, string> = { off: 'none', soft: 'blur(1.5px)', blur: 'blur(4px)' };
// A small room: shelves and a window, so the blur shows.
const ROOM = 'repeating-linear-gradient(90deg, #f59e0b 0 7px, #fde68a 7px 13px, #38bdf8 13px 20px, #a3e635 20px 26px)';

const LOOK_LABELS: Record<LookName, () => string> = {
  none: () => t('None'), warm: () => t('Warm'), cool: () => t('Cool'), vivid: () => t('Vivid'),
  dream: () => t('Dream'), retro: () => t('Retro'), mono: () => t('Mono'),
};
// The same picture through each look, close to what the camera gets.
const LOOK_FILTERS: Record<LookName, string> = {
  none: 'none',
  warm: 'sepia(0.25) saturate(1.3) hue-rotate(-8deg)',
  cool: 'saturate(1.1) hue-rotate(18deg) brightness(1.02)',
  vivid: 'saturate(1.7) contrast(1.15)',
  dream: 'sepia(0.15) hue-rotate(-25deg) saturate(1.3) brightness(1.08)',
  retro: 'sepia(0.6) contrast(0.92) brightness(1.03)',
  mono: 'grayscale(1) contrast(1.15)',
};
const SCENE = 'linear-gradient(160deg, #7dd3fc 0%, #fcd34d 55%, #f97316 100%)';

const FACE_LABELS: Record<FaceFilter, () => string> = {
  none: () => t('None'), shades: () => t('Shades'), crown: () => t('Crown'), flowers: () => t('Flowers'),
  hearts: () => t('Hearts'), hat: () => t('Top hat'), sparkles: () => t('Sparkles'), clown: () => t('Clown'),
};
const FACE_EMOJI: Record<Exclude<FaceFilter, 'none'>, string> = {
  shades: '🕶️', crown: '👑', flowers: '🌸', hearts: '😍', hat: '🎩', sparkles: '✨', clown: '🤡',
};

/** Background, touch up, look and face stickers for the camera. Each choice shows at once in your own picture. */
export function EffectsPanel({ effects, onChange }: { effects: VideoEffects; onChange: (next: VideoEffects) => void }) {
  const id = useId();
  const set = (change: Partial<VideoEffects>) => onChange({ ...effects, ...change });
  return (
    <div className="grid gap-4">
      <Group label={t('Background')}>
        <div className="grid grid-cols-3 gap-2">
          {BACKGROUNDS.map(background => (
            <Choice key={background} label={BACKGROUND_LABELS[background]()} selected={effects.background === background} onSelect={() => set({ background })}>
              <span aria-hidden="true" className="relative block aspect-[4/3] w-full overflow-hidden rounded-lg">
                <span className="absolute -inset-1" style={{ background: ROOM, filter: BACKGROUND_BLUR[background] }} />
                <UserRound className="absolute inset-x-0 bottom-0 mx-auto size-9 translate-y-1 fill-stone-800 text-stone-800" />
              </span>
            </Choice>
          ))}
        </div>
      </Group>

      <div className="flex items-center justify-between gap-4">
        <label htmlFor={`${id}-touch`} className="grid gap-0.5">
          <span className="text-sm font-medium">{t('Touch up')}</span>
          <span className="text-xs text-muted-foreground">{t('Smoother skin, softer light')}</span>
        </label>
        <Switch id={`${id}-touch`} checked={effects.touchUp} onCheckedChange={touchUp => set({ touchUp })} />
      </div>

      <Group label={t('Look')}>
        <div className="grid grid-cols-4 gap-2">
          {LOOKS.map(look => (
            <Choice key={look} label={LOOK_LABELS[look]()} selected={effects.look === look} onSelect={() => set({ look })} round>
              <span aria-hidden="true" className="block size-12 rounded-full" style={{ background: SCENE, filter: LOOK_FILTERS[look] }} />
            </Choice>
          ))}
        </div>
      </Group>

      <Group label={t('Face')}>
        <div className="grid grid-cols-4 gap-2">
          {FACE_FILTERS.map(face => (
            <Choice key={face} label={FACE_LABELS[face]()} selected={effects.face === face} onSelect={() => set({ face })} round>
              <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-full bg-muted text-2xl">
                {face === 'none' ? <Ban className="size-5 text-muted-foreground" /> : FACE_EMOJI[face]}
              </span>
            </Choice>
          ))}
        </div>
      </Group>
    </div>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="grid gap-2">
      <span aria-hidden="true" className="text-sm font-medium">{label}</span>
      {children}
    </div>
  );
}

function Choice({ label, selected, round, onSelect, children }: {
  label: string;
  selected: boolean;
  round?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" aria-pressed={selected} onClick={onSelect}
      className="flex min-w-0 flex-col items-center gap-1 rounded-lg p-0.5 outline-offset-2 focus-visible:outline-2 focus-visible:outline-foreground/70">
      {/* Selected is a ring on the picture; keyboard focus outlines the whole choice, so the two never look alike. */}
      <span className={cn('block ring-offset-2 ring-offset-popover transition-shadow motion-reduce:transition-none',
        round ? 'rounded-full' : 'w-full rounded-lg',
        selected && 'ring-2 ring-primary')}>
        {children}
      </span>
      <span className={cn('max-w-full truncate text-xs', selected ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{label}</span>
    </button>
  );
}

/** The call screen's Effects button and its panel. */
export function CallEffects({ effects, onChange, visible, onOpenChange }: {
  effects: VideoEffects;
  onChange: (next: VideoEffects) => void;
  visible: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const on = hasVideoEffects(effects);
  const change = (next: boolean) => {
    setOpen(next);
    onOpenChange(next);
  };
  // Turning the camera off takes the button away, open panel and all.
  useEffect(() => () => onOpenChange(false), [onOpenChange]);
  return (
    <Popover open={visible && open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={t('Effects')} title={t('Effects')}
          className={cn('flex size-13 shrink-0 items-center justify-center rounded-full shadow-lg backdrop-blur-md focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none sm:size-14',
            on ? 'bg-white text-stone-950' : 'bg-white/15 text-white hover:bg-white/25')}>
          <Sparkles className="size-6" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" sideOffset={12} collisionPadding={12} aria-label={t('Effects')}
        className="z-[110] w-80 max-w-[calc(100vw-1.5rem)]">
        <ScrollArea className="max-h-[65dvh]">
          <PopoverTitle className="mb-3">{t('Effects')}</PopoverTitle>
          <EffectsPanel effects={effects} onChange={onChange} />
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
