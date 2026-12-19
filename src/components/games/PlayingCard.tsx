import { cn } from '@/lib/utils';

const SYMBOLS: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };

/** The suit's sign, red for hearts and diamonds. The variation selector keeps it from turning into an emoji. */
export function SuitMark({ suit, className }: { suit: string; className?: string }) {
  return <span className={cn(suit === 'H' || suit === 'D' ? 'text-red-600' : 'text-stone-900', className)} aria-hidden="true">{SYMBOLS[suit]}{'\uFE0E'}</span>;
}

const rankText = (rank: string) => (rank === 'T' ? '10' : rank);

/** A playing card, face up (`card` like `AS`, `TD`). */
export function PlayingCard({ card, className }: { card: string; className?: string }) {
  return (
    <span dir="ltr" className={cn('flex h-16 w-11 shrink-0 flex-col items-center justify-center rounded-lg border border-stone-300 bg-white font-bold leading-none shadow-sm', className)}>
      <span className={cn('text-base', card[1] === 'H' || card[1] === 'D' ? 'text-red-600' : 'text-stone-900')}>{rankText(card[0])}</span>
      <SuitMark suit={card[1]} className="text-xl" />
    </span>
  );
}
