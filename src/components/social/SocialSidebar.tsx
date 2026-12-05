import { bech32 } from '@scure/base';
import { ChevronDown, ChevronUp, Trophy, UserRound, Zap } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ProfileAvatar, ProfileEmojiText } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { SupportInvoiceDialog } from '@/components/wallet/SupportInvoiceDialog';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useSupporters } from '@/hooks/useSupporters';
import { SUPPORT_ADDRESS, SUPPORT_LNURL } from '@/lib/social/supporters';
import { displayName } from '@/lib/format';
import { locale, t, tf } from '@/lib/i18n';

const lnurl = bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode(SUPPORT_LNURL)), false);
const number = new Intl.NumberFormat(locale());

export function SocialSidebar({ compact = false }: { compact?: boolean }) {
  const board = useSupporters();
  const [expanded, setExpanded] = useState(false);
  const entries = board.data?.supporters ?? [];
  const limit = compact && !expanded ? 3 : 100;
  const visible = entries.slice(0, limit);
  const blocked = useBlockedSet();
  const profiles = useContactProfiles(visible.flatMap(({ pubkey }) => pubkey && !blocked.has(pubkey) ? [pubkey] : []));
  const byKey = new Map(profiles.data?.map(person => [person.pubkey, person]));
  const walletInactive = board.data?.active === false;
  const body = <>
    <section aria-label={t('Support nostr.buzz')} className="rounded-2xl border bg-card p-4 text-card-foreground">
      <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold"><Zap aria-hidden="true" className="size-5 fill-primary text-primary" />{t('Support nostr.buzz')}</h2>
      <div className={compact ? 'flex flex-wrap items-center gap-4' : 'flex flex-col items-center gap-3 text-center'}>
        {!walletInactive && <Link to={'/wallet?zap=' + encodeURIComponent(SUPPORT_ADDRESS)} aria-label={t('Zap with your nostr.buzz wallet')} className="block shrink-0 overflow-hidden rounded-lg bg-white focus-visible:outline-2 focus-visible:outline-ring">
          <QRCodeCanvas value={'LIGHTNING:' + lnurl.toUpperCase()} scale={6} margin={4}
            className={compact ? 'w-32! [image-rendering:pixelated]' : 'w-44! [image-rendering:pixelated]'} />
        </Link>}
        <div className={compact ? 'min-w-0 flex-1 space-y-2' : 'w-full space-y-2'}>
          <bdi className="block text-sm font-semibold" dir="ltr">{SUPPORT_ADDRESS}</bdi>
          {walletInactive ? <p role="status" className="text-xs text-muted-foreground">{t('This wallet cannot accept payments right now.')}</p> : <>
            <p className="text-xs text-muted-foreground">{t('Amounts and comments are public.')}</p>
            <SupportInvoiceDialog />
          </>}
        </div>
      </div>
    </section>
    <section aria-label={t('Top 100 supporters')}>
      <h2 className="mb-2 flex items-center gap-2 font-display text-base font-bold"><Trophy aria-hidden="true" className="size-4 text-amber-700 dark:text-amber-400" />{t('Top 100 supporters')}</h2>
      {board.isError && <div role="status" className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        {t('Could not update the ranking.')}<Button size="sm" variant="ghost" onClick={() => void board.refetch()}>{t('Try again')}</Button>
      </div>}
      {board.isPending ? <div aria-busy="true" aria-label={t('Loading')} className="space-y-2">
        {[1, 2, 3].map(row => <Skeleton key={row} className="h-10 rounded-lg" />)}
      </div> : board.data && !entries.length ? <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
        {t('No supporters yet.')}
      </p> : <ol className="divide-y divide-border/60">
        {visible.map((entry, i) => {
          const { pubkey, sats, message } = entry;
          if (pubkey && blocked.has(pubkey)) return <li key={pubkey} className="flex min-h-12 items-center gap-2 text-xs text-muted-foreground">
            <span className="w-6 text-center tabular-nums">{number.format(i + 1)}</span>
            <span className="flex-1">{t('Blocked')}</span><span className="pe-1 tabular-nums">{tf('{n} sats', { n: number.format(sats) })}</span>
          </li>;
          const person = pubkey ? byKey.get(pubkey) : undefined;
          return <li key={entry.pubkey === null ? 'anon:' + entry.id : entry.pubkey} className="py-1">
            <div className="flex min-h-10 items-center gap-2">
              <span className="w-6 shrink-0 text-center text-xs font-semibold text-muted-foreground tabular-nums">{number.format(i + 1)}</span>
              {pubkey === null ? <div className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted"><UserRound aria-hidden="true" className="size-4" /></span>
                {t('Anonymous')}
              </div> : <Link to={'/' + nip19.npubEncode(pubkey)} className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-md hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring">
                <ProfileAvatar pubkey={pubkey} metadata={person?.metadata} emojiTags={person?.emojiTags} className="size-8 shrink-0" />
                <bdi className="truncate text-sm font-semibold"><ProfileEmojiText text={displayName(pubkey, person?.metadata)} tags={person?.emojiTags} /></bdi>
              </Link>}
              <span className="shrink-0 pe-1 text-xs font-medium tabular-nums">{tf('{n} sats', { n: number.format(sats) })}</span>
            </div>
            {message && <p className="ms-8 pb-1 text-start text-sm whitespace-pre-wrap text-muted-foreground wrap-anywhere" dir="auto">{message}</p>}
          </li>;
        })}
      </ol>}
      {compact && entries.length > 3 && <Button variant="ghost" className="w-full" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? <ChevronUp /> : <ChevronDown />}{expanded ? t('Show fewer supporters') : t('Show all supporters')}
      </Button>}
    </section>
  </>;
  if (compact) return <aside aria-label={t('Supporters')} className="space-y-4 border-b px-4 py-4">{body}</aside>;
  return <ScrollArea asChild className="sticky top-[env(safe-area-inset-top)] max-h-[calc(100dvh-env(safe-area-inset-top)-var(--safe-bottom))] w-64 shrink-0 self-start xl:w-80">
    <aside aria-label={t('Supporters')} className="space-y-5 overscroll-y-contain px-4 py-5 xl:px-5">{body}</aside>
  </ScrollArea>;
}
