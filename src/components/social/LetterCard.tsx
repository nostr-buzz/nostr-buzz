import type { PointerEvent } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { FONTS, FRAMES, inkOn, type Letter } from '@/lib/social/letters';
import { cn } from '@/lib/utils';

/** Places around the edge of a 5:4 card, in percent. */
const EDGE = [...[4, 19, 34, 50, 66, 81, 96].flatMap((x) => [[x, 5], [x, 95]]), ...[24, 42, 60, 78].flatMap((y) => [[3.5, y], [96.5, y]])];
const TILES = Array.from({ length: 20 }, (_, index) => [10 + (index % 5) * 20 + (Math.floor(index / 5) % 2 ? 6 : -4), 14 + Math.floor(index / 5) * 24]);

/** A letter on its paper. `onSticker`: a sticker was pressed, to move or change it. */
export function LetterCard({ letter, className, chosen, onSticker }: { letter: Letter; className?: string; chosen?: number; onSticker?: (index: number, event: PointerEvent<HTMLButtonElement>) => void }) {
  const signs = letter.frame ? [...new Intl.Segmenter().segment(FRAMES[letter.frame])].map(({ segment }) => segment) : [];
  const size = letter.body.length > 600 ? 'text-[2.6cqw]' : letter.body.length > 300 ? 'text-[3.4cqw]' : letter.body.length > 120 ? 'text-[4.2cqw]' : 'text-[5cqw]';
  return (
    <div className={cn('@container relative aspect-[5/4] w-full overflow-hidden rounded-xl border shadow-sm select-none', className)} style={{ backgroundColor: letter.color, color: inkOn(letter.color) }}>
      {letter.emoji && (letter.emblem
        ? <span aria-hidden="true" className="absolute inset-0 grid place-items-center text-[40cqw] opacity-15">{letter.emoji}</span>
        : TILES.map(([x, y], index) => <span key={index} aria-hidden="true" className="absolute -translate-1/2 text-[6cqw] opacity-15" style={{ left: `${x}%`, top: `${y}%` }}>{letter.emoji}</span>))}
      {signs.length > 0 && EDGE.map(([x, y], index) => <span key={index} aria-hidden="true" className="absolute -translate-1/2 text-[5.5cqw]" style={{ left: `${x}%`, top: `${y}%` }}>{signs[index % signs.length]}</span>)}
      <div className={cn('absolute inset-[11%] flex flex-col justify-center overflow-hidden', size)} style={{ fontFamily: FONTS[letter.font].style }}>
        <p dir="auto" className="min-h-0 overflow-hidden leading-normal whitespace-pre-wrap wrap-anywhere">{letter.body}</p>
        {(letter.closing || letter.signature) && <p dir="auto" className="mt-[3cqw] shrink-0 text-end leading-snug">{letter.closing}{letter.closing && letter.signature && <br />}<strong>{letter.signature}</strong></p>}
      </div>
      {letter.stickers.map((sticker, index) => {
        const style = { left: `${sticker.x}%`, top: `${sticker.y}%`, transform: `translate(-50%, -50%) rotate(${sticker.rotation}deg) scale(${sticker.scale})` };
        const inner = sticker.url ? <BlobImage src={sticker.url} alt={sticker.shortcode} variant="avatar" className="size-[14cqw]" imgClassName="size-full object-contain pointer-events-none" fallback={null} /> : <span className="text-[12cqw] leading-none">{sticker.emoji}</span>;
        return onSticker
          ? <button key={index} type="button" aria-label={sticker.emoji ?? sticker.shortcode} aria-pressed={chosen === index} onPointerDown={(event) => onSticker(index, event)} style={style} className={cn('absolute cursor-grab touch-none rounded-md focus-visible:outline-2 focus-visible:outline-ring', chosen === index && 'outline-2 outline-dashed outline-primary')}>{inner}</button>
          : <span key={index} style={style} className="absolute">{inner}</span>;
      })}
    </div>
  );
}
