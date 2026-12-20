import { ScrollArea } from '@/components/ui/scroll-area';
import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { Gamepad2, Loader2, Trophy } from 'lucide-react';
import { useMemo, useState } from 'react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { publishGame } from '@/hooks/useGame';
import type { Conversation } from '@/lib/dm/types';
import { GameIcon } from '@/components/games/GameIcon';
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

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Gamepad2 className="size-5 text-amber-500" aria-hidden="true" /> {t('Play a game')}</DialogTitle>
          <DialogDescription>{gameHint(game)}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div role="radiogroup" aria-label={t('Game')} className="grid grid-cols-2 gap-2">
            {CHOICES.map((id) => (
              <button key={id} type="button" role="radio" aria-checked={game === id} onClick={() => choose(id)}
                className={cn('flex min-h-11 items-center gap-2 rounded-xl border px-3 text-start font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  game === id ? 'border-amber-500 bg-amber-50 dark:bg-amber-400/10' : 'hover:bg-accent/60')}>
                <GameIcon type={id} className="size-5 shrink-0 text-amber-500" /> <span className="min-w-0 truncate">{gameName(id)}</span>
              </button>
            ))}
          </div>
          {oneToOne ? (
            <div className="flex items-center gap-3 rounded-xl border p-3">
              <UserAvatar pubkey={everyone[0]} className="size-10" />
              <AuthorName pubkey={everyone[0]} className="min-w-0 flex-1 truncate font-medium" />
            </div>
          ) : (
            <fieldset className="space-y-1">
              <legend className="mb-1 text-sm font-medium">{game === 'hokm' ? t('Pick three players') : most === 1 ? t('Pick a player') : tf('Pick up to {n} players', { n: most })}</legend>
              <ScrollArea asChild>
                <ul className="max-h-64 space-y-1">
                  {everyone.map((pubkey) => (
                    <li key={pubkey}>
                      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-accent/60">
                        <Switch checked={picked.includes(pubkey)} disabled={!picked.includes(pubkey) && picked.length >= most}
                          onCheckedChange={(on) => toggle(pubkey, on)} />
                        <UserAvatar pubkey={pubkey} className="size-8" />
                        <AuthorName pubkey={pubkey} className="min-w-0 flex-1 truncate" />
                      </label>
                    </li>
                  ))}
                </ul>
              </ScrollArea>
            </fieldset>
          )}
          {game === 'hokm' && <p className="text-sm text-muted-foreground">{oneToOne ? t('Hokm needs a group of four.') : t('Your teammate is the second player you pick.')}</p>}
          <fieldset className="space-y-2">
            <legend className="mb-1 flex items-center gap-1.5 text-sm font-medium"><Trophy className="size-4 text-amber-500" aria-hidden="true" /> {t('Prize')}</legend>
            <div className="flex flex-wrap items-center gap-2">
              <div role="radiogroup" aria-label={t('Prize')} className="flex flex-wrap gap-2">
                {PRIZE_CHOICES.map((sats) => (
                  <button key={sats} type="button" role="radio" aria-checked={prize === sats} onClick={() => setPrize(sats)}
                    className={cn('min-h-9 rounded-full border px-3 text-sm font-medium tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                      prize === sats ? 'border-amber-500 bg-amber-50 dark:bg-amber-400/10' : 'hover:bg-accent/60')}>
                    {sats ? sats.toLocaleString() : t('None')}
                  </button>
                ))}
              </div>
              <Input type="text" inputMode="numeric" dir="ltr" maxLength={7} aria-label={t('Amount in sats')} placeholder={t('sats')}
                className="h-9 w-24 rounded-full px-3 text-base tabular-nums md:text-base" value={prize ? String(prize) : ''}
                onChange={(event) => setPrize(Math.min(PRIZE_MAX, prizeAmount(event.target.value.replace(/\D/g, ''))))} />
            </div>
            <p className="text-sm text-muted-foreground">{prize ? t('The losing side zaps it to the winner. Just for fun.') : t('Free. Wins and zaps to the winner earn points.')}</p>
          </fieldset>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button disabled={busy || !ready} onClick={() => void start()}>
            {busy && <Loader2 className="animate-spin" />} {t('Start game')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
