import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { type Editor, EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold, ChevronDown, Code2, Columns3, ImagePlus, Italic, Link2, List, ListOrdered, Minus, Quote, Rows3, Smile, SquareCode,
  Strikethrough, Table2, Trash2, type LucideIcon,
} from 'lucide-react';
import { Toolbar } from 'radix-ui';
import { type ReactNode, useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { DictationBar } from '@/components/dictation/DictationBar';
import { DictationButton } from '@/components/dictation/DictationButton';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import type { CustomEmoji } from '@/lib/customEmoji';
import { ArticleMarkdown } from '@/components/social/ArticleMarkdown';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useDictation } from '@/hooks/useDictation';
import { between } from '@/lib/dictation/text';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';
import { ArticleEditorInsert, type InsertTarget } from './ArticleEditorInsert';

import { t } from '@/lib/i18n';
type Action = 'bold' | 'italic' | 'strike' | 'quote' | 'bullet' | 'number' | 'link' | 'image' | 'code' | 'fence' | 'table' | 'rule';
type Style = 'body' | 'h1' | 'h2' | 'h3';

interface Tool {
  action: Action;
  label: string;
  icon: LucideIcon;
  shortcut?: string;
}

/** The marks on the bar itself, in two groups with the text style between them. */
const marks: readonly Tool[] = [
  { action: 'bold', label: t('Bold'), icon: Bold, shortcut: 'B' },
  { action: 'italic', label: t('Italic'), icon: Italic, shortcut: 'I' },
  { action: 'strike', label: t('Strikethrough'), icon: Strikethrough },
];
const blocks: readonly Tool[] = [
  { action: 'quote', label: t('Block quote'), icon: Quote },
  { action: 'bullet', label: t('Bulleted list'), icon: List },
  { action: 'number', label: t('Numbered list'), icon: ListOrdered },
  { action: 'link', label: t('Insert link'), icon: Link2, shortcut: 'K' },
];
/** The rarer pieces, under Insert. */
const inserts: readonly Tool[] = [
  { action: 'image', label: t('Image'), icon: ImagePlus },
  { action: 'code', label: t('Inline code'), icon: Code2 },
  { action: 'fence', label: t('Code block'), icon: SquareCode },
  { action: 'table', label: t('Table'), icon: Table2 },
  { action: 'rule', label: t('Divider'), icon: Minus },
];

const styles: readonly { id: Style; label: string }[] = [
  { id: 'body', label: t('Body') },
  { id: 'h1', label: t('Heading') },
  { id: 'h2', label: t('Subheading') },
  { id: 'h3', label: t('Small heading') },
];

/** A picture in the text is shown only from a safe https address, like everywhere else in the app. */
const SafeImage = Image.extend({
  renderHTML({ HTMLAttributes }) {
    const src = sanitizeUrl(typeof HTMLAttributes.src === 'string' ? HTMLAttributes.src : undefined);
    return ['img', { alt: HTMLAttributes.alt ?? '', title: HTMLAttributes.title, ...(src ? { src } : {}), referrerpolicy: 'no-referrer', loading: 'lazy' }];
  },
});

const extensions = [
  // Markdown has no underline, so the editor has none either: what is written is what is published.
  StarterKit.configure({ heading: { levels: [1, 2, 3] }, underline: false, link: { openOnClick: false, protocols: ['https', 'nostr'] } }),
  Markdown,
  SafeImage,
  TableKit.configure({ table: { resizable: false } }),
  Placeholder.configure({ placeholder: t('Start writing') }),
];

/** Which marks and blocks the cursor is in, for the bar's pressed buttons. */
function readState(editor: Editor) {
  return {
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    strike: editor.isActive('strike'),
    quote: editor.isActive('blockquote'),
    bullet: editor.isActive('bulletList'),
    number: editor.isActive('orderedList'),
    link: editor.isActive('link'),
    table: editor.isActive('table'),
    style: ([1, 2, 3] as const).map(level => editor.isActive('heading', { level }) ? `h${level}` as Style : undefined).find(Boolean) ?? 'body' as Style,
  };
}

const toolClass = 'text-muted-foreground hover:text-foreground aria-expanded:bg-accent aria-expanded:text-accent-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground motion-reduce:transition-none';

interface ArticleEditorProps {
  /** The article as Markdown: that is how it is saved and published. */
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  /** Show the article as readers will see it, in place of the writing field. */
  preview: boolean;
  /** Where the formatting bar goes: the page keeps it under its own top bar. */
  toolbarSlot: HTMLElement | null;
  /** The cover, title and author, above the text. */
  children?: ReactNode;
  previewHeader?: ReactNode;
  emojiTags: string[][];
  onPickEmoji: (emoji: CustomEmoji) => void;
  onUploadPendingChange?: (pending: boolean) => void;
  /** Spoken words are still on their way into the text. */
  onDictatingChange?: (dictating: boolean) => void;
}

