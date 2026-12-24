import { Copy, Reply } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { t } from '@/lib/i18n';

/** How long a pick outlives its selection: a tap on a button clears the selection on phones before the click lands. */
const KEEP_MS = 600;

/**
 * A message's text, free to select: on phones a bubble's text cannot be picked, because a long
 * press opens its menu. The picked part can be copied, or quoted in a reply. Mount it only while open.
 */
export function SelectTextDialog({ text, quoteOf, onCopy, onQuote, onClose }: {
  /** The message as plain text. */
  text: string;
  /** The picked text as a quote, when the message can be quoted with it. */
  quoteOf?: (picked: string) => string | undefined;
  onCopy: (text: string) => void;
  onQuote?: (quote: string) => void;
  onClose: () => void;
}) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [picked, setPicked] = useState('');

  useEffect(() => {
    let timer: number | undefined;
    const read = () => {
      const selection = document.getSelection();
      const box = paragraph.current;
      const inside = !!box && !!selection && !selection.isCollapsed && box.contains(selection.anchorNode) && box.contains(selection.focusNode);
      window.clearTimeout(timer);
      if (inside) setPicked(selection.toString().trim());
      else timer = window.setTimeout(() => setPicked(''), KEEP_MS);
    };
    document.addEventListener('selectionchange', read);
    return () => {
      document.removeEventListener('selectionchange', read);
      window.clearTimeout(timer);
    };
  }, []);

  const quote = picked ? quoteOf?.(picked) : undefined;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Select text')}</DialogTitle>
          <DialogDescription>{t('Pick a part to copy or quote.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[50dvh]">
          <p ref={paragraph} dir="auto"
            className="rounded-xl border bg-card p-3 text-base leading-relaxed break-words whitespace-pre-wrap select-text [-webkit-touch-callout:default] [overflow-wrap:anywhere]">
            {text}
          </p>
        </DialogBody>
        <DialogFooter className="flex-row justify-end">
          <Button variant="outline" className="min-w-0 pointer-coarse:min-h-11"
            onClick={() => { onCopy(picked || text); onClose(); }}>
            <Copy aria-hidden="true" /> <span className="truncate">{picked ? t('Copy selected text') : t('Copy')}</span>
          </Button>
          {onQuote && (
            <Button className="pointer-coarse:min-h-11" disabled={!quote}
              onClick={() => { if (quote) { onQuote(quote); onClose(); } }}>
              <Reply aria-hidden="true" /> {t('Quote')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
