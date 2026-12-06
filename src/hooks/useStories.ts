import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { useBlobUrl } from '@/hooks/useBlobUrl';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { acceptSocialEvent, useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useSocialRelays } from '@/hooks/useSocial';
import { useDeliverStoryRumor, usePrivateStoryMedia, useStoryInbox, useUploadPrivateStoryFile } from '@/hooks/useStoryPrivacy';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { encryptFile } from '@/lib/dm/fileCrypto';
import { createRumor, nowSeconds } from '@/lib/dm/nip17';
import type { Rumor } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { useOnline } from '@/lib/install';
import { queryRelays } from '@/lib/social/queryRelays';
import { signInteraction } from '@/lib/social/signInteraction';
import {
  STORY, STORY_HIGHLIGHT, STORY_LIFETIME, STORY_RECEIPT, STORY_SEQUENCE, highlightCoordinate, highlightSlides, highlightTemplate,
  latestCoordinates, orderStorySlides, parseStory, storyFilters, storyTemplate, undeletedHighlights, validateStoryDraft,
  type StoryDraft, type StorySlide,
} from '@/lib/social/stories';
import { readReceiptPreference, rememberStoryView, useStoryPreferences } from '@/lib/social/storyPreferences';
import { supportsStoryPrivacy } from '@/lib/social/storyPrivacy';


/** React only needs a new clock snapshot when a slide starts or expires. Also catch up after mobile suspension. */
function useStoryClock(events: NostrEvent[], inbox: StorySlide[]) {
  const edges = useMemo(() => [...new Set([
    ...events.flatMap(event => [event.created_at, Number(event.tags.find(tag => tag[0] === 'expiration')?.[1])]),
    ...inbox.flatMap(slide => [slide.createdAt, slide.expiresAt]),
  ].filter(value => Number.isSafeInteger(value) && value > 0))].sort((a, b) => a - b), [events, inbox]);
  const store = useMemo(() => {
    const nextEdge = () => {
      const now = nowSeconds();
      let lo = 0, hi = edges.length;
      while (lo < hi) {
        const mid = (hi + lo) >>> 1;
        if (edges[mid] <= now) lo = mid + 1; else hi = mid;
      }
      return lo;
    };
    return {
      get: () => edges[nextEdge() - 1] ?? 0,
      subscribe: (notify: () => void) => {
        let timer: ReturnType<typeof setTimeout>;
        function arm() {
          clearTimeout(timer);
          const next = edges[nextEdge()];
          if (next) timer = setTimeout(sync, Math.max(1, Math.min(2_147_483_647, next * 1000 - Date.now())));
        }
        function sync() { arm(); notify(); }
        arm();
        window.addEventListener('pageshow', sync);
        document.addEventListener('visibilitychange', sync);
        return () => { clearTimeout(timer); window.removeEventListener('pageshow', sync); document.removeEventListener('visibilitychange', sync); };
      },
    };
  }, [edges]);
  return useSyncExternalStore(store.subscribe, store.get);
}

