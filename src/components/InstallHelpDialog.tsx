import { Check, Copy, Ellipsis, MoreVertical, PlusSquare, Share } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { BeeMark } from '@/components/brand/Brand';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { iosBrowser } from '@/lib/install';
import { isIOS } from '@/lib/push/client';

import { t } from '@/lib/i18n';

/** Fills `{name}` slots in a translated line with pieces of the page. */
function fill(text: string, parts: Record<string, ReactNode>): ReactNode[] {
  return text.split(/(\{\w+\})/).map((piece, index) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1];
    return <span key={index}>{name && name in parts ? parts[name] : piece}</span>;
  });
}

/**
 * How to install the app where the browser has no install prompt of its own
 * (Safari on iPhone and iPad, and browsers that hide the option in a menu).
 */
export function InstallHelpDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader className="items-center text-center sm:text-center">
          <BeeMark className="size-16" />
          <DialogTitle className="font-display text-xl">{t('Install nostr.buzz')}</DialogTitle>
          <DialogDescription>{t('Full screen, on your home screen, with notifications.')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {isIOS() ? <IOSSteps /> : (
            <ol className="space-y-3">
              <Step number={1} icon={<MoreVertical className="size-5" />}>
                {t('Open your browser\'s menu.')}
              </Step>
              <Step number={2} icon={<PlusSquare className="size-5" />}>
                {fill(t('Choose {install} or {add}.'), { install: <b>{t('Install app')}</b>, add: <b>{t('Add to Home screen')}</b> })}
              </Step>
            </ol>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

/** Safari 26 tucks Share under ⋯; Chrome keeps it in the address bar. */
function IOSSteps() {
  const [browser] = useState(iosBrowser);
  const [copied, setCopied] = useState(false);
  const share = <b>{t('Share')}</b>;
  const more = (
    <span role="img" aria-label={t('More')} className="ms-0.5 inline-flex size-6 items-center justify-center rounded-full bg-background align-middle shadow-sm">
      <Ellipsis aria-hidden="true" className="size-4" />
    </span>
  );

  const first = browser.name === 'chrome'
    ? fill(t('Tap {share} in the address bar.'), { share })
    : browser.name === 'other'
      ? fill(t('Open the menu and tap {share}.'), { share })
      : browser.version >= 26
        ? fill(t('Tap {more}, then {share}.'), { more, share })
        : fill(t("Tap {share} in Safari's toolbar."), { share });

  const copy = () => {
    navigator.clipboard.writeText(window.location.origin).then(() => setCopied(true), () => undefined);
  };

  return (
    <div className="space-y-4">
      <ol className="space-y-3">
        <Step number={1} icon={<Share className="size-5" />}>
          {first}
        </Step>
        <Step number={2} icon={<PlusSquare className="size-5" />}>
          {fill(t('Choose {add}.'), { add: <b>{t('Add to Home Screen')}</b> })}
          <span className="block text-sm text-muted-foreground">{t('Scroll down if you don\'t see it.')}</span>
        </Step>
        <Step number={3}>
          {t('Open it from your home screen.')}
        </Step>
      </ol>
      <div className="flex items-center gap-3 rounded-xl border border-dashed px-3 py-2 text-sm text-muted-foreground">
        <span className="min-w-0 flex-1">{t('Can\'t find it? Open this page in Safari.')}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-muted px-3 font-medium text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {copied ? <Check aria-hidden="true" className="size-4 text-green-600 dark:text-green-400" /> : <Copy aria-hidden="true" className="size-4" />}
          {copied ? t('Copied') : t('Copy link')}
        </button>
      </div>
    </div>
  );
}

function Step({ number, icon, children }: { number: number; icon?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-xl bg-muted px-3 py-3">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{number}</span>
      <span className="min-w-0 flex-1">{children}</span>
      {icon && <span className="shrink-0 text-muted-foreground">{icon}</span>}
    </li>
  );
}
