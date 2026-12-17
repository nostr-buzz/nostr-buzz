import { useEffect, useRef, useState } from 'react';
import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, Copy, Download, Eye, FileUp, FolderOpen, Link2, Monitor, Network, Smartphone, X } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import QRCode from 'qrcode';

import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { receivedImageType } from '@/lib/buzz-connect/receivedPreview';
import { CONNECT_PATH, inviteCode, readInvite, type Invite } from '@/lib/buzz-connect/signaling';
import { MAX_FILE_BYTES, WebConnectSession, type SessionView, type TransferView } from '@/lib/buzz-connect/session';

const panel = 'space-y-4 rounded-3xl border bg-card p-4 sm:p-6';
const input = 'min-h-12 w-full rounded-xl border bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring';
function formatBytes(bytes: number) {
  return bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' MiB'
    : bytes >= 1024 ? (bytes / 1024).toFixed(1) + ' KiB' : bytes + ' B';
}

function TransferStatus({ transfer }: { transfer: TransferView }) {
  const percent = transfer.phase === 'complete' ? 100 : transfer.size ? Math.min(100, Math.round(transfer.bytes / transfer.size * 100)) : 0;
  const labels: Record<TransferView['phase'], string> = {
    offer: t('Incoming file'), waiting: t('Waiting for approval'), sending: t('Sending'),
    receiving: t('Receiving'), verifying: t('Verifying on the other device'),
    complete: t('Verified'), rejected: t('Declined'), failed: t('Interrupted'),
  };
  return (
    <div className="space-y-2 rounded-2xl border bg-background p-4" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 break-all font-semibold">{transfer.name}</span>
        <span className="shrink-0 text-sm text-muted-foreground">{formatBytes(transfer.size)}</span>
      </div>
      <progress className="h-2 w-full accent-primary" max={100} value={percent} aria-label={t('Transfer progress')} />
      <div className="flex justify-between gap-2 text-sm">
        <span>{labels[transfer.phase]}</span>
        <span className="tabular-nums text-muted-foreground">{percent}%</span>
      </div>
    </div>
  );
}

type ReceivedFile = { name: string; url: string; blob: Blob };

function ReceivedFileCard({ file, onDiscard, onBusy }: {
  file: ReceivedFile;
  onDiscard: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [imageUrl, setImageUrl] = useState<string>();
  const [preview, setPreview] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ id: string; canOpen: boolean }>();
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const savingRef = useRef<AbortController | null>(null);
  const desktop = window.nostrBuzzDesktop;
  const bridge = desktop?.receivedFiles;

  useEffect(() => {
    let disposed = false;
    let url: string | undefined;
    void receivedImageType(file.blob).then(mime => {
      if (disposed || !mime) return;
      url = URL.createObjectURL(file.blob.slice(0, file.blob.size, mime));
      setImageUrl(url);
    }).catch(() => {});
    return () => {
      disposed = true;
      if (url) URL.revokeObjectURL(url);
      savingRef.current?.abort();
    };
  }, [file.blob]);

  async function save() {
    if (savingRef.current) return;
    if (!bridge) {
      setFailed(true);
      setMessage(t('Update the desktop app to save received files. You can still preview supported images here.'));
      return;
    }
    const controller = new AbortController();
    savingRef.current = controller;
    onBusy(true);
    setSaving(true);
    setFailed(false);
    setMessage('');
    try {
      const result = await bridge.save(file.name, file.blob, controller.signal);
      if (controller.signal.aborted) return;
      if (result === null) {
        setMessage(t('Save cancelled. The received file is still available.'));
      } else {
        setSaved(result);
        setMessage(t('File saved successfully.'));
      }
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true);
        setMessage(t('Could not save the file. Check the destination and try again.'));
      }
    } finally {
      savingRef.current = null;
      if (!controller.signal.aborted) {
        setSaving(false);
        onBusy(false);
      }
    }
  }

  async function openSaved(reveal: boolean) {
    if (!saved || !bridge) return;
    try {
      await (reveal ? bridge.reveal(saved.id) : bridge.open(saved.id));
    } catch {
      setFailed(true);
      setMessage(t('Could not locate the saved file. Save it again and try again.'));
    }
  }

  return (
    <section className={panel}>
      <h2 className="text-xl font-semibold">{t('Received file')}</h2>
      <p className="break-all font-medium">{file.name}</p>
      <p className="text-sm text-muted-foreground">{formatBytes(file.blob.size)} · {t('SHA-256 verified')}</p>
      {preview && imageUrl && !previewFailed && (
        <div className="rounded-xl border bg-muted/30 p-2">
          <img src={imageUrl} alt={file.name} className="mx-auto max-h-[60vh] max-w-full rounded-lg object-contain" onError={() => setPreviewFailed(true)} />
        </div>
      )}
      {previewFailed && <p role="status" className="text-sm text-muted-foreground">{t('This image could not be previewed. Save it and open it on your device.')}</p>}
      <div className="flex flex-wrap gap-2">
        {desktop ? (
          <Button onClick={() => void save()} disabled={saving}><Download className="size-4" />{saving ? t('Saving…') : t('Save file')}</Button>
        ) : (
          <Button asChild><a href={file.url} download={file.name}><Download className="size-4" />{t('Save file')}</a></Button>
        )}
        {imageUrl && !previewFailed && <Button variant="outline" aria-expanded={preview} onClick={() => setPreview(value => !value)}><Eye className="size-4" />{preview ? t('Hide preview') : t('Preview image')}</Button>}
        {saved && bridge && <>
          {saved.canOpen && <Button variant="outline" disabled={saving} onClick={() => void openSaved(false)}>{t('Open file')}</Button>}
          <Button variant="outline" disabled={saving} onClick={() => void openSaved(true)}><FolderOpen className="size-4" />{t('Show in folder')}</Button>
        </>}
        <Button variant="outline" onClick={onDiscard} disabled={saving}>{t('Discard')}</Button>
      </div>
      {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>{message}</p>}
      <p className="text-xs text-muted-foreground">{t('Save the file before leaving this page. Only open files you trust.')}</p>
    </section>
  );
}

