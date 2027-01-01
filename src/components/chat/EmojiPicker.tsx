import { Clock, Flower2, Hash, Heart, type LucideIcon, Pencil, Pizza, Plus, Search, Smile, Sticker, ThumbsUp, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Tabs } from 'radix-ui';
import { type ReactNode, Suspense, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { EmojiImage } from '@/components/CustomEmoji';
import { GifGrid } from '@/components/chat/GifPicker';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useCustomEmoji, useStickerPacks } from '@/hooks/useCustomEmoji';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import type { CustomEmoji } from '@/lib/customEmoji';
import { canShowEmoji } from '@/lib/emojiSupport';
import { type Gif, gifSearchAvailable } from '@/lib/gifs';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';
const UnicodeEmojiBrowser = lazy(() => import('@/components/chat/UnicodeEmojiBrowser'));
const StickerMaker = lazy(() => import('@/components/chat/StickerMaker'));

type Mode = 'emoji' | 'gif' | 'stickers';

// Every tab uses the same line icons, so the row reads as one set of controls.
const CATEGORIES: { id: string; label: string; icon: LucideIcon; emojis?: string[] }[] = [
  {
    id: 'smileys',
    label: t('Smileys'),
    icon: Smile,
    emojis:
      '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 💀 👻 👽 🤖 💩'.split(' '),
  },
  {
    id: 'gestures',
    label: t('Gestures'),
    icon: ThumbsUp,
    emojis:
      '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 🤝 🙏 👏 🙌 👐 🤲 💪 🫶 ✍️ 💅 🤳 👀 🧠 🫡 🙈 🙉 🙊'.split(' '),
  },
  {
    id: 'hearts',
    label: t('Hearts & sparkle'),
    icon: Heart,
    emojis: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 🔥 ✨ ⭐ 🌟 💫 💯 💥 💢 💤 🎉 🎊'.split(' '),
  },
  {
    id: 'nature',
    label: t('Bees & nature'),
    icon: Flower2,
    emojis:
      '🐝 🍯 🌻 🌼 🌸 🌺 🌹 🌷 🦋 🐞 🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦄 🐢 🐍 🐙 🐬 🐳 🌈 ☀️ 🌙 ⚡ ❄️ 🌊 🌵 🍀'.split(' '),
  },
  {
    id: 'food',
    label: t('Food & drink'),
    icon: Pizza,
    emojis:
      '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🥥 🥑 🍅 🌶️ 🌽 🥕 🍞 🧀 🍳 🍔 🍟 🍕 🌭 🌮 🍣 🍜 🍰 🎂 🍩 🍪 🍫 🍬 🍭 ☕ 🍵 🧋 🍺 🍷 🥂'.split(' '),
  },
  {
    id: 'activity',
    label: t('Activity & objects'),
    icon: Trophy,
    emojis:
      '⚽ 🏀 🏈 ⚾ 🎾 🏐 🎱 🏓 🎮 🎲 🧩 🎯 🎸 🎹 🎤 🎧 🎬 🎨 🏆 🥇 🎁 🎈 🚀 ✈️ 🚗 🏠 ⏰ 💡 📱 💻 📷 💰 💸 🔑 🔒 📚 ✏️ 🗓️'.split(' '),
  },
  {
    id: 'symbols',
    label: t('Symbols'),
    icon: Hash,
    emojis: '✅ ❌ ❓ ❗ ⚠️ 🚫 💬 💭 🔔 🔕 📌 📎 🔗 ➕ ➖ ✔️ ☑️ 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🆗 🆕 🆒 ♻️ 🏁'.split(' '),
  },
  // Every Unicode emoji. Custom emoji have their own shelf: Stickers.
  { id: 'all', label: t('All emoji'), icon: Search },
];

const MAX_RECENT = 24;
// Match the app's rail and hit area even when OverlayScrollbars hides a thumb.
// Otherwise the gutter changes square cell sizes, which can toggle overflow again.
const railSpace = 'calc(var(--scrollbar-rail) + 4px)';
const pickerGutter = 8;
const defaultPadding = { top: pickerGutter, right: pickerGutter, bottom: pickerGutter, left: pickerGutter };

