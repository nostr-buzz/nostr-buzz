import { Fragment, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAi } from '@/hooks/useAi';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { openAssistant, readSubject } from '@/lib/ai/assistant';
import { openGlobalSearch } from '@/lib/globalSearch';
import { t } from '@/lib/i18n';
import { profilePath } from '@/lib/profilePath';
import { NEW_POST_EVENT, SHORTCUT_GROUPS, SHORTCUTS_EVENT } from '@/lib/shortcuts';

const CURRENT = 'data-kbd-current';
/** How long after G its second key still counts. */
const CHORD_MS = 1500;

/** Typing somewhere, or a window is open over the page: keys belong to that, not to shortcuts. */
function busy(target: EventTarget | null): boolean {
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"], .cm-editor'))) return true;
  return !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
}

/** Posts on the page being shown (kept pages that are hidden have no boxes). */
function visiblePosts(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('main article[data-scroll-anchor]')].filter(post => post.getClientRects().length > 0);
}

function movePost(step: 1 | -1) {
  const posts = visiblePosts();
  if (!posts.length) return;
  const marked = posts.findIndex(post => post.hasAttribute(CURRENT));
  let next: number;
  if (marked >= 0) next = Math.min(posts.length - 1, Math.max(0, marked + step));
  else {
    // Start from the first post that is fully in view.
    const first = posts.findIndex(post => post.getBoundingClientRect().top >= 0);
    next = first >= 0 ? first : 0;
  }
  for (const post of posts) post.removeAttribute(CURRENT);
  const post = posts[next];
  post.setAttribute(CURRENT, '');
  post.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

function openPost(): boolean {
  const post = visiblePosts().find(item => item.hasAttribute(CURRENT));
  const link = post?.querySelector<HTMLAnchorElement>(':scope > a[href]');
  if (!link) return false;
  link.click();
  return true;
}

/** Desktop keyboard shortcuts for the whole app, and the sheet that lists them (press ?). */
export function KeyboardShortcuts() {
  const navigate = useNavigate();
  const me = useCurrentUser().user?.pubkey;
  const { offered: aiOffered } = useAi();
  const [help, setHelp] = useState(false);

  useEffect(() => {
    let chordAt = 0;
    const go: Record<string, string | undefined> = {
      h: '/social',
      m: '/',
      n: '/social/notifications',
      e: '/social/explore',
      p: me ? profilePath(me) : undefined,
      w: '/wallet',
      s: '/settings',
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing || busy(event.target)) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const chord = Date.now() - chordAt < CHORD_MS;
      chordAt = 0;
      if (chord) {
        const path = go[key];
        if (path) {
          event.preventDefault();
          navigate(path);
        }
        return;
      }
      if (key === '?') setHelp(true);
      else if (key === '/') openGlobalSearch();
      else if (key === 'a' && aiOffered) openAssistant({ subject: readSubject() });
      else if (key === 'g') chordAt = Date.now();
      else if (key === 'j') movePost(1);
      else if (key === 'k') movePost(-1);
      else if (key === 'l' || key === 'r' || key === 't') {
        // On the marked post, as if its own button were pressed.
        const button = visiblePosts().find(item => item.hasAttribute(CURRENT))
          ?.querySelector<HTMLButtonElement>(`[data-post-action="${key === 'l' ? 'like' : key === 'r' ? 'reply' : 'repost'}"]`);
        if (!button) return;
        if (key === 't') {
          // The repost menu opens from the keyboard, with Repost and Quote ready under the arrows.
          button.focus();
          button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        } else button.click();
      } else if (key === 'n') {
        // The Hive layout takes it when it is on screen; from elsewhere, go there first.
        if (window.dispatchEvent(new Event(NEW_POST_EVENT, { cancelable: true }))) navigate('/social');
      } else if (key === 'Enter') {
        // Only when no button or link has the focus: Enter is theirs otherwise.
        const active = document.activeElement;
        if ((active && active !== document.body && active.tagName !== 'MAIN') || !openPost()) return;
      } else return;
      event.preventDefault();
    };
    // The mark is a keyboard thing: the mouse or a finger takes it away.
    const clear = () => {
      for (const post of document.querySelectorAll(`[${CURRENT}]`)) post.removeAttribute(CURRENT);
    };
    const show = () => setHelp(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', clear);
    window.addEventListener(SHORTCUTS_EVENT, show);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', clear);
      window.removeEventListener(SHORTCUTS_EVENT, show);
    };
  }, [navigate, me, aiOffered]);

  return (
    <Dialog open={help} onOpenChange={setHelp}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Keyboard shortcuts')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-5">
          {SHORTCUT_GROUPS.map(group => (
            <section key={group.title}>
              <h3 className="mb-2 text-sm font-semibold text-muted-foreground">{t(group.title)}</h3>
              <dl className="space-y-2">
                {group.items.filter(item => aiOffered || item.label !== 'Assistant').map(item => (
                  <div key={item.label} className="flex items-center justify-between gap-4">
                    <dt>{t(item.label)}</dt>
                    <dd dir="ltr" className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
                      {item.keys.map((key, index) => (
                        <Fragment key={key}>
                          {index > 0 && <span>{t('then')}</span>}
                          <kbd className="grid h-7 min-w-7 place-items-center rounded-md border bg-muted px-2 font-sans text-xs font-semibold text-foreground shadow-xs">{key}</kbd>
                        </Fragment>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
