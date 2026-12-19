import { Dices, Hexagon, Spade, Swords } from 'lucide-react';

import type { GameType } from '@/lib/games/names';

export function GameIcon({ type, className }: { type: GameType | undefined; className?: string }) {
  const Icon = type === 'chess' ? Swords : type === 'hokm' ? Spade : type === 'combs' || !type ? Hexagon : Dices;
  return <Icon className={className} aria-hidden="true" />;
}
