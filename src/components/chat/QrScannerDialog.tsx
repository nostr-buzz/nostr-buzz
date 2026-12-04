import {
  Check,
  Copy,
  ExternalLink,
  MessageCircle,
  ScanLine,
  Share2,
} from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { QrScanner } from '@/components/QrScanner';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useWallet } from '@/hooks/useWallet';
import { useToast } from '@/hooks/useToast';
import { conversationIdFromParticipants, conversationRoute } from '@/lib/dm/conversation';
import { displayName, shortNpub } from '@/lib/format';
import { hapticTick } from '@/lib/haptics';
import { parseScannedCode } from '@/lib/qr';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
type Tab = 'scan' | 'code';

interface QrScannerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Which side to show first. */
  initialTab?: Tab;
}

/** Scan a destination or share your own profile code. */
export function QrScannerDialog({ open, onOpenChange, initialTab = 'scan' }: QrScannerDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent flush className="flex h-[min(44rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden sm:max-w-md">
        {open && <Panel initialTab={initialTab} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Panel({ initialTab, onDone }: { initialTab: Tab; onDone: () => void }) {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [found, setFound] = useState<string>();

  const [website, setWebsite] = useState<string>();
  const { configured, setIncomingScan } = useWallet();

  const onText = (text: string) => {
    const code = parseScannedCode(text);
    if (code.type === 'unsupported') return code.message;
    if (code.type === 'connect' && configured) return t('This code connects a wallet. A wallet is already set up for this account.');
    hapticTick();
    switch (code.type) {
      case 'profile':
        setFound(code.pubkey);
        break;
      case 'website':
        setWebsite(code.url);
        break;
      case 'route':
        onDone();
        void navigate(code.path);
        break;
      case 'payment':
      case 'connect':
        setIncomingScan(code);
        onDone();
        void navigate('/wallet');
        break;
    }
  };

  const openChat = (pubkey: string) => {
    if (!user) return;
    navigate(conversationRoute(conversationIdFromParticipants([pubkey], user.pubkey)));
    onDone();
  };

  return (
    <>
      <DialogHeader className="border-b px-5 pt-5 pb-4 text-start">
        <DialogTitle className="font-display text-xl">{tab === 'scan' ? t('Scan a QR code') : t('My code')}</DialogTitle>
        <DialogDescription>
          {tab === 'scan' ? t('Scan a profile, post, invite, wallet code or web link.') : t('Others scan this to chat with you.')}
        </DialogDescription>
        <div role="tablist" aria-label={t('QR code')} className="mt-3 grid grid-cols-2 gap-1 rounded-full bg-muted p-1">
          {(['scan', 'code'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => {
                setTab(value);
                setFound(undefined);
                setWebsite(undefined);
              }}
              className={cn(
                'rounded-full py-1.5 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                tab === value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value === 'scan' ? t('Scan') : t('My code')}
            </button>
          ))}
        </div>
      </DialogHeader>

      {tab === 'code' ? (
        <MyCode />
      ) : website ? (
        <>
          <DialogBody className="flex flex-col items-center justify-center-safe gap-3 px-6 text-center">
            <ExternalLink aria-hidden="true" className="size-8 text-primary" />
            <h3 className="font-display text-xl font-bold">{t('Website link')}</h3>
            <p dir="ltr" className="max-w-full font-semibold wrap-anywhere">{new URL(website).host}</p>
            <p dir="ltr" className="max-w-full text-sm text-muted-foreground wrap-anywhere">{website}</p>
          </DialogBody>
          <DialogFooter className="px-4 pb-4">
            <Button variant="outline" onClick={() => setWebsite(undefined)}>{t('Scan another')}</Button>
            <Button asChild><a href={website} target="_blank" rel="noopener noreferrer" onClick={onDone}>{t('Open website')}{' '}<ExternalLink /></a></Button>
          </DialogFooter>
        </>
      ) : found ? (
        <Found pubkey={found} isMe={found === user?.pubkey} onChat={() => openChat(found)} onRescan={() => setFound(undefined)} />
      ) : (
        <QrScanner onText={onText} />
      )}
    </>
  );
}

/* ---------------------------------- result --------------------------------- */

function Found({ pubkey, isMe, onChat, onRescan }: { pubkey: string; isMe: boolean; onChat: () => void; onRescan: () => void }) {
  const author = useAuthor(pubkey);
  const metadata = author.data?.metadata;

  return (
    <>
      <DialogBody className="flex flex-col items-center justify-center-safe gap-1 px-6 py-4 text-center">
        <div className="relative">
          <UserAvatar pubkey={pubkey} className="size-28 text-4xl" />
          <span className="absolute -end-1 -bottom-1 flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground ring-4 ring-background">
            <Check className="size-5" />
          </span>
        </div>
        <h3 className="mt-4 max-w-full truncate font-display text-2xl font-bold" dir="auto">
          {displayName(pubkey, metadata)}
        </h3>
        <p className="max-w-full truncate text-sm text-muted-foreground">{isMe ? t('This is your code') : metadata?.nip05 || shortNpub(pubkey)}</p>
      </DialogBody>
      <DialogFooter className="items-center px-4 pb-4 sm:justify-center">
        <div className="flex w-full max-w-xs flex-col gap-2">
          <Button className="h-12 rounded-xl text-base" onClick={onChat} autoFocus>
            <MessageCircle /> {isMe ? t('Saved messages') : t('Message')}
          </Button>
          <Button variant="ghost" className="h-11 rounded-xl" onClick={onRescan}>
            <ScanLine /> {t('Scan another')}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

/* --------------------------------- my code --------------------------------- */

function MyCode() {
  const { user, metadata } = useCurrentUser();
  const { toast } = useToast();
  if (!user) return null;

  const npub = nip19.npubEncode(user.pubkey);
  const name = displayName(user.pubkey, metadata);
  const link = `${window.location.origin}/${npub}`;
  const canShare = typeof navigator.share === 'function';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(npub);
      toast({ title: t('npub copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  return (
    <>
      <DialogBody className="flex flex-col items-center justify-center-safe px-6 pt-10 pb-4 text-center">
        <div className="relative max-w-full shrink-0 rounded-3xl bg-white p-4 pt-10 shadow-sm ring-1 ring-black/5">
          <UserAvatar pubkey={user.pubkey} className="absolute -top-8 left-1/2 size-16 -translate-x-1/2 text-xl ring-4 ring-white" />
          <QRCodeCanvas value={`nostr:${npub}`} size={220} />
          <p className="mt-2 max-w-[220px] truncate font-display text-lg font-bold text-stone-950" dir="auto">
            {name}
          </p>
        </div>
        <p className="mt-4 font-mono text-xs text-muted-foreground">{shortNpub(user.pubkey)}</p>
      </DialogBody>
      <DialogFooter className="items-center px-4 pb-4 sm:justify-center">
        <div className="flex gap-2">
          <Button variant="outline" className="rounded-full" onClick={() => void copy()}>
            <Copy /> {t('Copy npub')}
          </Button>
          {canShare && (
            <Button variant="outline" className="rounded-full" onClick={() => void navigator.share({ title: name, url: link }).catch(() => undefined)}>
              <Share2 /> {t('Share')}
            </Button>
          )}
        </div>
      </DialogFooter>
    </>
  );
}
