import { useSeoMeta } from '@unhead/react';
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, ImageOff, ImagePlus, Link2, Loader2, MapPin, MessageCircle, Pencil, Plus, Search, ShoppingBag,
  Store, Tag, Trash2, Undo2, UsersRound, X, Zap,
} from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type FormEvent, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { ArticleMarkdown } from '@/components/social/ArticleMarkdown';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { ZapDialog } from '@/components/social/ZapDialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useBack } from '@/hooks/useBack';
import { useBitcoinPrice } from '@/hooks/useBitcoinPrice';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type MarketScope, useDeleteListing, useListing, useListings, useSaveListing } from '@/hooks/useMarket';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { setSocialReplyDraft } from '@/lib/drafts';
import { conversationRoute } from '@/lib/dm/conversation';
import { osmLink } from '@/lib/geohash';
import { locale, t, tf } from '@/lib/i18n';
import { MAX_MEDIA_BYTES } from '@/lib/media/blobs';
import { prepareUpload } from '@/lib/media/compress';
import { sanitizeUrl } from '@/lib/sanitize';
import {
  formatPrice, type Listing, type ListingDraft, listingRoute, MAX_LISTING_PHOTOS, normalizeCurrency, type Price, priceSats,
} from '@/lib/social/market';
import { cn } from '@/lib/utils';

const number = (value: number) => new Intl.NumberFormat(locale()).format(value);
const profilePath = (pubkey: string) => '/' + nip19.npubEncode(pubkey);
const now = () => Math.floor(Date.now() / 1000);
const PAGE = 30;

function ProductGlyph({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('grid size-full place-items-center bg-muted text-muted-foreground', className)}>
      <ShoppingBag className="size-8" />
    </span>
  );
}

/* ---------- the market ---------- */

function ListingCard({ listing, relays }: { listing: Listing; relays: string[] }) {
  return (
    <li>
      <Link to={listingRoute(listing, relays)}
        className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        <span className="block aspect-square overflow-hidden rounded-xl bg-muted">
          {listing.images[0] ? (
            <BlobImage src={listing.images[0]} fallback={<span className="block size-full"><ProductGlyph /></span>}
              className="size-full motion-safe:transition-transform motion-safe:group-hover:scale-105" />
          ) : <ProductGlyph />}
        </span>
        <span className="mt-2 block truncate text-base font-bold">{formatPrice(listing.price)}</span>
        <span dir="auto" className="line-clamp-2 text-sm leading-snug">{listing.title}</span>
        {listing.location && <span dir="auto" className="mt-0.5 block truncate text-xs text-muted-foreground">{listing.location}</span>}
      </Link>
    </li>
  );
}

function GridSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading')} className="grid grid-cols-2 gap-x-3 gap-y-5 p-4 sm:grid-cols-3 sm:px-6 motion-reduce:[&_*]:animate-none">
      {Array.from({ length: 9 }, (_, index) => (
        <div key={index} aria-hidden="true" className="space-y-2">
          <Skeleton className="aspect-square rounded-xl" />
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      ))}
    </div>
  );
}

function ListingGrid({ listings, relays }: { listings: Listing[]; relays: string[] }) {
  const [count, setCount] = useState(PAGE);
  return (
    <>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-5 p-4 sm:grid-cols-3 sm:px-6">
        {listings.slice(0, count).map((listing) => <ListingCard key={listing.coordinate} listing={listing} relays={relays} />)}
      </ul>
      {listings.length > count && (
        <div className="flex justify-center p-6">
          <Button variant="outline" className="rounded-full" onClick={() => setCount(count + PAGE)}>{t('Show more')}</Button>
        </div>
      )}
    </>
  );
}

