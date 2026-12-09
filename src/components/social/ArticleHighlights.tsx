import { Highlighter, Loader2, MessageSquareQuote, Trash2 } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type PointerEvent, type RefObject, useEffect, useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAddHighlight, useArticleHighlights, useRemoveHighlight } from '@/hooks/useHighlights';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import type { Article } from '@/lib/social/articles';
import { groupHighlights, type Highlight, type HighlightGroup, MAX_HIGHLIGHT, normalizeHighlight } from '@/lib/social/highlights';

const MARK = 'article-highlight';
const MARK_MINE = 'article-highlight-mine';
const MARK_FOCUS = 'article-highlight-focus';
const BLOCKS = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, pre, td, th, figcaption';
const SHOWN = 8;

/* ---------- finding highlighted words in the page ---------- */

/** The article's text with spaces collapsed, and where each character of it lives in the page. */
interface TextIndex {
  text: string;
  nodes: Text[];
  node: number[];
  offset: number[];
}

function indexText(root: HTMLElement): TextIndex {
  const nodes: Text[] = [];
  const node: number[] = [];
  const offset: number[] = [];
  let text = '';
  let lastBlock: Element | null = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const value = current.nodeValue ?? '';
    if (!value) continue;
    const block = current.parentElement?.closest(BLOCKS) ?? null;
    // Paragraphs read as separate words, as they do when selected and copied.
    if (block !== lastBlock && text && !text.endsWith(' ')) {
      text += ' ';
      node.push(node[node.length - 1]);
      offset.push(offset[offset.length - 1]);
    }
    lastBlock = block;
    const index = nodes.push(current as Text) - 1;
    for (let position = 0; position < value.length; position++) {
      const space = /\s/.test(value[position]);
      if (space && (!text || text.endsWith(' '))) continue;
      text += space ? ' ' : value[position];
      node.push(index);
      offset.push(position);
    }
  }
  return { text, nodes, node, offset };
}

/** Where the words are, near their context when the same words appear more than once. */
function findRange(index: TextIndex, words: string, context?: string): Range | undefined {
  const needle = normalizeHighlight(words);
  if (!needle) return undefined;
  const near = context ? index.text.indexOf(normalizeHighlight(context)) : -1;
  let start = near >= 0 ? index.text.indexOf(needle, near) : -1;
  if (start < 0) start = index.text.indexOf(needle);
  if (start < 0) return undefined;
  const end = start + needle.length - 1;
  const range = new Range();
  range.setStart(index.nodes[index.node[start]], index.offset[start]);
  range.setEnd(index.nodes[index.node[end]], index.offset[end] + 1);
  return range;
}

function highlightRegistry(): HighlightRegistry | undefined {
  return typeof CSS !== 'undefined' && typeof Highlight !== 'undefined' ? CSS.highlights : undefined;
}

/** Marks everyone's highlights in the text, this account's stronger. The markup is never touched. */
function useHighlightMarks(body: RefObject<HTMLElement | null>, highlights: Highlight[], me: string | undefined) {
  useEffect(() => {
    const registry = highlightRegistry();
    const root = body.current;
    if (!registry || !root) return;
    let frame = 0;
    const paint = () => {
      frame = 0;
      const index = indexText(root);
      const mine: Range[] = [];
      const others: Range[] = [];
      for (const highlight of highlights) {
        const range = findRange(index, highlight.text, highlight.context);
        if (range) (highlight.author === me ? mine : others).push(range);
      }
      registry.set(MARK, new Highlight(...others));
      registry.set(MARK_MINE, new Highlight(...mine));
    };
    paint();
    // Text that renders later (custom emoji, revealed sections) is marked too.
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(paint);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      registry.delete(MARK);
      registry.delete(MARK_MINE);
    };
  }, [body, highlights, me]);
}

/* ---------- highlighting ---------- */

interface Picked {
  text: string;
  context?: string;
  rect: DOMRect;
}

