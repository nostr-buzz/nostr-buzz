import { Ban, ImagePlus, Loader2 } from 'lucide-react';
import { type ReactNode, useId, useRef } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { t } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';
import { ownPictureSmall, THEME_PRESETS } from '@/lib/social/themePresets';
import type { LookTheme, ThemeFont, ThemeMedia } from '@/lib/social/themes';
import { THEME_FONTS } from '@/lib/themeFonts';
import { cn } from '@/lib/utils';

const COLORS = [['background', t('Background')], ['text', t('Text')], ['primary', t('Main color')]] as const;
const tile = 'relative grid h-14 w-20 shrink-0 place-items-center overflow-hidden rounded-xl border bg-muted text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset';

function FontChoice({ label, font, onChange }: { label: string; font?: ThemeFont; onChange: (font: ThemeFont | undefined) => void }) {
  const fonts = font && !THEME_FONTS.some(({ url }) => url === font.url) ? [font, ...THEME_FONTS] : THEME_FONTS;
  return (
    <div className="min-w-0 space-y-1.5">
      <Label>{label}</Label>
      <Combobox aria-label={label} value={font?.url ?? 'app'} onValueChange={(url) => onChange(fonts.find((item) => item.url === url))}
        options={[{ value: 'app', label: t('App font') }, ...fonts.map(({ url, family }) => ({ value: url, label: family }))]} />
    </div>
  );
}

/** Every part of a look. The page around it changes as you go. */
export function ThemeEditor({ theme, onChange, children }: { theme: LookTheme; onChange: (theme: LookTheme) => void; children?: ReactNode }) {
  const { user } = useCurrentUser();
  const upload = useUploadFile();
  const { toast } = useToast();
  const picker = useRef<HTMLInputElement>(null);
  const id = useId();
  // Changed by hand, it is no longer someone else's.
  const change = (part: Partial<LookTheme>) => onChange({ ...theme, credit: undefined, ...part });
  const { media } = theme;
  const own = THEME_PRESETS.flatMap((preset) => preset.media ? [preset.media] : []);
  const uploaded = media && !own.some(({ url }) => url === media.url) ? media : undefined;

  const pick = async (file: File) => {
    try {
      const tags = await upload.mutateAsync(file);
      const read = (name: string) => tags.find(([key]) => key === name)?.[1];
      const url = sanitizeUrl(read('url'));
      if (!url) throw new Error();
      change({ media: { url, mode: 'cover', type: read('m') ?? file.type, dim: read('dim'), blurhash: read('blurhash'), surface: media?.surface } });
    } catch {
      toast({ title: t('Could not upload'), variant: 'destructive' });
    }
  };
  const choose = (next: ThemeMedia | undefined) => change({ media: next && { ...next, surface: media?.surface } });

  return (
    <section aria-label={t('Edit look')} className="space-y-5 rounded-2xl border bg-card p-4 text-card-foreground shadow-sm motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-title`}>{t('Name')}</Label>
        <Input id={`${id}-title`} value={theme.title ?? ''} maxLength={60} dir="auto" onChange={(event) => onChange({ ...theme, title: event.target.value })} />
      </div>
      <div className="grid grid-cols-3 gap-3">
        {COLORS.map(([role, label]) => (
          <label key={role} className="group flex min-w-0 cursor-pointer flex-col items-center gap-1.5 text-center text-xs font-medium">
            <span className="relative size-12 overflow-hidden rounded-full border-2 shadow-sm focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-card motion-safe:transition-transform motion-safe:group-hover:scale-105" style={{ backgroundColor: theme[role] }}>
              <input type="color" value={theme[role]} onChange={(event) => change({ [role]: event.target.value })} className="absolute -inset-2 size-16 cursor-pointer opacity-0" />
            </span>
            {label}
          </label>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <FontChoice label={t('Font')} font={theme.font} onChange={(font) => change({ font })} />
        <FontChoice label={t('Font of your name')} font={theme.titleFont} onChange={(titleFont) => change({ titleFont })} />
      </div>
      <div className="space-y-2">
        <span className="text-sm font-medium">{t('Picture')}</span>
        <ScrollArea axis="x">
          <div role="group" aria-label={t('Picture')} className="flex gap-2 p-0.5 pb-2">
            <button type="button" aria-label={t('No picture')} title={t('No picture')} aria-pressed={!media} onClick={() => choose(undefined)} className={cn(tile, !media && 'border-primary text-foreground')}><Ban aria-hidden="true" className="size-5" /></button>
            {user && (
              <button type="button" aria-label={t('Add picture')} title={t('Add picture')} disabled={upload.isPending} onClick={() => picker.current?.click()} className={tile}>
                {upload.isPending ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <ImagePlus aria-hidden="true" className="size-5" />}
              </button>
            )}
            {uploaded && <span className={cn(tile, 'border-primary')}><BlobImage src={uploaded.url} className="absolute! inset-0 size-full" fallback={<span />} /></span>}
            {own.map((picture) => (
              <button key={picture.url} type="button" aria-label={t('Picture')} aria-pressed={media?.url === picture.url} onClick={() => choose(picture)} className={cn(tile, media?.url === picture.url && 'border-primary')}>
                <img src={ownPictureSmall(picture.url)} alt="" className="size-full object-cover" />
              </button>
            ))}
          </div>
        </ScrollArea>
        <input ref={picker} type="file" accept="image/*,.heic,.heif" hidden onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void pick(file);
        }} />
        {media && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <label className="flex min-w-0 flex-1 items-center gap-3">
              <span className="shrink-0">{t('Cover')}</span>
              <input type="range" min={0.8} max={1} step={0.01} value={Math.max(media.surface ?? 0.86, 0.8)} onChange={(event) => change({ media: { ...media, surface: Number(event.target.value) } })} className="h-11 min-w-24 flex-1 accent-primary" />
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={media.mode === 'tile'} onChange={(event) => change({ media: { ...media, mode: event.target.checked ? 'tile' : 'cover' } })} className="size-4 accent-primary" />{t('Repeat')}
            </label>
          </div>
        )}
      </div>
      {children}
    </section>
  );
}