/** Things for sale on Nostr (NIP-99): browse, search, pick a category, or sell something. */
export function MarketPage() {
  const { user } = useCurrentUser();
  const [params, setParams] = useSearchParams();
  const tag = params.get('tag')?.trim().toLowerCase().slice(0, 40) || undefined;
  const [followsOnly, setFollowsOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [selling, setSelling] = useState(false);
  const scope: MarketScope = user && followsOnly ? 'following' : 'everyone';
  const all = useListings(scope);
  const tagged = useListings(scope, tag, !!tag);
  const feed = tag ? tagged : all;
  useSeoMeta({ title: t('Market · nostr.buzz'), description: t('Buy and sell on Nostr.') });

  // The categories people use most, from what is listed now.
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const listing of all.listings ?? []) for (const name of listing.hashtags) counts.set(name, (counts.get(name) ?? 0) + 1);
    const top = [...counts].filter(([, count]) => count > 1).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name]) => name);
    return tag && !top.includes(tag) ? [tag, ...top] : top;
  }, [all.listings, tag]);

  const words = search.trim().toLowerCase();
  const listings = useMemo(() => words
    ? feed.listings?.filter((listing) => [listing.title, listing.summary, listing.location ?? '', ...listing.hashtags].join(' ').toLowerCase().includes(words))
    : feed.listings, [feed.listings, words]);

  const choose = (name?: string) => setParams(name ? { tag: name } : {}, { replace: true });
  const following = scope === 'following';

  let body;
  if (!listings) body = feed.isError ? <FeedEmpty>{t("Couldn't load listings.")}</FeedEmpty> : <GridSkeleton />;
  else if (!listings.length) {
    body = (
      <FeedEmpty>
        <p>{words ? t('No matches.') : following ? t('Nothing from people you follow yet.') : t('Nothing for sale yet.')}</p>
        {following && !words && <Button variant="outline" className="mt-4 rounded-full" onClick={() => setFollowsOnly(false)}>{t('Show everyone')}</Button>}
      </FeedEmpty>
    );
  } else body = <ListingGrid key={`${scope}:${tag ?? ''}:${words}`} listings={listings} relays={feed.relays} />;

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="font-display text-xl font-bold">{t('Market')}</h1>
          {user && (
            <div className="flex min-w-0 items-center gap-2">
              <button type="button" aria-pressed={followsOnly} onClick={() => setFollowsOnly(!followsOnly)}
                className={cn('inline-flex h-9 min-w-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors pointer-coarse:h-11',
                  followsOnly ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
                {followsOnly ? <Check aria-hidden="true" className="size-4 shrink-0" /> : <UsersRound aria-hidden="true" className="size-4 shrink-0" />}
                <span className="truncate">{t('People I follow')}</span>
              </button>
              <Button className="shrink-0 rounded-full" onClick={() => setSelling(true)}>
                <Plus aria-hidden="true" /><span className="max-sm:sr-only">{t('Sell')}</span>
              </Button>
            </div>
          )}
        </div>
        <div className="px-4 pb-3 sm:px-6">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('Search listings')}
              aria-label={t('Search listings')} className="rounded-full ps-9" dir="auto" />
          </div>
        </div>
        {categories.length > 0 && (
          <div role="group" aria-label={t('Categories')} className="flex gap-2 overflow-x-auto px-4 pb-3 [scrollbar-width:none] sm:px-6">
            {[undefined, ...categories].map((name) => (
              <button key={name ?? ''} type="button" aria-pressed={tag === name} onClick={() => choose(name)}
                className={cn('h-8 shrink-0 rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors pointer-coarse:h-10',
                  tag === name ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
                {name === undefined ? t('All') : `#${name}`}
              </button>
            ))}
          </div>
        )}
      </SocialHeader>
      {body}
      {selling && <ListingDialog onOpenChange={setSelling} />}
    </>
  );
}

/* ---------- one listing ---------- */

export function ListingPage({ pubkey, identifier, relays }: { pubkey: string; identifier: string; relays?: string[] }) {
  const query = useListing(pubkey, identifier, relays);
  const back = useBack('/social/market');
  const listing = query.data ?? undefined;
  useSeoMeta({ title: listing ? tf('{title} · Market', { title: listing.title }) : t('Market · nostr.buzz') });

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2 sm:px-4">
          <Button variant="ghost" size="icon" className="rounded-full" onClick={back} aria-label={t('Back')}>
            <ArrowLeft className="rtl:rotate-180" />
          </Button>
          <h1 dir="auto" className="min-w-0 truncate font-display text-lg font-bold">{listing?.title || t('Market')}</h1>
        </div>
      </SocialHeader>
      {query.isPending ? (
        <div role="group" aria-busy="true" aria-label={t('Loading')} className="motion-reduce:[&_*]:animate-none">
          <Skeleton className="aspect-[4/3] rounded-none" />
          <div className="space-y-3 p-4 sm:px-6"><Skeleton className="h-7 w-1/3" /><Skeleton className="h-8 w-2/3" /><Skeleton className="h-4 w-1/2" /></div>
        </div>
      ) : !listing ? (
        <FeedEmpty>{query.isError ? t("Couldn't load listings.") : t('Listing not found.')}</FeedEmpty>
      ) : (
        <ListingView listing={listing} hints={relays} />
      )}
    </>
  );
}