export function useStoryFeed(extraAuthors: string[]) {
  const { user } = useCurrentUser();
  const owner = user?.pubkey ?? 'guest';
  const follows = useFollows(user?.pubkey);
  const blocked = useBlockedSet();
  const relays = useSocialRelays(true);
  const account = user?.pubkey;
  const home = useMemo(() => new Set([...(account ? [account] : []), ...(follows.data ?? [])].filter(key => !blocked.has(key))),
    [account, follows.data, blocked]);
  const extra = useMemo(() => extraAuthors.filter(key => !home.has(key) && !blocked.has(key)), [extraAuthors, home, blocked]);
  const [since, setSince] = useState(() => nowSeconds() - STORY_LIFETIME);
  const retry = useCallback(() => setSince(nowSeconds() - STORY_LIFETIME), []);
  useEffect(() => {
    const resume = () => {
      if (!document.hidden && nowSeconds() - STORY_LIFETIME - since > 600) retry();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', retry);
    const timer = setTimeout(retry, STORY_LIFETIME * 1000);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', resume); window.removeEventListener('online', retry); };
  }, [retry, since]);
  // Scrolling past a new author must not resubscribe to the user's entire follow graph.
  const homeFilters = useMemo(() => storyFilters([...home], since), [home, since]);
  const visibleFilters = useMemo(() => storyFilters(extra, since), [extra, since]);
  const followed = useLiveSocialEvents(relays, homeFilters, Math.max(512, homeFilters.length * 512));
  const visible = useLiveSocialEvents(relays, visibleFilters, Math.max(512, visibleFilters.length * 512));
  const merged = useMemo(() => [...followed.events, ...visible.events], [followed.events, visible.events]);
  const events = useUndeleted(merged, relays);
  const inbox = useStoryInbox();
  const clock = useStoryClock(events, inbox.slides);
  const slides = useMemo(() => {
    const allowed = new Set([...home, ...extra]);
    const active: StorySlide[] = [];
    for (const event of events) {
      if (!allowed.has(event.pubkey)) continue;
      const slide = parseStory(event, clock);
      if (slide) active.push(slide);
    }
    // The inbox already authenticated the author and the recipient. A private delivery
    // can decorate an existing conversation without querying a public relay for its peer.
    for (const slide of inbox.slides) {
      if (!blocked.has(slide.pubkey) && slide.createdAt <= clock && slide.expiresAt > clock) active.push(slide);
    }
    return orderStorySlides(active, events, clock);
  }, [home, extra, events, clock, inbox.slides, blocked]);
  const pref = useStoryPreferences(owner);
  const seen = useMemo(() => new Set(pref.entries.keys()), [pref.entries]);
  const deliver = useDeliverStoryRumor();
  const { toast } = useToast();
  const canSendReceipts = supportsStoryPrivacy(user?.signer);
  const markSeen = useCallback((slide: StorySlide) => {
    if (!slides.some(active => active.id === slide.id) || !rememberStoryView(owner, slide.id, slide.expiresAt)) return;
    if (!canSendReceipts || owner === slide.pubkey || !readReceiptPreference(owner)) return;
    const receipt = createRumor({ kind: STORY_RECEIPT, pubkey: owner, content: '',
      tags: [['e', slide.id], ['p', slide.pubkey], ['expiration', String(slide.expiresAt)]] });
    void deliver(receipt, [slide.pubkey], slide.expiresAt).catch(() => toast({ title: t('Could not deliver the private view receipt.') }));
  }, [slides, owner, canSendReceipts, deliver, toast]);
  const online = useOnline();
  return { slides, seen, markSeen, canSendReceipts, receiptsEnabled: canSendReceipts && pref.enabled,
    setReceiptsEnabled: pref.setEnabled, viewers: inbox.receipts, isLoading: followed.isLoading || (!account && visible.isLoading) || (!!user && follows.isLoading),
    error: !online ? new Error(t('You’re offline.')) : null, retry };
}

export function useStoryMedia(slide: StorySlide) {
  // The ordinary image loader can use a preview proxy. Private story URLs and keys must never reach that path.
  const plain = useBlobUrl(!slide.private ? slide.media?.url : undefined, slide.media?.type ?? 'image');
  const secret = usePrivateStoryMedia(slide.private ? slide : undefined);
  return slide.private ? secret : plain;
}

type PreparedStory = { owner: string; form: string; file?: File; event: NostrEvent | Rumor; slide: StorySlide };

/** Keep the acknowledged public slide usable even if a relay doesn't accept its optional ordering manifest. */
export function usePublishStory() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays(true);
  const upload = useUploadFile({ networkMode: 'always', timeoutMs: 5 * 60_000 });
  const privateUpload = useUploadPrivateStoryFile();
  const deliver = useDeliverStoryRumor();
  const { toast } = useToast();
  const owner = useRef(user?.pubkey);
  const prepared = useRef<PreparedStory>(undefined);
  useLayoutEffect(() => {
    owner.current = user?.pubkey;
    return () => { owner.current = undefined; prepared.current = undefined; };
  }, [user?.pubkey]);
  return useMutation({
    networkMode: 'always',
    mutationFn: async (draft: StoryDraft) => {
      validateStoryDraft(draft);
      if (!user) throw new Error(t('Sign in first'));
      if (!navigator.onLine) throw new Error(t('You’re offline.'));
      const ensureOwner = () => {
        if (owner.current !== user.pubkey) throw new Error(t('The active account changed.'));
      };
      const recipients = draft.recipients && [...new Set(draft.recipients)].filter(key => key !== user.pubkey).sort();
      if (recipients && (!recipients.length || !supportsStoryPrivacy(user.signer))) throw new Error(t('Choose close friends and a signer with private encryption.'));
      const form = JSON.stringify([draft.text, draft.background, draft.hours, draft.filter, recipients]);
      let item = prepared.current;
      if (!item || item.owner !== user.pubkey || item.form !== form || item.file !== draft.file || item.slide.expiresAt <= nowSeconds()) {
        const encrypted = draft.file && recipients ? await encryptFile(draft.file) : undefined;
        ensureOwner();
        const tags = encrypted ? await privateUpload.mutateAsync(encrypted.encrypted) : draft.file ? await upload.mutateAsync(draft.file) : [];
        ensureOwner();
        const now = nowSeconds();
        const template = storyTemplate(draft, now, tags, encrypted);
        const event = recipients ? createRumor({ ...template, pubkey: user.pubkey }) : await signInteraction(user, template);
        ensureOwner();
        const slide = parseStory(event, now, recipients ? 'private' : 'public');
        if (!slide) throw new Error(t('Invalid story.'));
        item = { owner: user.pubkey, form, file: draft.file, event, slide };
        prepared.current = item;
      }
      ensureOwner();
      if (recipients) {
        await deliver(item.event, recipients, item.slide.expiresAt);
      } else if ('sig' in item.event) {
        await nostr.event(item.event, { signal: AbortSignal.timeout(10_000) });
        acceptSocialEvent(nostr, item.event);
        try {
          ensureOwner();
          await publishDailySequence(nostr, user, relays, item.slide, ensureOwner);
        } catch {
          if (owner.current === user.pubkey) toast({ title: t('Story published. Some relays may show it in time order.') });
        }
      }
      prepared.current = undefined;
      return item.slide;
    },
    retry: false,
  });
}

