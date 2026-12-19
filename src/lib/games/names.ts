import type { Game } from '@/lib/games';
import { t } from '@/lib/i18n';

export type GameType = Game['type'] | 'hokm';

export function gameName(type: GameType | undefined): string {
  switch (type) {
    case 'chess': return t('Chess');
    case 'snakes': return t('Snakes and Ladders');
    case 'ludo': return t('Ludo');
    case 'backgammon': return t('Backgammon');
    case 'hokm': return t('Hokm');
    case 'combs': return t('Combs');
    default: return t('Game');
  }
}

export function gameHint(type: GameType | undefined): string {
  switch (type) {
    case 'chess': return t('Checkmate wins. Sides are random.');
    case 'snakes': return t('Roll and climb. First to 100 wins.');
    case 'ludo': return t('Roll a 6 to start. Bring both pieces home.');
    case 'backgammon': return t('Bring your checkers home and take them off.');
    case 'hokm': return t('Two teams. Seven tricks win.');
    case 'combs': return t('Close a cell to fill it and go again.');
    default: return '';
  }
}

export function suitName(suit: string): string {
  switch (suit) {
    case 'S': return t('Spades');
    case 'H': return t('Hearts');
    case 'D': return t('Diamonds');
    default: return t('Clubs');
  }
}

/** A card's name for screen readers (`card` like `AS`, `TD`). */
export const cardName = (card: string) => `${card[0] === 'T' ? '10' : card[0]} ${suitName(card[1])}`;
