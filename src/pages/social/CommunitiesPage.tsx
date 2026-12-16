import type { NostrEvent } from '@nostrify/nostrify';
import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, Check, ChevronRight, Clock, ImagePlus, Link2, Loader2, MoreHorizontal, Pencil, Plus, Search, UsersRound, X } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type FormEvent, useId, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { FeedEmpty } from '@/components/social/FeedList';
import { PostCard, PostSkeleton } from '@/components/social/PostCard';
import { PostComposer } from '@/components/social/PostComposer';
import { SocialHeader } from '@/components/social/SocialLayout';
import { HeaderAction } from '@/components/HeaderAction';
import { useDiscardPrompt } from '@/components/DiscardPrompt';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useIsBlocked } from '@/hooks/useBlockList';
import {
  useApprovePost,
  useCommunity,
  useCommunityFeed,
  useDiscoverCommunities,
  useJoinCommunity,
  useJoinedCommunities,
  useSaveCommunity,
} from '@/hooks/useCommunities';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { usePostStats } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { locale, t, tf } from '@/lib/i18n';
import { prepareUpload } from '@/lib/media/compress';
import { sanitizeUrl } from '@/lib/sanitize';
import { type Community, communityRoute } from '@/lib/social/communities';
import { cn } from '@/lib/utils';

const PAGE = 30;
const number = () => new Intl.NumberFormat(locale());

function CommunityGlyph({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('grid shrink-0 place-items-center rounded-2xl bg-primary/15 text-amber-800 dark:text-amber-300', className)}>
      <UsersRound className="size-1/2 max-h-8 max-w-8" />
    </span>
  );
}

function CommunityPicture({ community, className }: { community: Pick<Community, 'image'>; className?: string }) {
  return community.image ? (
    <BlobImage src={community.image} variant="avatar" className={cn('size-12 shrink-0 rounded-2xl bg-muted', className)} imgClassName="size-full object-cover"
      fallback={<CommunityGlyph className="size-full" />} />
  ) : <CommunityGlyph className={cn('size-12', className)} />;
}

/** Join or leave, with the state it is in. */
function JoinButton({ community, quiet, className }: { community: Community; quiet?: boolean; className?: string }) {
  const { user } = useCurrentUser();
  const { addresses } = useJoinedCommunities();
  const join = useJoinCommunity();
  const { toast } = useToast();
  if (!user) return null;
  const busy = join.isPending && join.variables?.address === community.address;
  // Shown as asked at once: saving reads the list fresh first, which takes a moment.
  const joined = busy && join.variables ? join.variables.join : addresses.includes(community.address);
  const toggle = () => join.mutate({ address: community.address, join: !joined }, {
    onError: (error, { join: joining }) => toast({ title: joining ? t('Could not join') : t('Could not leave'), description: error.message, variant: 'destructive' }),
  });
  return (
    <Button variant={joined || quiet ? 'outline' : 'default'} size="sm" aria-pressed={joined} disabled={join.isPending} onClick={toggle}
      className={cn('h-9 shrink-0 rounded-full pointer-coarse:h-11', className)}>
      {busy ? <Loader2 className="motion-safe:animate-spin" /> : joined ? <Check /> : <Plus />}
      {joined ? t('Joined') : t('Join')}
    </Button>
  );
}

function CommunityRow({ community, people }: { community: Community; people?: number }) {
  return (
    <li className="flex items-center gap-3 border-b pe-4 sm:pe-6">
      <Link to={communityRoute(community)}
        className="group flex min-w-0 flex-1 items-center gap-4 py-3 ps-4 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:ps-6">
        <CommunityPicture community={community} />
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate font-semibold group-hover:underline">{community.name}</span>
          <span className="block truncate text-sm text-muted-foreground">
            {people ? <>{people === 1 ? t('1 person posting') : tf('{n} people posting', { n: number().format(people) })}{community.description && ' · '}</> : null}
            {community.description && <bdi>{community.description}</bdi>}
          </span>
        </span>
      </Link>
      <JoinButton community={community} quiet />
    </li>
  );
}

function Rows({ count = 3 }: { count?: number }) {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading communities')} className="motion-reduce:[&_*]:animate-none">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} aria-hidden="true" className="flex items-center gap-4 border-b px-4 py-4 sm:px-6">
          <Skeleton className="size-12 rounded-2xl" />
          <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-2/3" /></div>
        </div>
      ))}
    </div>
  );
}

