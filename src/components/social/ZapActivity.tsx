import { Zap } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { AuthorName } from '@/components/chat/UserAvatar';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { TrustBadge } from '@/components/social/TrustBadge';
import { ZapTierMark } from '@/components/social/ZapTierPicker';
import type { PostZap } from '@/hooks/useSocial';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
export function ZapActivity({ zaps, focus }: { zaps: PostZap[]; focus: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const preview = focus ? 5 : 2;
  const visible = expanded ? zaps : zaps.slice(0, preview);
  const verifiedMsats = zaps.reduce((sum, zap) => sum + (zap.verified ? Math.round(zap.sats * 1000) : 0), 0);

  return (
    <section aria-label={t('Zap activity')} className="mt-1 border-t pt-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 font-semibold">
        <span className="inline-flex items-center gap-1"><Zap aria-hidden="true" className="size-3.5 text-amber-700 dark:text-amber-400" />{t('Zaps')}</span>
        {Number.isSafeInteger(verifiedMsats) && verifiedMsats > 0 && (
          <span className="font-normal text-muted-foreground">
            {(verifiedMsats / 1000).toLocaleString()} {t('sats')} {t('verified')}
          </span>
        )}
      </div>
      <ul className="mt-1 space-y-1.5">
        {visible.map(zap => (
          <li key={zap.paymentHash} className="flex min-w-0 gap-2">
            <ZapTierMark sats={zap.sats} className="mt-px size-5 rounded-md shadow-sm" iconClassName="size-3" />
            <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-1.5">
              {zap.anonymous ? <span>{t('Anonymous')}</span> : (
                <Link to={`/${nip19.npubEncode(zap.actor)}`} className="max-w-full truncate font-medium hover:underline" dir="auto">
                  <AuthorName pubkey={zap.actor} />
                </Link>
              )}
              {!zap.anonymous && <TrustBadge pubkey={zap.actor} className="self-center" />}
              <span className="font-medium text-amber-700 dark:text-amber-400">{zap.sats.toLocaleString()} {t('sats')}</span>
              {!zap.verified && (
                <span className="text-xs text-muted-foreground" title={t('This signed public receipt could not be confirmed with the recipient’s current wallet.')}>
                  {t('Reported zap')}
                </span>
              )}
              {!zap.anonymous && <SocialBlockMenu pubkey={zap.actor} />}
            </div>
            {!zap.anonymous && zap.comment && <p dir="auto" className={cn('whitespace-pre-wrap wrap-anywhere text-muted-foreground', !focus && 'line-clamp-2')}>{zap.comment}</p>}
            </div>
          </li>
        ))}
      </ul>
      {zaps.length > preview && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="mt-1 min-h-11 rounded px-1 font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {expanded ? t('Show fewer zaps') : zaps.length - preview === 1
          ? tf('Show {n} more zap', { n: zaps.length - preview })
          : tf('Show {n} more zaps', { n: zaps.length - preview })}
        </button>
      )}
    </section>
  );
}
