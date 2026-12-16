import { createContext, startTransition, useCallback, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const NoticeHost = createContext<{ page: HTMLDivElement | null; chat: HTMLDivElement | null }>({ page: null, chat: null });
const SetChatHost = createContext<((node: HTMLDivElement | null) => void) | undefined>(undefined);

/** Radix marks <body> while a dialog, sheet or modal menu holds the page. */
function subscribeModal(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-scroll-locked'] });
  return () => observer.disconnect();
}
const modalOpen = () => document.body.hasAttribute('data-scroll-locked');

export function NoticeStackProvider({ children }: { children: ReactNode }) {
  const [page, setPage] = useState<HTMLDivElement | null>(null);
  const [chat, setChat] = useState<HTMLDivElement | null>(null);
  return (
    <SetChatHost.Provider value={setChat}>
      <NoticeHost.Provider value={{ page, chat }}>
        {children}
        <div ref={setPage} className="notice-stack fixed inset-x-0 bottom-[calc(var(--safe-bottom)+1rem)] z-100" />
      </NoticeHost.Provider>
    </SetChatHost.Provider>
  );
}

/** The stack grows into the message list from its lower edge, above the entire editor. */
export function ChatNoticeAnchor() {
  const setHost = useContext(SetChatHost);
  // A chat kept mounted while another section shows gets its anchor back when it shows again.
  // Moving the notices there can wait a frame: it must not hold up the chat's first paint.
  const attach = useCallback((node: HTMLDivElement | null) => startTransition(() => setHost?.(node)), [setHost]);
  return (
    <div className="pointer-events-none relative z-30 h-0 shrink-0">
      <div ref={attach} className="notice-stack absolute inset-x-0 bottom-3" />
    </div>
  );
}

export function NoticePortal({ children }: { children: ReactNode }) {
  const { page, chat } = useContext(NoticeHost);
  // In a chat the notices sit above its editor, but that is under any open dialog's overlay:
  // while one is open (a zap failing in its sheet, say) they show in the page's stack on top.
  const modal = useSyncExternalStore(subscribeModal, modalOpen, () => false);
  const host = (modal ? null : chat) ?? page;
  return host && createPortal(children, host);
}
