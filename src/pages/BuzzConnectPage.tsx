import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, Check, Copy, FileUp, Link2, Monitor, Network, QrCode, RefreshCw, ScanLine, Share2, ShieldCheck, Smartphone } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import QRCode from 'qrcode';

import { PageHeader } from '@/components/PageHeader';
import { ScanPairingDialog } from '@/components/buzz-connect/ScanPairingDialog';
import { TransferList, type Queued, type ReceivedFile, type Row } from '@/components/buzz-connect/TransferList';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useWakeLock } from '@/hooks/useWakeLock';
import { groupCode } from '@/lib/buzz-connect/format';
import { FINISHED, MAX_FILE_BYTES, PAIRING_DECLINED, PAIRING_EXPIRED, PEER_LEFT, WebConnectSession, type SessionView, type TransferView } from '@/lib/buzz-connect/session';
import { CONNECT_PATH, inviteCode, readInvite, type Invite } from '@/lib/buzz-connect/signaling';
import { formatClock } from '@/lib/format';
import { hapticTick } from '@/lib/haptics';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const panel = 'space-y-5 rounded-3xl border bg-card p-4 sm:p-6';
const input = 'min-h-12 w-full min-w-0 rounded-xl border bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring';
/** Received files wait in memory until saved and discarded. Past this, each new file asks first. */
const AUTO_ACCEPT_LIMIT = 512 * 1024 * 1024;
const INVITE_HASH = /(?:^|#)bc1\./;

function DeviceLink({ pairing }: { pairing: boolean }) {
  const tile = 'grid size-14 place-items-center rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-300';
  return (
    <div className="flex items-center justify-center gap-3" aria-hidden="true">
      <span className={tile}><Smartphone className="size-7" /></span>
      <span className="flex w-14 items-center justify-between">
        {[0, 1, 2].map(dot => (
          <span
            key={dot}
            className={cn('size-1.5 rounded-full bg-amber-500/70', pairing && 'motion-safe:animate-pulse')}
            style={pairing ? { animationDelay: `${dot * 200}ms` } : undefined}
          />
        ))}
      </span>
      <span className={tile}><Monitor className="size-7" /></span>
    </div>
  );
}

/** Folders cannot be sent; only the files in a drop or a paste are kept. */
function droppedFiles(data: DataTransfer): { files: File[]; folders: boolean } {
  const files: File[] = [];
  let folders = false;
  for (const item of Array.from(data.items)) {
    if (item.kind !== 'file') continue;
    if (item.webkitGetAsEntry?.()?.isDirectory) { folders = true; continue; }
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return { files, folders };
}

export default function BuzzConnectPage() {
  useSeoMeta({ title: 'Buzz Connect · nostr.buzz', robots: 'noindex' });
  const location = useLocation();
  const [view, setView] = useState<SessionView | null>(null);
  const [link, setLink] = useState('');
  const [qr, setQr] = useState('');
  const [expires, setExpires] = useState(0);
  const [clock, setClock] = useState(0);
  const [note, setNote] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [scanning, setScanning] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [pairCode, setPairCode] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [received, setReceived] = useState<Record<string, ReceivedFile>>({});
  const [autoAccept, setAutoAccept] = useState(false);
  const [dragging, setDragging] = useState(false);
  const session = useRef<WebConnectSession | null>(null);
  const queueRef = useRef<Queued[]>([]);
  const receivedRef = useRef<Record<string, ReceivedFile>>({});
  const autoAcceptRef = useRef(false);
  const lastPhase = useRef<SessionView['phase'] | undefined>(undefined);
  const lastEvent = useRef('');
  const samples = useRef(new Map<string, { at: number; bytes: number; speed?: number }>());
  const picker = useRef<HTMLInputElement>(null);
  const native = window.nostrBuzzDesktop?.connect;
  const supported = typeof RTCPeerConnection === 'function' && window.isSecureContext;
  // Phones scan the code a computer shows; a computer usually shows it.
  const phone = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const canShareLink = phone && typeof navigator.share === 'function';

  const phase = view?.phase;
  const active = !!view && phase !== 'closed' && phase !== 'error';
  const connected = phase === 'connected';
  const expired = !!link && phase === 'error' && view?.error === PAIRING_EXPIRED;
  const showInvite = !!link && phase === 'waiting';
  const current = view?.transfer && !FINISHED.has(view.transfer.phase) ? view.transfer : undefined;
  const busy = !!current && current.phase !== 'offer';
  const remaining = expires ? Math.max(0, expires - clock / 1000) : 0;
  const error = phase === 'error' && view?.error && !expired ? t(view.error) : '';
  const clearable = rows.some(row => FINISHED.has(row.phase) && !received[row.id]);
  const keeping = Object.keys(received).length > 0;

  useWakeLock(active);

  useEffect(() => {
    return () => {
      const open = session.current;
      session.current = null;
      open?.close();
      for (const file of Object.values(receivedRef.current)) URL.revokeObjectURL(file.url);
    };
  }, []);

  // The countdown under the code.
  useEffect(() => {
    if (!showInvite) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [showInvite]);

  // Leaving now would drop the file on the way.
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  function setQueueItems(items: Queued[]) {
    queueRef.current = items;
    setQueue(items);
  }

  function changeAutoAccept(value: boolean) {
    autoAcceptRef.current = value;
    setAutoAccept(value);
  }

  /** Speed is smoothed, so the time left does not jump with every chunk. */
  function withSpeed(transfer: TransferView): Row {
    if (transfer.phase !== 'sending' && transfer.phase !== 'receiving') {
      samples.current.delete(transfer.id);
      return transfer;
    }
    const now = performance.now();
    const sample = samples.current.get(transfer.id);
    if (!sample) {
      samples.current.set(transfer.id, { at: now, bytes: transfer.bytes });
      return transfer;
    }
    if (now - sample.at < 500) return { ...transfer, speed: sample.speed };
    const rate = (transfer.bytes - sample.bytes) / ((now - sample.at) / 1000);
    const speed = sample.speed === undefined ? rate : sample.speed * 0.7 + rate * 0.3;
    samples.current.set(transfer.id, { at: now, bytes: transfer.bytes, speed });
    return { ...transfer, speed };
  }

  function upsert(row: Row) {
    setRows(previous => {
      const index = previous.findIndex(item => item.id === row.id);
      if (index === -1) return [row, ...previous];
      const next = previous.slice();
      next[index] = row;
      return next;
    });
  }

  function sendNext(next = session.current) {
    if (!next || session.current !== next || !next.idle) return;
    const [item, ...rest] = queueRef.current;
    if (!item) return;
    try {
      next.offer(item.file, rest.length);
      setQueueItems(rest);
    } catch {
      // Still busy, or the connection just dropped: the file stays queued until the next update.
    }
  }

  function transferEvent(next: WebConnectSession, transfer: TransferView) {
    if (transfer.phase === 'offer') {
      hapticTick();
      setAnnouncement(tf('Incoming file: {name}', { name: transfer.name }));
      const held = Object.values(receivedRef.current).reduce((sum, file) => sum + file.blob.size, 0);
      if (autoAcceptRef.current && held + transfer.size <= AUTO_ACCEPT_LIMIT) {
        window.setTimeout(() => { if (session.current === next) next.accept(); }, 0);
      }
    } else if (transfer.phase === 'complete') {
      if (transfer.direction === 'incoming') hapticTick();
      setAnnouncement(tf(transfer.direction === 'incoming' ? 'Received {name}' : 'Sent {name}', { name: transfer.name }));
    } else if (transfer.phase === 'expired' && queueRef.current.length) {
      // Nobody is answering on the other side: do not keep offering one file after another.
      setQueueItems([]);
      setNote(t('No answer. Sending stopped.'));
    }
  }

  function handleView(next: WebConnectSession, update: SessionView) {
    if (session.current !== next) return;
    const before = lastPhase.current;
    lastPhase.current = update.phase;
    setView(update);
    if (update.phase !== before) {
      if (update.phase === 'connected') {
        hapticTick();
        setNote('');
        setAnnouncement(t('Connected'));
      } else if (update.phase === 'approval') {
        hapticTick();
        setNote('');
        setAnnouncement(t('Pairing request'));
      } else if (update.phase === 'closed' && before === 'connected') {
        setAnnouncement(t('Disconnected'));
      }
    }
    const transfer = update.transfer;
    if (transfer) {
      upsert(withSpeed(transfer));
      const key = `${transfer.id}:${transfer.phase}`;
      if (key !== lastEvent.current) {
        lastEvent.current = key;
        transferEvent(next, transfer);
      }
    }
    if (update.phase === 'closed' || update.phase === 'error') {
      // Never send what is left to whichever device pairs next.
      setQueueItems([]);
      samples.current.clear();
    } else if (next.idle && queueRef.current.length) {
      window.setTimeout(() => sendNext(next), 0);
    }
  }

  function handleFile(next: WebConnectSession, id: string, name: string, blob: Blob) {
    if (session.current !== next) return;
    receivedRef.current = { ...receivedRef.current, [id]: { id, name, blob, url: URL.createObjectURL(blob) } };
    setReceived(receivedRef.current);
  }

  function start(invite?: Invite) {
    if (!supported) return;
    const previous = session.current;
    session.current = null;
    previous?.close();
    setQueueItems([]);
    // The old connection's callbacks are ignored from here on: nothing left on its list may still look alive.
    setRows(previous => previous.map(row => (FINISHED.has(row.phase) ? row : { ...row, phase: 'failed' })));
    changeAutoAccept(false);
    lastPhase.current = undefined;
    setNote('');
    setLink('');
    setQr('');
    setExpires(0);
    setScanning(false);
    setLinkOpen(false);
    setPairCode('');
    setView({ phase: 'waiting' });
    // Do not leave the invitation secret in navigation history after joining.
    if (INVITE_HASH.test(window.location.hash)) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
    const next: WebConnectSession = new WebConnectSession(
      invite,
      update => handleView(next, update),
      (id, name, blob) => handleFile(next, id, name, blob),
    );
    session.current = next;
    if (!invite) {
      const url = window.location.origin + CONNECT_PATH + '#' + inviteCode(next.invite);
      setLink(url);
      setExpires(next.invite.expires);
      setClock(Date.now());
      void QRCode.toDataURL(url, { width: 320, margin: 2, errorCorrectionLevel: 'M' })
        .then(image => { if (session.current === next) setQr(image); })
        .catch(() => { if (session.current === next) setNote(t('QR unavailable. Copy the link instead.')); });
    }
    void next.start().catch(() => {
      if (session.current === next) {
        next.close();
        setNote(t('Could not start pairing. Try again.'));
      }
    });
  }

  function joinCode(code: string) {
    const invite = readInvite(code, window.location.origin);
    if (!invite) {
      setNote(t('This code expired or is not valid. Make a new one on the other device.'));
      return;
    }
    start(invite);
  }

  function cancelPairing() {
    const open = session.current;
    session.current = null;
    open?.close();
    setView(null);
    setLink('');
    setQr('');
  }

  function addFiles(files: File[], folders = false) {
    if (!files.length && !folders) return;
    if (!session.current || lastPhase.current !== 'connected') {
      setNote(t('Connect a device first.'));
      return;
    }
    const fits = files.filter(file => file.size <= MAX_FILE_BYTES);
    setNote(fits.length < files.length ? t('Files over 128 MB were skipped.') : folders ? t('Folders can’t be sent. Choose the files in them.') : '');
    if (!fits.length) return;
    setQueueItems([...queueRef.current, ...fits.map(file => ({ key: crypto.randomUUID(), file }))]);
    sendNext();
  }

  function discard(id: string) {
    const file = receivedRef.current[id];
    if (file) URL.revokeObjectURL(file.url);
    const rest = { ...receivedRef.current };
    delete rest[id];
    receivedRef.current = rest;
    setReceived(rest);
    setRows(previous => previous.filter(row => row.id !== id));
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setNote(t('Link copied.'));
    } catch {
      setNote(t('Could not copy the link.'));
    }
  }

  async function openDesktop() {
    try { await native?.open(); }
    catch { setNote(t('Could not open the desktop mesh. Update your desktop app and try again.')); }
  }

  // Opened from the code's link (a phone camera does this): join right away.
  const hash = location.hash;
  const joinFromLink = useEffectEvent((code: string) => {
    if (!active) joinCode(code);
  });
  useEffect(() => {
    if (!INVITE_HASH.test(hash)) return;
    const timer = window.setTimeout(() => joinFromLink(hash.slice(1)), 0);
    return () => window.clearTimeout(timer);
  }, [hash]);

  // Drop files anywhere on the page, or paste them. A pasted pairing link joins.
  const onDrop = useEffectEvent((data: DataTransfer) => {
    const { files, folders } = droppedFiles(data);
    addFiles(files, folders);
  });
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    const data = event.clipboardData;
    if (!data) return;
    if (connected && data.files.length) {
      event.preventDefault();
      const { files, folders } = droppedFiles(data);
      addFiles(files, folders);
      return;
    }
    const target = event.target;
    if (active || (target instanceof Element && target.closest('input, textarea, [contenteditable]'))) return;
    const text = data.getData('text/plain').trim();
    if (INVITE_HASH.test(text)) {
      event.preventDefault();
      joinCode(text);
    }
  });
  useEffect(() => {
    let depth = 0;
    const carriesFiles = (event: DragEvent) => !!event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files');
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth++;
      setDragging(true);
    };
    const over = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      // Without this the browser opens the file and the connection is gone.
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      if (event.dataTransfer) onDrop(event.dataTransfer);
    };
    const paste = (event: ClipboardEvent) => onPaste(event);
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, []);

  const showCode = (
    <Button
      key="show"
      variant={phone ? 'outline' : 'default'}
      className="h-auto min-h-16 justify-start gap-3 rounded-2xl px-4 py-3 text-start whitespace-normal"
      onClick={() => start()}
      disabled={!supported}
    >
      <QrCode className="size-6" />
      <span className="flex flex-col">
        <span className="text-base font-semibold">{t('Show code')}</span>
        <span className="text-xs font-normal opacity-80">{t('The other device scans it')}</span>
      </span>
    </Button>
  );
  const scanCode = (
    <Button
      key="scan"
      variant={phone ? 'default' : 'outline'}
      className="h-auto min-h-16 justify-start gap-3 rounded-2xl px-4 py-3 text-start whitespace-normal"
      onClick={() => setScanning(true)}
      disabled={!supported}
    >
      <ScanLine className="size-6" />
      <span className="flex flex-col">
        <span className="text-base font-semibold">{t('Scan code')}</span>
        <span className="text-xs font-normal opacity-80">{t('Shown on the other device')}</span>
      </span>
    </Button>
  );

  return (
    <div className="min-h-full bg-background text-foreground">
      <PageHeader className="safe-sides sticky top-0 z-10 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex min-h-16 max-w-3xl items-center gap-3 px-4 md:px-8">
          <Link to="/more" className="grid size-11 place-items-center rounded-full hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" aria-label={t('Back')}>
            <ArrowLeft className="size-5" aria-hidden="true" />
          </Link>
          <span className="grid size-10 place-items-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300"><Network className="size-6" aria-hidden="true" /></span>
          <h1 className="text-2xl font-bold">Buzz Connect</h1>
        </div>
      </PageHeader>
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-6 md:px-8">
        <p className="sr-only" role="status" aria-live="polite">{announcement}</p>

        {connected ? (
          <section className="flex items-center gap-3 rounded-3xl border bg-card p-3 sm:p-4" aria-label={t('Connection')}>
            <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"><Link2 className="size-5" aria-hidden="true" /></span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{t('Connected')}</p>
              <p className="flex items-center gap-1 text-sm text-muted-foreground"><ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />{t('Direct and encrypted')}</p>
            </div>
            <Button variant="outline" className="h-10 rounded-full" onClick={() => session.current?.close()}>{t('Disconnect')}</Button>
          </section>
        ) : showInvite || expired ? (
          <section className={cn(panel, 'text-center')} aria-labelledby="pair-title">
            <div className="space-y-1">
              <h2 id="pair-title" className="font-display text-2xl font-semibold">{expired ? t('Code expired') : t('Scan this code')}</h2>
              <p className="text-muted-foreground">{expired ? t('Make a new one to pair.') : t('On the other device, open Buzz Connect and tap Scan code.')}</p>
            </div>
            <div className="relative mx-auto w-full max-w-64">
              {qr ? (
                <img src={qr} width={320} height={320} alt={t('Pairing code')} className={cn('w-full rounded-2xl bg-white p-1 shadow-sm ring-1 ring-black/5 motion-safe:transition', expired && 'opacity-15 blur-sm')} />
              ) : (
                <Skeleton className="aspect-square w-full rounded-2xl" />
              )}
              {expired && (
                <div className="absolute inset-0 grid place-items-center">
                  <Button className="h-12 rounded-full px-6 text-base" onClick={() => start()}><RefreshCw />{t('New code')}</Button>
                </div>
              )}
            </div>
            {!expired && (
              <>
                <p className="text-sm text-muted-foreground tabular-nums">{tf('Expires in {time}', { time: formatClock(Math.ceil(remaining)) })}</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="outline" className="h-10 rounded-full" onClick={() => void copyLink()}><Copy />{t('Copy link')}</Button>
                  {canShareLink && <Button variant="outline" className="h-10 rounded-full" onClick={() => void navigator.share({ url: link }).catch(() => undefined)}><Share2 />{t('Share link')}</Button>}
                </div>
              </>
            )}
            <Button variant="ghost" className="h-11 w-full rounded-full" onClick={cancelPairing}>{t('Cancel')}</Button>
          </section>
        ) : active ? (
          <section className={panel} aria-labelledby="pair-title">
            <DeviceLink pairing />
            <div className="space-y-1 text-center">
              <h2 id="pair-title" className="font-display text-2xl font-semibold">
                {phase === 'approval' ? t('Same code on both screens?') : phase === 'negotiating' ? t('Connecting…') : t('Check the other screen')}
              </h2>
              <p className="text-muted-foreground">
                {phase === 'approval' ? t('Connect only if the codes match.') : phase === 'negotiating' ? t('Almost there.') : t('Confirm there that the codes match.')}
              </p>
            </div>
            {view?.code ? (
              <p dir="ltr" className="rounded-2xl bg-muted px-4 py-4 text-center font-mono text-3xl font-bold tracking-[0.2em] tabular-nums">{groupCode(view.code)}</p>
            ) : (
              <Skeleton className="h-[4.5rem] w-full rounded-2xl" />
            )}
            {phase === 'approval' ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <Button className="h-12 rounded-full text-base" onClick={() => void session.current?.approve()}><Check />{t('Codes match')}</Button>
                <Button variant="outline" className="h-12 rounded-full text-base" onClick={() => void session.current?.decline()}>{t('Decline')}</Button>
              </div>
            ) : (
              <Button variant="ghost" className="h-11 w-full rounded-full" onClick={cancelPairing}>{t('Cancel')}</Button>
            )}
          </section>
        ) : (
          <section className={panel} aria-labelledby="pair-title">
            <DeviceLink pairing={false} />
            <div className="space-y-1 text-center">
              <h2 id="pair-title" className="font-display text-2xl font-semibold">{t('Send files between devices')}</h2>
              <p className="text-muted-foreground">{t('Direct and encrypted. Nothing is uploaded.')}</p>
            </div>
            {!supported && <p role="alert" className="text-sm text-destructive">{t('Direct transfer is unavailable in this browser. Try a current version of Safari or Chrome.')}</p>}
            {error && (
              <div role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm">
                <p className="font-medium text-destructive">{error}</p>
                {view?.error && ![PAIRING_DECLINED, PAIRING_EXPIRED, PEER_LEFT].includes(view.error) && (
                  <p className="mt-1 text-muted-foreground">{t('Tip: put both devices on the same Wi-Fi.')}</p>
                )}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">{phone ? [scanCode, showCode] : [showCode, scanCode]}</div>
            {linkOpen ? (
              <div className="space-y-2">
                <label htmlFor="pair-link" className="text-sm font-medium">{t('Pairing link')}</label>
                <div className="flex gap-2">
                  <input
                    id="pair-link"
                    className={input}
                    value={pairCode}
                    onChange={event => {
                      const value = event.target.value;
                      setPairCode(value);
                      if (readInvite(value, window.location.origin)) joinCode(value);
                    }}
                    autoFocus
                    dir="ltr"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="https://nostr.buzz/buzz-connect#bc1…"
                  />
                  <Button className="h-12 rounded-xl px-5" onClick={() => joinCode(pairCode)} disabled={!supported || !pairCode.trim()}>{t('Join')}</Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="mx-auto block min-h-11 rounded-full px-4 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => setLinkOpen(true)}
              >
                {t('Have a link? Paste it')}
              </button>
            )}
          </section>
        )}

        {note && <p role="status" className="rounded-2xl bg-muted px-4 py-3 text-center text-sm break-words">{note}</p>}

        {(connected || rows.length > 0) && (
          <section className={panel} aria-labelledby="files-title">
            <div className="flex items-center justify-between gap-3">
              <h2 id="files-title" className="text-xl font-semibold">{t('Files')}</h2>
              {clearable && (
                <Button variant="ghost" className="h-9 rounded-full text-muted-foreground" onClick={() => setRows(previous => previous.filter(row => !FINISHED.has(row.phase) || receivedRef.current[row.id]))}>
                  {t('Clear')}
                </Button>
              )}
            </div>
            {connected && (
              <>
                <input type="file" multiple className="hidden" ref={picker} onChange={event => { addFiles(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ''; }} />
                <button
                  type="button"
                  onClick={() => picker.current?.click()}
                  className="flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-amber-500/40 bg-amber-500/5 px-4 py-6 text-center motion-safe:transition-colors hover:border-amber-500/70 hover:bg-amber-500/10 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="grid size-12 place-items-center rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-300"><FileUp className="size-6" aria-hidden="true" /></span>
                  <span className="text-base font-semibold">{t('Choose files')}</span>
                  <span className="text-sm text-muted-foreground">{phone ? t('Up to 128 MB each') : t('Or drop them here. Up to 128 MB each.')}</span>
                </button>
                <div className="flex items-center justify-between gap-4">
                  <label htmlFor="auto-accept" className="text-sm">
                    <span className="block font-medium">{t('Accept files automatically')}</span>
                    <span className="block text-muted-foreground">{t('Only from this device, until you disconnect')}</span>
                  </label>
                  <Switch id="auto-accept" checked={autoAccept} onCheckedChange={changeAutoAccept} />
                </div>
              </>
            )}
            <TransferList
              rows={rows}
              queue={queue}
              received={received}
              onAccept={() => session.current?.accept()}
              onAcceptAll={() => { changeAutoAccept(true); session.current?.accept(); }}
              onDecline={() => session.current?.reject()}
              onCancel={id => session.current?.cancel(id)}
              onUnqueue={key => setQueueItems(queueRef.current.filter(item => item.key !== key))}
              onDismiss={id => setRows(previous => previous.filter(row => row.id !== id))}
              onDiscard={discard}
            />
            {keeping && <p className="text-xs text-muted-foreground">{t('Save files before you leave. Open only files you trust.')}</p>}
          </section>
        )}

        <p className="flex items-start justify-center gap-1.5 px-1 text-center text-xs text-muted-foreground">
          <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {t('Files go straight from device to device, encrypted.')}
        </p>

        {native && (
          <section className={panel}>
            <h2 className="text-lg font-semibold">{t('Desktop mesh')}</h2>
            <p className="text-sm text-muted-foreground">{t('Use the bundled Noscat engine for persistent computer-to-computer mesh connections and larger files.')}</p>
            <Button variant="outline" className="w-full" onClick={() => void openDesktop()}><Network className="size-4" />{t('Open desktop mesh')}</Button>
          </section>
        )}
      </main>

      <ScanPairingDialog open={scanning} onOpenChange={setScanning} onInvite={invite => start(invite)} />

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-background/80 p-6 backdrop-blur-sm" aria-hidden="true">
          <div className="grid w-full max-w-md place-items-center gap-3 rounded-3xl border-2 border-dashed border-amber-500 bg-card px-6 py-12 text-center shadow-lg">
            <FileUp className="size-10 text-amber-600 dark:text-amber-300" />
            <p className="text-lg font-semibold">{connected ? t('Drop to send') : t('Connect a device first.')}</p>
          </div>
        </div>
      )}
    </div>
  );
}
