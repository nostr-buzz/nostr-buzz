import { useSeoMeta } from '@unhead/react';
import { Check, Pencil, Plus, Search, Sticker, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { EmojiImage } from '@/components/CustomEmoji';
import { EmojiPackEditor } from '@/components/EmojiPackEditor';
import { SectionHeader } from '@/components/SectionHeader';
import { LoginArea } from '@/components/auth/LoginArea';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuthor } from '@/hooks/useAuthor';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useEmojiLibrary } from '@/hooks/useCustomEmoji';
import { useEmojiPackActions } from '@/hooks/useEmojiPackActions';
import { useLiveSocialEvents } from '@/hooks/useLiveSocialEvents';
import { useToast } from '@/hooks/useToast';
import { type CustomEmoji, parseEmojiPackAddress, readCustomEmoji } from '@/lib/customEmoji';
import { collectEmojiPacks, type EmojiPack, sameLibraryItem } from '@/lib/emojiPacks';
import { t, tf } from '@/lib/i18n';

const libraryContainer = 'mx-auto w-full max-w-3xl px-4 sm:px-6';

function PackCard({ pack, saved, onOpen }: { pack: EmojiPack; saved: boolean; onOpen(): void }) {
  return <button type="button" onClick={onOpen} className="flex min-w-0 items-center gap-3 rounded-2xl border bg-card p-4 text-start shadow-sm hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-ring">
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex min-w-0 items-center gap-2">
        <bdi className="truncate font-semibold">{pack.title || t('Emoji pack')}</bdi>
        {saved && <Check className="size-4 shrink-0 text-primary" aria-label={t('Saved')} />}
      </span>
      <span className="text-xs text-muted-foreground">{tf('{count} emoji', { count: pack.emojis.length })}</span>
    </span>
    <span className="flex max-w-1/2 items-center gap-1 overflow-hidden rounded-xl bg-muted/60 p-2 text-xl [--custom-emoji-size:1em] sm:gap-2 sm:text-2xl" aria-hidden="true">
      {pack.emojis.slice(0, 4).map(emoji => <EmojiImage key={emoji.shortcode} emoji={emoji} quiet />)}
    </span>
  </button>;
}

export default function EmojiPacksPage() {
  const { user } = useCurrentUser();
  useSeoMeta({ title: t('Emoji packs') + ' · nostr.buzz' });
  return <div className="min-h-dvh bg-background text-foreground">
    <SectionHeader section="emojis" contentClassName={libraryContainer} />
    <main className="safe-sides"><Library key={user?.pubkey ?? 'guest'} owner={user?.pubkey} /></main>
  </div>;
}