/**
 * The article's text, written as it will look: bold is bold, a heading is a heading. Underneath
 * it stays Markdown, read when the draft opens and written back on every change.
 * Mount with key={draft.identifier} to scope picker state and in-flight uploads to one draft.
 */
export function ArticleEditor({ value, onChange, disabled = false, preview, toolbarSlot, children, previewHeader, emojiTags, onPickEmoji, onUploadPendingChange, onDictatingChange }: ArticleEditorProps) {
  const [resource, setResource] = useState<{ kind: 'image' | 'link'; label: string }>();
  const revision = useRef(0);
  /** The Markdown this editor last wrote out, to tell its own changes from a draft changed elsewhere. */
  const written = useRef(value);
  const latest = useRef({ onChange, openLink: () => {} });
  const previewValue = useDeferredValue(value);
  const wordCount = useMemo(() => previewValue.match(/[\p{L}\p{N}]+(?:[’'‌-][\p{L}\p{N}]+)*/gu)?.length ?? 0, [previewValue]);

  const editor = useEditor({
    extensions,
    content: value,
    contentType: 'markdown',
    editable: !disabled,
    // Each paragraph reads in its own direction, so Persian and English can share an article.
    textDirection: 'auto',
    editorProps: {
      attributes: { id: 'article-body', class: 'article-editor', role: 'textbox', 'aria-multiline': 'true', 'aria-label': t('Article text') },
      handleKeyDown: (_view, event) => {
        if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'k') return false;
        event.preventDefault();
        if (!event.repeat) latest.current.openLink();
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      revision.current++;
      // The empty line the editor keeps at the end is not part of the article.
      const markdown = editor.getMarkdown().trimEnd();
      written.current = markdown;
      latest.current.onChange(markdown);
    },
  });
  const state = useEditorState({ editor, selector: ({ editor }) => readState(editor) });

  useEffect(() => { editor.setEditable(!disabled, false); }, [editor, disabled]);
  // The draft changed somewhere else (another tab): show that text.
  useEffect(() => {
    if (value === written.current) return;
    written.current = value;
    revision.current++;
    editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
  }, [editor, value]);

  function capture(): InsertTarget | undefined {
    if (disabled || editor.isDestroyed) return;
    const { from, to } = editor.state.selection;
    return { start: from, end: to, revision: revision.current };
  }

  function open(kind: 'image' | 'link') {
    const target = capture();
    if (!target) return;
    const label = editor.state.doc.textBetween(target.start, target.end, ' ');
    setResource(current => current?.kind === kind ? undefined : { kind, label });
  }
  useLayoutEffect(() => { latest.current = { onChange, openLink: () => open('link') }; });

  function run(action: Action) {
    if (disabled) return;
    const chain = editor.chain().focus();
    switch (action) {
      case 'bold': return chain.toggleBold().run();
      case 'italic': return chain.toggleItalic().run();
      case 'strike': return chain.toggleStrike().run();
      case 'quote': return chain.toggleBlockquote().run();
      case 'bullet': return chain.toggleBulletList().run();
      case 'number': return chain.toggleOrderedList().run();
      case 'code': return chain.toggleCode().run();
      case 'fence': return chain.toggleCodeBlock().run();
      case 'table': return chain.insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run();
      case 'rule': return chain.setHorizontalRule().run();
      case 'link': case 'image': return open(action);
    }
  }

  function chooseStyle(next: Style) {
    const chain = editor.chain().focus();
    if (next === 'body') chain.setParagraph().run();
    else chain.setHeading({ level: Number(next[1]) as 1 | 2 | 3 }).run();
  }

  /** A menu gives focus back to its button when it closes; the writer wants it in the text. */
  const backToText = (event: Event) => {
    event.preventDefault();
    editor.commands.focus();
  };

  const dictation = useDictation((words) => {
    if (disabled || editor.isDestroyed) return;
    const { from, to, $from, $to } = editor.state.selection;
    const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '\n');
    const after = $to.parent.textBetween($to.parentOffset, $to.parent.content.size, '\n', '\n');
    editor.chain().insertContentAt({ from, to }, { type: 'text', text: between(before, words, after) }).scrollIntoView().run();
  });

  const reportDictating = useEffectEvent((on: boolean) => onDictatingChange?.(on));
  useEffect(() => {
    if (!dictation.active) return;
    reportDictating(true);
    return () => reportDictating(false);
  }, [dictation.active]);

  const pressed: Partial<Record<Action, boolean>> = state;
  const button = ({ action, label, icon: Icon, shortcut }: Tool) => (
    <Toolbar.Button key={action} asChild disabled={disabled}>
      <Button type="button" variant="ghost" size="icon-sm" disabled={disabled}
        aria-label={label} aria-keyshortcuts={shortcut && `Control+${shortcut} Meta+${shortcut}`}
        aria-pressed={action === 'link' ? undefined : !!pressed[action]}
        aria-expanded={action === 'link' ? resource?.kind === action : undefined}
        title={shortcut ? `${label} (Ctrl/⌘+${shortcut})` : label}
        className={cn(toolClass, action === 'link' && state.link && 'bg-accent text-accent-foreground')}
        // Keep the selection in the text while the button is pressed.
        onMouseDown={event => event.preventDefault()}
        onClick={() => run(action)}>
        <Icon aria-hidden="true" />
      </Button>
    </Toolbar.Button>
  );
  const divider = <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border" />;

  const toolbar = !preview && (
    <div className="border-t">
      <Toolbar.Root aria-label={t('Formatting')} className="flex flex-wrap items-center gap-y-1 px-2 py-1.5 sm:px-4">
        {marks.map(button)}
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={disabled}>
            <Button type="button" variant="ghost" size="sm" aria-label={t('Text style')} className={`${toolClass} ms-1 min-w-28 justify-between gap-2 px-2 font-medium`}>
              {styles.find(item => item.id === state.style)?.label}<ChevronDown aria-hidden="true" className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" onCloseAutoFocus={backToText}>
            <DropdownMenuRadioGroup value={state.style} onValueChange={next => chooseStyle(next as Style)}>
              {styles.map(({ id, label }) => <DropdownMenuRadioItem key={id} value={id}>{label}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {divider}
        {blocks.map(button)}
        <EmojiPicker onSelect={(token, definition) => {
          if (disabled) return;
          if (definition) onPickEmoji(definition);
          editor.chain().focus().insertContent({ type: 'text', text: token }).run();
        }}>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Insert emoji')} title={t('Insert emoji')} disabled={disabled} className={toolClass}><Smile /></Button>
        </EmojiPicker>
        {divider}
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={disabled}>
            <Button type="button" variant="ghost" size="sm" className={`${toolClass} gap-1 px-2 font-medium`}>
              {t('Insert')}<ChevronDown aria-hidden="true" className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" onCloseAutoFocus={event => { if (!resource) backToText(event); else event.preventDefault(); }}>
            {inserts.map(({ action, label, icon: Icon }) => (
              <DropdownMenuItem key={action} onSelect={() => run(action)}><Icon aria-hidden="true" />{label}</DropdownMenuItem>
            ))}
            {state.table && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => editor.chain().focus().addRowAfter().run()}><Rows3 aria-hidden="true" />{t('Add row')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => editor.chain().focus().addColumnAfter().run()}><Columns3 aria-hidden="true" />{t('Add column')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => editor.chain().focus().deleteRow().run()}><Rows3 aria-hidden="true" />{t('Delete row')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => editor.chain().focus().deleteColumn().run()}><Columns3 aria-hidden="true" />{t('Delete column')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => editor.chain().focus().deleteTable().run()}><Trash2 aria-hidden="true" />{t('Delete table')}</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <DictationButton dictation={dictation} className={cn(toolClass, 'size-8 rounded-md')} disabled={disabled} />
        {/* On a phone the bar stays one row: the count would wrap under it. */}
        <span className="ms-auto ps-2 text-sm text-muted-foreground tabular-nums max-sm:hidden">
          {wordCount.toLocaleString()} {wordCount === 1 ? t('word') : t('words')}
        </span>
      </Toolbar.Root>
      {(dictation.active || dictation.choosing) && <DictationBar dictation={dictation} className="m-2" />}
      {resource && <ArticleEditorInsert key={resource.kind} kind={resource.kind} initialLabel={resource.label}
        disabled={disabled} capture={capture} onUploadPendingChange={onUploadPendingChange}
        onCancel={() => { setResource(undefined); editor.commands.focus(); }}
        onInsert={(target, label, url) => {
          if (disabled || editor.isDestroyed || revision.current !== target.revision) return false;
          const range = { from: target.start, to: target.end };
          const text = label.replace(/\s*\r?\n\s*/g, ' ').trim();
          const done = resource.kind === 'image'
            ? editor.chain().focus().insertContentAt(range, { type: 'image', attrs: { src: url, alt: text } }).run()
            : editor.chain().focus().insertContentAt(range, { type: 'text', text: text || url, marks: [{ type: 'link', attrs: { href: url } }] }).run();
          if (done) setResource(undefined);
          return done;
        }} />}
    </div>
  );

  return (
    <div className="min-w-0">
      {toolbar && toolbarSlot && createPortal(toolbar, toolbarSlot)}
      {preview && (
        <section aria-label={t('Article preview')} className="min-w-0 px-4 py-6 sm:px-8">
          {previewHeader}
          {previewValue.trim() ? <ArticleMarkdown content={previewValue} emojiTags={emojiTags} />
            : <p className="rounded-lg border border-dashed px-4 py-8 text-center text-muted-foreground">{t('Write some article text to see a preview.')}</p>}
        </section>
      )}
      {/* Kept while previewing, so coming back has the same cursor and undo history. */}
      <div hidden={preview}>
        {children}
        {/* The text is the page: no box around it, and it grows as it is written. */}
        <EditorContent editor={editor} className="px-4 pt-2 pb-16 sm:px-8" />
      </div>
    </div>
  );
}
