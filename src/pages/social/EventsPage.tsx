import { useSeoMeta } from '@unhead/react';
import {
  ArrowLeft, CalendarDays, CalendarPlus, Check, CircleHelp, Clock, Globe, ImageOff, ImagePlus, Link2, Loader2, MapPin, Pencil, Plus, Trash2, Users, UsersRound, X,
} from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { MessageText } from '@/components/chat/MessageText';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { PageTabsList, PageTabsTrigger, Tabs, TabsContent } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useBack } from '@/hooks/useBack';
import {
  useAnswer, useCalendarEvent, useCalendarEvents, useDeleteCalendarEvent, useRsvps, useSaveCalendarEvent,
} from '@/hooks/useCalendar';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { osmLink } from '@/lib/geohash';
import { locale, t, tf } from '@/lib/i18n';
import { MAX_MEDIA_BYTES, saveBlobUrl } from '@/lib/media/blobs';
import { prepareUpload } from '@/lib/media/compress';
import { sanitizeUrl } from '@/lib/sanitize';
import {
  type CalendarDraft, type CalendarEvent, calendarIcs, calendarRoute, DATE_EVENT, DAY, dateSeconds, isOver, type Rsvp, type RsvpStatus,
  startsLocal, TIME_EVENT,
} from '@/lib/social/calendar';
import { cn } from '@/lib/utils';

const number = (value: number) => new Intl.NumberFormat(locale()).format(value);
const profilePath = (pubkey: string) => '/' + nip19.npubEncode(pubkey);
const ownZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const ANSWERS: { status: RsvpStatus; label: () => string; icon: typeof Check }[] = [
  { status: 'accepted', label: () => t('Going'), icon: Check },
  { status: 'tentative', label: () => t('Maybe'), icon: CircleHelp },
  { status: 'declined', label: () => t("Can't go"), icon: X },
];

/* ---------- dates ---------- */

/** The last day of an all-day event, at local midnight. */
function lastDay(event: CalendarEvent): Date | undefined {
  return event.end ? new Date(startsLocal({ allDay: true, start: event.end - DAY }) * 1000) : undefined;
}

/** "Sat, Dec 13, 7:00 – 9:00 PM", "Sat, Dec 13 – Mon, Dec 15", with the year when it isn't this one. */
function formatWhen(event: CalendarEvent, { long = false, timeZone }: { long?: boolean; timeZone?: string } = {}): string {
  const start = new Date(startsLocal(event) * 1000);
  const year = start.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' as const };
  const date = { weekday: long ? 'long' as const : 'short' as const, month: long ? 'long' as const : 'short' as const, day: 'numeric' as const, ...year };
  if (event.allDay) {
    const format = new Intl.DateTimeFormat(locale(), { ...date, timeZone: undefined });
    const last = lastDay(event);
    return last && last.getTime() !== start.getTime() ? format.formatRange(start, last) : format.format(start);
  }
  const format = new Intl.DateTimeFormat(locale(), { ...date, hour: 'numeric', minute: '2-digit', timeZone, ...(long ? { timeZoneName: 'short' as const } : {}) });
  return event.end ? format.formatRange(start, new Date(event.end * 1000)) : format.format(start);
}

function DateTile({ event, large }: { event: CalendarEvent; large?: boolean }) {
  const date = new Date(startsLocal(event) * 1000);
  return (
    <span aria-hidden="true" className={cn('flex shrink-0 flex-col items-center justify-center self-start rounded-xl border bg-card shadow-xs',
      large ? 'w-16 py-2' : 'w-14 py-1.5')}>
      <span className="text-xs font-bold text-amber-700 uppercase dark:text-amber-400">{new Intl.DateTimeFormat(locale(), { month: 'short' }).format(date)}</span>
      <span className={cn('leading-none font-bold tabular-nums', large ? 'text-3xl' : 'text-2xl')}>{new Intl.DateTimeFormat(locale(), { day: 'numeric' }).format(date)}</span>
    </span>
  );
}