/** What is selected in the article now, if it can be highlighted. */
function readSelection(root: HTMLElement | null): Picked | null {
  const selection = document.getSelection();
  if (!root || !selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const text = selection.toString().trim();
  if (normalizeHighlight(text).length < 3 || text.length > MAX_HIGHLIGHT) return null;
  const common = range.commonAncestorContainer;
  const block = (common instanceof Element ? common : common.parentElement)?.closest(BLOCKS);
  const context = block && root.contains(block) ? block.textContent ?? undefined : undefined;
  return { text, context, rect: range.getBoundingClientRect() };
}

function SelectionToolbar({ body, onHighlight, onNote, busy }: {
  body: RefObject<HTMLElement | null>;
  onHighlight: (picked: Picked) => void;
  onNote: (picked: Picked) => void;
  busy: boolean;
}) {
  const [picked, setPicked] = useState<Picked | null>(null);

  useEffect(() => {
    let timer = 0;
    const update = () => {
      window.clearTimeout(timer);
      // Wait for the selection to settle: dragging fires many changes.
      timer = window.setTimeout(() => setPicked(readSelection(body.current)), 150);
    };
    document.addEventListener('selectionchange', update);
    document.addEventListener('scroll', update, { capture: true, passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', update);
      document.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [body]);

  if (!picked) return null;
  // Touch screens show their own menu above a selection: this one goes below it.
  const below = window.matchMedia('(pointer: coarse)').matches || picked.rect.top < 72;
  const top = below ? Math.min(picked.rect.bottom + 12, window.innerHeight - 56) : picked.rect.top - 52;
  const left = Math.min(Math.max(picked.rect.left + picked.rect.width / 2, 120), window.innerWidth - 120);
  // Pressing a button must not clear the selection it acts on.
  const keep = (event: PointerEvent) => event.preventDefault();

  return createPortal(
    <div role="toolbar" aria-label={t('Highlight')} style={{ top, left }}
      className="fixed z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-popover p-1 text-popover-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95">
      <Button size="sm" className="rounded-full" disabled={busy} onPointerDown={keep} onClick={() => onHighlight(picked)}>
        {busy ? <Loader2 className="motion-safe:animate-spin" /> : <Highlighter aria-hidden="true" />}{t('Highlight')}
      </Button>
      <Button size="sm" variant="ghost" className="rounded-full" disabled={busy} onPointerDown={keep} onClick={() => onNote(picked)}>
        <MessageSquareQuote aria-hidden="true" />{t('Add a note')}
      </Button>
    </div>,
    document.body,
  );
}

function NoteDialog({ picked, busy, onSave, onClose }: { picked: Picked; busy: boolean; onSave: (note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState('');
  const id = useId();
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent>
        <form className="contents" onSubmit={(event) => { event.preventDefault(); if (note.trim()) onSave(note); }}>
          <DialogHeader>
            <DialogTitle>{t('Add a note')}</DialogTitle>
            <DialogDescription>{t('Your highlight and note are public.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <blockquote dir="auto" className="line-clamp-6 border-s-4 border-amber-400 ps-4 text-base leading-relaxed">{picked.text}</blockquote>
            <Textarea id={id} aria-label={t('Note')} value={note} onChange={(event) => setNote(event.target.value)} rows={4} maxLength={2000} dir="auto" autoFocus />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" disabled={busy || !note.trim()}>
              {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Highlighter aria-hidden="true" />}{t('Highlight')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- the list ---------- */

function showInArticle(body: HTMLElement | null, group: HighlightGroup) {
  if (!body) return;
  const range = findRange(indexText(body), group.text, group.context);
  if (!range) return;
  const target = range.startContainer.parentElement;
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  target?.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
  const registry = highlightRegistry();
  if (!registry) return;
  registry.set(MARK_FOCUS, new Highlight(range));
  window.setTimeout(() => registry.delete(MARK_FOCUS), 2400);
}

function People({ highlights }: { highlights: Highlight[] }) {
  const people = [...new Set(highlights.map((highlight) => highlight.author))];
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex shrink-0 -space-x-2 rtl:space-x-reverse">
        {people.slice(0, 3).map((pubkey) => <UserAvatar key={pubkey} pubkey={pubkey} className="size-6 ring-2 ring-background" />)}
      </span>
      {people.length === 1
        ? <Link to={'/' + nip19.npubEncode(people[0])} className="min-w-0 truncate font-medium text-foreground hover:underline"><AuthorName pubkey={people[0]} /></Link>
        : <span className="truncate">{tf('{n} people', { n: people.length })}</span>}
    </span>
  );
}

/**
 * Highlights for an article: select words to highlight them (with a note if you like), see what
 * others highlighted marked in the text, and a list of them under it.
 */
export function ArticleHighlights({ article, relays, body }: { article: Article; relays: string[]; body: RefObject<HTMLElement | null> }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const { highlights } = useArticleHighlights(article, relays);
  const add = useAddHighlight();
  const remove = useRemoveHighlight();
  const [noting, setNoting] = useState<Picked | null>(null);
  const [shown, setShown] = useState(SHOWN);
  const id = useId();
  const groups = useMemo(() => groupHighlights(highlights), [highlights]);
  useHighlightMarks(body, highlights, user?.pubkey);

  const save = (picked: Picked, comment?: string) => {
    add.mutate({ article, text: picked.text, context: picked.context, comment, relay: relays[0] }, {
      onSuccess: () => {
        document.getSelection()?.removeAllRanges();
        setNoting(null);
        toast({ title: t('Highlighted') });
      },
      onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
    });
  };

  return (
    <>
      {user && <SelectionToolbar body={body} busy={add.isPending} onHighlight={(picked) => save(picked)} onNote={setNoting} />}
      {noting && <NoteDialog picked={noting} busy={add.isPending} onSave={(note) => save(noting, note)} onClose={() => setNoting(null)} />}
      {(groups.length > 0 || user) && (
        <section aria-labelledby={id} className="mt-10 border-t pt-6">
          <h2 id={id} className="flex items-center gap-2 font-display text-xl font-bold">
            <Highlighter aria-hidden="true" className="size-5 text-amber-600 dark:text-amber-400" />
            {t('Highlights')}
            {groups.length > 0 && <span className="font-sans text-base font-normal text-muted-foreground tabular-nums">({highlights.length})</span>}
          </h2>
          {groups.length === 0 ? (
            <p className="mt-2 text-muted-foreground">{t('Select words to highlight them.')}</p>
          ) : (
            <ul className="mt-4 space-y-6">
              {groups.slice(0, shown).map((group) => {
                const mine = user ? group.highlights.find((highlight) => highlight.author === user.pubkey) : undefined;
                const notes = group.highlights.filter((highlight) => highlight.comment);
                return (
                  <li key={group.highlights[0].event.id}>
                    <blockquote dir="auto" className="line-clamp-5 border-s-4 border-amber-400 ps-4 text-lg leading-relaxed wrap-anywhere">{group.text}</blockquote>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 ps-5 text-sm text-muted-foreground">
                      <People highlights={group.highlights} />
                      <button type="button" onClick={() => showInArticle(body.current, group)}
                        className="font-medium text-amber-700 hover:underline focus-visible:outline-2 focus-visible:outline-ring dark:text-amber-400">
                        {t('Show in article')}
                      </button>
                      {mine && (
                        <button type="button" disabled={remove.isPending} onClick={() => remove.mutate({ article, highlight: mine }, {
                          onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
                        })} className="inline-flex items-center gap-1 hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">
                          <Trash2 aria-hidden="true" className="size-3.5" />{t('Remove')}
                        </button>
                      )}
                    </div>
                    {notes.length > 0 && (
                      <ul className="mt-2 space-y-1.5 ps-5">
                        {notes.slice(0, 5).map((highlight) => (
                          <li key={highlight.event.id} className="text-base">
                            <AuthorName pubkey={highlight.author} className="font-semibold" />{': '}
                            <span dir="auto" className="wrap-anywhere whitespace-pre-line">{highlight.comment}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {groups.length > shown && (
            <Button variant="outline" className="mt-6 rounded-full" onClick={() => setShown(shown + SHOWN)}>{t('Show more')}</Button>
          )}
        </section>
      )}
    </>
  );
}