interface EmojiPickerProps {
  onSelect: (emoji: string, custom?: CustomEmoji) => void;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * On phones, open as a sheet from the bottom that closes after a pick (reactions). Typing
   * keeps the popover, which leaves the keyboard up.
   */
  sheetOnMobile?: boolean;
  /** Where a GIF can be sent or added: the picker then offers GIFs next to the emoji. */
  onGif?: (gif: Gif) => void;
  /** Where a sticker goes out at once, as a message of its own. Elsewhere a sticker is picked like an emoji. */
  onSticker?: (emoji: CustomEmoji) => void;
}

export function EmojiPicker({ onSelect, children, align = 'start', open: openProp, onOpenChange: onOpenChangeProp, sheetOnMobile = false, onGif, onSticker }: EmojiPickerProps) {
  // The picker closes itself after a GIF or a sticker, so it holds its own state unless the caller does.
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const onOpenChange = onOpenChangeProp ?? setOwnOpen;
  const [mode, setMode] = useState<Mode>('emoji');
  const [making, setMaking] = useState(false);
  const showGifs = !!onGif && gifSearchAvailable;
  const shown: Mode = mode === 'gif' && !showGifs ? 'emoji' : mode;
  const mobile = useIsMobile();
  const asSheet = sheetOnMobile && mobile && openProp === undefined;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [recent, setRecent] = useLocalStorage<string[]>('nostr-buzz:recent-emoji', []);
  const [active, setActive] = useState(recent.length > 0 ? 'recent' : 'smileys');
  const categories = recent.length > 0 ? [{ id: 'recent', label: t('Recently used'), icon: Clock, emojis: recent }, ...CATEGORIES] : CATEGORIES;
  const current = categories.find((category) => category.id === active) ?? categories[0];
  const touchEditor = useRef<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const selectedTab = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const [search, setSearch] = useState('');
  const term = search.trim().replace(/^:|:$/g, '').toLowerCase();
  const [collisionPadding, setCollisionPadding] = useState(defaultPadding);
  useLayoutEffect(() => {
    if (!panel) return;
    // Radix measures the visual viewport, but its collision padding takes pixels.
    const measure = () => {
      const style = getComputedStyle(panel);
      const padding = (side: keyof typeof defaultPadding) =>
        pickerGutter + (Number.parseFloat(style.getPropertyValue(`--safe-${side}`)) || 0);
      const next = { top: padding('top'), right: padding('right'), bottom: padding('bottom'), left: padding('left') };
      setCollisionPadding(previous => previous.top === next.top && previous.right === next.right &&
        previous.bottom === next.bottom && previous.left === next.left ? previous : next);
    };
    measure();
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [panel]);
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = 0;
  }, [current.id]);

  /** A sheet has done its job once something is picked. */
  const choose = (emoji: string, custom?: CustomEmoji) => {
    onSelect(emoji, custom);
    if (asSheet) setSheetOpen(false);
  };
  const pick = (emoji: string) => {
    setRecent((previous) => [emoji, ...previous.filter((item) => item !== emoji)].slice(0, MAX_RECENT));
    choose(emoji);
  };
  const close = () => {
    if (asSheet) setSheetOpen(false);
    else onOpenChange(false);
  };
  const pickSticker = (emoji: CustomEmoji) => {
    if (!onSticker) return choose(`:${emoji.shortcode}:`, emoji);
    onSticker(emoji);
    close();
  };
  const MODES: { id: Mode; label: string; icon: ReactNode }[] = [
    { id: 'emoji', label: t('Emoji'), icon: <Smile aria-hidden="true" className="size-5" /> },
    ...(showGifs ? [{ id: 'gif' as const, label: t('GIFs'), icon: <span aria-hidden="true" className="text-xs font-extrabold tracking-wide">GIF</span> }] : []),
    { id: 'stickers', label: t('Stickers'), icon: <Sticker aria-hidden="true" className="size-5" /> },
  ];

  const emojiBody = (
        <Tabs.Root value={current.id} onValueChange={setActive} className="flex min-h-0 flex-1 flex-col">
          {term ? (
            <div className="flex min-h-0 flex-1 flex-col pt-1">
              <Suspense fallback={<p role="status" className="p-3 text-sm text-muted-foreground">{t('Searching…')}</p>}>
                <UnicodeEmojiBrowser key={term} onSelect={pick} search={search} before={<CustomMatches term={term} onSelect={choose} />} />
              </Suspense>
            </div>
          ) : <>
          <p className="shrink-0 px-3 pt-2 text-xs font-medium text-muted-foreground">{current.label}</p>
          {current.id === 'all' ? (
            <Tabs.Content value={current.id} className="flex min-h-0 flex-1 flex-col">
              <Suspense fallback={<p role="status" className="p-3 text-sm text-muted-foreground">{t('Loading emoji…')}</p>}>
                <UnicodeEmojiBrowser onSelect={pick} search="" />
              </Suspense>
            </Tabs.Content>
          ) : <ScrollArea asChild className="flex-1" style={{ paddingInlineEnd: railSpace }}>
            <Tabs.Content ref={grid} value={current.id}
              className="grid grid-cols-8 content-start gap-0.5 overscroll-y-contain p-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              {current.emojis?.filter(canShowEmoji).map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => pick(emoji)}
                  aria-label={emoji}
                  className="flex aspect-square min-w-0 items-center justify-center rounded-lg text-[1.75rem] leading-none transition-transform hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-90 motion-reduce:transition-none"
                >
                  {emoji}
                </button>
              ))}
            </Tabs.Content>
          </ScrollArea>}
          </>}
          {/* The categories sit at the bottom, under the thumb. All share the width, so none hides behind a sideways scroll. */}
          {!term && (
            <Tabs.List aria-label={t('Emoji categories')} className="flex shrink-0 border-t p-1">
              {categories.map((category) => (
                <Tabs.Trigger
                  key={category.id}
                  value={category.id}
                  ref={category.id === current.id ? selectedTab : undefined}
                  aria-label={category.label}
                  title={category.label}
                  onClick={() => setActive(category.id)}
                  className={cn(
                    'flex h-10 min-w-0 flex-1 items-center justify-center rounded-lg transition-colors pointer-coarse:h-11 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    category.id === current.id ? 'bg-accent text-accent-foreground' : 'text-muted-foreground',
                  )}
                >
                  <category.icon aria-hidden="true" className={cn('size-5', category.id === current.id && 'stroke-[2.25]')} />
                </Tabs.Trigger>
              ))}
            </Tabs.List>
          )}
        </Tabs.Root>
  );

  const searchLabel = shown === 'gif' ? t('Search GIFs') : shown === 'stickers' ? t('Search stickers') : t('Search emoji');
  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* One search for whatever is shown: emoji by name, GIFs, or stickers by name. */}
      <div className="flex shrink-0 items-center gap-1 px-2 pt-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" autoComplete="off" enterKeyHint="search" maxLength={100} className="h-10 rounded-full ps-9"
            aria-label={searchLabel} placeholder={searchLabel} value={search} onChange={event => setSearch(event.target.value)} />
        </div>
        {shown === 'stickers' && (
          <Button asChild variant="ghost" size="icon" className="size-10 shrink-0 rounded-full text-muted-foreground">
            <Link to="/social/emojis" aria-label={t('Manage sticker packs')} title={t('Manage sticker packs')} onClick={close}><Pencil className="size-4.5" /></Link>
          </Button>
        )}
      </div>
      <div role="tablist" aria-label={t('Emoji, GIFs and stickers')} className="mx-auto mt-2 flex shrink-0 gap-1 rounded-full bg-muted p-1">
        {MODES.map((item, index) => (
          <button key={item.id} type="button" role="tab" aria-selected={shown === item.id} aria-label={item.label} title={item.label}
            tabIndex={shown === item.id ? 0 : -1}
            onClick={() => { setMode(item.id); setSearch(''); }}
            onKeyDown={event => {
              const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
              if (!step) return;
              event.preventDefault();
              const at = (index + (document.documentElement.dir === 'rtl' ? -step : step) + MODES.length) % MODES.length;
              setMode(MODES[at].id); setSearch('');
              event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[at]?.focus();
            }}
            className={cn(
              'flex h-9 w-14 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none',
              shown === item.id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}>
            {item.icon}
          </button>
        ))}
      </div>
      {shown === 'gif' && onGif ? (
        <ScrollArea className="mt-1 flex-1" style={{ paddingInlineEnd: railSpace }}>
          <div className="min-h-full p-2">
            <GifGrid search={search} columns={2} onPick={gif => { onGif(gif); close(); }} />
          </div>
        </ScrollArea>
      ) : shown === 'stickers' ? (
        <StickerShelf term={term} onPick={pickSticker} onCreate={() => { close(); setMaking(true); }} />
      ) : emojiBody}
    </div>
  );

  const maker = making && <Suspense fallback={null}><StickerMaker onClose={() => setMaking(false)} /></Suspense>;

  if (asSheet) {
    return (<>
      <Drawer open={sheetOpen} onOpenChange={(next) => { setSheetOpen(next); if (!next) setSearch(''); }}>
        <DrawerTrigger asChild>{children}</DrawerTrigger>
        <DrawerContent aria-describedby={undefined}
          className="h-[min(34rem,78dvh)] rounded-t-3xl pb-(--safe-bottom) data-[vaul-drawer-direction=bottom]:max-h-[85dvh]">
          <DrawerTitle className="sr-only">{t('Emoji picker')}</DrawerTitle>
          <div className="mt-2 flex min-h-0 flex-1 flex-col">{body}</div>
        </DrawerContent>
      </Drawer>
      {maker}
    </>);
  }

  return (<>
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild ref={trigger}
        onPointerDown={event => {
          const active = document.activeElement;
          touchEditor.current = event.pointerType === 'touch' && active instanceof HTMLElement &&
            (active instanceof HTMLTextAreaElement || active.isContentEditable) ? active : null;
        }}
        onMouseDown={event => { if (touchEditor.current) event.preventDefault(); }}
        onKeyDown={() => { touchEditor.current = null; }}>
        {children}
      </PopoverTrigger>
      <PopoverContent ref={setPanel} align={align} side="top" collisionPadding={collisionPadding} aria-label={t('Emoji picker')}
        className="flex h-[27rem] max-h-(--radix-popover-content-available-height) w-[min(23rem,calc(100vw-1rem))] max-w-(--radix-popover-content-available-width) flex-col overflow-hidden p-0 pointer-coarse:data-[state=open]:animate-none pointer-coarse:data-[state=closed]:animate-none motion-reduce:animate-none"
        onOpenAutoFocus={event => {
          event.preventDefault();
          if (!touchEditor.current) selectedTab.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => {
          setSearch('');
          // Radix restores focus asynchronously. A rapid reopen already owns focus.
          if (trigger.current?.getAttribute('aria-expanded') === 'true') {
            event.preventDefault();
            return;
          }
          const editor = touchEditor.current;
          if (editor?.isConnected && (document.activeElement === editor || document.activeElement === document.body)) {
            event.preventDefault();
            if (document.activeElement !== editor) editor.focus({ preventScroll: true });
          }
        }}
        onMouseDown={event => {
          // Cancel the focus transfer, leaving the native tap and pan gestures intact.
          if (touchEditor.current && (document.activeElement === touchEditor.current || document.activeElement instanceof HTMLInputElement) &&
              !(event.target instanceof Element && event.target.closest('input, textarea'))) event.preventDefault();
        }}>
        {body}
      </PopoverContent>
    </Popover>
    {maker}
  </>);
}

