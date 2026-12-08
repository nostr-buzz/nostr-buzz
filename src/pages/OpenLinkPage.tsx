import { useSeoMeta } from '@unhead/react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { BeeMark } from '@/components/brand/Brand';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { nostrLinkTarget } from '@/lib/nostrLinks';

/**
 * Where Nostr links from outside arrive: `/open?uri=…` from a clicked `nostr:` or `web+nostr:`
 * link, `/open?text=…&url=…` from a link shared to the installed app. It goes straight on to
 * the profile, post or article, or says why it can't.
 */
export default function OpenLinkPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // Read once: the address is cleaned right away, so a key shared by mistake doesn't stay in it.
  const [target] = useState(() => nostrLinkTarget(['uri', 'url', 'text', 'title'].map((key) => params.get(key) ?? '').join(' ')));
  useSeoMeta({ title: t('Open link · nostr.buzz') });

  useEffect(() => {
    navigate(target && 'path' in target ? target.path : '/open', { replace: true });
  }, [navigate, target]);

  if (target && 'path' in target) return null;
  return (
    <main className="chat-wallpaper flex min-h-dvh items-center justify-center p-6">
      <div className="max-w-sm text-center">
        <BeeMark className="mx-auto size-20" />
        <h1 className="mt-4 font-display text-3xl font-extrabold">{t('Can\'t open this link')}</h1>
        <p className="mt-2 text-lg text-pretty text-muted-foreground">
          {target ? t('This is a private key (nsec). Never share it.') : t('No Nostr link found.')}
        </p>
        <Button asChild className="mt-6 rounded-full px-6">
          <Link to="/">{t('Back to chats')}</Link>
        </Button>
      </div>
    </main>
  );
}
