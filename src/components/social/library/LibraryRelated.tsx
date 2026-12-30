import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { BadgeCheck, Loader2, Newspaper, Pencil, Plus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { ProfileLink } from '@/components/ProfileLink';
import { RelativeTime } from '@/components/RelativeTime';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import KindCard from '@/components/social/library/KindCard';
import { AddRelayButton } from '@/components/settings/RelayTools';
import { LibraryDialog } from '@/components/social/library/LibraryDialog';
import { AddToPlaylist, PlaylistSongs } from '@/components/social/library/MusicRelated';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { currentStatus, useLibraryRelated, usePublishLibrary } from '@/hooks/useLibrary';
import { useCommandInstall } from '@/hooks/useSlashCommands';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import {
  addressOf, APP, APP_ASSET, APP_RELEASE, APP_SET, CASHU_MINT, COMMAND, EPISODE, FEDIMINT, GEOCACHE, GEOCACHE_FOUND, ISSUE, itemRoute, MINT_REVIEW, MUSIC_TRACK, NAMED_SITE, parseAddress, parseLibraryItem,
  checkedRelay, PATCH, PLAYLIST, PODCAST, PODCAST_AUTHOR, PULL_REQUEST, PULL_UPDATE, RELAY_CHECK, REPO, ROOT_SITE, SITE_SNAPSHOT, STALL, STALL_PRODUCT, STATUS_KINDS, statusLabel, tagOf, tagsOf, WIKI, WIKI_MERGE,
} from '@/lib/social/library';
import { OCARINA, readSong } from '@/lib/social/ocarina';
import { sourceRoute } from '@/lib/social/sources';
import {
  editForm, geocacheLogForm, isVerifiedFind, issueForm, type LibraryForm, mergeForm, mintReviewForm, ocarinaForm, patchForm, pullForm, statusTemplate, type Values, wikiForm,
} from '@/lib/social/libraryForms';

const WORK = [ISSUE, PULL_REQUEST, PATCH];
const ROWS = 20;

/** What belongs to an item, asked for by what it is. */
function filtersFor(event: NostrEvent): NostrFilter[] {
  const address = addressOf(event);
  const name = tagOf(event, 'd') ?? '';
  switch (event.kind) {
    case REPO: return [{ kinds: WORK, '#a': [address!], limit: 200 }, { kinds: STATUS_KINDS, '#a': [address!], limit: 400 }];
    case ISSUE: case PATCH: case PULL_REQUEST: {
      const repo = parseAddress(tagsOf(event, 'a').find((value) => value.startsWith(`${REPO}:`)));
      return [
        { kinds: STATUS_KINDS, '#e': [event.id], limit: 50 }, { kinds: [PULL_UPDATE], '#E': [event.id], authors: [event.pubkey], limit: 20 },
        ...(repo ? [{ kinds: [REPO], authors: [repo.pubkey], '#d': [repo.identifier], limit: 2 }] : []),
      ];
    }
    case WIKI: return [{ kinds: [WIKI], '#d': [name], limit: 60 }, { kinds: [WIKI_MERGE], '#a': [address!], limit: 30 }];
    case PODCAST: return [{ kinds: [EPISODE], authors: [event.pubkey], limit: 100 }, { kinds: [PODCAST_AUTHOR], '#p': [event.pubkey], limit: 20 }];
    case MUSIC_TRACK: return [{ kinds: [PLAYLIST], '#a': [address!], limit: 30 }];
    case OCARINA: return [{ kinds: [OCARINA], '#e': [event.id], limit: 100 }];
    case EPISODE: return [{ kinds: [PODCAST], authors: [event.pubkey], limit: 2 }];
    case APP: return [{ kinds: [APP_RELEASE], authors: [event.pubkey], '#i': [name], limit: 20 }, { kinds: [APP_SET], '#a': [address!], limit: 10 }];
    case APP_RELEASE: return tagsOf(event, 'e').length ? [{ kinds: [APP_ASSET], ids: tagsOf(event, 'e').slice(0, 30) }] : [];
    case GEOCACHE: return [{ kinds: [GEOCACHE_FOUND], '#a': [address!], limit: 100 }];
    case CASHU_MINT: case FEDIMINT: return name ? [{ kinds: [MINT_REVIEW], '#d': [name], limit: 100 }] : [];
    case STALL: return [{ kinds: [STALL_PRODUCT], authors: [event.pubkey], limit: 100 }];
    case ROOT_SITE: case NAMED_SITE: return [{ kinds: [SITE_SNAPSHOT], authors: [event.pubkey], '#a': [address!], limit: 30 }];
    default: return [];
  }
}

function relayHints(event: NostrEvent): string[] {
  return [...event.tags.filter(([name]) => name === 'relays').flatMap(([, ...urls]) => urls), ...tagsOf(event, 'relay'), ...(event.kind === GEOCACHE ? tagsOf(event, 'r') : []),
    ...(event.kind === APP || event.kind === APP_RELEASE ? ['wss://relay.zapstore.dev/'] : []), ...(WORK.includes(event.kind) || event.kind === REPO ? ['wss://relay.ngit.dev/', 'wss://gitnostr.com/'] : [])];
}

function Row({ event, status, note }: { event: NostrEvent; status?: string; note?: ReactNode }) {
  const card = parseLibraryItem(event);
  if (!card) return null;
  return (
    <li>
      <Link to={itemRoute(event)} className="flex items-start gap-3 px-4 py-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
        <UserAvatar pubkey={event.pubkey} className="size-9 shrink-0" />
        <span className="min-w-0 flex-1">
          <span dir="auto" className="line-clamp-2 leading-snug font-medium wrap-anywhere">{card.title}</span>
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <span>{card.type}</span><AuthorName pubkey={event.pubkey} className="max-w-40 truncate" /><RelativeTime seconds={event.created_at} short />{note}
          </span>
        </span>
        {status && <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold">{status}</span>}
      </Link>
    </li>
  );
}

function Rows({ title, children, count }: { title: string; children: ReactNode; count: number }) {
  return (
    <section aria-label={title} className="border-b pb-2">
      <h2 className="flex items-center gap-2 px-4 pt-4 pb-1 text-sm font-semibold text-muted-foreground sm:px-6">{title} <span className="font-normal tabular-nums">{count}</span></h2>
      <ul>{children}</ul>
    </section>
  );
}

/** Puts a slash command among those offered while writing (NIP-CD). */
function CommandButton({ event }: { event: NostrEvent }) {
  const { installed, ready, change } = useCommandInstall(event);
  const { toast } = useToast();
  return (
    <Button variant={installed ? 'outline' : 'default'} size="sm" className="rounded-full pointer-coarse:h-11" disabled={!ready || change.isPending}
      onClick={() => change.mutate(undefined, { onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }) })}>
      {change.isPending ? <Loader2 className="motion-safe:animate-spin" /> : !installed && <Plus />} {installed ? t('Remove from my commands') : t('Add to my commands')}
    </Button>
  );
}