type Pool = ReturnType<typeof useNostr>['nostr'];
type Author = NonNullable<ReturnType<typeof useCurrentUser>['user']>;
async function publishDailySequence(nostr: Pool, user: Author, relays: string[], added: StorySlide, ensureOwner: () => void) {
  const day = Math.floor(added.createdAt / STORY_LIFETIME);
  const d = new Date(day * STORY_LIFETIME * 1000).toISOString().slice(0, 10);
  const batch = await queryRelays(nostr, relays, [
    { kinds: [STORY], authors: [user.pubkey], since: day * STORY_LIFETIME, until: (day + 1) * STORY_LIFETIME - 1, limit: 256 },
    { kinds: [STORY_SEQUENCE], authors: [user.pubkey], '#d': [d], limit: 1 },
  ], AbortSignal.timeout(6000), { grace: 200, max: 4000 });
  const now = nowSeconds();
  if (added.expiresAt <= now) return;
  const own = batch.filter(event => event.pubkey === user.pubkey);
  const prior = latestCoordinates(own, STORY_SEQUENCE).find(event => event.tags.some(tag => tag[0] === 'd' && tag[1] === d));
  const fresh = own.map(event => parseStory(event, now)).filter((slide): slide is StorySlide =>
    !!slide && Math.floor(slide.createdAt / STORY_LIFETIME) === day && slide.id !== added.id);
  const ordered = orderStorySlides(fresh, prior ? [prior] : [], now).slice(-255);
  ordered.push(added);
  const createdAt = Math.max(now, (prior?.created_at ?? 0) + 1);
  const expiresAt = Math.max(...ordered.map(slide => slide.expiresAt));
  if (createdAt >= expiresAt) return;
  ensureOwner();
  const manifest = await signInteraction(user, { kind: STORY_SEQUENCE, created_at: createdAt, content: '',
    tags: [['d', d], ['expiration', String(expiresAt)], ['alt', 'Daily story sequence'], ...ordered.map((slide, i) => ['e', slide.id, '', String(i)])] });
  ensureOwner();
  await nostr.event(manifest, { signal: AbortSignal.timeout(8000) });
  acceptSocialEvent(nostr, manifest);
}

