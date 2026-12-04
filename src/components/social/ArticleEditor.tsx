import {
  Bold, Code2, Columns2, Eye, Heading1, Heading2, Heading3, ImagePlus, Italic, Link2,
  List, ListOrdered, Minus, Pencil, Quote, Smile, SquareCode, Strikethrough, Table2, type LucideIcon,
} from 'lucide-react';
import { ToggleGroup, Toolbar } from 'radix-ui';
import { type KeyboardEvent, type ReactNode, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { EmojiPicker } from '@/components/chat/EmojiPicker';
import type { CustomEmoji } from '@/lib/customEmoji';
import { ArticleMarkdown } from '@/components/social/ArticleMarkdown';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { ArticleEditorInsert, type InsertTarget } from './ArticleEditorInsert';
import { formatSelection, replaceSelection, type Format, type TextEdit } from './articleEditorFormatting';

import { t } from '@/lib/i18n';
type Action = Format | 'image' | 'link';
type View = 'write' | 'preview' | 'split';

interface Tool {
  action: Action;
  label: string;
  icon: LucideIcon;
  shortcut?: string;
}

const tools: readonly Tool[][] = [
  [
    { action: 'h1', label: t('Heading 1'), icon: Heading1 },
    { action: 'h2', label: t('Heading 2'), icon: Heading2 },
    { action: 'h3', label: t('Heading 3'), icon: Heading3 },
  ], [
    { action: 'bold', label: t('Bold'), icon: Bold, shortcut: 'B' },
    { action: 'italic', label: t('Italic'), icon: Italic, shortcut: 'I' },
    { action: 'strike', label: t('Strikethrough'), icon: Strikethrough },
  ], [
    { action: 'bullet', label: t('Bulleted list'), icon: List },
    { action: 'number', label: t('Numbered list'), icon: ListOrdered },
    { action: 'quote', label: t('Block quote'), icon: Quote },
  ], [
    { action: 'link', label: t('Insert link'), icon: Link2, shortcut: 'K' },
    { action: 'image', label: t('Insert image'), icon: ImagePlus },
    { action: 'code', label: t('Inline code'), icon: Code2, shortcut: 'E' },
    { action: 'fence', label: t('Code block'), icon: SquareCode },
    { action: 'table', label: t('Insert table'), icon: Table2 },
    { action: 'rule', label: t('Horizontal rule'), icon: Minus },
  ],
];

const views = [
  { id: 'write', label: t('Write'), icon: Pencil },
  { id: 'preview', label: t('Preview'), icon: Eye },
  { id: 'split', label: t('Split'), icon: Columns2 },
] as const;

interface ArticleEditorProps {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  previewHeader?: ReactNode;
  emojiTags: string[][];
  onPickEmoji: (emoji: CustomEmoji) => void;
  onUploadPendingChange?: (pending: boolean) => void;
}

/** Mount with key={draft.identifier} to scope picker state and in-flight uploads to one draft. */
export function ArticleEditor({ value, onChange, disabled = false, previewHeader, emojiTags, onPickEmoji, onUploadPendingChange }: ArticleEditorProps) {
  const [view, setView] = useState<View>('write');
  const [resource, setResource] = useState<{ kind: 'image' | 'link'; label: string }>();
  const field = useRef<HTMLTextAreaElement>(null);
  const revision = useRef(0);
  useLayoutEffect(() => { revision.current++; }, [value, disabled]);
  const previewValue = useDeferredValue(value);
  const PreviewContainer = view === 'split' ? ScrollArea : 'div';
  const wordCount = useMemo(() => previewValue.match(/[\p{L}\p{N}]+(?:[’'‌-][\p{L}\p{N}]+)*/gu)?.length ?? 0, [previewValue]);

  function capture(): InsertTarget | undefined {
    const area = field.current;
    if (!area || disabled || area.matches(':disabled') || area.value !== value) return;
    return { start: area.selectionStart, end: area.selectionEnd, revision: revision.current };
  }

  function apply(edit: TextEdit, direction: HTMLTextAreaElement['selectionDirection'] = 'none') {
    const area = field.current;
    if (!area) return;
    area.focus({ preventScroll: true });
    area.setSelectionRange(edit.from, edit.to);
    // Native text insertion keeps toolbar edits in the same undo stack as typing.
    // Browsers without this command still get the controlled update and selection.
    if (area.ownerDocument.activeElement !== area || !area.ownerDocument.execCommand?.('insertText', false, edit.text)) {
      area.setRangeText(edit.text, edit.from, edit.to, 'end');
      onChange(area.value);
    }
    area.setSelectionRange(edit.selectionStart, edit.selectionEnd, direction);
  }

  function run(action: Action) {
    const target = capture();
    if (!target) return;
    if (action === 'image' || action === 'link') {
      setResource(current => current?.kind === action ? undefined : { kind: action, label: value.slice(target.start, target.end) });
      return;
    }
    apply(formatSelection(value, target.start, target.end, action), field.current?.selectionDirection);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
    const key = event.key.toUpperCase();
    const tool = tools.flat().find(item => item.shortcut === key);
    if (!tool) return;
    event.preventDefault();
    if (!event.repeat) run(tool.action);
  }

  return (
    <div className="@container min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor="article-body">{t('Article text')}</Label>
        <ToggleGroup.Root type="single" role="radiogroup" value={view} aria-label={t('Editor view')} className="flex rounded-lg border bg-muted/60 p-1"
          onValueChange={next => {
            const selected = views.find(item => item.id === next);
            if (!selected) return;
            setResource(undefined);
            setView(selected.id);
          }}>
          {views.map(({ id, label, icon: Icon }) => (
            <ToggleGroup.Item key={id} value={id} asChild>
              <Button type="button" variant="ghost" size="sm"
                className="gap-1.5 px-2 text-muted-foreground data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-sm motion-reduce:transition-none">
                <Icon aria-hidden="true" />{label}
              </Button>
            </ToggleGroup.Item>
          ))}
        </ToggleGroup.Root>
      </div>
      <div className="min-w-0 rounded-xl border bg-card shadow-xs">
        {view !== 'preview' && (
          <Toolbar.Root aria-label={t('Markdown formatting')} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-t-xl border-b bg-muted/30 p-2">
            {tools.map(group => (
              <div key={group[0].action} className="flex max-w-full flex-wrap items-center">
                {group.map(({ action, label, icon: Icon, shortcut }) => (
                  <Toolbar.Button key={action} asChild disabled={disabled}>
                    <Button type="button" variant="ghost" size="icon-sm" disabled={disabled}
                      aria-label={label} aria-keyshortcuts={shortcut && `Control+${shortcut} Meta+${shortcut}`}
                      aria-expanded={action === 'image' || action === 'link' ? resource?.kind === action : undefined}
                      title={shortcut ? `${label} (Ctrl/⌘+${shortcut})` : label}
                      className="text-muted-foreground hover:text-foreground aria-expanded:bg-accent aria-expanded:text-accent-foreground motion-reduce:transition-none"
                      onClick={() => run(action)}>
                      <Icon aria-hidden="true" />
                    </Button>
                  </Toolbar.Button>
                ))}
              </div>
            ))}
            <EmojiPicker onSelect={(token, definition) => {
              const target = capture();
              if (!target) return;
              if (definition) onPickEmoji(definition);
              apply(replaceSelection(target.start, target.end, token));
            }}>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Insert emoji')} title={t('Insert emoji')} disabled={disabled}><Smile /></Button>
            </EmojiPicker>
          </Toolbar.Root>
        )}
        {resource && <ArticleEditorInsert key={resource.kind} kind={resource.kind} initialLabel={resource.label}
          disabled={disabled} capture={capture} onUploadPendingChange={onUploadPendingChange}
          onCancel={() => { setResource(undefined); field.current?.focus({ preventScroll: true }); }}
          onInsert={(target, markdown) => {
            if (!capture() || revision.current !== target.revision) return false;
            apply(replaceSelection(target.start, target.end, markdown));
            setResource(undefined);
            return true;
          }} />}
        <div className={cn('min-w-0', view === 'split' && 'grid @xl:grid-cols-2')}>
          <div hidden={view === 'preview'} className="min-w-0">
            <Textarea ref={field} id="article-body" required dir="auto" disabled={disabled}
              value={value} onChange={event => onChange(event.target.value)} onKeyDown={onKeyDown}
              placeholder={t('Write your article…')}
              className="field-sizing-fixed h-80 min-h-64 resize-y rounded-none border-0 bg-transparent p-4 text-lg leading-relaxed shadow-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none md:text-lg dark:bg-transparent" />
          </div>
          {view !== 'write' && <PreviewContainer className={cn('min-w-0', view === 'split' && 'max-h-80 border-t @xl:border-s @xl:border-t-0')}>
            <section aria-label={t('Article body preview')} className="min-h-64 min-w-0 p-4">
            {view === 'split' && <h3 className="mb-3 text-sm font-medium text-muted-foreground">{t('Preview')}</h3>}
            {view === 'preview' && previewHeader}
            {previewValue.trim() ? <ArticleMarkdown content={previewValue} emojiTags={emojiTags} />
              : <p className="rounded-lg border border-dashed px-4 py-8 text-center text-muted-foreground">{t('Write some article text to see a preview.')}</p>}
            </section>
          </PreviewContainer>}
        </div>
        <div className="flex items-center justify-between gap-2 rounded-b-xl border-t bg-muted/25 px-4 py-2 text-xs font-medium text-muted-foreground">
          <span>{t('Markdown')}</span><span>{wordCount.toLocaleString()} {wordCount === 1 ? t('word') : t('words')}</span>
        </div>
      </div>
    </div>
  );
}
