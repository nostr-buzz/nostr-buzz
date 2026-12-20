import { ScrollArea } from '@/components/ui/scroll-area';
import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Gamepad2, Loader2, Play, Trophy, Zap } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { publishGame } from '@/hooks/useGame';
import type { Conversation } from '@/lib/dm/types';
import { gameHint, gameName } from '@/lib/games/names';
import { chessStartTemplate } from '@/lib/games/chess';
import { BACKGAMMON, newDiceGame } from '@/lib/games/dice';
import { hokmStartTemplate } from '@/lib/games/hokm';
import { gameInviteText, MAX_PLAYERS, startTemplate } from '@/lib/games/combs';
import { PRIZE_CHOICES, PRIZE_MAX, prizeAmount, withPrize } from '@/lib/games/prize';
import { cn } from '@/lib/utils';
import { t, tf } from '@/lib/i18n';

type Choice = 'combs' | 'chess' | 'backgammon' | 'hokm';
const CHOICES: Choice[] = ['combs', 'chess', 'backgammon', 'hokm'];

/** A small picture of each game's board, and the colours of its tile. */
const LOOKS: Record<Choice, { tile: string; art: ReactNode }> = {
  combs: {
    tile: 'from-amber-400/30 via-amber-500/10 to-amber-950/20',
    art: (
      <>
        {[[37.6, 20], [58.4, 20], [27.2, 38], [48, 38], [68.8, 38]].map(([x, y], index) => (
          <polygon key={index} transform={`translate(${x} ${y})`} points="0,-11 9.5,-5.5 9.5,5.5 0,11 -9.5,5.5 -9.5,-5.5"
            fill={index === 3 ? '#0ea5e9' : index === 0 ? '#f59e0b' : '#fde68a'} stroke="#92400e" strokeWidth="1.6" strokeLinejoin="round" />
        ))}
      </>
    ),
  },
  chess: {
    tile: 'from-stone-300/30 via-orange-900/15 to-stone-950/30',
    art: (
      <>
        <rect x="23" y="3" width="50" height="50" rx="4" fill="#5b3520" />
        {Array.from({ length: 16 }, (_, index) => (
          <rect key={index} x={26 + (index % 4) * 11} y={6 + Math.floor(index / 4) * 11} width="11" height="11" fill={(index + Math.floor(index / 4)) % 2 ? '#a0603a' : '#ecd6ab'} />
        ))}
        <circle cx="42.5" cy="33.5" r="3.6" fill="#1c1917" />
        <circle cx="53.5" cy="22.5" r="3.6" fill="#fafaf9" stroke="#78716c" strokeWidth="0.8" />
      </>
    ),
  },
  backgammon: {
    tile: 'from-emerald-500/25 via-emerald-800/15 to-stone-950/30',
    art: (
      <>
        <rect x="14" y="5" width="68" height="46" rx="4" fill="#5b3520" />
        <rect x="17" y="8" width="62" height="40" rx="2" fill="#14532d" />
        {Array.from({ length: 6 }, (_, index) => {
          const x = 19 + index * 10 + (index > 2 ? 2 : 0);
          return (
            <g key={index}>
              <polygon points={`${x},8 ${x + 8},8 ${x + 4},25`} fill={index % 2 ? '#f5ead0' : '#b91c1c'} />
              <polygon points={`${x},48 ${x + 8},48 ${x + 4},31`} fill={index % 2 ? '#b91c1c' : '#f5ead0'} />
            </g>
          );
        })}
        <circle cx="23" cy="43.5" r="3.6" fill="#f59e0b" stroke="#78350f" strokeWidth="0.8" />
        <circle cx="75" cy="12.5" r="3.6" fill="#38bdf8" stroke="#0c4a6e" strokeWidth="0.8" />
      </>
    ),
  },
  hokm: {
    tile: 'from-green-500/25 via-green-800/15 to-stone-950/30',
    art: (
      <>
        {[['-16', '♠', '#1c1917'], ['0', '♥', '#dc2626'], ['16', '♣', '#1c1917']].map(([turn, suit, colour]) => (
          <g key={suit} transform={`rotate(${turn} 48 68)`}>
            <rect x="37" y="13" width="22" height="32" rx="3" fill="#fafaf9" stroke="#a8a29e" strokeWidth="0.8" />
            <text x="48" y="35" textAnchor="middle" fontSize="15" fill={colour}>{suit}</text>
          </g>
        ))}
      </>
    ),
  },
};