/** A place: an online link, or words with a map. */
function Place({ location, event }: { location: string; event: CalendarEvent }) {
  const url = sanitizeUrl(location);
  if (url) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-medium text-amber-700 hover:underline dark:text-amber-400">
        <Globe aria-hidden="true" className="size-4" />{new URL(url).host}
      </a>
    );
  }
  const map = event.place ? osmLink(event.place) : `https://www.openstreetmap.org/search?query=${encodeURIComponent(location)}`;
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <span dir="auto">{location}</span>
      <a href={map} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-amber-700 hover:underline dark:text-amber-400">{t('Map')}</a>
    </span>
  );
}

function placeLabel(location: string): string {
  const url = sanitizeUrl(location);
  return url ? `${t('Online')} · ${new URL(url).host}` : location;
}

/* ---------- the list ---------- */

function StatusBadge({ status }: { status: RsvpStatus }) {
  if (status === 'declined') return null;
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold',
      status === 'accepted' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300')}>
      {status === 'accepted' ? <Check aria-hidden="true" className="size-3" /> : <CircleHelp aria-hidden="true" className="size-3" />}
      {status === 'accepted' ? t('Going') : t('Maybe')}
    </span>
  );
}

function EventRow({ event, going, mine, relays }: { event: CalendarEvent; going: number; mine?: RsvpStatus; relays: string[] }) {
  return (
    <li className="border-b">
      <Link to={calendarRoute(event, relays)}
        className="flex gap-4 px-4 py-4 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
        <DateTile event={event} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-amber-700 dark:text-amber-400">{event.allDay ? `${formatWhen(event)} · ${t('All day')}` : formatWhen(event)}</span>
          <span dir="auto" className="mt-0.5 line-clamp-2 text-lg leading-snug font-semibold">{event.title}</span>
          {event.locations[0] && (
            <span className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
              <MapPin aria-hidden="true" className="size-4 shrink-0" />
              <span dir="auto" className="truncate">{placeLabel(event.locations[0])}</span>
            </span>
          )}
          <span className="mt-2 flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
            <UserAvatar pubkey={event.author} className="size-6 shrink-0" />
            <AuthorName pubkey={event.author} className="min-w-0 truncate" />
            {going > 0 && <span className="shrink-0">· {tf('{n} going', { n: number(going) })}</span>}
            {mine && <StatusBadge status={mine} />}
          </span>
        </span>
        {event.image && (
          // Inside a link: a picture that can't load gets a plain tile, not the retry button.
          <BlobImage src={event.image} className="hidden size-20 shrink-0 self-start rounded-xl sm:block" fallback={(
            <span aria-hidden="true" className="grid size-full place-items-center bg-muted text-muted-foreground"><ImageOff className="size-5" /></span>
          )} />
        )}
      </Link>
    </li>
  );
}

function ListSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading')} className="motion-reduce:[&_*]:animate-none">
      {[0, 1, 2, 3, 4].map((index) => (
        <div key={index} aria-hidden="true" className="flex gap-4 border-b px-4 py-4 sm:px-6">
          <Skeleton className="h-16 w-14 rounded-xl" />
          <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-5 w-3/4" /><Skeleton className="h-4 w-1/2" /></div>
        </div>
      ))}
    </div>
  );
}

const PAGE = 40;

function EventList({ events, relays, empty }: { events: CalendarEvent[]; relays: string[]; empty: ReactNode }) {
  const { user } = useCurrentUser();
  const [count, setCount] = useState(PAGE);
  const shown = events.slice(0, count);
  const rsvps = useRsvps(shown.map((event) => event.coordinate));
  if (!events.length) return <FeedEmpty>{empty}</FeedEmpty>;
  return (
    <>
      <ul>
        {shown.map((event) => {
          const answers = rsvps.answers.get(event.coordinate);
          const going = answers ? [...answers.values()].filter((answer) => answer.status === 'accepted').length : 0;
          return <EventRow key={event.coordinate} event={event} going={going} mine={user ? answers?.get(user.pubkey)?.status : undefined} relays={relays} />;
        })}
      </ul>
      {events.length > count && (
        <div className="flex justify-center p-6">
          <Button variant="outline" className="rounded-full" onClick={() => setCount(count + PAGE)}>{t('Show more')}</Button>
        </div>
      )}
    </>
  );
}

