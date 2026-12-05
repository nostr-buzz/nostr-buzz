import type { NostrFilter } from '@nostrify/nostrify';
import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, Plus, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { EmojiPackEditor } from '@/components/EmojiPackEditor';
import { LoginArea } from '@/components/auth/LoginArea';
import { EmojiCollectionEntry, EmojiPackCard } from '@/components/social/EmojiPackCard';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useEmojiCollection } from '@/hooks/useEmojiCollection';
import { useFollows } from '@/hooks/useFollows';
import { useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useToast } from '@/hooks/useToast';
import { type CustomEmoji, parseEmojiPackAddress, readCustomEmoji } from '@/lib/customEmoji';
import { uniqueRelays } from '@/lib/dm/relays';
import { collectEmojiPacks } from '@/lib/emojiPacks';
import { t } from '@/lib/i18n';
import { articleRelayHints } from '@/lib/social/articles';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';

function PackSkeleton() {
  return <div aria-label={t('Loading')} role="status" className="space-y-4 px-4 py-4 sm:px-6">
    <Skeleton className="h-10 w-40" /><Skeleton className="h-5 w-1/2" /><Skeleton className="h-20 w-full rounded-2xl" />
  </div>;
}

export function EmojiPackPermalink({ pubkey, identifier, relays: hints = [] }: { pubkey: string; identifier: string; relays?: string[] }) {
  const collection = useEmojiCollection();
  const blocked = useBlockedSet();
  const relays = uniqueRelays([...articleRelayHints(hints), ...collection.relays]);
  const feed = useLiveSocialEvents(relays, blocked.has(pubkey) ? [] : [{ kinds: [EMOJI_PACK_KIND], authors: [pubkey], '#d': [identifier], limit: 1 }], 12);
  const events = useUndeleted(feed.events, relays);
  const pack = useMemo(() => collectEmojiPacks(events, blocked).find(item => item.address === '30030:' + pubkey + ':' + identifier), [events, blocked, pubkey, identifier]);
  useSeoMeta({ title: (pack?.title || t('Emoji pack')) + ' · nostr.buzz' });
  return <>
    <SocialHeader><div className="flex h-14 items-center gap-3 px-4 sm:px-6">
      <Button asChild variant="ghost" size="icon"><Link to="/social/emojis" aria-label={t('Emoji library')}><ArrowLeft /></Link></Button>
      <h1 className="font-display text-xl font-bold">{t('Emoji pack')}</h1>
    </div></SocialHeader>
    {pack ? <EmojiPackCard key={pack.address + collection.owner} pack={pack} collection={collection} hints={relays} /> : feed.isLoading ? <PackSkeleton /> :
      <p className="m-4 rounded-xl border border-dashed p-6 text-center text-muted-foreground">{blocked.has(pubkey) ? t('You blocked this person.') : t('Emoji pack unavailable')}</p>}
  </>;
}

export default function EmojiPacksPage() {
  const { user } = useCurrentUser();
  useSeoMeta({ title: t('Emoji packs') + ' · nostr.buzz' });
  return <Library key={user?.pubkey ?? 'guest'} />;
}