/** Start a game with people from this chat. The game goes to the chat as a card. */
export function NewGameDialog({ conversation, onClose }: { conversation: Conversation; onClose(): void }) {
  const { user } = useCurrentUser();
  const me = user?.pubkey ?? '';
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const { sendText } = useDM();
  const everyone = useMemo(
    () => (conversation.group?.members ?? conversation.participants).filter((pubkey) => pubkey !== me),
    [conversation.group?.members, conversation.participants, me],
  );
  const oneToOne = !conversation.isGroup && everyone.length === 1;
  const [picked, setPicked] = useState<string[]>(() => (oneToOne ? everyone : []));
  const [game, setGame] = useState<Choice>('combs');
  /** Others who can be invited: chess and backgammon are for two. */
  const most = game === 'chess' || game === 'backgammon' ? 1 : MAX_PLAYERS - 1;
  /** Hokm needs exactly four at the table. */
  const ready = game === 'hokm' ? picked.length === 3 : picked.length > 0;
  /** What the losing side is asked to zap the winners at the end; 0 for a game without a prize. */
  const [prize, setPrize] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toggle = (pubkey: string, on: boolean) =>
    setPicked((current) => (on ? (current.length < most ? [...current, pubkey] : current) : current.filter((p) => p !== pubkey)));
  const choose = (next: Choice) => {
    setGame(next);
    if (next === 'chess' || next === 'backgammon') setPicked((current) => current.slice(0, 1));
  };

  async function start() {
    if (!user || busy || !ready) return;
    setBusy(true);
    setError('');
    try {
      const template = game === 'chess' ? chessStartTemplate(me, picked[0])
        : game === 'combs' ? startTemplate(me, picked)
        : game === 'hokm' ? hokmStartTemplate(me, picked)
        : await newDiceGame(BACKGAMMON, user, picked);
      const event: NostrEvent = await user.signer.signEvent(withPrize(template, prize));
      await publishGame(nostr, queryClient, event.id, event);
      await sendText(conversation.id, gameInviteText(event.id, game));
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("Couldn't send it"));
    } finally {
      setBusy(false);
    }
  }

  const players = game === 'hokm' ? t('4 players, 2 teams') : most === 1 ? t('2 players') : tf('2 to {n} players', { n: MAX_PLAYERS });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader className="flex-row items-center gap-3 pe-10 text-start">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-linear-to-br from-amber-400 to-amber-600 text-stone-950 shadow-sm" aria-hidden="true">
            <Gamepad2 className="size-6" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="font-display text-xl">{t('Play a game')}</DialogTitle>
            <DialogDescription className="truncate">{gameHint(game)}</DialogDescription>
          </div>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div role="radiogroup" aria-label={t('Game')} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {CHOICES.map((id) => (
              <button key={id} type="button" role="radio" aria-checked={game === id} onClick={() => choose(id)}
                className={cn('group relative overflow-hidden rounded-2xl border bg-card text-start shadow-xs outline-none transition-[border-color,box-shadow,translate] duration-200 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring',
                  game === id ? 'border-amber-500 shadow-md ring-2 ring-amber-500/25' : 'hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-md motion-reduce:hover:translate-y-0')}>
                <span className={cn('block bg-linear-to-br transition-opacity', LOOKS[id].tile, game !== id && 'opacity-70 group-hover:opacity-100')}>
                  <svg viewBox="0 0 96 56" className="mx-auto h-16 w-full" aria-hidden="true">{LOOKS[id].art}</svg>
                </span>
                <span className="block truncate px-1 py-2 text-center text-sm font-semibold">{gameName(id)}</span>
                {game === id && (
                  <span className="absolute end-2 top-2 grid size-5 place-items-center rounded-full bg-amber-500 text-stone-950 shadow-sm motion-safe:animate-in motion-safe:zoom-in-50" aria-hidden="true">
                    <Check className="size-3.5" strokeWidth={3} />
                  </span>
                )}
              </button>
            ))}
          </div>

          {oneToOne ? (
            <div className="flex items-center gap-2 rounded-2xl border bg-muted/30 p-3">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="shrink-0 rounded-full p-0.5 ring-2 ring-amber-500"><UserAvatar pubkey={me} className="size-10" /></span>
                <span className="min-w-0 truncate font-medium">{t('You')}</span>
              </div>
              <span className="shrink-0 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-bold tracking-wide text-amber-700 uppercase dark:text-amber-300">{t('vs')}</span>
              <div className="flex min-w-0 flex-1 flex-row-reverse items-center gap-2">
                <span className="shrink-0 rounded-full p-0.5 ring-2 ring-sky-500"><UserAvatar pubkey={everyone[0]} className="size-10" /></span>
                <AuthorName pubkey={everyone[0]} className="min-w-0 truncate text-end font-medium" />
              </div>
            </div>
          ) : (
            <fieldset className="rounded-2xl border bg-muted/30 p-2">
              <legend className="sr-only">{t('Game')}</legend>
              <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-2 text-sm">
                <span className="font-medium">{game === 'hokm' ? t('Pick three players') : most === 1 ? t('Pick a player') : tf('Pick up to {n} players', { n: most })}</span>
                <span className="rounded-full bg-background px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground ring-1 ring-foreground/10">{picked.length}/{game === 'hokm' ? 3 : most}</span>
              </div>
              <ScrollArea asChild>
                <ul className="max-h-56 space-y-1">
                  {everyone.map((pubkey) => (
                    <li key={pubkey}>
                      <label className={cn('flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-2 transition-colors hover:bg-accent/60', picked.includes(pubkey) && 'bg-amber-500/10')}>
                        <UserAvatar pubkey={pubkey} className="size-9" />
                        <AuthorName pubkey={pubkey} className="min-w-0 flex-1 truncate font-medium" />
                        <Switch checked={picked.includes(pubkey)} disabled={!picked.includes(pubkey) && picked.length >= most}
                          onCheckedChange={(on) => toggle(pubkey, on)} />
                      </label>
                    </li>
                  ))}
                </ul>
              </ScrollArea>
            </fieldset>
          )}
          {game === 'hokm' && <p className="text-sm text-muted-foreground">{oneToOne ? t('Hokm needs a group of four.') : t('Your teammate is the second player you pick.')}</p>}

          <fieldset className="space-y-3 rounded-2xl border border-amber-500/30 bg-linear-to-br from-amber-500/10 via-transparent to-transparent p-3">
            <legend className="sr-only">{t('Prize')}</legend>
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400" aria-hidden="true"><Trophy className="size-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t('Prize')}</p>
                <p className="text-xs text-muted-foreground">{players}</p>
              </div>
              <p className="flex shrink-0 items-center gap-1 font-display text-xl font-bold tabular-nums" aria-live="polite">
                {prize ? <><Zap className="size-4 fill-amber-500 text-amber-500" aria-hidden="true" />{tf('{n} sats', { n: prize.toLocaleString() })}</> : <span className="text-base font-medium text-muted-foreground">{t('None')}</span>}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div role="radiogroup" aria-label={t('Prize')} className="flex flex-wrap gap-2">
                {PRIZE_CHOICES.map((sats) => (
                  <button key={sats} type="button" role="radio" aria-checked={prize === sats} onClick={() => setPrize(sats)}
                    className={cn('min-h-9 rounded-full border px-3 text-sm font-semibold tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                      prize === sats ? 'border-amber-500 bg-amber-500 text-stone-950' : 'bg-background hover:bg-accent/60')}>
                    {sats ? sats.toLocaleString() : t('None')}
                  </button>
                ))}
              </div>
              <Input type="text" inputMode="numeric" dir="ltr" maxLength={7} aria-label={t('Amount in sats')} placeholder={t('sats')}
                className="h-9 w-24 min-w-0 flex-1 rounded-full bg-background px-3 text-base tabular-nums md:text-base" value={prize ? String(prize) : ''}
                onChange={(event) => setPrize(Math.min(PRIZE_MAX, prizeAmount(event.target.value.replace(/\D/g, ''))))} />
            </div>
            <p className="text-sm text-muted-foreground">{prize ? t('The losing side zaps it to the winner. Just for fun.') : t('Free. Wins and zaps to the winner earn points.')}</p>
          </fieldset>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button className="h-12 w-full rounded-full bg-linear-to-r from-amber-400 to-amber-500 text-base font-semibold text-stone-950 shadow-md hover:from-amber-300 hover:to-amber-500" disabled={busy || !ready} onClick={() => void start()}>
            {busy ? <Loader2 className="animate-spin" /> : <Play className="fill-current" />} {t('Start game')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
