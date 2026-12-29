import { ScrollArea } from '@/components/ui/scroll-area';
import { Sparkles } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { BACKGROUNDS, FACE_FILTERS, hasVideoEffects, LOOKS, type BackgroundEffect, type FaceFilter, type LookName, type VideoEffects } from '@/lib/calls/videoEffects';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';

const BACKGROUND_LABELS: Record<BackgroundEffect, () => string> = {
  off: () => t('Off'), soft: () => t('Slight'), blur: () => t('Blur'), home: () => t('Living room'), loft: () => t('Loft'), cafe: () => t('Cafe'),
  beach: () => t('Beach'), sunset: () => t('Sunset'), forest: () => t('Forest'), garden: () => t('Garden'), hills: () => t('Hills'), night: () => t('City lights'),
};
const LOOK_LABELS: Record<LookName, () => string> = {
  none: () => t('None'), warm: () => t('Warm'), cool: () => t('Cool'), vivid: () => t('Vivid'), cinema: () => t('Cinema'), dream: () => t('Dream'),
  retro: () => t('Retro'), mono: () => t('Mono'), leak: () => t('Sunlight'), prism: () => t('Prism'), duo: () => t('Two tone'), tv: () => t('Old TV'),
};
const FACE_LABELS: Record<FaceFilter, () => string> = {
  none: () => t('None'), shades: () => t('Shades'), hearts: () => t('Hearts'), flowers: () => t('Flowers'), crown: () => t('Crown'), hat: () => t('Top hat'),
  cat: () => t('Cat'), bunny: () => t('Bunny'), bee: () => t('Bee'), party: () => t('Party'), clown: () => t('Clown'), sparkles: () => t('Sparkles'),
};

// Each effect as the camera draws it, on the same made-up person.
const PREVIEWS = import.meta.glob<string>('./previews/*.webp', { query: '?url', import: 'default', eager: true });

/** Background, touch up, look and things to wear for the camera. Each choice shows at once in your own picture. */
export function EffectsPanel({ effects, onChange }: { effects: VideoEffects; onChange: (next: VideoEffects) => void }) {
  const id = useId();
  const set = (change: Partial<VideoEffects>) => onChange({ ...effects, ...change });
  return (
    <div className="grid gap-3">
      <Tabs defaultValue="background" className="gap-3">
        <TabsList className="w-full">
          <TabsTrigger value="background">{t('Background')}</TabsTrigger>
          <TabsTrigger value="look">{t('Look')}</TabsTrigger>
          <TabsTrigger value="face">{t('Face')}</TabsTrigger>
        </TabsList>
        <TabsContent value="background">
          <Choices kind="background" options={BACKGROUNDS} labels={BACKGROUND_LABELS} value={effects.background} onSelect={background => set({ background })} />
        </TabsContent>
        <TabsContent value="look">
          <Choices kind="look" options={LOOKS} labels={LOOK_LABELS} value={effects.look} onSelect={look => set({ look })} />
        </TabsContent>
        <TabsContent value="face">
          <Choices kind="face" options={FACE_FILTERS} labels={FACE_LABELS} value={effects.face} onSelect={face => set({ face })} />
        </TabsContent>
      </Tabs>
      <div className="flex items-center justify-between gap-4 border-t pt-3">
        <label htmlFor={`${id}-touch`} className="grid gap-0.5">
          <span className="text-sm font-medium">{t('Touch up')}</span>
          <span className="text-xs text-muted-foreground">{t('Smoother skin, softer light')}</span>
        </label>
        <Switch id={`${id}-touch`} checked={effects.touchUp} onCheckedChange={touchUp => set({ touchUp })} />
      </div>
    </div>
  );
}

function Choices<T extends string>({ kind, options, labels, value, onSelect }: {
  kind: 'background' | 'look' | 'face';
  options: readonly T[];
  labels: Record<T, () => string>;
  value: T;
  onSelect: (option: T) => void;
}) {
  return (
    <div className="grid grid-cols-4 gap-x-2 gap-y-3 p-1">
      {options.map(option => {
        const selected = option === value;
        return (
          <button key={option} type="button" aria-pressed={selected} onClick={() => onSelect(option)}
            className="group flex min-w-0 flex-col items-center gap-1.5 rounded-xl outline-offset-4 focus-visible:outline-2 focus-visible:outline-foreground/70">
            {/* Selected is a ring on the picture; keyboard focus outlines the whole choice, so the two never look alike. */}
            <span className={cn('block aspect-square w-full overflow-hidden rounded-xl bg-muted ring-offset-2 ring-offset-popover transition-shadow motion-reduce:transition-none',
              selected && 'ring-2 ring-primary')}>
              <img src={PREVIEWS[`./previews/${kind}-${option}.webp`]} alt="" width={192} height={192} decoding="async" draggable={false}
                className="size-full object-cover motion-safe:transition-transform motion-safe:group-hover:scale-105" />
            </span>
            <span className={cn('max-w-full truncate text-xs', selected ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{labels[option]()}</span>
          </button>
        );
      })}
    </div>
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
        className="z-[110] w-88 max-w-[calc(100vw-1.5rem)]">
        <ScrollArea className="max-h-[65dvh]">
          <PopoverTitle className="mb-3">{t('Effects')}</PopoverTitle>
          <EffectsPanel effects={effects} onChange={onChange} />
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