function SectionTitle({ id, children }: { id: string; children: string }) {
  return <h2 id={id} className="px-4 pt-5 pb-2 text-sm font-semibold text-muted-foreground sm:px-6">{children}</h2>;
}

/** Communities you joined, and others to find. */
export function CommunitiesPage() {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const joined = useJoinedCommunities();
  const discover = useDiscoverCommunities();
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const searchId = useId();
  useSeoMeta({ title: t('Communities · nostr.buzz'), description: t('Find people who share your interests.') });

  const term = query.trim().toLowerCase();
  const matches = (community: Community) => !term || community.name.toLowerCase().includes(term) || !!community.description?.toLowerCase().includes(term);
  const mine = new Set(joined.addresses);
  const yours = joined.communities.filter(matches);
  const others = discover.communities.filter(item => !mine.has(item.community.address) && matches(item.community)).slice(0, 60);

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Communities')}</h1>
          {user && <HeaderAction icon={Plus} label={t('New community')} onClick={() => setCreating(true)} />}
        </div>
        <div className="px-4 pb-3 sm:px-6">
          <label htmlFor={searchId} className="sr-only">{t('Search communities')}</label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id={searchId} type="search" value={query} onChange={event => setQuery(event.target.value)} dir="auto"
              placeholder={t('Search communities')} className="h-11 rounded-full ps-9" autoComplete="off" />
          </div>
        </div>
      </SocialHeader>

      {user && (joined.isLoading || yours.length > 0) && (
        <section aria-labelledby="communities-joined">
          <SectionTitle id="communities-joined">{t('Joined')}</SectionTitle>
          {joined.isLoading ? <Rows count={2} /> : <ul>{yours.map(community => <CommunityRow key={community.address} community={community} />)}</ul>}
        </section>
      )}
      <section aria-labelledby="communities-discover">
        <SectionTitle id="communities-discover">{t('Discover')}</SectionTitle>
        {discover.isLoading ? <Rows /> : others.length ? (
          <ul>{others.map(item => <CommunityRow key={item.community.address} community={item.community} people={item.people} />)}</ul>
        ) : (
          <FeedEmpty>{term ? t('No communities match.') : t('No communities found on your relays.')}</FeedEmpty>
        )}
      </section>
      {!user && <FeedEmpty><p className="mb-4">{t('Join to start or join a community.')}</p><LoginArea /></FeedEmpty>}

      {creating && <CommunityEditorDialog onClose={() => setCreating(false)} onSaved={community => navigate(communityRoute(community))} />}
    </>
  );
}

