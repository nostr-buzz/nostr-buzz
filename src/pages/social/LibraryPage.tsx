import { useSeoMeta } from '@unhead/react';
import { Plus, Search } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { HeaderAction } from '@/components/HeaderAction';
import { LoadingRows } from '@/components/loading/ContentSkeletons';
import { FeedEmpty } from '@/components/social/FeedList';
import { FollowsOnlyToggle } from '@/components/social/FollowsOnlyToggle';
import { PlayQueue } from '@/hooks/useTrack';
import KindCard from '@/components/social/library/KindCard';
import { LibraryDialog } from '@/components/social/library/LibraryDialog';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLibrary } from '@/hooks/useLibrary';
import { t, tf } from '@/lib/i18n';
import { itemRoute, librarySections, parseLibraryItem, wikiName } from '@/lib/social/library';
import { trackOf } from '@/lib/social/music';
import { type LibraryForm, sectionForms } from '@/lib/social/libraryForms';
import { cn } from '@/lib/utils';

const PAGE = 20;
const STORE = 'nostr-buzz:library-section';

function lastSection(): string | undefined {
  try {
    return localStorage.getItem(STORE) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Things on Nostr that are not posts: wiki pages, podcasts, apps, code, links and more, one tab each. */
export function LibraryPage() {
  const { section: id } = useParams<{ section: string }>();
  const [sections] = useState(librarySections);
  const section = sections.find((item) => item.id === id);
  if (!section) {
    const last = lastSection();
    return <Navigate replace to={`/social/library/${sections.some((item) => item.id === last) ? last : sections[0].id}`} />;
  }
  return <Section key={section.id} section={section} sections={sections} />;
}

function Section({ section, sections }: { section: ReturnType<typeof librarySections>[number]; sections: ReturnType<typeof librarySections> }) {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  // Pages of the wiki are asked for by name: not for every letter typed.
  const slow = useDeferredValue(search);
  const [followsOnly, setFollowsOnly] = useState(false);
  const [count, setCount] = useState(PAGE);
  const [form, setForm] = useState<LibraryForm>();
  const forms = useMemo(() => sectionForms(section.id), [section.id]);
  const library = useLibrary(section, followsOnly, slow);
  useSeoMeta({ title: tf('{title} · Library', { title: section.label }) });

  const choose = (id: string) => {
    try {
      localStorage.setItem(STORE, id);
    } catch {
      // Not remembered.
    }
    navigate(`/social/library/${id}`, { replace: true });
  };
  // The chosen tab may be past the edge of a phone. The strip scrolls only once its scrollbar is there.
  const tab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => tab.current?.scrollIntoView({ block: 'nearest', inline: 'center' }), 60);
    return () => clearTimeout(timer);
  }, []);
  // One song after another, as they stand in the list.
  const queue = useMemo(() => library.items?.slice(0, count).flatMap((event) => trackOf(event) ?? []), [library.items, count]);
  const missing = section.id === 'wiki' && !!wikiName(search);

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Library')}</h1>
          {user && (
            <div className="flex min-w-0 items-center gap-2">
              <FollowsOnlyToggle pressed={followsOnly} onPressedChange={setFollowsOnly} />
              {forms.length === 1 ? <HeaderAction icon={Plus} label={t('New')} onClick={() => setForm(forms[0])} /> : forms.length > 1 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><HeaderAction icon={Plus} label={t('New')} /></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">{forms.map((item) => <DropdownMenuItem key={item.id} onSelect={() => setForm(item)}>{item.title}</DropdownMenuItem>)}</DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          )}
        </div>
        <div className="px-4 pb-3 sm:px-6">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={search} onChange={(event) => { setCount(PAGE); setParams(event.target.value ? { q: event.target.value } : {}, { replace: true }); }}
              placeholder={section.id === 'wiki' ? t('Page name') : t('Search')} aria-label={section.id === 'wiki' ? t('Page name') : t('Search')} className="rounded-full ps-9" dir="auto" />
          </div>
        </div>
        <ScrollArea asChild axis="x">
          <nav aria-label={t('Library')} className="flex gap-2 px-4 pb-3 sm:px-6">
            {sections.map((item) => (
              <button key={item.id} ref={item.id === section.id ? tab : undefined} type="button" aria-current={item.id === section.id ? 'page' : undefined} onClick={() => choose(item.id)}
                className={cn('h-8 shrink-0 rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors pointer-coarse:h-11 pointer-coarse:px-4',
                  item.id === section.id ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
                {item.label}
              </button>
            ))}
          </nav>
        </ScrollArea>
      </SocialHeader>

      {!library.items ? (library.isError ? <FeedEmpty>{t("Couldn't load. Try again.")}</FeedEmpty> : <LoadingRows count={6} />) : !library.items.length ? (
        <FeedEmpty>
          <p>{missing ? t('No page by this name yet.') : search.trim() ? t('No matches.') : followsOnly ? t('Nothing from people you follow yet.') : t('Nothing here yet.')}</p>
          {missing && user && <Button variant="outline" className="mt-4 rounded-full" onClick={() => setForm(forms[0])}>{t('Write it')}</Button>}
          {!search && followsOnly && <Button variant="outline" className="mt-4 rounded-full" onClick={() => setFollowsOnly(false)}>{t('Show everyone')}</Button>}
        </FeedEmpty>
      ) : (
        <PlayQueue value={queue}>
          <ul>
            {library.items.slice(0, count).map((event) => (
              <li key={event.id} className="relative border-b px-4 py-4 hover:bg-accent/30 sm:px-6">
                {/* The whole row opens the item; what is inside it (links, players) stays above. */}
                <Link to={itemRoute(event)} aria-label={parseLibraryItem(event)?.title} className="absolute inset-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" />
                <KindCard event={event} className="pointer-events-none relative mt-0 [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_pre]:pointer-events-auto [&_[role=slider]]:pointer-events-auto" />
                <p className="mt-3 flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                  <UserAvatar pubkey={event.pubkey} className="size-5" /><AuthorName pubkey={event.pubkey} className="min-w-0 truncate" />
                  <span aria-hidden="true">·</span><RelativeTime seconds={event.created_at} short className="shrink-0" />
                </p>
              </li>
            ))}
          </ul>
          {library.items.length > count && (
            <div className="flex justify-center p-6"><Button variant="outline" className="rounded-full" onClick={() => setCount(count + PAGE)}>{t('Show more')}</Button></div>
          )}
        </PlayQueue>
      )}
      {form && (
        <LibraryDialog form={form} initial={missing && form.id === 'wiki' ? { title: search } : undefined} onClose={() => setForm(undefined)} onSaved={(event) => navigate(itemRoute(event))} />
      )}
    </>
  );
}
