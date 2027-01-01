import { Suspense, useState } from 'react';

import { ViewOnceIcon } from '@/components/chat/ViewOnceIcon';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { attachmentInfo } from '@/lib/dm/attachment';
import { getTagValue } from '@/lib/dm/conversation';
import type { ChatMessage } from '@/lib/dm/types';
import { formatClock } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { lazy } from '@/lib/lazy';

const ViewOnceViewer = lazy(() => import('@/components/chat/ViewOnceViewer').then((module) => ({ default: module.ViewOnceViewer })));

/** A view once message in the chat: what it is and whether it was opened, never a preview. */
export function ViewOnceFile({ message }: { message: ChatMessage }) {
  const me = useCurrentUser().user?.pubkey;
  /** The message as it was when tapped: opening it takes its file out of the chat. */
  const [viewing, setViewing] = useState<ChatMessage>();
  const { kind, supported, remoteUrl } = attachmentInfo(message);
  const mine = message.pubkey === me;
  const openers = message.openedBy?.filter((pubkey) => pubkey !== message.pubkey) ?? [];
  const opened = mine ? openers.length > 0 : !!me && openers.includes(me);
  const canOpen = !mine && !opened && supported && !!remoteUrl;

  const seconds = Number(getTagValue(message, 'duration'));
  const name = kind === 'image' ? t('Photo') : kind === 'video' ? t('Video') : t('Voice message');
  const title = kind === 'audio' && seconds > 0 && Number.isFinite(seconds) ? `${name} · ${formatClock(seconds)}` : name;
  const detail = opened ? (mine && message.via ? tf('Opened by {n}', { n: openers.length }) : t('Opened'))
    : mine ? t('View once') : canOpen ? t('Tap to view once') : t("Can't be opened");

  const row = (
    <>
      <span className={cn('grid size-10 shrink-0 place-items-center rounded-full', canOpen ? 'bg-primary text-primary-foreground' : 'bg-current/10')}>
        <ViewOnceIcon opened={opened} className="size-6" />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{title}</span>
        <span className="block truncate text-xs opacity-75">{detail}</span>
      </span>
    </>
  );
  const box = 'flex w-56 max-w-full items-center gap-3 rounded-xl p-2 text-start text-sm';

  return (
    <>
      {canOpen ? (
        <button type="button" onClick={() => setViewing(message)}
          className={cn(box, 'transition-colors hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:hover:bg-white/5')}>
          {row}
        </button>
      ) : <div className={cn(box, opened && 'opacity-80')}>{row}</div>}
      {viewing && (
        <Suspense fallback={null}>
          <ViewOnceViewer message={viewing} onClose={() => setViewing(undefined)} />
        </Suspense>
      )}
    </>
  );
}
