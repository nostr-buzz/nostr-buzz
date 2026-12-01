import { Tabs } from 'radix-ui';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { cn } from '@/lib/utils';

const CATEGORIES: { id: string; label: string; icon: string; emojis: string[] }[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: '😀',
    emojis:
      '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 💀 👻 👽 🤖 💩'.split(' '),
  },
  {
    id: 'gestures',
    label: 'Gestures',
    icon: '👍',
    emojis:
      '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 🤝 🙏 👏 🙌 👐 🤲 💪 🫶 ✍️ 💅 🤳 👀 🧠 🫡 🙈 🙉 🙊'.split(' '),
  },
  {
    id: 'hearts',
    label: 'Hearts & sparkle',
    icon: '❤️',
    emojis: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 🔥 ✨ ⭐ 🌟 💫 💯 💥 💢 💤 🎉 🎊'.split(' '),
  },
  {
    id: 'nature',
    label: 'Bees & nature',
    icon: '🐝',
    emojis:
      '🐝 🍯 🌻 🌼 🌸 🌺 🌹 🌷 🦋 🐞 🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦄 🐢 🐍 🐙 🐬 🐳 🌈 ☀️ 🌙 ⚡ ❄️ 🌊 🌵 🍀'.split(' '),
  },
  {
    id: 'food',
    label: 'Food & drink',
    icon: '🍕',
    emojis:
      '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🥥 🥑 🍅 🌶️ 🌽 🥕 🍞 🧀 🍳 🍔 🍟 🍕 🌭 🌮 🍣 🍜 🍰 🎂 🍩 🍪 🍫 🍬 🍭 ☕ 🍵 🧋 🍺 🍷 🥂'.split(' '),
  },
  {
    id: 'activity',
    label: 'Activity & objects',
    icon: '⚽',
    emojis:
      '⚽ 🏀 🏈 ⚾ 🎾 🏐 🎱 🏓 🎮 🎲 🧩 🎯 🎸 🎹 🎤 🎧 🎬 🎨 🏆 🥇 🎁 🎈 🚀 ✈️ 🚗 🏠 ⏰ 💡 📱 💻 📷 💰 💸 🔑 🔒 📚 ✏️ 🗓️'.split(' '),
  },
  {
    id: 'symbols',
    label: 'Symbols',
    icon: '✅',
    emojis: '✅ ❌ ❓ ❗ ⚠️ 🚫 💬 💭 🔔 🔕 📌 📎 🔗 ➕ ➖ ✔️ ☑️ 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🆗 🆕 🆒 ♻️ 🏁'.split(' '),
  },
];

const MAX_RECENT = 24;
// Match the app's rail and hit area even when OverlayScrollbars hides a thumb.
// Otherwise the gutter changes square cell sizes, which can toggle overflow again.
const railSpace = 'calc(var(--scrollbar-rail) + 4px)';

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
}

export function EmojiPicker({ onSelect, children, align = 'start' }: EmojiPickerProps) {
  const [recent, setRecent] = useLocalStorage<string[]>('nostr-buzz:recent-emoji', []);
  const [active, setActive] = useState(recent.length > 0 ? 'recent' : 'smileys');
  const categories = recent.length > 0 ? [{ id: 'recent', label: 'Recently used', icon: '🕘', emojis: recent }, ...CATEGORIES] : CATEGORIES;
  const current = categories.find((category) => category.id === active) ?? categories[0];
  const keepKeyboard = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const selectedTab = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = 0;
  }, [current.id]);

  const pick = (emoji: string) => {
    setRecent((previous) => [emoji, ...previous.filter((item) => item !== emoji)].slice(0, MAX_RECENT));
    onSelect(emoji);
  };

  return (
    <Popover>
      <PopoverTrigger asChild ref={trigger}
        onPointerDown={event => {
          keepKeyboard.current = event.pointerType === 'touch' && document.activeElement instanceof HTMLTextAreaElement;
        }}
        onMouseDown={event => { if (keepKeyboard.current) event.preventDefault(); }}
        onKeyDown={() => { keepKeyboard.current = false; }}>
        {children}
      </PopoverTrigger>
      <PopoverContent align={align} side="top" collisionPadding={8} aria-label="Emoji picker"
        className="flex h-80 max-h-(--radix-popover-content-available-height) w-[min(20rem,calc(100vw-2rem))] flex-col overflow-hidden p-0 pointer-coarse:data-[state=open]:animate-none pointer-coarse:data-[state=closed]:animate-none motion-reduce:animate-none"
        onOpenAutoFocus={event => {
          event.preventDefault();
          if (!keepKeyboard.current) selectedTab.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => {
          // Radix restores focus asynchronously. A rapid reopen already owns focus.
          if (trigger.current?.getAttribute('aria-expanded') === 'true' ||
              (keepKeyboard.current && document.activeElement instanceof HTMLTextAreaElement)) event.preventDefault();
        }}
        onMouseDown={event => {
          // Cancel the focus transfer, leaving the native tap and pan gestures intact.
          if (keepKeyboard.current && document.activeElement instanceof HTMLTextAreaElement) event.preventDefault();
        }}>
        <Tabs.Root value={current.id} onValueChange={setActive} className="flex min-h-0 flex-1 flex-col">
          <ScrollArea asChild axis="x" className="shrink-0" style={{ paddingBottom: railSpace }}>
            <Tabs.List aria-label="Emoji categories" className="flex gap-0.5 overscroll-x-contain border-b p-1.5">
              {categories.map((category) => (
                <Tabs.Trigger
                  key={category.id}
                  value={category.id}
                  ref={category.id === current.id ? selectedTab : undefined}
                  aria-label={category.label}
                  title={category.label}
                  onClick={() => setActive(category.id)}
                  className={cn(
                    'flex size-9 shrink-0 items-center justify-center rounded-lg text-lg transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    category.id === current.id && 'bg-accent',
                  )}
                >
                  {category.icon}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
          </ScrollArea>
          <p className="shrink-0 px-3 pt-2 text-xs font-medium text-muted-foreground">{current.label}</p>
          <ScrollArea asChild className="flex-1" style={{ paddingInlineEnd: railSpace }}>
            <Tabs.Content ref={grid} value={current.id}
              className="grid grid-cols-8 content-start gap-0.5 overscroll-y-contain p-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              {current.emojis.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => pick(emoji)}
                  aria-label={emoji}
                  className="flex aspect-square min-w-0 items-center justify-center rounded-lg text-2xl hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {emoji}
                </button>
              ))}
            </Tabs.Content>
          </ScrollArea>
        </Tabs.Root>
      </PopoverContent>
    </Popover>
  );
}
