import { NIP05 } from '@nostrify/nostrify';
import { useQuery } from '@tanstack/react-query';
import { nip19 } from 'nostr-tools';
import { Link, Navigate } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { normalizeNip05Link } from '@/lib/nostrLinks';

export function ResolveNip05Link({ address }: { address: string }) {
  const name = normalizeNip05Link(address);
  const lookup = useQuery({
    queryKey: ['nip05-link', name],
    enabled: Boolean(name),
    staleTime: 60_000,
    networkMode: 'always',
    retry: false,
    queryFn: async ({ signal }) => {
      if (!name) throw new Error('Invalid Nostr address');
      const profile = await NIP05.lookup(name, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        fetch: (url, options) => fetch(url, { ...options, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' }),
      });
      return nip19.npubEncode(profile.pubkey);
    },
  });
  if (!name) return <Navigate replace to="/open" state="No Nostr link found." />;
  if (lookup.data) return <Navigate replace to={`/${lookup.data}`} />;

  return (
    <main className="chat-wallpaper flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-md rounded-3xl border bg-background p-6 text-center shadow-sm sm:p-8">
        <h1 className="font-display text-3xl font-bold sm:text-4xl" aria-live="polite">
          {lookup.isFetching ? t('Looking up profile…') : t('Could not resolve this Nostr address.')}
        </h1>
        <p className="mt-2 break-all text-muted-foreground" dir="ltr">{name}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {!lookup.isFetching && <Button className="rounded-full" onClick={() => void lookup.refetch()}>{t('Try again')}</Button>}
          <Button variant="outline" className="rounded-full" asChild><Link replace to="/open">{t('Open a Nostr link')}</Link></Button>
        </div>
      </div>
    </main>
  );
}