/** Calendar events on Nostr (NIP-52): find one, answer it, add it to a calendar, or make one. */
export function EventsPage() {
  const { user } = useCurrentUser();
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming');
  const [followsOnly, setFollowsOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const following = !!user && followsOnly;
  const feed = useCalendarEvents(following ? 'following' : 'everyone');
  useSeoMeta({ title: t('Events · nostr.buzz'), description: t('Events on Nostr.') });

  const body = (events: CalendarEvent[] | undefined, empty: string) => {
    if (!events) return feed.isError ? <FeedEmpty>{t("Couldn't load events.")}</FeedEmpty> : <ListSkeleton />;
    return (
      <EventList events={events} relays={feed.relays} empty={(
        <>
          <p>{following ? t('Nothing from people you follow yet.') : empty}</p>
          {following && <Button variant="outline" className="mt-4 rounded-full" onClick={() => setFollowsOnly(false)}>{t('Show everyone')}</Button>}
        </>
      )} />
    );
  };

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value === 'past' ? 'past' : 'upcoming')} className="gap-0">
      <SocialHeader>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="font-display text-xl font-bold">{t('Events')}</h1>
          {user && (
            <div className="flex min-w-0 items-center gap-2">
              <button type="button" aria-pressed={followsOnly} onClick={() => setFollowsOnly(!followsOnly)}
                className={cn('inline-flex h-9 min-w-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors pointer-coarse:h-11',
                  followsOnly ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
                {followsOnly ? <Check aria-hidden="true" className="size-4 shrink-0" /> : <UsersRound aria-hidden="true" className="size-4 shrink-0" />}
                <span className="truncate">{t('People I follow')}</span>
              </button>
              <Button className="shrink-0 rounded-full" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" /><span className="max-sm:sr-only">{t('Create')}</span>
              </Button>
            </div>
          )}
        </div>
        <PageTabsList aria-label={t('Events')} className="px-4 sm:px-6">
          <PageTabsTrigger value="upcoming">{t('Upcoming')}</PageTabsTrigger>
          <PageTabsTrigger value="past">{t('Past')}</PageTabsTrigger>
        </PageTabsList>
      </SocialHeader>
      <TabsContent value="upcoming">{body(feed.lists?.upcoming, t('No upcoming events.'))}</TabsContent>
      <TabsContent value="past">{body(feed.lists?.past, t('No past events.'))}</TabsContent>
      {creating && <EventDialog onOpenChange={setCreating} />}
    </Tabs>
  );
}

/* ---------- one event ---------- */

export function CalendarEventPage({ kind, pubkey, identifier, relays }: { kind: number; pubkey: string; identifier: string; relays?: string[] }) {
  const query = useCalendarEvent(kind, pubkey, identifier, relays);
  const back = useBack('/social/events');
  const event = query.data ?? undefined;
  useSeoMeta({ title: event ? tf('{title} · Events', { title: event.title }) : t('Events · nostr.buzz') });

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2 sm:px-4">
          <Button variant="ghost" size="icon" className="rounded-full" onClick={back} aria-label={t('Back')}>
            <ArrowLeft className="rtl:rotate-180" />
          </Button>
          <h1 dir="auto" className="min-w-0 truncate font-display text-lg font-bold">{event?.title || t('Events')}</h1>
        </div>
      </SocialHeader>
      {query.isPending ? (
        <div role="group" aria-busy="true" aria-label={t('Loading')} className="space-y-3 p-4 sm:px-6 motion-reduce:[&_*]:animate-none">
          <Skeleton className="aspect-[2/1] rounded-2xl" />
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : !event ? (
        <FeedEmpty>{query.isError ? t("Couldn't load events.") : t('Event not found.')}</FeedEmpty>
      ) : (
        <EventView event={event} hints={relays} />
      )}
    </>
  );
}

