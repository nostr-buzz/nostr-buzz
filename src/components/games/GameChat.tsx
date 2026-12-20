import { Loader2, Phone, SendHorizontal, Video } from 'lucide-react';
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { MessageText } from '@/components/chat/MessageText';
import { AuthorName } from '@/components/chat/UserAvatar';
import { GameCallPanel } from '@/components/games/GameCall';
import type { GameCallMedia, GameCallState } from '@/hooks/useGameCall';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useCalls } from '@/hooks/useCalls';
import { useToast } from '@/hooks/useToast';
import { GAME_CHAT_MAX, type GameChatMessage } from '@/lib/games/chat';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/**
 * The game's own chat, beside the board: it lasts as long as the game. With one opponent it
 * also starts a voice or video call, which stays in a small window so the board is still seen.
 * With more players the call is the table's own, shown at the top of the chat.
 */
export function GameChat({ messages, me, others, canSend, onSend, active, call, media, players, className }: {
  messages: readonly GameChatMessage[];
  me: string;
  /** The other players. */
  others: readonly string[];
  canSend: boolean;
  onSend: (text: string) => Promise<void>;
  /** The chat was opened over the board (small windows): its box takes the keyboard. */
  active: boolean;
  /** The table's call, in a game of more than two. */
  call?: GameCallState;
  media?: GameCallMedia;
  /** Everyone at the table, in the order of their seats. */
  players?: readonly string[];
  className?: string;
}) {
  const calls = useCalls();
  const { toast } = useToast();
  const [text, setText] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLLIElement>(null);
  const newest = messages.at(-1)?.id;
  const peer = others.length === 1 ? others[0] : undefined;

  // The newest message stays in view.
  useLayoutEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [newest, active]);
  useEffect(() => {
    if (active && window.matchMedia('(max-width: 1023px)').matches) field.current?.focus({ preventScroll: true });
  }, [active]);

  const send = (event: FormEvent) => {
    event.preventDefault();
    const content = text.trim();
    if (!content || !canSend) return;
    setText('');
    onSend(content).catch(() => toast({ title: t('Message failed'), variant: 'destructive' }));
  };

  return (
    <section className={cn('flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-muted/30', className)} aria-label={t('Game chat')}>
      <header className="flex shrink-0 items-center gap-1 border-b bg-background/60 py-1.5 ps-4 pe-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{t('Game chat')}</h3>
        {peer && calls.supported && (
          <>
            <Button variant="ghost" size="icon" className="size-9 rounded-full" disabled={calls.phase !== 'idle'} aria-label={t('Voice call')} title={t('Voice call')}
              onClick={() => calls.startCall(peer, false, { small: true })}>
              <Phone />
            </Button>
            <Button variant="ghost" size="icon" className="size-9 rounded-full" disabled={calls.phase !== 'idle'} aria-label={t('Video call')} title={t('Video call')}
              onClick={() => calls.startCall(peer, true, { small: true })}>
              <Video />
            </Button>
          </>
        )}
        {call && !call.invite && !call.room && calls.supported && (
          <>
            <Button variant="ghost" size="icon" className="size-9 rounded-full" disabled={!call.able || call.busy} aria-label={t('Voice call')} title={t('Voice call')}
              onClick={() => void call.start(false)}>
              {call.busy ? <Loader2 className="animate-spin" /> : <Phone />}
            </Button>
            <Button variant="ghost" size="icon" className="size-9 rounded-full" disabled={!call.able || call.busy} aria-label={t('Video call')} title={t('Video call')}
              onClick={() => void call.start(true)}>
              <Video />
            </Button>
          </>
        )}
      </header>
      {call && players && <GameCallPanel call={call} media={media} players={players} me={me} />}
      <ScrollArea className="min-h-0 flex-1" viewportClassName="flex flex-col">
        {messages.length === 0 ? (
          <p className="m-auto max-w-56 px-4 py-8 text-center text-sm text-muted-foreground">{t('Only for this game. Gone when it ends.')}</p>
        ) : (
          <ol className="mt-auto flex flex-col gap-1 p-3" aria-live="polite" aria-relevant="additions">
            {messages.map((message, index) => {
              const mine = message.pubkey === me;
              const opens = messages[index - 1]?.pubkey !== message.pubkey;
              return (
                <li key={message.id} className={cn('flex flex-col', mine ? 'items-end' : 'items-start', opens && index > 0 && 'mt-2')}>
                  {others.length > 1 && !mine && opens && <AuthorName pubkey={message.pubkey} className="max-w-full truncate px-3 pb-0.5 text-xs font-medium text-muted-foreground" />}
                  <div dir="auto" className={cn('max-w-[88%] min-w-0 rounded-2xl px-3 py-1.5 text-sm leading-6 wrap-anywhere',
                    mine ? 'rounded-ee-md bg-primary text-primary-foreground' : 'rounded-es-md bg-background shadow-xs ring-1 ring-foreground/5',
                    message.status === 'sending' && 'opacity-60')}>
                    <MessageText content={message.content} previews={false} compact />
                  </div>
                  {message.status === 'failed' && <span role="alert" className="px-2 pt-0.5 text-xs text-destructive">{t('Message failed')}</span>}
                </li>
              );
            })}
            <li ref={end} aria-hidden="true" />
          </ol>
        )}
      </ScrollArea>
      {canSend && (
        <form onSubmit={send} className="flex shrink-0 items-center gap-2 border-t bg-background/60 p-2">
          <Input ref={field} value={text} onChange={(event) => setText(event.target.value)} dir="auto" maxLength={GAME_CHAT_MAX} enterKeyHint="send" autoComplete="off"
            placeholder={t('Message')} aria-label={t('Message')} className="h-10 flex-1 rounded-full border-transparent bg-muted px-4 text-base shadow-none md:text-base dark:bg-muted" />
          <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full" disabled={!text.trim()} aria-label={t('Send')} title={t('Send')}>
            <SendHorizontal className="rtl:-scale-x-100" />
          </Button>
        </form>
      )}
    </section>
  );
}
