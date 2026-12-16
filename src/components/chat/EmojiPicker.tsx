import { Clock, Flower2, Hash, Heart, type LucideIcon, Pizza, Search, Smile, Sticker, ThumbsUp, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Tabs } from 'radix-ui';
import { lazy, type ReactNode, Suspense, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { EmojiImage } from '@/components/CustomEmoji';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useCustomEmoji } from '@/hooks/useCustomEmoji';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import type { CustomEmoji } from '@/lib/customEmoji';
import { canShowEmoji } from '@/lib/emojiSupport';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
const UnicodeEmojiBrowser = lazy(() => import('@/components/chat/UnicodeEmojiBrowser'));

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
  // The two tabs that search: every Unicode emoji, and the person's own emoji packs.
  { id: 'all', label: t('All emoji'), icon: Search },
  { id: 'custom', label: t('Custom emoji'), icon: Sticker },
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
}

export function EmojiPicker({ onSelect, children, align = 'start', open, onOpenChange, sheetOnMobile = false }: EmojiPickerProps) {
  const mobile = useIsMobile();
  const asSheet = sheetOnMobile && mobile && open === undefined;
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

  const body = (
        <Tabs.Root value={current.id} onValueChange={setActive} className="flex min-h-0 flex-1 flex-col">
          {/* All tabs share the width, so none is hidden behind a sideways scroll. */}
            <Tabs.List aria-label={t('Emoji categories')} className="flex shrink-0 border-b p-1">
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
          {/* One search for everything: Unicode emoji by name and custom emoji by shortcode. */}
          <div className="relative mx-2 mt-2 shrink-0">
            <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input type="search" aria-label={t('Search emoji')} placeholder={t('Search emoji')} autoComplete="off" enterKeyHint="search"
              className="h-9 rounded-full ps-9" value={search} onChange={event => setSearch(event.target.value)} />
          </div>
          {term ? (
            <div className="flex min-h-0 flex-1 flex-col pt-1">
              <Suspense fallback={<p role="status" className="p-3 text-sm text-muted-foreground">{t('Searching…')}</p>}>
                <UnicodeEmojiBrowser key={term} onSelect={pick} search={search} before={<CustomMatches term={term} onSelect={choose} />} />
              </Suspense>
            </div>
          ) : <>
          <p className="shrink-0 px-3 pt-2 text-xs font-medium text-muted-foreground">{current.label}</p>
          {current.id === 'all' || current.id === 'custom' ? (
            <Tabs.Content value={current.id} className="flex min-h-0 flex-1 flex-col">
              {current.id === 'custom' ? <CustomEmojiGrid onSelect={choose} /> : <Suspense fallback={<p role="status" className="p-3 text-sm text-muted-foreground">{t('Loading emoji…')}</p>}>
                <UnicodeEmojiBrowser onSelect={pick} search="" />
              </Suspense>}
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
                  className="flex aspect-square min-w-0 items-center justify-center rounded-lg text-[1.75rem] leading-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {emoji}
                </button>
              ))}
            </Tabs.Content>
          </ScrollArea>}
          </>}
        </Tabs.Root>
  );

  if (asSheet) {
    return (
      <Drawer open={sheetOpen} onOpenChange={(next) => { setSheetOpen(next); if (!next) setSearch(''); }}>
        <DrawerTrigger asChild>{children}</DrawerTrigger>
        <DrawerContent aria-describedby={undefined}
          className="h-[min(30rem,72dvh)] rounded-t-3xl pb-(--safe-bottom) data-[vaul-drawer-direction=bottom]:max-h-[85dvh]">
          <DrawerTitle className="sr-only">{t('Emoji picker')}</DrawerTitle>
          <div className="mt-2 flex min-h-0 flex-1 flex-col">{body}</div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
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
        className="flex h-80 max-h-(--radix-popover-content-available-height) w-[min(22rem,calc(100vw-1rem))] max-w-(--radix-popover-content-available-width) flex-col overflow-hidden p-0 pointer-coarse:data-[state=open]:animate-none pointer-coarse:data-[state=closed]:animate-none motion-reduce:animate-none"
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
  );
}

const CUSTOM_PAGE_SIZE = 48;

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

function CustomEmojiGrid({ onSelect }: Pick<EmojiPickerProps, 'onSelect'>) {
  const emojis = useCustomEmoji();
  const [limit, setLimit] = useState(CUSTOM_PAGE_SIZE);
  return <>
    <Button asChild variant="ghost" size="sm" className="mx-2 shrink-0 self-start">
      <Link to="/social/emojis"><Sticker aria-hidden="true" />{t('Manage emoji packs')}</Link>
    </Button>
    <ScrollArea className="flex-1" style={{ paddingInlineEnd: railSpace }}>
      <div className="grid grid-cols-6 gap-0.5 p-2">
        {emojis.slice(0, limit).map(emoji => {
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
      {!emojis.length && <p role="status" className="px-3 pb-3 text-sm text-muted-foreground">{t('No custom emoji available.')}</p>}
      {emojis.length > limit && <Button type="button" variant="ghost" size="sm" className="mb-2 w-full"
        onClick={() => setLimit(limit + CUSTOM_PAGE_SIZE)}>{t('Show more emoji')}</Button>}
    </ScrollArea>
  </>;
}