/** Custom emoji whose shortcode matches the search, shown above the Unicode results. */
function CustomMatches({ term, onSelect }: { term: string } & Pick<EmojiPickerProps, 'onSelect'>) {
  const emojis = useCustomEmoji();
  const matches = useMemo(() => emojis.filter(emoji => emoji.shortcode.toLowerCase().includes(term)).slice(0, 18), [emojis, term]);
  if (!matches.length) return null;
  return (
    <div className="grid grid-cols-6 gap-0.5 px-2 pt-2">
      {matches.map(emoji => {
        const token = `:${emoji.shortcode}:`;
        return (
          <button key={`${emoji.shortcode}:${emoji.url}`} type="button" title={token} aria-label={token}
            className="flex aspect-square min-w-0 items-center justify-center overflow-hidden rounded-lg text-2xl leading-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onSelect(token, emoji)}>
            <EmojiImage emoji={emoji} quiet />
          </button>
        );
      })}
    </div>
  );
}

const STICKER_PAGE = 48;

/** Custom emoji as stickers, pack by pack, with a rail of packs underneath. */
function StickerShelf({ term, onPick, onCreate }: { term: string; onPick: (emoji: CustomEmoji) => void; onCreate: () => void }) {
  const { user } = useCurrentUser();
  const packs = useStickerPacks();
  const [limit, setLimit] = useState(STICKER_PAGE);
  const list = useRef<HTMLDivElement>(null);
  const visible = useMemo(() => term
    ? packs.map(pack => ({ ...pack, emojis: pack.emojis.filter(emoji => emoji.shortcode.toLowerCase().includes(term)) })).filter(pack => pack.emojis.length)
    : packs, [packs, term]);
  const total = visible.reduce((sum, pack) => sum + pack.emojis.length, 0);
  // Only the first `limit` stickers are drawn, counted across the packs.
  const drawn = useMemo(() => visible.reduce<{ packs: typeof visible; left: number }>((state, pack) => state.left <= 0 ? state : {
    packs: [...state.packs, { ...pack, emojis: pack.emojis.slice(0, state.left) }],
    left: state.left - pack.emojis.length,
  }, { packs: [], left: limit }).packs, [visible, limit]);
  const create = user && !term && (
    <button type="button" onClick={onCreate}
      className="flex aspect-square min-w-0 flex-col items-center justify-center gap-1 rounded-xl bg-muted p-1 text-center text-xs leading-tight font-semibold transition-transform hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-95 motion-reduce:transition-none">
      <span className="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground"><Plus aria-hidden="true" className="size-4.5" /></span>
      {t('Create sticker')}
    </button>
  );
  return <>
    <ScrollArea className="mt-1 flex-1" style={{ paddingInlineEnd: railSpace }}>
      <div ref={list} className="p-2 pt-0">
        {!visible.length && <>
          {create && <div className="grid grid-cols-4 gap-1 pt-2">{create}</div>}
          <p role="status" className="px-1 py-3 text-sm text-muted-foreground">{term ? t('No stickers found.') : t('No stickers yet.')}</p>
        </>}
        {drawn.map((pack, index) => {
          const emojis = pack.emojis;
          return (
            <section key={pack.key} data-pack={pack.key} aria-label={pack.title || t('Saved stickers')} className="scroll-mt-1">
              <h3 dir="auto" className="overflow-hidden px-1 pt-2 pb-1 text-xs font-medium text-ellipsis whitespace-nowrap text-muted-foreground">{pack.title || t('Saved stickers')}</h3>
              <div className="grid grid-cols-4 gap-1">
                {index === 0 && create}
                {emojis.map(emoji => {
                  const token = `:${emoji.shortcode}:`;
                  return (
                    <button key={`${emoji.shortcode}:${emoji.url}`} type="button" title={token} aria-label={token} onClick={() => onPick(emoji)}
                      className="sticker-tile flex aspect-square min-w-0 items-center justify-center overflow-hidden rounded-xl leading-none transition-transform hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-90 motion-reduce:transition-none">
                      <EmojiImage emoji={emoji} quiet />
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
        {total > limit && <Button type="button" variant="ghost" size="sm" className="my-2 w-full"
          onClick={() => setLimit(limit + STICKER_PAGE)}>{t('Show more')}</Button>}
      </div>
    </ScrollArea>
    {visible.length > 1 && (
      <ScrollArea axis="x" className="shrink-0 border-t">
        <div role="toolbar" aria-label={t('Sticker packs')} className="flex w-max gap-0.5 p-1">
          {visible.map(pack => (
            <button key={pack.key} type="button" aria-label={pack.title || t('Saved stickers')} title={pack.title || t('Saved stickers')}
              onClick={() => {
                // A pack further down may not be drawn yet.
                setLimit(Math.max(limit, total));
                requestAnimationFrame(() => [...list.current?.querySelectorAll<HTMLElement>('[data-pack]') ?? []]
                  .find(section => section.dataset.pack === pack.key)?.scrollIntoView({ block: 'start' }));
              }}
              className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg text-xl leading-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-11">
              <EmojiImage emoji={pack.emojis[0]} quiet />
            </button>
          ))}
        </div>
      </ScrollArea>
    )}
  </>;
}