function InfoRow({ icon: Icon, children }: { icon: typeof Clock; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

function PeopleList({ title, people, roles }: { title: string; people: string[]; roles?: Map<string, string> }) {
  const id = useId();
  if (!people.length) return null;
  return (
    <section aria-labelledby={id} className="mt-8">
      <h2 id={id} className="text-sm font-semibold text-muted-foreground">{title} <span className="tabular-nums">({number(people.length)})</span></h2>
      <ul className="mt-2 grid gap-1 sm:grid-cols-2">
        {people.slice(0, 24).map((pubkey) => (
          <li key={pubkey}>
            <Link to={profilePath(pubkey)} className="flex items-center gap-3 rounded-xl p-2 hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring">
              <UserAvatar pubkey={pubkey} className="size-9 shrink-0" />
              <span className="min-w-0">
                <AuthorName pubkey={pubkey} className="block truncate font-medium" />
                {roles?.get(pubkey) && <span dir="auto" className="block truncate text-sm text-muted-foreground">{roles.get(pubkey)}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {people.length > 24 && <p className="mt-2 px-2 text-sm text-muted-foreground">{tf('and {n} more', { n: number(people.length - 24) })}</p>}
    </section>
  );
}

function EventView({ event, hints }: { event: CalendarEvent; hints?: string[] }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const navigate = useNavigate();
  const rsvps = useRsvps([event.coordinate], hints);
  const answer = useAnswer();
  const remove = useDeleteCalendarEvent();
  const [editing, setEditing] = useState(false);
  const answers = rsvps.answers.get(event.coordinate);
  const all = answers ? [...answers.values()] : [];
  const mine: Rsvp | undefined = user ? answers?.get(user.pubkey) : undefined;
  const going = all.filter((item) => item.status === 'accepted').map((item) => item.pubkey);
  const maybe = all.filter((item) => item.status === 'tentative').map((item) => item.pubkey);
  const over = isOver(event);
  const owner = user?.pubkey === event.author;
  const zone = event.timeZone && event.timeZone !== ownZone() ? event.timeZone : undefined;
  const link = `${window.location.origin}${calendarRoute(event)}`;
  const roles = new Map(event.participants.map((person) => [person.pubkey, person.role]));

  const reply = (status: RsvpStatus) => {
    if (mine?.status === status) return;
    answer.mutate({ event, status, current: mine }, {
      onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
    });
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([calendarIcs(event, link)], { type: 'text/calendar' }));
    const name = event.title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'event';
    saveBlobUrl(url, `${name}.ics`);
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const copy = () => {
    void navigator.clipboard.writeText(link).then(() => toast({ title: t('Link copied') }), () => undefined);
  };

  return (
    <article className="pb-12">
      {event.image && <BlobImage src={event.image} className="aspect-[2/1] w-full bg-muted" />}
      <div className="px-4 pt-5 sm:px-6">
        <div className="flex items-start gap-4">
          <DateTile event={event} large />
          <div className="min-w-0 flex-1">
            <h2 dir="auto" className="font-display text-2xl leading-tight font-bold break-words sm:text-3xl">{event.title}</h2>
            <Link to={profilePath(event.author)} className="mt-2 inline-flex max-w-full items-center gap-2 rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
              <UserAvatar pubkey={event.author} className="size-6 shrink-0" />
              <span className="truncate">{t('Hosted by')} <AuthorName pubkey={event.author} className="font-semibold text-foreground" /></span>
            </Link>
          </div>
        </div>

        <ul className="mt-6 space-y-4">
          <InfoRow icon={Clock}>
            <p className="font-medium">{formatWhen(event, { long: true })}{event.allDay && ` · ${t('All day')}`}</p>
            {zone && <p className="text-sm text-muted-foreground">{formatWhen(event, { timeZone: zone })} · {zone.replace(/_/g, ' ')}</p>}
          </InfoRow>
          {event.locations.map((location) => <InfoRow key={location} icon={MapPin}><Place location={location} event={event} /></InfoRow>)}
          {(going.length > 0 || maybe.length > 0) && (
            <InfoRow icon={Users}>
              <p>{tf('{n} going', { n: number(going.length) })}{maybe.length > 0 && ` · ${tf('{n} maybe', { n: number(maybe.length) })}`}</p>
            </InfoRow>
          )}
        </ul>

        <section aria-label={t('Are you going?')} className="mt-6 rounded-2xl border bg-card p-4 shadow-xs">
          {over ? (
            <p className="font-medium text-muted-foreground">{t('This event has ended.')}</p>
          ) : !user ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-medium">{t('Log in to answer.')}</p>
              <LoginArea className="max-w-60" />
            </div>
          ) : (
            <>
              <p className="font-semibold">{t('Are you going?')}</p>
              <div role="group" aria-label={t('Are you going?')} className="mt-3 grid grid-cols-3 gap-2">
                {ANSWERS.map(({ status, label, icon: Icon }) => (
                  <Button key={status} type="button" variant={mine?.status === status ? 'default' : 'outline'} aria-pressed={mine?.status === status}
                    disabled={answer.isPending} onClick={() => reply(status)} className="min-w-0 rounded-full px-2">
                    {answer.isPending && answer.variables?.status === status ? <Loader2 className="motion-safe:animate-spin" /> : <Icon aria-hidden="true" />}
                    <span className="truncate">{label()}</span>
                  </Button>
                ))}
              </div>
            </>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className="rounded-full" onClick={download}><CalendarPlus aria-hidden="true" /> {t('Add to calendar')}</Button>
            <Button variant="outline" size="sm" className="rounded-full" onClick={copy}><Link2 aria-hidden="true" /> {t('Copy link')}</Button>
            {owner && (
              <>
                <Button variant="outline" size="sm" className="rounded-full" onClick={() => setEditing(true)}><Pencil aria-hidden="true" /> {t('Edit')}</Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant="outline" size="sm" className="rounded-full text-destructive hover:text-destructive"><Trash2 aria-hidden="true" /> {t('Delete')}</Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{t('Delete this event?')}</AlertDialogTitle>
                      <AlertDialogDescription>{t("This can't be undone.")}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
                      <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => remove.mutate(event, {
                        onSuccess: () => {
                          toast({ title: t('Deleted') });
                          navigate('/social/events', { replace: true });
                        },
                        onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
                      })}>{t('Delete')}</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </>
            )}
          </div>
        </section>

        {event.description && (
          <section className="mt-8">
            <h2 className="text-sm font-semibold text-muted-foreground">{t('About')}</h2>
            <MessageText content={event.description} hashtags className="mt-2 text-base leading-relaxed" />
          </section>
        )}
        {event.hashtags.length > 0 && (
          <ul className="mt-4 flex flex-wrap gap-2" aria-label={t('Tags')}>
            {event.hashtags.map((tag) => (
              <li key={tag}>
                <Link to={`/social/explore?tag=${encodeURIComponent(tag)}`} className="rounded-full bg-muted px-3 py-1 text-sm font-medium hover:bg-accent">#{tag}</Link>
              </li>
            ))}
          </ul>
        )}
        {event.links.length > 0 && (
          <section className="mt-8">
            <h2 className="text-sm font-semibold text-muted-foreground">{t('Links')}</h2>
            <ul className="mt-2 space-y-1">
              {event.links.map((url) => (
                <li key={url}><a href={url} target="_blank" rel="noopener noreferrer" className="break-all text-amber-700 hover:underline dark:text-amber-400">{url}</a></li>
              ))}
            </ul>
          </section>
        )}
        <PeopleList title={t('People')} people={event.participants.map((person) => person.pubkey)} roles={roles} />
        <PeopleList title={t('Going')} people={going} />
        <PeopleList title={t('Maybe')} people={maybe} />
      </div>
      {editing && <EventDialog base={event} onOpenChange={setEditing} />}
    </article>
  );
}

/* ---------- making and changing one ---------- */

interface EventForm {
  title: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  location: string;
  about: string;
  tags: string;
  image?: string;
}

const pad = (value: number) => String(value).padStart(2, '0');
const localDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const localTime = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

function fromLocal(date: string, time: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return undefined;
  const ms = new Date(`${date}T${time}`).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

function initialForm(base?: CalendarEvent): EventForm {
  if (!base) {
    const next = new Date();
    next.setMinutes(0, 0, 0);
    next.setHours(next.getHours() + 1);
    return { title: '', allDay: false, startDate: localDate(next), startTime: localTime(next), endDate: '', endTime: '', location: '', about: '', tags: '' };
  }
  const start = new Date(startsLocal(base) * 1000);
  const last = base.allDay ? lastDay(base) : base.end ? new Date(base.end * 1000) : undefined;
  return {
    title: base.title,
    allDay: base.allDay,
    startDate: localDate(start),
    startTime: base.allDay ? '' : localTime(start),
    endDate: last ? localDate(last) : '',
    endTime: last && !base.allDay ? localTime(last) : '',
    location: base.locations[0] ?? '',
    about: base.description,
    tags: base.hashtags.join(', '),
    image: base.image,
  };
}

/** The form's times in seconds, or what is wrong with them. */
function readTimes(form: EventForm): { start?: number; end?: number; error?: string } {
  if (form.allDay) {
    const start = dateSeconds(form.startDate);
    const last = dateSeconds(form.endDate);
    if (start === undefined) return {};
    if (last === undefined || last === start) return { start };
    return last < start ? { start, error: t('Ends before it starts.') } : { start, end: last + DAY };
  }
  const start = fromLocal(form.startDate, form.startTime);
  if (start === undefined) return {};
  if (!form.endDate && !form.endTime) return { start };
  const end = fromLocal(form.endDate || form.startDate, form.endTime || form.startTime);
  if (end === undefined) return { start };
  return end <= start ? { start, error: t('Ends before it starts.') } : { start, end };
}

function EventDialog({ base, onOpenChange }: { base?: CalendarEvent; onOpenChange: (open: boolean) => void }) {
  const save = useSaveCalendarEvent();
  const upload = useUploadFile();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [form, setForm] = useState(() => initialForm(base));
  const [uploading, setUploading] = useState(false);
  const cover = useRef<HTMLInputElement>(null);
  const ids = {
    title: useId(), allDay: useId(), startDate: useId(), startTime: useId(), endDate: useId(), endTime: useId(),
    location: useId(), about: useId(), tags: useId(), error: useId(),
  };
  const times = readTimes(form);
  const ready = !!form.title.trim() && times.start !== undefined && !times.error && !uploading;
  const set = (change: Partial<EventForm>) => setForm((current) => ({ ...current, ...change }));

  const addCover = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast({ title: t('Choose a photo or a supported video file') });
      return;
    }
    if (file.size > MAX_MEDIA_BYTES.image) {
      toast({ title: t('Attachment too large'), description: t('Choose photos up to 30 MB and videos up to 250 MB.') });
      return;
    }
    setUploading(true);
    try {
      const tags = await upload.mutateAsync(await prepareUpload(file));
      const url = sanitizeUrl(tags.find(([name]) => name === 'url')?.[1]);
      if (!url) throw new Error(t('The upload server returned an invalid media link.'));
      set({ image: url });
    } catch (error) {
      toast({ title: t('Upload failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setUploading(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || times.start === undefined || save.isPending) return;
    const hashtags = [...new Set(form.tags.split(/[\s,#]+/).map((tag) => tag.trim().toLowerCase())
      .filter((tag) => /^[\p{L}\p{N}_-]{1,40}$/u.test(tag)))].slice(0, 8);
    const draft: CalendarDraft = {
      identifier: base?.identifier ?? `buzz-${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`,
      title: form.title.trim(),
      description: form.about.trim(),
      image: form.image,
      location: form.location.trim() || undefined,
      hashtags,
      allDay: form.allDay,
      start: times.start,
      end: times.end,
      timeZone: form.allDay ? undefined : ownZone(),
    };
    save.mutate({ draft, kind: form.allDay ? DATE_EVENT : TIME_EVENT, base: base?.event }, {
      onSuccess: (saved) => {
        onOpenChange(false);
        if (base) toast({ title: t('Saved') });
        else navigate(calendarRoute(saved));
      },
      onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
    });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!save.isPending) onOpenChange(open); }}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{base ? t('Edit event') : t('New event')}</DialogTitle>
            <DialogDescription>{tf('Times in {zone}.', { zone: ownZone().replace(/_/g, ' ') })}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <input ref={cover} type="file" accept="image/*" hidden onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              void addCover(file);
            }} />
            {form.image ? (
              <div className="relative overflow-hidden rounded-xl">
                <BlobImage src={form.image} className="aspect-[2/1] w-full bg-muted" />
                <button type="button" onClick={() => set({ image: undefined })} aria-label={t('Remove')}
                  className="absolute end-2 top-2 grid size-8 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white">
                  <X aria-hidden="true" className="size-4" />
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => cover.current?.click()} disabled={uploading}
                className="flex h-24 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed text-muted-foreground hover:border-primary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 motion-safe:transition-colors">
                {uploading ? <Loader2 aria-hidden="true" className="size-5 motion-safe:animate-spin" /> : <ImagePlus aria-hidden="true" className="size-5" />}
                <span className="font-medium">{uploading ? t('Uploading') : t('Add a cover')}</span>
              </button>
            )}
            <div className="space-y-2">
              <Label htmlFor={ids.title}>{t('Title')}</Label>
              <Input id={ids.title} value={form.title} onChange={(event) => set({ title: event.target.value })} maxLength={120} required dir="auto" autoFocus />
            </div>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={ids.allDay}>{t('All day')}</Label>
              {/* An all-day event is a different kind of event: an existing one can't switch. */}
              <Switch id={ids.allDay} checked={form.allDay} disabled={!!base} onCheckedChange={(allDay) => set({ allDay })} />
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('Starts')}</legend>
              <div className="grid grid-cols-2 gap-2">
                <Input id={ids.startDate} type="date" aria-label={t('Date')} value={form.startDate} onChange={(event) => set({ startDate: event.target.value })} required />
                {!form.allDay && <Input id={ids.startTime} type="time" aria-label={t('Time')} value={form.startTime} onChange={(event) => set({ startTime: event.target.value })} required />}
              </div>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('Ends')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></legend>
              <div className="grid grid-cols-2 gap-2">
                <Input id={ids.endDate} type="date" aria-label={t('Date')} value={form.endDate} min={form.startDate} onChange={(event) => set({ endDate: event.target.value })}
                  aria-invalid={!!times.error} aria-describedby={times.error ? ids.error : undefined} />
                {!form.allDay && (
                  <Input id={ids.endTime} type="time" aria-label={t('Time')} value={form.endTime} onChange={(event) => set({ endTime: event.target.value })}
                    aria-invalid={!!times.error} aria-describedby={times.error ? ids.error : undefined} />
                )}
              </div>
              {times.error && <p id={ids.error} className="text-sm text-destructive">{times.error}</p>}
            </fieldset>
            <div className="space-y-2">
              <Label htmlFor={ids.location}>{t('Location')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Input id={ids.location} value={form.location} onChange={(event) => set({ location: event.target.value })} maxLength={300}
                placeholder={t('An address or a link')} dir="auto" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.about}>{t('About')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Textarea id={ids.about} value={form.about} onChange={(event) => set({ about: event.target.value })} maxLength={4000} rows={4} dir="auto" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.tags}>{t('Tags')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Input id={ids.tags} value={form.tags} onChange={(event) => set({ tags: event.target.value })} placeholder="meetup, bitcoin" dir="auto" />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {save.isPending ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <CalendarDays aria-hidden="true" />}
              {base ? t('Save') : t('Create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