export function useStoryHighlights(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const blocked = useBlockedSet();
  const owner = pubkey && !blocked.has(pubkey) ? pubkey : undefined;
  const relays = useSocialRelays(true);
  const collections = useLiveSocialEvents(relays, owner ? [{ kinds: [STORY_HIGHLIGHT], authors: [owner], limit: 128 }] : [], 256);
  const latest = useMemo(() => latestCoordinates(collections.events, STORY_HIGHLIGHT), [collections.events]);
  const byId = useUndeleted(latest, relays);
  const addresses = useMemo(() => latest.map(highlightCoordinate).sort(), [latest]);
  const deletions = useLiveSocialEvents(relays, owner && addresses.length
    ? [{ kinds: [5], authors: [owner], '#a': addresses, limit: 256 }] : [], 256);
  const undeleted = useMemo(() => undeletedHighlights(byId, deletions.events), [byId, deletions.events]);
  const targets = useMemo(() => new Set(undeleted.flatMap(event => event.tags.filter(tag => tag[0] === 'e').map(tag => tag[1])).filter(id => /^[a-f0-9]{64}$/.test(id)).slice(0, 512)), [undeleted]);
  const fetched = useLiveSocialEvents(relays, owner && targets.size ? [{ kinds: [STORY], authors: [owner], ids: [...targets], limit: targets.size }] : [], 512);
  const candidates = useMemo(() => owner ? highlightSlides(undeleted, fetched.events, owner, nowSeconds()) : [], [undeleted, fetched.events, owner]);
  const sources = useMemo(() => candidates.flatMap(slide => slide.event ? [slide.event] : []), [candidates]);
  const remaining = useUndeleted(sources, relays);
  const slides = useMemo(() => {
    const survivors = new Set(remaining.map(event => event.id));
    return candidates.filter(slide => survivors.has(slide.id));
  }, [candidates, remaining]);
  const change = useMutation({
    networkMode: 'always',
    mutationFn: async ({ slide, remove }: { slide: StorySlide; remove: boolean }) => {
      if (!navigator.onLine) throw new Error(t('You’re offline.'));
      if (!user || user.pubkey !== owner || slide.pubkey !== owner) throw new Error(t('Only the author can change this highlight.'));
      const key = 'story-' + slide.id;
      const existing = latest.filter(event => event.pubkey === owner && (remove ? event.tags.some(tag => tag[0] === 'e' && tag[1] === slide.id)
        : event.tags.some(tag => tag[0] === 'd' && tag[1] === key)));
      // Preserve unrelated slides if editing a collection from another client.
      if (remove && !existing.length) return;
      for (const previous of existing.length ? existing : [undefined]) {
        const now = Math.max(nowSeconds(), (previous?.created_at ?? 0) + 1);
        const template = highlightTemplate(slide, remove, now);
        if (remove && previous) {
          template.content = previous.content;
          template.tags = previous.tags.filter(([tag, value]) => {
            if (tag === 'e') return value !== slide.id;
            if (tag !== 'story') return true;
            try { return JSON.parse(value)?.id !== slide.id; } catch { return true; }
          });
        }
        const event = await signInteraction(user, template);
        await nostr.event(event, { signal: AbortSignal.timeout(10_000) });
        acceptSocialEvent(nostr, event);
      }
    },
  });
  return { slides, isPending: change.isPending, add: (slide: StorySlide) => change.mutateAsync({ slide, remove: false }),
    remove: (slide: StorySlide) => change.mutateAsync({ slide, remove: true }) };
}