/** Name, about and picture of a new or existing community. */
function CommunityEditorDialog({ community, onClose, onSaved }: { community?: Community; onClose: () => void; onSaved?: (community: Community) => void }) {
  const save = useSaveCommunity();
  const upload = useUploadFile();
  const { toast } = useToast();
  const [name, setName] = useState(community?.name ?? '');
  const [description, setDescription] = useState(community?.description ?? '');
  const [image, setImage] = useState(community?.image);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const aboutId = useId();
  const busy = save.isPending || uploading;
  const discard = useDiscardPrompt(
    name !== (community?.name ?? '') || description !== (community?.description ?? '') || image !== community?.image, onClose);

  const pick = async (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    setUploading(true);
    try {
      const tags = await upload.mutateAsync(await prepareUpload(file));
      const url = sanitizeUrl(tags.find(([key]) => key === 'url')?.[1]);
      if (!url) throw new Error(t('The upload server returned an invalid media link.'));
      setImage(url);
    } catch (error) {
      toast({ title: t('Upload failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setUploading(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    save.mutate({ community, name, description, image }, {
      onSuccess: (saved) => {
        onClose();
        onSaved?.(saved);
      },
      onError: (error) => toast({ title: t('Could not save the community'), description: error.message, variant: 'destructive' }),
    });
  };

  return (
    <>
    <Dialog open onOpenChange={open => !open && !busy && discard.close()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{community ? t('Edit community') : t('New community')}</DialogTitle>
            <DialogDescription>{t('Communities are public. You approve what is shown.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="flex items-center gap-4">
              {image ? <CommunityPicture community={{ image }} className="size-16 rounded-2xl" /> : <CommunityGlyph className="size-16" />}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" className="rounded-full" disabled={busy} onClick={() => fileRef.current?.click()}>
                  {uploading ? <Loader2 className="motion-safe:animate-spin" /> : <ImagePlus />}{image ? t('Change picture') : t('Add picture')}
                </Button>
                {image && (
                  <Button type="button" variant="ghost" size="sm" className="rounded-full" disabled={busy} onClick={() => setImage(undefined)}>
                    <X />{t('Remove')}
                  </Button>
                )}
              </div>
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={event => {
                void pick(event.target.files?.[0]);
                event.target.value = '';
              }} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={nameId} className="text-sm font-medium">{t('Name')}</label>
              <Input id={nameId} value={name} onChange={event => setName(event.target.value)} maxLength={60} dir="auto" required />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={aboutId} className="text-sm font-medium">{t('About')}</label>
              <Textarea id={aboutId} value={description} onChange={event => setDescription(event.target.value)} maxLength={500} dir="auto" rows={3}
                placeholder={t('What is it about? Any rules?')} />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={discard.close}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!name.trim() || busy}>
              {save.isPending && <Loader2 className="motion-safe:animate-spin" />}{community ? t('Save') : t('Create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    {discard.prompt}
    </>
  );
}

/** Up to five moderators' faces, each a link to the profile. */
function Moderators({ pubkeys }: { pubkeys: string[] }) {
  return (
    <div className="flex items-center gap-2">
      <ul className="flex -space-x-2 rtl:space-x-reverse">
        {pubkeys.slice(0, 5).map(pubkey => (
          <li key={pubkey}>
            <Link to={`/${nip19.npubEncode(pubkey)}`} className="block rounded-full ring-2 ring-background focus-visible:ring-ring">
              <UserAvatar pubkey={pubkey} className="size-7" />
            </Link>
          </li>
        ))}
      </ul>
      <span className="text-sm text-muted-foreground">
        {pubkeys.length === 1 ? t('1 moderator') : tf('{n} moderators', { n: number().format(pubkeys.length) })}
      </span>
    </div>
  );
}

/** A post waiting for a moderator. Moderators can approve it here. */
function Pending({ community, post, moderator }: { community: Community; post: NostrEvent; moderator: boolean }) {
  const approve = useApprovePost();
  const { toast } = useToast();
  return (
    <div className="flex min-h-11 items-center gap-2 px-4 pt-2 ps-17 text-sm text-muted-foreground">
      <Clock aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">{t('Waiting for approval')}</span>
      {moderator && (
        <Button size="sm" variant="outline" className="h-8 shrink-0 rounded-full pointer-coarse:h-10" disabled={approve.isPending}
          onClick={() => approve.mutate({ community, post }, {
            onSuccess: () => toast({ title: t('Approved') }),
            onError: (error) => toast({ title: t('Could not approve'), description: error.message, variant: 'destructive' }),
          })}>
          {approve.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Check />}{t('Approve')}
        </Button>
      )}
    </div>
  );
}

type View = 'approved' | 'all';

function CommunityPosts({ community, view, moderated, posts, approved, loading }: {
  community: Community;
  view: View;
  moderated: boolean;
  posts: NostrEvent[];
  approved: ReadonlySet<string>;
  loading: boolean;
}) {
  const { user } = useCurrentUser();
  const [count, setCount] = useState(PAGE);
  const shown = view === 'approved' ? posts.filter(post => approved.has(post.id)) : posts;
  const page = shown.slice(0, count);
  const stats = usePostStats(page.map(post => post.id), true, community.relays);
  const moderator = !!user && community.moderators.includes(user.pubkey);

  if (loading && !page.length) return <div role="group" aria-busy="true" aria-label={t('Loading posts')}>{[0, 1, 2].map(index => <PostSkeleton key={index} />)}</div>;
  if (!page.length) {
    return view === 'approved' ? (
      <FeedEmpty>
        <p className="mb-4">{t('No approved posts yet.')}</p>
        <Button asChild variant="outline" className="rounded-full"><Link to={{ search: '?view=all' }} replace>{t('See all posts')}</Link></Button>
      </FeedEmpty>
    ) : <FeedEmpty>{t('No posts yet. Say hello!')}</FeedEmpty>;
  }
  return (
    <>
      {page.map(post => (
        <div key={post.id}>
          {view === 'all' && moderated && !approved.has(post.id) && <Pending community={community} post={post} moderator={moderator} />}
          <PostCard event={post} stats={stats} relayHints={community.relays} hideCommunity />
        </div>
      ))}
      {shown.length > count && (
        <div className="flex justify-center py-6">
          <Button variant="outline" className="rounded-full" onClick={() => setCount(current => current + PAGE)}>{t('Show more')}</Button>
        </div>
      )}
    </>
  );
}

/** One community: about, moderators, and its posts. Opened at its naddr. */
export function CommunityPage({ pubkey, identifier, relays = [] }: { pubkey: string; identifier: string; relays?: string[] }) {
  const { user } = useCurrentUser();
  const query = useCommunity(pubkey, identifier, relays);
  const community = query.data ?? undefined;
  const blocked = useIsBlocked(pubkey);
  const feed = useCommunityFeed(community);
  const [params] = useSearchParams();
  const [editing, setEditing] = useState(false);
  const { toast } = useToast();
  const owner = user?.pubkey === pubkey;
  useSeoMeta({ title: tf('{name} · nostr.buzz', { name: community?.name ?? t('Community') }) });

  // Approved posts are the community; when no moderator approves anything, all posts are.
  const moderated = feed.moderated;
  const asked = params.get('view');
  const view: View = asked === 'all' || asked === 'approved' ? asked : moderated ? 'approved' : 'all';
  const deciding = !asked && feed.approvalsLoading;

  const copyLink = async () => {
    if (!community) return;
    try {
      await navigator.clipboard.writeText(new URL(communityRoute(community), window.location.origin).href);
      toast({ title: t('Link copied') });
    } catch {
      toast({ title: t('Could not copy the link'), variant: 'destructive' });
    }
  };

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2 sm:px-4">
          <Button asChild variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11">
            <Link to="/social/communities" aria-label={t('Back to Communities')}><ArrowLeft /></Link>
          </Button>
          <h1 dir="auto" className="min-w-0 flex-1 truncate font-display text-xl leading-tight font-bold">{community?.name ?? t('Community')}</h1>
          {community && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11" aria-label={t('Community options')}><MoreHorizontal /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void copyLink()}><Link2 /> {t('Copy link')}</DropdownMenuItem>
                {owner && <DropdownMenuItem onSelect={() => setEditing(true)}><Pencil /> {t('Edit community')}</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {community && (
          <nav aria-label={t('Community views')} className="page-tabs px-4 pb-2 sm:px-6">
            <Link to={{ search: '?view=approved' }} replace aria-current={view === 'approved' ? 'page' : undefined}>{t('Approved')}</Link>
            <Link to={{ search: '?view=all' }} replace aria-current={view === 'all' ? 'page' : undefined}>{t('All posts')}</Link>
          </nav>
        )}
      </SocialHeader>

      {blocked ? <FeedEmpty>{t('You blocked this person.')}</FeedEmpty>
        : query.isLoading ? <Rows count={1} />
        : !community ? (
          <FeedEmpty><p className="font-semibold text-foreground">{t('Community not found')}</p><p className="mt-1">{t('It may have been deleted.')}</p></FeedEmpty>
        ) : (
          <>
            <section aria-label={t('About')} className="border-b px-4 py-4 sm:px-6">
              <div className="flex items-center gap-4">
                <CommunityPicture community={community} className="size-20 rounded-3xl" />
                <div className="min-w-0 flex-1 space-y-2">
                  <h2 dir="auto" className="font-display text-2xl leading-tight font-bold break-words">{community.name}</h2>
                  <Moderators pubkeys={community.moderators} />
                </div>
              </div>
              {community.description && <p dir="auto" className="mt-3 text-[15px] leading-relaxed break-words whitespace-pre-wrap">{community.description}</p>}
              <div className="mt-4 flex items-center gap-2">
                <JoinButton community={community} />
                <Button asChild variant="ghost" size="sm" className="h-9 rounded-full pointer-coarse:h-11">
                  <Link to="/social/communities">{t('More communities')}<ChevronRight /></Link>
                </Button>
              </div>
            </section>
            {user && <PostComposer community={community} className="border-b" />}
            <CommunityPosts key={view} community={community} view={view} moderated={moderated} posts={feed.posts} approved={feed.approved}
              loading={feed.isLoading || deciding} />
          </>
        )}

      {community && owner && editing && <CommunityEditorDialog community={community} onClose={() => setEditing(false)} />}
    </>
  );
}
