import type { NostrEvent } from '@nostrify/nostrify';
import { Link2 } from 'lucide-react';
import { Link } from 'react-router-dom';

import { t } from '@/lib/i18n';
import { externalIds } from '@/lib/social/externalIds';

const chip = 'inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-sm';

/** The books, places, films and pages a post is about (NIP-73). */
export function ExternalIds({ event }: { event: NostrEvent }) {
  const items = externalIds(event);
  if (!items.length) return null;
  return (
    <ul aria-label={t('About')} className="mt-2 flex flex-wrap gap-2">
      {items.map(({ id, type, label, href }) => {
        const content = (
          <>
            <Link2 aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="shrink-0 text-muted-foreground">{type}</span>
            <bdi className="min-w-0 truncate font-medium">{label}</bdi>
          </>
        );
        return (
          <li key={id} className="max-w-full min-w-0">
            {href?.startsWith('/') ? <Link to={href} className={`${chip} hover:bg-accent`}>{content}</Link>
              : href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={`${chip} hover:bg-accent`}>{content}</a>
                : <span className={chip}>{content}</span>}
          </li>
        );
      })}
    </ul>
  );
}
