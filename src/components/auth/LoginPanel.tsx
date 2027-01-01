import {
  AlertCircle, Check, ClipboardPaste, Copy, ExternalLink, Eye, EyeOff, FileUp, KeyRound, LifeBuoy, Link2, Loader2, Lock,
  Puzzle, QrCode, ScanLine, Smartphone,
} from 'lucide-react';
import { Tabs } from 'radix-ui';
import { type DragEvent, type FormEvent, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';

import { UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { DialogBody, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageTabsList, PageTabsTrigger } from '@/components/ui/tabs';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { useAuthor } from '@/hooks/useAuthor';
import {
  generateNostrConnectParams,
  generateNostrConnectURI,
  type NostrConnectParams,
  type NostrConnectStatus,
  useLoginActions,
} from '@/hooks/useLoginActions';
import { hasAndroidSigner } from '@/lib/androidSigner';
import { displayName } from '@/lib/format';
import { direction, t } from '@/lib/i18n';
import { markKeySaved, nsecPubkey } from '@/lib/keyBackup';
import { decryptLoginKey, findKeyInText, keyFromWords, readLoginInput } from '@/lib/loginInput';
import { cn } from '@/lib/utils';
import { lazy } from '@/lib/lazy';

const QrScanner = lazy(() => import('@/components/QrScanner').then((module) => ({ default: module.QrScanner })));

type Method = 'key' | 'signer';

/** A phone or tablet, where a signer app opens from a link instead of a scanned code. */
function isMobileDevice(): boolean {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function hasExtension(): boolean {
  const provider: unknown = (window as { nostr?: unknown }).nostr;
  return !!provider && typeof (provider as { getPublicKey?: unknown }).getPublicKey === 'function';
}

function Or() {
  return (
    <div className="flex items-center gap-3 text-xs font-medium tracking-wide text-muted-foreground uppercase" aria-hidden="true">
      <span className="h-px flex-1 bg-border" />
      {t('or')}
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** Every way back into an account: a browser extension, a key, or a signer app. */
export function LoginPanel({ open, onDone, onLost }: { open: boolean; onDone(): void; onLost(): void }) {
  const [extension] = useState(hasExtension);
  const [signerApp, setSignerApp] = useState(false);
  useEffect(() => {
    let gone = false;
    void hasAndroidSigner().then((there) => { if (!gone) setSignerApp(there); });
    return () => { gone = true; };
  }, []);

  const tabs: { value: Method; label: string; icon: typeof KeyRound }[] = [
    { value: 'key', label: t('Secret key'), icon: KeyRound },
    { value: 'signer', label: t('Signer app'), icon: Smartphone },
  ];

  return (
    <Tabs.Root defaultValue="key" dir={direction()} className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="shrink-0 space-y-4 pt-1">
        {(extension || signerApp) && (
          <>
            <ExtensionLogin app={signerApp} onDone={onDone} />
            <Or />
          </>
        )}
        <PageTabsList aria-label={t('How to log in')}>
          {tabs.map(({ value, label, icon: Icon }) => (
            <PageTabsTrigger key={value} value={value}>
              <Icon aria-hidden="true" className="size-4" /> {label}
            </PageTabsTrigger>
          ))}
        </PageTabsList>
      </div>
      {tabs.map(({ value }) => (
        <Tabs.Content
          key={value}
          value={value}
          className="flex min-h-0 flex-1 flex-col gap-4 data-[state=inactive]:hidden motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200"
        >
          {value === 'key' ? <KeyLogin onDone={onDone} onLost={onLost} /> : <SignerLogin open={open} onDone={onDone} />}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}

function ExtensionLogin({ app, onDone }: { app: boolean; onDone(): void }) {
  const login = useLoginActions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await (app ? login.androidSigner() : login.extension());
      onDone();
    } catch {
      setError(app ? t('The signer app did not allow it.') : t('The extension did not allow it.'));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" disabled={busy} onClick={() => void go()} className="h-12 w-full rounded-full text-base">
        {busy ? <Loader2 className="animate-spin" /> : app ? <Smartphone /> : <Puzzle />}
        {app ? t('Log in with your signer app') : t('Log in with extension')}
      </Button>
      {error && <ErrorLine>{error}</ErrorLine>}
    </div>
  );
}

/** Who a valid key belongs to, so people see the right account before logging in. */
function AccountPreview({ pubkey }: { pubkey: string }) {
  const author = useAuthor(pubkey);
  return (
    <div className="flex items-center gap-3 rounded-xl bg-muted/60 p-2.5 motion-safe:animate-in motion-safe:fade-in-0">
      <UserAvatar pubkey={pubkey} className="size-9" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{t('Logging in as')}</p>
        <p className="truncate font-semibold" dir="auto">{displayName(pubkey, author.data?.metadata)}</p>
      </div>
      <Check aria-hidden="true" className="size-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
    </div>
  );
}

function KeyLogin({ onDone, onLost }: { onDone(): void; onLost(): void }) {
  const login = useLoginActions();
  const [value, setValue] = useState('');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [canPaste] = useState(() => typeof navigator.clipboard?.readText === 'function');
  const input = useMemo(() => readLoginInput(value), [value]);

  const change = (next: string) => {
    setValue(next);
    setError('');
  };

  const logIn = (nsec: string) => {
    try {
      login.nsec(nsec);
      // The key came from the person, so they already keep a copy.
      const pubkey = nsecPubkey(nsec);
      if (pubkey) markKeySaved(pubkey);
      onDone();
    } catch {
      setError(t("Couldn't log in with this key."));
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    switch (input.kind) {
      case 'empty':
        setError(t('Enter your secret key.'));
        return;
      case 'public':
        setError(t('That is a public key (npub). Log in with your secret key (nsec).'));
        return;
      case 'invalid':
        setError(t('This is not a valid key.'));
        return;
      case 'bunker':
        setBusy(true);
        try {
          await login.bunker(input.uri);
          onDone();
        } catch {
          setError(t('Failed to connect. Check the bunker URI.'));
          setBusy(false);
        }
        return;
      case 'encrypted':
        if (!password) {
          setError(t('Enter the password for this key.'));
          return;
        }
        setBusy(true);
        try {
          logIn(await decryptLoginKey(input.ncryptsec, password));
        } catch {
          setError(t('Wrong password.'));
          setBusy(false);
        }
        return;
      case 'words':
        setBusy(true);
        try {
          logIn(await keyFromWords(input.words));
        } catch {
          setError(t('Check the words: one is wrong or missing.'));
          setBusy(false);
        }
        return;
      case 'nsec': {
        const { nsec } = input;
        setBusy(true);
        // A frame to show the busy state before the synchronous login.
        window.setTimeout(() => logIn(nsec), 30);
        return;
      }
    }
  };

  const paste = async () => {
    try {
      change((await navigator.clipboard.readText()).trim());
    } catch {
      setError(t('Could not paste. Paste it into the field instead.'));
    }
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const found = file.size <= 64 * 1024 ? findKeyInText(await file.text()) : undefined;
      if (found) change(found);
      else setError(t('File does not contain a valid secret key.'));
    } catch {
      setError(t('Failed to read file.'));
    }
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void readFile(event.dataTransfer.files[0]);
  };

  return (
    <form
      onSubmit={(event) => void submit(event)}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={drop}
      className="relative flex min-h-0 flex-1 flex-col gap-4"
    >
      {/* With a username beside it, password managers can fill in a key they keep. */}
      <input type="text" name="username" autoComplete="username" tabIndex={-1} aria-hidden="true" className="sr-only" />

      <DialogBody className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="login-key">{t('Your secret key')}</Label>
          {/* The key reads left to right (see index.css); its buttons sit at the end of the line. */}
          <div className="relative">
            <Input
              id="login-key"
              name="password"
              type={shown ? 'text' : 'password'}
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              value={value}
              onChange={(event) => change(event.target.value)}
              placeholder="nsec1…"
              aria-invalid={!!error}
              aria-describedby="login-key-hint"
              className={cn('h-12 rounded-xl font-mono text-base', canPaste && !value ? 'pr-22 rtl:pr-3 rtl:pl-22' : 'pr-12 rtl:pr-3 rtl:pl-12')}
            />
            <div className="absolute inset-y-0 right-1 flex items-center rtl:right-auto rtl:left-1">
              {canPaste && !value && (
                <Button type="button" variant="ghost" size="icon" onClick={() => void paste()} aria-label={t('Paste')} title={t('Paste')} className="rounded-lg text-muted-foreground">
                  <ClipboardPaste />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setShown((current) => !current)}
                aria-label={shown ? t('Hide key') : t('Show key')}
                title={shown ? t('Hide key') : t('Show key')}
                className="rounded-lg text-muted-foreground"
              >
                {shown ? <EyeOff /> : <Eye />}
              </Button>
            </div>
          </div>
        </div>

        {input.kind === 'encrypted' && (
          <div className="space-y-1.5 motion-safe:animate-in motion-safe:fade-in-0">
            <Label htmlFor="login-key-password" className="flex items-center gap-1.5">
              <Lock aria-hidden="true" className="size-3.5" /> {t('This key has a password')}
            </Label>
            <Input
              id="login-key-password"
              type="password"
              autoComplete="off"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setError('');
              }}
              placeholder={t('Key password')}
              className="h-12 rounded-xl text-base"
            />
          </div>
        )}

        <div id="login-key-hint" aria-live="polite" className="space-y-2">
          {error ? (
            <ErrorLine>{error}</ErrorLine>
          ) : input.kind === 'nsec' ? (
            <AccountPreview pubkey={input.pubkey} />
          ) : input.kind === 'bunker' ? (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Link2 aria-hidden="true" className="size-4" /> {t('Signer link. Your key stays in your signer.')}
            </p>
          ) : input.kind === 'words' ? (
            <p className="text-sm text-muted-foreground">{t('Seed words. They stay on this device.')}</p>
          ) : input.kind === 'empty' ? (
            <p className="text-sm text-muted-foreground">{t('Starts with nsec1. It stays on this device.')}</p>
          ) : null}
        </div>

        <input ref={fileRef} type="file" accept=".txt,.nsec,text/plain" hidden onChange={(event) => {
          void readFile(event.target.files?.[0]);
          event.target.value = '';
        }} />
      </DialogBody>

      <DialogFooter className="flex-col gap-2 sm:flex-col">
        <Button type="submit" disabled={busy || input.kind === 'empty'} className="h-12 w-full rounded-full text-base">
          {busy && <Loader2 className="animate-spin" />}
          {busy ? t('Logging in…') : t('Log in')}
        </Button>
        <Button type="button" variant="ghost" onClick={() => fileRef.current?.click()} className="h-11 w-full rounded-full text-muted-foreground">
          <FileUp /> {t('Open a key file')}
        </Button>
        <Button type="button" variant="ghost" onClick={onLost} className="h-11 w-full rounded-full text-muted-foreground">
          <LifeBuoy /> {t('Lost your key?')}
        </Button>
      </DialogFooter>

      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-2xl border-2 border-dashed border-primary bg-background/90 text-center motion-safe:animate-in motion-safe:fade-in-0">
          <p className="flex flex-col items-center gap-2 font-semibold">
            <FileUp aria-hidden="true" className="size-8 text-primary" /> {t('Drop your key file')}
          </p>
        </div>
      )}
    </form>
  );
}

interface ConnectSession {
  params: NostrConnectParams;
  uri: string;
}

function newSession(relays: string[], mobile: boolean): ConnectSession {
  const params = generateNostrConnectParams(relays);
  const uri = generateNostrConnectURI(params, {
    // A phone's signer app returns here once it approves.
    callback: mobile ? `${window.location.origin}/remoteloginsuccess` : undefined,
  });
  return { params, uri };
}

function SignerLogin({ open, onDone }: { open: boolean; onDone(): void }) {
  const login = useLoginActions();
  const [mobile] = useState(isMobileDevice);
  const [session, setSession] = useState(() => newSession(login.getRelayUrls(), mobile));
  const [status, setStatus] = useState<NostrConnectStatus | null>(null);
  const [error, setError] = useState('');
  const [showQr, setShowQr] = useState(!mobile);
  const [launched, setLaunched] = useState(false);
  const [copied, setCopied] = useState(false);
  const [bunker, setBunker] = useState('');
  const [bunkerBusy, setBunkerBusy] = useState(false);
  const [bunkerError, setBunkerError] = useState('');
  const [scanning, setScanning] = useState(false);

  // Fresh each render, read only in callbacks: a re-render must not restart the handshake.
  const latest = useRef({ login, onDone });
  useEffect(() => {
    latest.current = { login, onDone };
  });

  // Wait for a signer app to answer this session's code. Stops when the dialog closes or a new
  // code replaces it.
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    latest.current.login
      .nostrconnect(session.params, controller.signal, (next) => {
        if (!controller.signal.aborted) setStatus(next);
      })
      .then(() => {
        if (!controller.signal.aborted) latest.current.onDone();
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || (reason instanceof Error && reason.name === 'AbortError')) return;
        setStatus(null);
        setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => controller.abort();
  }, [session, open]);

  const retry = () => {
    setSession(newSession(login.getRelayUrls(), mobile));
    setStatus(null);
    setError('');
    setLaunched(false);
  };

  const launch = () => {
    setLaunched(true);
    window.location.href = session.uri;
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(session.uri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(t('Could not copy'));
    }
  };

  const connectBunker = async (uri: string) => {
    const value = uri.trim();
    if (!value.startsWith('bunker://')) {
      setBunkerError(t('A bunker link starts with bunker://'));
      return;
    }
    setBunkerBusy(true);
    setBunkerError('');
    try {
      await login.bunker(value);
      onDone();
    } catch {
      setBunkerError(t('Failed to connect. Check the bunker URI.'));
      setBunkerBusy(false);
    }
  };

  const scanned = (text: string): string | undefined => {
    const value = text.trim();
    if (value.startsWith('nostrconnect://')) return t('This code is for a signer to scan. Scan a bunker code.');
    if (!value.startsWith('bunker://')) return t('Not a bunker code.');
    setScanning(false);
    setBunker(value);
    void connectBunker(value);
    return undefined;
  };

  if (scanning) {
    return (
      <>
        <DialogBody className="flex flex-col">
          <div className="flex h-[min(24rem,55dvh)] flex-col overflow-hidden rounded-2xl">
            <Suspense fallback={<div className="grid flex-1 place-items-center bg-black"><Loader2 className="size-6 animate-spin text-white" /></div>}>
              <QrScanner onText={scanned} />
            </Suspense>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setScanning(false)} className="h-11 w-full rounded-full">
            {t('Cancel')}
          </Button>
        </DialogFooter>
      </>
    );
  }

  const waiting = status === 'getting-public-key'
    ? t('Almost there…')
    : launched ? t('Approve in your signer app') : t('Waiting for your signer…');

  return (
    <DialogBody className="space-y-4">
      {error ? (
        <div className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-center">
          <ErrorLine>{error}</ErrorLine>
          <Button type="button" variant="outline" onClick={retry} className="rounded-full">
            {t('Try again')}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {showQr && (
            <div className="mx-auto w-fit rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95">
              <QRCodeCanvas value={session.uri} size={208} className="rounded-lg" />
            </div>
          )}
          <p className="text-center text-sm text-muted-foreground">
            {showQr ? t('Scan with Amber, nsec.app or another signer app.') : t('Log in with Amber, nsec.app or another signer app.')}
          </p>
          <p role="status" className="flex items-center justify-center gap-2 text-sm font-medium">
            <Loader2 aria-hidden="true" className="size-4 animate-spin text-primary" /> {waiting}
          </p>
          {mobile && (
            <Button type="button" onClick={launch} className="h-12 w-full rounded-full text-base">
              <ExternalLink /> {t('Open signer app')}
            </Button>
          )}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => void copy()} className="h-11 flex-1 rounded-full">
              {copied ? <Check /> : <Copy />} {copied ? t('Copied') : t('Copy link')}
            </Button>
            {mobile && (
              <Button type="button" variant="outline" onClick={() => setShowQr((current) => !current)} className="h-11 flex-1 rounded-full">
                <QrCode /> {showQr ? t('Hide code') : t('Show code')}
              </Button>
            )}
          </div>
        </div>
      )}

      <Or />

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void connectBunker(bunker);
        }}
        className="space-y-2"
      >
        <Label htmlFor="login-bunker">{t('Have a bunker link?')}</Label>
        <div className="flex gap-2">
          <Input
            id="login-bunker"
            value={bunker}
            onChange={(event) => {
              setBunker(event.target.value);
              setBunkerError('');
            }}
            placeholder="bunker://…"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={!!bunkerError}
            className="h-11 rounded-xl font-mono"
          />
          <Button type="button" variant="outline" size="icon" onClick={() => setScanning(true)} aria-label={t('Scan a QR code')} title={t('Scan a QR code')} className="size-11 shrink-0 rounded-xl">
            <ScanLine />
          </Button>
        </div>
        {bunkerError && <ErrorLine>{bunkerError}</ErrorLine>}
        {bunker.trim() && (
          <Button type="submit" variant="secondary" disabled={bunkerBusy} className="h-11 w-full rounded-full">
            {bunkerBusy && <Loader2 className="animate-spin" />}
            {t('Connect')}
          </Button>
        )}
      </form>
    </DialogBody>
  );
}