function Gallery({ images, title }: { images: string[]; title: string }) {
  const strip = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  if (!images.length) return <div className="aspect-[4/3]"><ProductGlyph /></div>;

  const go = (next: number) => {
    const box = strip.current;
    if (!box) return;
    const target = Math.max(0, Math.min(images.length - 1, next));
    const rtl = getComputedStyle(box).direction === 'rtl';
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({ left: (rtl ? -1 : 1) * target * box.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  };

  return (
    <div className="relative bg-muted">
      <div ref={strip} role="region" aria-label={t('Photos')} tabIndex={images.length > 1 ? 0 : undefined}
        onScroll={(event) => setIndex(Math.round(Math.abs(event.currentTarget.scrollLeft) / event.currentTarget.clientWidth))}
        onKeyDown={(event) => {
          const forward = getComputedStyle(event.currentTarget).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
          const backward = forward === 'ArrowRight' ? 'ArrowLeft' : 'ArrowRight';
          if (event.key === forward) { event.preventDefault(); go(index + 1); }
          if (event.key === backward) { event.preventDefault(); go(index - 1); }
        }}
        className="flex aspect-[4/3] snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        {images.map((url, position) => (
          <div key={url} className="size-full shrink-0 snap-center" aria-hidden={position !== index}>
            <BlobImage src={url} alt={title} className="size-full" imgClassName="size-full object-contain" />
          </div>
        ))}
      </div>
      {images.length > 1 && (
        <>
          <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label={t('Previous photo')}
            className="absolute start-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-0">
            <ChevronLeft aria-hidden="true" className="size-5 rtl:rotate-180" />
          </button>
          <button type="button" onClick={() => go(index + 1)} disabled={index === images.length - 1} aria-label={t('Next photo')}
            className="absolute end-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-0">
            <ChevronRight aria-hidden="true" className="size-5 rtl:rotate-180" />
          </button>
          <span aria-live="polite" className="absolute end-3 bottom-3 rounded-full bg-black/60 px-2.5 py-0.5 text-xs font-semibold text-white tabular-nums">
            {number(index + 1)} / {number(images.length)}
          </span>
        </>
      )}
    </div>
  );
}

function draftOf(listing: Listing, change: Partial<ListingDraft> = {}): ListingDraft {
  return {
    identifier: listing.identifier,
    title: listing.title,
    description: listing.description,
    images: listing.images,
    price: listing.price,
    location: listing.location,
    hashtags: listing.hashtags,
    sold: listing.sold,
    publishedAt: listing.publishedAt,
    ...change,
  };
}