function Library() {
  const collection = useEmojiCollection();
  const { list, addresses, packs: resolved, relays, owner } = collection;
  const blocked = useBlockedSet();
  const { toast } = useToast();
  const [tab, setTab] = useState('discover');
  const [limit, setLimit] = useState(30);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const follows = useFollows(tab === 'following' ? owner : undefined);
  const authors = tab === 'mine' ? (owner ? [owner] : []) : follows.data ?? [];
  const filters: NostrFilter[] = tab === 'discover' ? [{ kinds: [EMOJI_PACK_KIND], limit }] : [];
  if (tab === 'mine' || tab === 'following') {
    for (let i = 0; i < authors.length; i += 500) {
      filters.push({ kinds: [EMOJI_PACK_KIND], authors: authors.slice(i, i + 500), limit });
    }
  }
  const feed = useLiveSocialEvents(relays, filters, limit);
  const events = useUndeleted(tab === 'saved' ? resolved : feed.events, relays);
  const packs = useMemo(() => collectEmojiPacks(events, blocked), [events, blocked]);
  const singles = useMemo(() => {
    const entries = new Map<string, CustomEmoji>();
    for (const tag of list?.tags ?? []) {
      const [emoji] = readCustomEmoji([tag]);
      if (emoji) entries.set(emoji.shortcode + ':' + emoji.url, emoji);
    }
    return [...entries.values()];
  }, [list]);
  const term = search.trim().toLowerCase();
  const visible = packs.filter(pack => (tab !== 'saved' || addresses.includes(pack.address)) &&
    (pack.title.toLowerCase().includes(term) || pack.emojis.some(e => e.shortcode.toLowerCase().includes(term))));
  const shownSingles = tab === 'saved' ? singles.filter(e => e.shortcode.toLowerCase().includes(term)) : [];
  const missing = tab === 'saved' ? addresses.filter(address => !blocked.has(parseEmojiPackAddress(address)!.pubkey) &&
    !packs.some(pack => pack.address === address) && address.toLowerCase().includes(term)) : [];
  const loading = tab === 'saved' ? collection.isLoading : feed.isLoading || (tab === 'following' && follows.isLoading);
  const emptyText = term ? t('No matching emoji packs.') : tab === 'saved' ? t('Add a pack or an emoji from Discover to use it in your picker.') :
    tab === 'mine' ? t('Your published packs will appear here.') : tab === 'following' ? t('No emoji packs from people you follow yet.') : t('No emoji packs found on your relays.');

  return <Tabs value={tab} onValueChange={value => { setTab(value); setSearch(''); setLimit(30); }} className="gap-0">
    <SocialHeader>
      <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 sm:px-6">
        <h1 className="font-display text-xl font-bold sm:text-2xl">{t('Emoji library')}</h1>
        {owner ? <Button size="sm" className="rounded-full" onClick={() => setCreating(true)}><Plus />{t('Create emoji pack')}</Button> : <LoginArea />}
      </div>
      {owner && <div className="px-3 pb-2 sm:px-5"><TabsList variant="line" aria-label={t('Emoji packs')} className="h-11 w-full">
        <TabsTrigger value="mine">{t('My packs')}</TabsTrigger>
        <TabsTrigger value="following">{t('Following')}</TabsTrigger>
        <TabsTrigger value="discover">{t('Discover packs')}</TabsTrigger>
        <TabsTrigger value="saved">{t('Saved')}</TabsTrigger>
      </TabsList></div>}
    </SocialHeader>
    <TabsContent value={tab} aria-label={t('Emoji packs')}>
      <div className="border-b px-4 py-3 sm:px-6"><label className="relative block">
        <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="block ps-9" value={search} onChange={event => setSearch(event.target.value)}
          placeholder={t('Filter packs and emoji')} aria-label={t('Filter packs and emoji')} />
      </label></div>
      {shownSingles.length > 0 && <section className="border-b px-4 py-4 sm:px-6"><h2 className="mb-2 font-semibold">{t('Individual emoji')}</h2>
        <div className="grid grid-cols-1 gap-2">{shownSingles.map(emoji =>
          <EmojiCollectionEntry key={emoji.shortcode + emoji.url} emoji={emoji} collection={collection} />)}</div></section>}
      {visible.map(pack => <EmojiPackCard key={pack.address} pack={pack} collection={collection} />)}
      {missing.map(address => <div key={address} className="flex items-center justify-between gap-2 border-b px-4 py-3 sm:px-6">
        <bdi className="truncate">{parseEmojiPackAddress(address)?.identifier || t('Emoji pack')}</bdi>
        <Button variant="ghost" disabled={collection.busy} onClick={() => void collection.change(['a', address], false)}><X />{t('Remove pack')}</Button>
      </div>)}
      {!visible.length && !shownSingles.length && !missing.length && (loading ? <PackSkeleton /> :
        <p className="m-4 rounded-xl border border-dashed p-8 text-center text-muted-foreground">{emptyText}</p>)}
      {feed.events.length >= limit && <div className="flex justify-center p-4"><Button variant="outline" onClick={() => setLimit(n => n + 30)}>{t('Show more packs')}</Button></div>}
    </TabsContent>
    {creating && <EmojiPackEditor busy={collection.action.isPending} onClose={() => setCreating(false)}
      onSave={async (identifier, title, emojis) => {
        await collection.action.mutateAsync({ type: 'pack', identifier, title, emojis });
        setTab('mine'); setSearch('');
        toast({ title: t('Emoji pack published') });
      }} />}
  </Tabs>;
}