interface Open { form: LibraryForm; base?: NostrEvent; initial?: Values }

/** Under an item's own page: what can be done with it, and what belongs to it. */
export default function LibraryRelated({ event }: { event: NostrEvent }) {
  const me = useCurrentUser().user?.pubkey;
  const navigate = useNavigate();
  const { toast } = useToast();
  const publish = usePublishLibrary();
  const [open, setOpen] = useState<Open>();
  const [closed, setClosed] = useState(false);
  const [rows, setRows] = useState(ROWS);
  const hints = relayHints(event);
  const [extra] = useState(hints);
  const { events, isLoading } = useLibraryRelated(event.id, filtersFor(event), extra);
  const of = (...kinds: number[]) => events.filter((item) => kinds.includes(item.kind) && item.id !== event.id);
  const mine = me === event.pubkey;

  // The newest version's files (NIP-82) hang off the version, not the app.
  const release = event.kind === APP ? of(APP_RELEASE).filter((item) => (tagOf(item, 'c') ?? 'main') === 'main')[0] ?? of(APP_RELEASE)[0] : undefined;
  const assets = useLibraryRelated(`assets:${release?.id ?? ''}`, release ? filtersFor(release) : [], extra).events.filter((item) => item.pubkey === event.pubkey);

  const own = mine ? editForm(event) : undefined;
  const version = event.kind === WIKI ? of(WIKI).find((item) => item.pubkey === me) : undefined;
  const actions: { label: string; open: Open }[] = !me ? [] : [
    ...(own ? [{ label: t('Edit'), open: { form: own, base: event } }] : []),
    ...(event.kind === REPO ? [issueForm(event), pullForm(event), patchForm(event)].map((form) => ({ label: form.title, open: { form } })) : []),
    ...(event.kind === WIKI && !mine ? [version
      ? { label: t('Suggest your version'), open: { form: mergeForm(version, event) } }
      : { label: t('Write your version'), open: { form: wikiForm(event), initial: wikiForm().read!(event) } }] : []),
    ...(event.kind === GEOCACHE && !mine ? [{ label: t('Log a visit'), open: { form: geocacheLogForm(event) } }] : []),
    ...(event.kind === OCARINA && readSong(event) ? [{ label: t('Answer with a song'), open: { form: ocarinaForm(event) } }] : []),
    ...(event.kind === CASHU_MINT || event.kind === FEDIMINT ? [{ label: t('Recommend this mint'), open: { form: mintReviewForm(event) } }] : []),
  ];

  const work = WORK.includes(event.kind);
  const repo = work ? of(REPO)[0] : undefined;
  const status = work ? currentStatus(event, events, repo) : undefined;
  const maintains = !!me && (mine || tagsOf(event, 'a').some((value) => value.startsWith(`${REPO}:${me}:`))
    || !!repo?.tags.some(([name, ...keys]) => name === 'maintainers' && keys.includes(me)));
  const setStatus = (kind: number) => publish.mutate({ template: statusTemplate(event, kind), relays: extra }, {
    onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
  });

  const threads = event.kind === REPO
    ? of(...WORK).filter((item) => item.kind !== PATCH || !tagsOf(item, 'e').length).map((item) => ({ item, state: currentStatus(item, events, event) }))
      .filter(({ state }) => closed === (state === 1631 || state === 1632)) : [];
  const plain = [
    { title: t('Other versions'), list: of(WIKI) },
    { title: t('Suggested edits'), list: of(WIKI_MERGE) },
    { title: t('Episodes'), list: of(EPISODE) },
    { title: t('Podcast'), list: event.kind === EPISODE ? of(PODCAST) : [] },
    { title: t('Albums and playlists'), list: of(PLAYLIST).filter((item) => tagOf(item, 'private') !== 'true') },
    { title: t('Versions'), list: of(APP_RELEASE) },
    { title: t('In collections'), list: of(APP_SET) },
    { title: t('Recommended by'), list: of(MINT_REVIEW) },
    { title: t('Products'), list: of(STALL_PRODUCT).filter((item) => item.content.includes(tagOf(event, 'd') ?? '')) },
    { title: t('Snapshots'), list: of(SITE_SNAPSHOT) },
  ].filter(({ list }) => list.length);
  // Only those who also name this podcast as theirs (NIP-F4).
  const hosts = event.kind === PODCAST ? tagsOf(event, 'p').filter((key) => events.some((item) => item.kind === PODCAST_AUTHOR && item.pubkey === key)) : [];
  const finds = of(GEOCACHE_FOUND);
  const files = event.kind === APP ? assets : of(APP_ASSET).filter((item) => item.pubkey === event.pubkey);

  const answers = of(OCARINA).filter((item) => readSong(item)?.source?.id === event.id);

  const relay = event.kind === RELAY_CHECK && me ? checkedRelay(event) : undefined;

  return (
    <>
      {event.kind === PLAYLIST && <PlaylistSongs event={event} />}
      {event.kind === MUSIC_TRACK && <AddToPlaylist event={event} />}
      {event.kind === COMMAND && me && <div className="border-b px-4 py-3 sm:px-6"><CommandButton event={event} /></div>}
      {relay && <div className="flex flex-wrap gap-2 border-b px-4 py-3 sm:px-6"><AddRelayButton relay={relay} /><Button asChild variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11"><Link to={sourceRoute({ type: 'relay', value: relay })}><Newspaper /> {t('See its posts')}</Link></Button></div>}
      {(actions.length > 0 || (work && (maintains || status !== undefined))) && (
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3 sm:px-6">
          {work && status !== undefined && (maintains ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" disabled={publish.isPending}>
                  {publish.isPending && <Loader2 className="motion-safe:animate-spin" />}{tf('Status: {status}', { status: statusLabel(status) })}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {STATUS_KINDS.map((kind) => <DropdownMenuItem key={kind} disabled={kind === status} onSelect={() => setStatus(kind)}>{statusLabel(kind)}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : <span className="rounded-full bg-muted px-3 py-1 text-sm font-semibold">{statusLabel(status)}</span>)}
          {actions.map((action) => (
            <Button key={action.label} variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => setOpen(action.open)}>
              {action.open.base ? <Pencil /> : <Plus />} {action.label}
            </Button>
          ))}
        </div>
      )}

      {hosts.length > 0 && (
        <Rows title={t('Hosts')} count={hosts.length}>
          {hosts.map((pubkey) => (
            <li key={pubkey}>
              <ProfileLink pubkey={pubkey} className="flex items-center gap-3 px-4 py-2 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
                <UserAvatar pubkey={pubkey} className="size-9" /><AuthorName pubkey={pubkey} className="truncate font-medium" />
              </ProfileLink>
            </li>
          ))}
        </Rows>
      )}

      {answers.length > 0 && (
        <section aria-label={t('Answered with a song')} className="border-b px-4 py-4 sm:px-6">
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{t('Answered with a song')}</h2>
          <ul className="space-y-5">
            {answers.map((item) => (
              <li key={item.id}>
                <Link to={itemRoute(item)} className="flex min-w-0 items-center gap-2 rounded text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                  <UserAvatar pubkey={item.pubkey} className="size-6" /><AuthorName pubkey={item.pubkey} className="min-w-0 truncate font-medium" /><RelativeTime seconds={item.created_at} short className="shrink-0" />
                </Link>
                <KindCard event={item} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {files.length > 0 && (
        <section aria-label={t('Downloads')} className="border-b px-4 py-4 sm:px-6">
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{t('Downloads')}</h2>
          <ul className="space-y-4">{files.map((item) => <li key={item.id}><KindCard event={item} /></li>)}</ul>
        </section>
      )}

      {event.kind === REPO && !isLoading && (
        <Rows title={closed ? t('Closed') : t('Issues and changes')} count={threads.length}>
          {threads.slice(0, rows).map(({ item, state }) => <Row key={item.id} event={item} status={statusLabel(state)} />)}
          {!threads.length && <li className="px-4 py-3 text-sm text-muted-foreground sm:px-6">{t('Nothing here yet.')}</li>}
          <li className="flex gap-2 px-4 py-2 sm:px-6">
            {threads.length > rows && <Button variant="outline" size="sm" className="rounded-full" onClick={() => setRows(rows + ROWS)}>{t('Show more')}</Button>}
            <Button variant="ghost" size="sm" className="rounded-full" onClick={() => setClosed(!closed)}>{closed ? t('Show open') : t('Show closed')}</Button>
          </li>
        </Rows>
      )}

      {finds.length > 0 && (
        <Rows title={t('Found by')} count={finds.length}>
          {finds.slice(0, rows).map((item) => (
            <Row key={item.id} event={item} note={isVerifiedFind(item, event) && <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><BadgeCheck aria-hidden="true" className="size-4" />{t('Proven')}</span>} />
          ))}
        </Rows>
      )}

      {plain.map(({ title, list }) => (
        <Rows key={title} title={title} count={list.length}>
          {list.slice(0, rows).map((item) => <Row key={item.id} event={item} />)}
          {list.length > rows && <li className="px-4 py-2 sm:px-6"><Button variant="outline" size="sm" className="rounded-full" onClick={() => setRows(rows + ROWS)}>{t('Show more')}</Button></li>}
        </Rows>
      ))}

      {open && <LibraryDialog {...open} relays={extra} onClose={() => setOpen(undefined)} onSaved={(saved) => navigate(itemRoute(saved))} />}
    </>
  );
}
