import type { NostrEvent } from '@nostrify/nostrify';
import { AppWindow, ExternalLink, ThumbsUp } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Link } from 'react-router-dom';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { RoomRows } from '@/components/social/Room';
import { Button } from '@/components/ui/button';
import { useAppHandlers, useRecommendApp } from '@/hooks/useAppHandlers';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import { type Entity, entityOf } from '@/lib/social/appHandlers';
import { cn } from '@/lib/utils';

/** Other apps that open this kind of event (NIP-89), those people you follow recommend first. */
export function OpenWith({ kind, entity }: { kind: number; entity: Entity }) {
  const { user } = useCurrentUser();
  const { data, isLoading } = useAppHandlers(kind, entity);
  const recommend = useRecommendApp(kind);
  const { toast } = useToast();
  return (
    <section aria-label={t('Open with')} className="border-t">
      <h2 className="px-4 pt-5 pb-2 text-sm font-semibold text-muted-foreground sm:px-6">{t('Open with')}</h2>
      {isLoading ? <RoomRows count={2} /> : (
        <ul>
          {data?.apps.map((app) => {
            const mine = data.mine.includes(app.address);
            return (
              <li key={app.address} className="flex items-center gap-2 border-b pe-3 hover:bg-accent/40">
                <a href={app.url} target="_blank" rel="noopener noreferrer"
                  className="group flex min-w-0 flex-1 items-center gap-4 px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
                  {app.picture
                    ? <BlobImage src={app.picture} variant="avatar" className="size-11 shrink-0 rounded-2xl bg-muted" imgClassName="size-full object-cover" fallback={<AppWindow className="m-2.5 size-6" />} />
                    : <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-2xl bg-muted"><AppWindow className="size-6" /></span>}
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block truncate font-semibold group-hover:underline">{app.name}</span>
                    <span className="block truncate text-sm text-muted-foreground">
                      <bdi>{app.host}</bdi>{app.recommended > 0 && <> · {tf('Recommended by {n}', { n: app.recommended })}</>}
                    </span>
                  </span>
                </a>
                {user && (
                  <Button variant="ghost" size="icon" className={cn('shrink-0 rounded-full', mine && 'text-primary')} disabled={recommend.isPending}
                    aria-label={tf('Recommend {name}', { name: app.name })} aria-pressed={mine}
                    onClick={() => recommend.mutate({ address: app.address, on: !mine }, {
                      onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
                    })}>
                    <ThumbsUp className={cn(mine && 'fill-current')} />
                  </Button>
                )}
              </li>
            );
          })}
          <li className="border-b hover:bg-accent/40">
            <a href={`https://njump.me/${encodeURIComponent(entity.code)}`} target="_blank" rel="noopener noreferrer"
              className="group flex items-center gap-4 px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
              <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-2xl bg-muted"><ExternalLink className="size-5" /></span>
              <span className="font-semibold group-hover:underline">njump.me</span>
            </a>
          </li>
        </ul>
      )}
    </section>
  );
}

/** What an event of a kind this app doesn't draw says about itself (NIP-31), and what opens it. */
export function UnknownEvent({ event, relays = [] }: { event: NostrEvent; relays?: string[] }) {
  const alt = event.tags.find(([name]) => name === 'alt')?.[1]?.trim().slice(0, 500);
  const title = event.tags.find(([name]) => name === 'title' || name === 'name')?.[1]?.trim().slice(0, 200);
  return (
    <>
      <div className="flex gap-3 px-4 py-4 sm:px-6">
        <UserAvatar pubkey={event.pubkey} className="size-10 shrink-0" />
        <div className="min-w-0">
          <Link to={`/${nip19.npubEncode(event.pubkey)}`} className="block truncate font-bold hover:underline"><AuthorName pubkey={event.pubkey} /></Link>
          {title && <p dir="auto" className="mt-1 font-semibold wrap-anywhere">{title}</p>}
          <p dir="auto" className="mt-1 whitespace-pre-line text-muted-foreground wrap-anywhere">{alt ?? tf('Nostr event, kind {kind}', { kind: event.kind })}</p>
        </div>
      </div>
      <OpenWith kind={event.kind} entity={entityOf(event, relays)} />
    </>
  );
}