function ListingView({ listing, hints }: { listing: Listing; hints?: string[] }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const navigate = useNavigate();
  const bitcoin = useBitcoinPrice();
  const save = useSaveListing();
  const remove = useDeleteListing();
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  const owner = user?.pubkey === listing.author;
  const usd = bitcoin.data?.USD;
  const sats = priceSats(listing.price, usd);
  const inBitcoin = listing.price?.currency === 'SAT' || listing.price?.currency === 'BTC';
  const converted = inBitcoin && sats && usd
    ? `≈ ${new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD' }).format((sats / 100_000_000) * usd)}`
    : listing.price?.currency === 'USD' && sats ? `≈ ${tf('{n} sats', { n: number(sats) })}` : undefined;
  const link = `${window.location.origin}${listingRoute(listing)}`;

  const message = () => {
    if (!user) return;
    setSocialReplyDraft(user.pubkey, listing.author, 'nostr:' + listingRoute(listing, hints).slice(1));
    navigate(conversationRoute(listing.author));
  };

  const toggleSold = () => save.mutate({ draft: draftOf(listing, { sold: !listing.sold }), base: listing.event }, {
    onSuccess: (saved) => toast({ title: saved.sold ? t('Marked as sold') : t('Listed again') }),
    onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
  });

  const copy = () => {
    void navigator.clipboard.writeText(link).then(() => toast({ title: t('Link copied') }), () => undefined);
  };

  return (
    <article className="pb-12">
      <Gallery images={listing.images} title={listing.title} />
      <div className="px-4 pt-5 sm:px-6">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-3xl font-bold tracking-tight">{formatPrice(listing.price)}</p>
          {converted && <p className="text-sm text-muted-foreground">{converted}</p>}
          {listing.sold && (
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-sm font-semibold text-muted-foreground">{t('Sold')}</span>
          )}
        </div>
        <h2 dir="auto" className="mt-2 font-display text-2xl leading-tight font-bold break-words sm:text-3xl">{listing.title}</h2>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          {listing.location && (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <MapPin aria-hidden="true" className="size-4 shrink-0" />
              <span dir="auto" className="truncate">{listing.location}</span>
              <a href={listing.place ? osmLink(listing.place) : `https://www.openstreetmap.org/search?query=${encodeURIComponent(listing.location)}`}
                target="_blank" rel="noopener noreferrer" className="font-medium text-amber-700 hover:underline dark:text-amber-400">{t('Map')}</a>
            </span>
          )}
          <span>{tf('Listed {date}', { date: new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(listing.publishedAt * 1000) })}</span>
        </p>

        <Link to={profilePath(listing.author)}
          className="mt-5 flex items-center gap-3 rounded-2xl border p-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring">
          <UserAvatar pubkey={listing.author} className="size-11 shrink-0" />
          <span className="min-w-0">
            <span className="block text-xs font-medium text-muted-foreground">{t('Seller')}</span>
            <AuthorName pubkey={listing.author} className="block truncate font-semibold" />
          </span>
        </Link>

        <section aria-label={t('Actions')} className="mt-4 flex flex-wrap gap-2">
          {!user ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4">
              <p className="font-medium">{t('Log in to buy.')}</p>
              <LoginArea className="max-w-60" />
            </div>
          ) : owner ? (
            <>
              <Button variant="outline" className="rounded-full" onClick={() => setEditing(true)}><Pencil aria-hidden="true" /> {t('Edit')}</Button>
              <Button variant="outline" className="rounded-full" disabled={save.isPending} onClick={toggleSold}>
                {save.isPending ? <Loader2 className="motion-safe:animate-spin" /> : listing.sold ? <Undo2 aria-hidden="true" /> : <Tag aria-hidden="true" />}
                {listing.sold ? t('Mark as available') : t('Mark as sold')}
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" className="rounded-full text-destructive hover:text-destructive"><Trash2 aria-hidden="true" /> {t('Delete')}</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t('Delete this listing?')}</AlertDialogTitle>
                    <AlertDialogDescription>{t("This can't be undone.")}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
                    <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => remove.mutate(listing, {
                      onSuccess: () => {
                        toast({ title: t('Deleted') });
                        navigate('/social/market', { replace: true });
                      },
                      onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
                    })}>{t('Delete')}</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : (
            <>
              <Button className="rounded-full" onClick={message}><MessageCircle aria-hidden="true" /> {t('Message seller')}</Button>
              {sats && !listing.sold && (
                <Button variant="outline" className="rounded-full" onClick={() => setPaying(true)}>
                  <Zap aria-hidden="true" /> {tf('Pay {n} sats', { n: number(sats) })}
                </Button>
              )}
            </>
          )}
          <Button variant="outline" className="rounded-full" onClick={copy}><Link2 aria-hidden="true" /> {t('Copy link')}</Button>
        </section>

        {listing.description.trim() && (
          <section className="mt-8">
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{t('About')}</h2>
            <div className="[&>div]:text-base">
              <ArticleMarkdown content={listing.description} emojiTags={listing.event.tags} />
            </div>
          </section>
        )}
        {listing.hashtags.length > 0 && (
          <ul className="mt-6 flex flex-wrap gap-2" aria-label={t('Categories')}>
            {listing.hashtags.map((name) => (
              <li key={name}>
                <Link to={`/social/market?tag=${encodeURIComponent(name)}`} className="rounded-full bg-muted px-3 py-1 text-sm font-medium hover:bg-accent">#{name}</Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {editing && <ListingDialog base={listing} onOpenChange={setEditing} />}
      {paying && sats && <ZapDialog pubkey={listing.author} event={listing.event} initialSats={sats} open onOpenChange={setPaying} />}
    </article>
  );
}

/* ---------- selling ---------- */

const CURRENCIES = ['SAT', 'BTC', 'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY'];
const FREQUENCIES: { value: string; label: () => string }[] = [
  { value: 'once', label: () => t('One time') },
  { value: 'hour', label: () => t('Per hour') },
  { value: 'day', label: () => t('Per day') },
  { value: 'week', label: () => t('Per week') },
  { value: 'month', label: () => t('Per month') },
  { value: 'year', label: () => t('Per year') },
];

interface ListingForm {
  title: string;
  amount: string;
  currency: string;
  frequency: string;
  description: string;
  location: string;
  tags: string;
  images: string[];
}

function initialForm(base?: Listing): ListingForm {
  return {
    title: base?.title ?? '',
    amount: base?.price ? String(base.price.amount) : '',
    currency: base?.price?.currency ?? 'SAT',
    frequency: base?.price?.frequency ?? 'once',
    description: base?.description ?? '',
    location: base?.location ?? '',
    tags: base?.hashtags.join(', ') ?? '',
    images: base?.images.slice(0, MAX_LISTING_PHOTOS) ?? [],
  };
}

/** The price the form describes; undefined for none, or an error. */
function readPrice(form: ListingForm): { price?: Price; error?: string } {
  const text = form.amount.trim().replace(/[,\s]/g, '');
  if (!text) return {};
  const amount = Number(text);
  const currency = normalizeCurrency(form.currency) ?? 'SAT';
  if (!/^\d+(?:\.\d+)?$/.test(text) || !Number.isFinite(amount) || amount > 1e15 || (currency === 'SAT' && !Number.isInteger(amount))) {
    return { error: t('Enter a valid price.') };
  }
  return { price: { amount, currency, frequency: form.frequency === 'once' ? undefined : form.frequency } };
}

function ListingDialog({ base, onOpenChange }: { base?: Listing; onOpenChange: (open: boolean) => void }) {
  const save = useSaveListing();
  const upload = useUploadFile();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [form, setForm] = useState(() => initialForm(base));
  const [uploading, setUploading] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  const ids = { title: useId(), amount: useId(), currency: useId(), frequency: useId(), description: useId(), location: useId(), tags: useId(), error: useId() };
  const { price, error } = readPrice(form);
  const ready = !!form.title.trim() && !error && !uploading;
  const set = (change: Partial<ListingForm>) => setForm((current) => ({ ...current, ...change }));
  const currencies = CURRENCIES.includes(form.currency) ? CURRENCIES : [form.currency, ...CURRENCIES];
  const room = MAX_LISTING_PHOTOS - form.images.length - uploading;

  const addPhotos = async (files: File[]) => {
    const picked = files.filter((file) => file.type.startsWith('image/')).slice(0, Math.max(0, room));
    if (!picked.length) {
      if (files.length) toast({ title: t('Choose a photo or a supported video file') });
      return;
    }
    setUploading((count) => count + picked.length);
    for (const file of picked) {
      try {
        if (file.size > MAX_MEDIA_BYTES.image) throw new Error(t('Choose photos up to 30 MB and videos up to 250 MB.'));
        const tags = await upload.mutateAsync(await prepareUpload(file));
        const url = sanitizeUrl(tags.find(([name]) => name === 'url')?.[1]);
        if (!url) throw new Error(t('The upload server returned an invalid media link.'));
        setForm((current) => ({ ...current, images: [...current.images, url].slice(0, MAX_LISTING_PHOTOS) }));
      } catch (problem) {
        toast({ title: t('Upload failed'), description: problem instanceof Error ? problem.message : undefined, variant: 'destructive' });
      } finally {
        setUploading((count) => count - 1);
      }
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || save.isPending) return;
    const hashtags = [...new Set(form.tags.split(/[\s,#]+/).map((name) => name.trim().toLowerCase())
      .filter((name) => /^[\p{L}\p{N}_-]{1,40}$/u.test(name)))].slice(0, 8);
    const draft: ListingDraft = {
      identifier: base?.identifier ?? `buzz-${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`,
      title: form.title.trim(),
      description: form.description.trim(),
      images: form.images,
      price,
      location: form.location.trim() || undefined,
      hashtags,
      sold: base?.sold ?? false,
      publishedAt: base?.publishedAt ?? now(),
    };
    save.mutate({ draft, base: base?.event }, {
      onSuccess: (saved) => {
        onOpenChange(false);
        if (base) toast({ title: t('Saved') });
        else navigate(listingRoute(saved));
      },
      onError: (problem) => toast({ title: t('Could not save'), description: problem.message, variant: 'destructive' }),
    });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!save.isPending) onOpenChange(open); }}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{base ? t('Edit listing') : t('New listing')}</DialogTitle>
            <DialogDescription>{t('Anyone on Nostr can see it.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = '';
              void addPhotos(files);
            }} />
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t('Photos')} <span className="font-normal text-muted-foreground tabular-nums">{number(form.images.length)}/{number(MAX_LISTING_PHOTOS)}</span></legend>
              <ul className="grid grid-cols-4 gap-2">
                {form.images.map((url, position) => (
                  <li key={url} className="relative aspect-square overflow-hidden rounded-lg">
                    <BlobImage src={url} className="size-full bg-muted" fallback={<span className="grid size-full place-items-center bg-muted text-muted-foreground"><ImageOff aria-hidden="true" className="size-5" /></span>} />
                    {position === 0 && <span className="absolute start-1 bottom-1 rounded bg-black/60 px-1.5 text-[11px] font-semibold text-white">{t('Cover')}</span>}
                    <button type="button" onClick={() => set({ images: form.images.filter((item) => item !== url) })} aria-label={t('Remove photo')}
                      className="absolute end-1 top-1 grid size-7 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white">
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  </li>
                ))}
                {Array.from({ length: uploading }, (_, position) => (
                  <li key={`up-${position}`} className="grid aspect-square place-items-center rounded-lg bg-muted" aria-label={t('Uploading')}>
                    <Loader2 aria-hidden="true" className="size-5 text-muted-foreground motion-safe:animate-spin" />
                  </li>
                ))}
                {room > 0 && (
                  <li>
                    <button type="button" onClick={() => picker.current?.click()}
                      className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed text-xs font-medium text-muted-foreground hover:border-primary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors">
                      <ImagePlus aria-hidden="true" className="size-5" />{t('Add photos')}
                    </button>
                  </li>
                )}
              </ul>
            </fieldset>
            <div className="space-y-2">
              <Label htmlFor={ids.title}>{t('Title')}</Label>
              <Input id={ids.title} value={form.title} onChange={(event) => set({ title: event.target.value })} maxLength={120} required dir="auto" autoFocus />
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('Price')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></legend>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                <Input id={ids.amount} inputMode="decimal" value={form.amount} onChange={(event) => set({ amount: event.target.value })} placeholder="0"
                  aria-label={t('Price')} aria-invalid={!!error} aria-describedby={error ? ids.error : undefined} dir="ltr" />
                <Select value={form.currency} onValueChange={(currency) => set({ currency })}>
                  <SelectTrigger id={ids.currency} aria-label={t('Currency')} className="w-24"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {currencies.map((code) => <SelectItem key={code} value={code}>{code === 'SAT' ? 'sats' : code}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={form.frequency} onValueChange={(frequency) => set({ frequency })}>
                  <SelectTrigger id={ids.frequency} aria-label={t('How often')} className="max-sm:col-span-2 sm:w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {FREQUENCIES.map((item) => <SelectItem key={item.value} value={item.value}>{item.label()}</SelectItem>)}
                    {!FREQUENCIES.some((item) => item.value === form.frequency) && <SelectItem value={form.frequency}>{form.frequency}</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
              {error ? <p id={ids.error} className="text-sm text-destructive">{error}</p>
                : !form.amount.trim() && <p className="text-sm text-muted-foreground">{t('Leave it empty to take offers.')}</p>}
            </fieldset>
            <div className="space-y-2">
              <Label htmlFor={ids.description}>{t('Description')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Textarea id={ids.description} value={form.description} onChange={(event) => set({ description: event.target.value })} maxLength={8000} rows={5} dir="auto" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.location}>{t('Location')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Input id={ids.location} value={form.location} onChange={(event) => set({ location: event.target.value })} maxLength={200} dir="auto" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.tags}>{t('Categories')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Input id={ids.tags} value={form.tags} onChange={(event) => set({ tags: event.target.value })} placeholder="electronics, books" dir="auto" />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {save.isPending ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Store aria-hidden="true" />}
              {base ? t('Save') : t('List it')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
