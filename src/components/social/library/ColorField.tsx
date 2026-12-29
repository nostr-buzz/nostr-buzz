import { ImagePlus, Plus, X } from 'lucide-react';
import { useRef } from 'react';

import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import { openPhoto } from '@/lib/media/compress';
import { colorsOfPixels, MAX_COLORS, MIN_COLORS } from '@/lib/social/colorMoment';

const SIDE = 96;

async function colorsOfPhoto(file: File): Promise<string[]> {
  const image = await createImageBitmap(await openPhoto(file), { resizeWidth: SIDE, resizeHeight: SIDE });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No canvas');
  context.drawImage(image, 0, 0);
  image.close();
  return colorsOfPixels(context.getImageData(0, 0, SIDE, SIDE).data);
}

/** Three to six colours, chosen by hand or taken from a photo (which stays on the device). */
export function ColorField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const colors = value.split(',').filter(Boolean);
  const save = (next: string[]) => onChange(next.join(','));
  return (
    <div id={id} role="group" aria-label={t('Colors')} className="space-y-3">
      <div dir="ltr" className="flex flex-wrap gap-2">
        {colors.map((color, index) => (
          <span key={index} className="relative size-14">
            <input type="color" value={color} aria-label={tf('Color {n}', { n: index + 1 })} onChange={(event) => save(colors.map((other, at) => at === index ? event.target.value : other))}
              className="size-14 cursor-pointer appearance-none rounded-2xl border bg-transparent p-0 [&::-moz-color-swatch]:rounded-2xl [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-2xl [&::-webkit-color-swatch]:border-0" />
            {colors.length > MIN_COLORS && (
              <button type="button" aria-label={tf('Remove color {n}', { n: index + 1 })} onClick={() => save(colors.filter((_, at) => at !== index))}
                className="absolute -end-1.5 -top-1.5 grid size-6 place-items-center rounded-full border bg-background text-foreground shadow-sm focus-visible:outline-2 focus-visible:outline-ring"><X aria-hidden="true" className="size-3.5" /></button>
            )}
          </span>
        ))}
        {colors.length < MAX_COLORS && <Button type="button" variant="outline" size="icon" className="size-14 rounded-2xl" aria-label={t('Add a color')} onClick={() => save([...colors, colors.at(-1) ?? '#F59E0B'])}><Plus /></Button>}
      </div>
      <Button type="button" variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => input.current?.click()}><ImagePlus /> {t('Take them from a photo')}</Button>
      <input ref={input} type="file" accept="image/*,.heic,.heif" hidden onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void colorsOfPhoto(file).then((found) => { if (found.length >= MIN_COLORS) save(found); else throw new Error(); }).catch(() => toast({ title: t('Could not read this photo'), variant: 'destructive' }));
      }} />
    </div>
  );
}