function Library({ owner }: { owner?: string }) {
  const { toast } = useToast();
  const { list, addresses, packs: resolved, relays, isLoading: loadingList } = useEmojiLibrary();
  const action = useEmojiPackActions(relays, list);
  const blocked = useBlockedSet();
  const [tab, setTab] = useState('discover');
  const [limit, setLimit] = useState(30);
  const [search, setSearch] = useState('');
  const [opened, setOpened] = useState<string>();
  const [editor, setEditor] = useState<EmojiPack | 'new'>();
  const [detailLimit, setDetailLimit] = useState(60);
  const discover = useLiveSocialEvents(relays, tab === 'discover' ? [{ kinds: [30030], limit }] : [], limit);
  const authored = useLiveSocialEvents(relays, owner ? [{ kinds: [30030], authors: [owner], limit }] : [], limit);
  const packs = useMemo(() => collectEmojiPacks([...resolved, ...authored.events, ...discover.events], blocked),
    [resolved, authored.events, discover.events, blocked]);
  const selected = packs.find(pack => pack.address === opened);
  const author = useAuthor(selected?.event.pubkey);
  const authorName = author.data?.metadata?.display_name || author.data?.metadata?.name;
  const savedTags = list?.tags ?? [];
  const singles = useMemo(() => {
    const entries = new Map<string, CustomEmoji>();
    for (const tag of list?.tags ?? []) {
      const [emoji] = readCustomEmoji([tag]);
      if (emoji) entries.set(emoji.shortcode + ':' + emoji.url, emoji);
    }
    return [...entries.values()];
  }, [list]);
  const term = search.trim().toLowerCase();
  const visible = packs.filter(pack =>
    (tab === 'discover' || (tab === 'saved' ? addresses.includes(pack.address) : pack.event.pubkey === owner)) &&
    (pack.title.toLowerCase().includes(term) || pack.emojis.some(e => e.shortcode.toLowerCase().includes(term))));
  const shownSingles = tab === 'saved' ? singles.filter(e => e.shortcode.toLowerCase().includes(term)) : [];
  const missing = tab === 'saved' ? addresses.filter(addr => !packs.some(pack => pack.address === addr) && addr.toLowerCase().includes(term)) : [];
  const loading = tab === 'discover' ? discover.isLoading : tab === 'mine' ? authored.isLoading : loadingList;
  const busy = action.isPending || loadingList;

  async function change(item: string[], add: boolean) {
    try {
      await action.mutateAsync({ type: 'library', item, add });
      toast({ title: add ? t('Added to your emoji picker') : t('Removed from your collection') });
    } catch (error) {
      toast({ title: t('Could not update'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  }
  function emojiControl(emoji: CustomEmoji, address?: string) {
    const item = ['emoji', emoji.shortcode, emoji.url];
    if (address) item.push(address);
    const saved = savedTags.some(tag => sameLibraryItem(tag, item));
    return <button type="button" key={emoji.shortcode + emoji.url} disabled={!owner || busy} aria-pressed={saved}
      aria-label={(saved ? t('Remove emoji') : t('Add emoji')) + ' ' + emoji.shortcode}
      className="flex min-w-0 items-center gap-2 rounded-xl border bg-card px-2 py-2 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => void change(item, !saved)}>
      <span className="shrink-0 text-2xl"><EmojiImage emoji={emoji} quiet /></span>
      <bdi className="flex-1 truncate text-sm" title={emoji.shortcode}>{emoji.shortcode}</bdi>
      {owner && (saved ? <Check className="size-4 shrink-0" /> : <Plus className="size-4 shrink-0 text-muted-foreground" />)}
    </button>;
  }

  return <div className={`${libraryContainer} pt-6 pb-[calc(var(--safe-bottom)+6rem)] md:pb-12`}>
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-3 font-display text-2xl font-bold"><Sticker aria-hidden="true" />{t('Emoji library')}</h2>
      {owner ? <Button onClick={() => setEditor('new')}><Plus />{t('Create emoji pack')}</Button> : <LoginArea />}
    </header>
    <Tabs value={tab} onValueChange={value => { setTab(value); setSearch(''); }}>
      <TabsList className="mb-2 h-auto min-h-11 max-w-full">
        <TabsTrigger value="discover">{t('Discover packs')}</TabsTrigger>
        {owner && <TabsTrigger value="saved">{t('Saved')}</TabsTrigger>}
        {owner && <TabsTrigger value="mine">{t('My packs')}</TabsTrigger>}
      </TabsList>
      <TabsContent value={tab} className="space-y-4">
        <label className="relative block">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="block ps-9" value={search} onChange={e => setSearch(e.target.value)}
            placeholder={t('Filter packs and emoji')} aria-label={t('Filter packs and emoji')} />
        </label>
        {shownSingles.length > 0 && <section><h3 className="mb-2 font-semibold">{t('Individual emoji')}</h3>
          <div className="grid grid-cols-1 gap-2">{shownSingles.map(emoji => emojiControl(emoji, emoji.address))}</div></section>}
        {!!visible.length && <div className="grid grid-cols-1 gap-3">{visible.map(pack =>
          <PackCard key={pack.address} pack={pack} saved={addresses.includes(pack.address)}
            onOpen={() => { setOpened(pack.address); setDetailLimit(60); }} />)}</div>}
        {missing.map(addr => <div key={addr} className="flex items-center gap-2 rounded-xl border p-3">
          <bdi className="min-w-0 flex-1 truncate">{parseEmojiPackAddress(addr)?.identifier || t('Emoji pack')}</bdi>
          <Button variant="ghost" disabled={busy} onClick={() => void change(['a', addr], false)}><X />{t('Remove pack')}</Button></div>)}
        {!visible.length && !shownSingles.length && !missing.length && (loading ?
          <div aria-label={t('Loading')} role="status" className="grid grid-cols-1 gap-3">{[0,1,2,3].map(i => <Skeleton key={i} className="h-20 rounded-2xl" />)}</div> :
          <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
            {term ? t('No matching emoji packs.') : tab === 'saved' ? t('Add a pack or an emoji from Discover to use it in your picker.') :
              tab === 'mine' ? t('Your published packs will appear here.') : t('No emoji packs found on your relays.')}
          </p>)}
        {(tab === 'discover' ? discover.events.length : tab === 'mine' ? authored.events.length : 0) >= limit &&
          <Button variant="outline" onClick={() => setLimit(n => n + 30)}>{t('Show more packs')}</Button>}
      </TabsContent>
    </Tabs>
    {selected && <Dialog open onOpenChange={open => { if (!open) setOpened(undefined); }}>
      <DialogContent>
        <DialogHeader><DialogTitle className="pe-8"><bdi>{selected.title || t('Emoji pack')}</bdi></DialogTitle>
          <DialogDescription>{tf('{count} emoji', { count: selected.emojis.length })} · <bdi title={selected.event.pubkey}>{authorName || selected.event.pubkey.slice(0, 12) + '…'}</bdi></DialogDescription>
        </DialogHeader>
        <DialogBody><div className="grid grid-cols-1 gap-2">{selected.emojis.slice(0, detailLimit).map(emoji => emojiControl(emoji, selected.address))}</div>
          {selected.emojis.length > detailLimit && <Button variant="ghost" className="mt-2 w-full" onClick={() => setDetailLimit(n => n + 60)}>{t('Show more emoji')}</Button>}
        </DialogBody>
        <DialogFooter>
          {owner === selected.event.pubkey && <Button variant="outline" disabled={busy} onClick={() => { setOpened(undefined); setEditor(selected); }}><Pencil />{t('Edit pack')}</Button>}
          {owner ? <Button disabled={busy} variant={addresses.includes(selected.address) ? 'secondary' : 'default'}
            onClick={() => void change(['a', selected.address], !addresses.includes(selected.address))}>
            {addresses.includes(selected.address) ? <><Check />{t('Remove pack')}</> : <><Plus />{t('Add pack to picker')}</>}
          </Button> : <LoginArea />}
        </DialogFooter>
      </DialogContent>
    </Dialog>}
    {editor && <EmojiPackEditor pack={editor === 'new' ? undefined : editor} busy={action.isPending} onClose={() => setEditor(undefined)}
      onSave={async (identifier, title, emojis) => {
        await action.mutateAsync({ type: 'pack', identifier, title, emojis, original: editor === 'new' ? undefined : editor });
        setTab('mine'); setSearch('');
        toast({ title: t('Emoji pack published') });
      }} />}
  </div>;
}