export default function BuzzConnectPage() {
  useSeoMeta({ title: 'Buzz Connect · nostr.buzz', robots: 'noindex' });
  const location = useLocation();
  const [pairCode, setPairCode] = useState(() => location.hash.startsWith('#bc1.') ? location.hash.slice(1) : '');
  const [view, setView] = useState<SessionView | null>(null);
  const [link, setLink] = useState('');
  const [qr, setQr] = useState('');
  const [note, setNote] = useState('');
  const [received, setReceived] = useState<ReceivedFile | null>(null);
  const [savingReceived, setSavingReceived] = useState(false);
  const session = useRef<WebConnectSession | null>(null);
  const receivedUrl = useRef<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const native = window.nostrBuzzDesktop?.connect;
  const supported = typeof RTCPeerConnection === 'function' && window.isSecureContext;

  useEffect(() => {
    return () => {
      const active = session.current;
      session.current = null;
      active?.close();
      if (receivedUrl.current) URL.revokeObjectURL(receivedUrl.current);
    };
  }, []);

  const active = view && !['closed', 'error'].includes(view.phase);
  const connected = view?.phase === 'connected';
  const busy = view?.transfer && ['offer', 'waiting', 'sending', 'receiving', 'verifying'].includes(view.transfer.phase);
  const showInvite = !!link && view?.phase === 'waiting';
  const phaseText = view?.phase === 'connected' ? t('Connected · direct file transfer')
    : view?.phase === 'approval' ? t('Pairing request')
      : view?.phase === 'negotiating' ? t('Connecting devices…')
        : view?.phase === 'waiting' ? (link ? t('Waiting for your other device') : t('Waiting for approval on the other device'))
          : view?.phase === 'error' ? t('Connection interrupted') : t('Not connected');

  function forgetReceived() {
    if (receivedUrl.current) URL.revokeObjectURL(receivedUrl.current);
    receivedUrl.current = null;
    setReceived(null);
  }

  function start(invite?: Invite) {
    if (!supported) return;
    const previous = session.current;
    session.current = null;
    previous?.close();
    setNote('');
    setLink('');
    setQr('');
    setView({ phase: 'waiting' });
    // Do not leave the invitation secret in navigation history after joining.
    if (window.location.hash.startsWith('#bc1.')) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
    const next = new WebConnectSession(invite, update => {
      if (session.current === next) setView(update);
    }, (name, blob) => {
      if (session.current !== next) return;
      if (receivedUrl.current) URL.revokeObjectURL(receivedUrl.current);
      const url = URL.createObjectURL(blob);
      receivedUrl.current = url;
      setReceived({ name, url, blob });
    });
    session.current = next;
    if (!invite) {
      const url = window.location.origin + CONNECT_PATH + '#' + inviteCode(next.invite);
      setLink(url);
      void QRCode.toDataURL(url, { width: 288, margin: 3, errorCorrectionLevel: 'M' })
        .then(image => { if (session.current === next) setQr(image); })
        .catch(() => { if (session.current === next) setNote(t('QR unavailable. Copy the pairing link instead.')); });
    } else setPairCode('');
    void next.start().catch(() => {
      if (session.current === next) {
        next.close();
        setNote(t('Could not start pairing. Try again.'));
      }
    });
  }

  function join() {
    const invite = readInvite(pairCode, window.location.origin);
    if (!invite) { setNote(t('Invalid or expired pairing link. Ask the other device to create a new one.')); return; }
    start(invite);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setNote(t('Pairing link copied.'));
    } catch { setNote(t('Select and copy the pairing link manually.')); }
  }

  async function openDesktop() {
    try { await native?.open(); }
    catch { setNote(t('Could not open the desktop mesh. Update your desktop app and try again.')); }
  }

  function sendFile(file?: File) {
    if (!file) return;
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error(t('Choose a file up to 128 MiB.'));
      session.current?.offer(file);
      setNote('');
    } catch (error) { setNote(error instanceof Error ? error.message : t('Could not send file.')); }
  }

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
        <section className={panel}>
          <div className="flex items-center justify-center gap-4 text-amber-700 dark:text-amber-300" aria-hidden="true">
            <Smartphone className="size-10" />
            <Link2 className="size-6" />
            <Monitor className="size-10" />
          </div>
          <h2 className="text-center text-2xl font-semibold">{t('Phone & computer')}</h2>
          <p className="text-center text-sm text-muted-foreground">{t('Pair two devices and send files directly. No separate installation or file upload.')}</p>
          <p role="status" aria-live="polite" className="rounded-xl bg-muted px-4 py-3 text-center font-medium">{phaseText}</p>
          {!supported && <p role="alert" className="text-sm text-destructive">{t('Direct transfer is unavailable in this browser. Try a current version of Safari or Chrome.')}</p>}
          {view?.error && <p role="alert" className="text-sm text-destructive">{view.error}</p>}
          {!active && (
            <div className="space-y-4">
              <Button className="min-h-12 w-full" onClick={() => start()} disabled={!supported}>{t('Create pairing QR')}</Button>
              <div className="space-y-2">
                <label htmlFor="pair-link" className="text-sm font-medium">{t('Or paste the other device’s pairing link')}</label>
                <input id="pair-link" className={input} value={pairCode} onChange={e => setPairCode(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="https://nostr.buzz/buzz-connect#bc1…" />
                <Button variant="outline" className="min-h-12 w-full" onClick={join} disabled={!supported || !pairCode.trim()}>{t('Join device')}</Button>
              </div>
            </div>
          )}
          {showInvite && (
            <div className="space-y-3">
              {qr && <img src={qr} width={288} height={288} alt={t('Scan this one-time pairing QR with your phone camera')} className="mx-auto w-full max-w-64 rounded-xl bg-white" />}
              <p className="text-sm text-center text-muted-foreground">{t('Scan with the other device’s camera, or copy the link. The invitation expires after five minutes.')}</p>
              <label htmlFor="invite-link" className="sr-only">{t('Pairing link')}</label>
              <input id="invite-link" className={input} value={link} readOnly onFocus={e => e.currentTarget.select()} />
              <Button variant="outline" className="w-full" onClick={() => void copyLink()}><Copy className="size-4" />{t('Copy pairing link')}</Button>
              <p className="text-xs text-muted-foreground">{t('Share this link only with the device you want to connect.')}</p>
            </div>
          )}
          {view?.code && active && !connected && (
            <div className="space-y-3 rounded-2xl border p-4 text-center">
              <p className="text-sm">{t('Compare this code on both devices')}</p>
              <p className="text-2xl font-mono font-bold tracking-widest">{view.code}</p>
              {view.phase === 'approval' && <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => void session.current?.approve()}>{t('Codes match — connect')}</Button>
                <Button variant="outline" onClick={() => void session.current?.decline()}>{t('Decline')}</Button>
              </div>}
            </div>
          )}
          {active && <Button variant="outline" className="w-full" onClick={() => session.current?.close()}><X className="size-4" />{t('Disconnect')}</Button>}
        </section>
        {connected && (
          <section className={panel}>
            <h2 className="text-xl font-semibold">{t('File transfers')}</h2>
            <p className="text-sm text-muted-foreground">{t('Choose a photo, video or document up to 128 MiB. The other device must approve each file. Keep both screens open.')}</p>
            <input type="file" className="hidden" ref={picker} onChange={e => { sendFile(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
            <Button disabled={!!busy} className="min-h-12 w-full" onClick={() => picker.current?.click()}><FileUp className="size-5" />{t('Choose file')}</Button>
            {view.transfer && <TransferStatus transfer={view.transfer} />}
            {view.transfer?.phase === 'offer' && (
              <div className="flex flex-wrap gap-2">
                <Button disabled={savingReceived} onClick={() => { forgetReceived(); session.current?.accept(); }}>{t('Accept file')}</Button>
                <Button variant="outline" onClick={() => session.current?.reject()}>{t('Decline file')}</Button>
              </div>
            )}
            {busy && view.transfer?.phase !== 'offer' && <p className="text-xs text-muted-foreground">{t('Disconnect to cancel. Incomplete files are discarded.')}</p>}
          </section>
        )}
        {received && <ReceivedFileCard key={received.url} file={received} onDiscard={forgetReceived} onBusy={setSavingReceived} />}
        {note && <p role="status" className="break-words text-sm text-muted-foreground">{note}</p>}
        <p className="px-1 text-xs leading-relaxed text-muted-foreground">{t('Pairing uses encrypted Nostr messages and disposable device keys. File bytes travel over encrypted WebRTC, not Nostr or Blossom. Direct connections may fail across restrictive networks; there is no upload fallback.')}</p>
        {native && (
          <section className={panel}>
            <h2 className="text-lg font-semibold">{t('Desktop mesh')}</h2>
            <p className="text-sm text-muted-foreground">{t('Use the bundled Noscat engine for persistent computer-to-computer mesh connections and larger files.')}</p>
            <Button variant="outline" className="w-full" onClick={() => void openDesktop()}><Network className="size-4" />{t('Open desktop mesh')}</Button>
          </section>
        )}
      </main>
    </div>
  );
}
