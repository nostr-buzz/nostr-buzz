import { cn } from '@/lib/utils';

const SYMBOLS: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };

/** The suit's sign, red for hearts and diamonds. The variation selector keeps it from turning into an emoji. */
export function SuitMark({ suit, className }: { suit: string; className?: string }) {
  return <span className={cn(suit === 'H' || suit === 'D' ? 'text-red-600' : 'text-stone-900', className)} aria-hidden="true">{SYMBOLS[suit]}{'\uFE0E'}</span>;
}

const rankText = (rank: string) => (rank === 'T' ? '10' : rank);

/** A playing card, face up (`card` like `AS`, `TD`): its rank and suit in two corners and the suit in the middle. */
export function PlayingCard({ card, className }: { card: string; className?: string }) {
  const [rank, suit] = [card[0], card[1]];
  const ink = suit === 'H' || suit === 'D' ? 'text-red-600' : 'text-stone-900';
  const corner = (
    <span className={cn('flex flex-col items-center text-[0.8125rem] leading-none tracking-tighter', ink)}>
      {rankText(rank)}
      <SuitMark suit={suit} className="text-[0.6875rem]" />
    </span>
  );
  return (
    <span dir="ltr" className={cn(
      'relative flex h-16 w-11 shrink-0 select-none items-center justify-center rounded-lg border border-stone-300 font-bold leading-none',
      'bg-[linear-gradient(160deg,#ffffff,#f1ece1)] shadow-[0_1px_2px_rgba(0,0,0,0.3),0_6px_12px_-6px_rgba(0,0,0,0.45)]', className)}>
      <span className="absolute left-1 top-1">{corner}</span>
      <SuitMark suit={suit} className={rank === 'A' ? 'text-3xl' : 'text-2xl'} />
      <span className="absolute bottom-1 right-1 rotate-180">{corner}</span>
    </span>
  );
}
