import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine, ArrowUpFromLine, Check, Download, ExternalLink, Eye, EyeOff, File as FileIcon, FileArchive,
  FileImage, FileMusic, FileText, FileVideoCamera, FolderOpen, Share2, ShieldCheck, Trash2, X, type LucideIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { fileKind, fileSize, formatDuration, formatSpeed, shareType, type FileKind } from '@/lib/buzz-connect/format';
import { receivedImageType } from '@/lib/buzz-connect/receivedPreview';
import { FINISHED, type TransferView } from '@/lib/buzz-connect/session';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export type Row = TransferView & { speed?: number };
export type Queued = { key: string; file: File };
export type ReceivedFile = { id: string; name: string; url: string; blob: Blob };

const ICONS: Record<FileKind, LucideIcon> = {
  image: FileImage, video: FileVideoCamera, audio: FileMusic, archive: FileArchive, document: FileText, file: FileIcon,
};

function label(row: Row): string {
  switch (row.phase) {
    case 'offer': return t('Incoming file');
    case 'waiting': return t('Waiting for approval');
    case 'sending': return t('Sending');
    case 'receiving': return t('Receiving');
    case 'verifying': return t('Checking…');
    case 'complete': return row.direction === 'incoming' ? t('Received and verified') : t('Sent');
    case 'rejected': return t('Declined');
    case 'cancelled': return t('Cancelled');
    case 'expired': return t('Not accepted in time');
    case 'failed': return t('Not finished');
  }
}

function FileTile({ name, direction }: { name: string; direction: Row['direction'] }) {
  const Icon = ICONS[fileKind(name)];
  const Arrow = direction === 'incoming' ? ArrowDownToLine : ArrowUpFromLine;
  return (
    <span className="relative grid size-11 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground" aria-hidden="true">
      <Icon className="size-5" />
      <span className="absolute -end-1 -bottom-1 grid size-5 place-items-center rounded-full bg-card ring-2 ring-card">
        <Arrow className="size-3 text-amber-700 dark:text-amber-300" />
      </span>
    </span>
  );
}

function Bar({ value, pending }: { value: number; pending?: boolean }) {
  return (
    <div
      role="progressbar"
      aria-label={t('Transfer progress')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn('h-full rounded-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none', pending && 'motion-safe:animate-pulse')}
        style={{ width: `${value}%` }}
      />
    </div>
  );
}

const iconButton = 'size-10 shrink-0 rounded-full text-muted-foreground hover:text-foreground';

function TransferRow({ row, file, onAccept, onAcceptAll, onDecline, onCancel, onDismiss, onDiscard }: {
  row: Row;
  file?: ReceivedFile;
  onAccept: () => void;
  onAcceptAll: () => void;
  onDecline: () => void;
  onCancel: () => void;
  onDismiss: () => void;
  onDiscard: () => void;
}) {
  const offer = row.phase === 'offer';
  const moving = row.phase === 'sending' || row.phase === 'receiving' || row.phase === 'verifying';
  const done = row.phase === 'complete';
  const bad = row.phase === 'failed' || row.phase === 'expired';
  const percent = done || row.phase === 'verifying' ? 100 : row.size ? Math.min(100, Math.floor((row.bytes / row.size) * 100)) : 0;
  const left = row.speed && row.speed > 0 ? (row.size - row.bytes) / row.speed : undefined;
  const canCancel = row.phase === 'waiting' || row.phase === 'sending' || row.phase === 'receiving';

  return (
    <li className={cn('rounded-2xl border bg-background p-3', offer && 'border-amber-500/60 bg-amber-500/5')}>
      <div className="flex items-center gap-3">
        <FileTile name={row.name} direction={row.direction} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium" dir="auto" title={row.name}>{row.name}</p>
          <p className={cn('flex min-w-0 items-center gap-1 text-sm', done ? 'text-emerald-700 dark:text-emerald-400' : bad ? 'text-destructive' : 'text-muted-foreground')}>
            {done && (row.direction === 'incoming' ? <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" /> : <Check className="size-3.5 shrink-0" aria-hidden="true" />)}
            <span className="truncate">
              {fileSize(row.size)} · {label(row)}
              {offer && row.more ? ` · ${tf('{n} more after this', { n: row.more })}` : ''}
            </span>
          </p>
        </div>
        {canCancel && (
          <Button variant="ghost" size="icon" className={iconButton} aria-label={tf('Cancel {name}', { name: row.name })} onClick={onCancel}>
            <X />
          </Button>
        )}
        {FINISHED.has(row.phase) && !file && (
          <Button variant="ghost" size="icon" className={iconButton} aria-label={tf('Remove {name} from the list', { name: row.name })} onClick={onDismiss}>
            <X />
          </Button>
        )}
      </div>

      {moving && (
        <div className="mt-3 space-y-1.5">
          <Bar value={percent} pending={row.phase === 'verifying'} />
          <div className="flex justify-between gap-2 text-xs text-muted-foreground tabular-nums">
            <span>{fileSize(row.bytes)} / {fileSize(row.size)}</span>
            <span>
              {row.phase !== 'verifying' && row.speed
                ? `${formatSpeed(row.speed)}${left !== undefined ? ` · ${tf('{time} left', { time: formatDuration(left) })}` : ''}`
                : `${percent}%`}
            </span>
          </div>
        </div>
      )}

      {offer && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button className="h-11 min-w-28 flex-1 rounded-full" onClick={onAccept}><Check />{t('Accept')}</Button>
          {row.more ? <Button variant="secondary" className="h-11 min-w-28 flex-1 rounded-full" onClick={onAcceptAll}>{t('Accept all')}</Button> : null}
          <Button variant="outline" className="h-11 min-w-28 flex-1 rounded-full" onClick={onDecline}>{t('Decline')}</Button>
        </div>
      )}

      {file && <ReceivedActions file={file} onDiscard={onDiscard} />}
    </li>
  );
}

function canShare(file: ReceivedFile) {
  try {
    return typeof navigator.canShare === 'function'
      && navigator.canShare({ files: [new File([], file.name, { type: shareType(file.name) })] });
  } catch {
    return false;
  }
}

/** Save, share, preview and open a file that arrived. */
function ReceivedActions({ file, onDiscard }: { file: ReceivedFile; onDiscard: () => void }) {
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
  // Phones: the share sheet is how a photo reaches the gallery. The desktop app saves natively.
  const [shareable] = useState(() => !bridge && canShare(file));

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
    if (savingRef.current || !bridge) return;
    const controller = new AbortController();
    savingRef.current = controller;
    setSaving(true);
    setFailed(false);
    setMessage('');
    try {
      const result = await bridge.save(file.name, file.blob, controller.signal);
      if (controller.signal.aborted) return;
      if (result === null) {
        setMessage(t('Save cancelled.'));
      } else {
        setSaved(result);
        setMessage(t('File saved.'));
      }
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true);
        setMessage(t('Could not save. Try again.'));
      }
    } finally {
      savingRef.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  async function openSaved(reveal: boolean) {
    if (!saved || !bridge) return;
    try {
      await (reveal ? bridge.reveal(saved.id) : bridge.open(saved.id));
    } catch {
      setFailed(true);
      setMessage(t('Saved file not found. Save it again.'));
    }
  }

  async function share() {
    setFailed(false);
    setMessage('');
    try {
      await navigator.share({ files: [new File([file.blob], file.name, { type: shareType(file.name) })] });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setFailed(true);
      setMessage(t('Could not share. Save it instead.'));
    }
  }

  const action = 'h-10 rounded-full';
  return (
    <div className="mt-3 space-y-3">
      {preview && imageUrl && !previewFailed && (
        <div className="rounded-xl border bg-muted/30 p-2">
          <img src={imageUrl} alt={file.name} className="mx-auto max-h-[60vh] max-w-full rounded-lg object-contain" onError={() => setPreviewFailed(true)} />
        </div>
      )}
      {previewFailed && <p role="status" className="text-sm text-muted-foreground">{t('Preview unavailable.')}</p>}
      <div className="flex flex-wrap gap-2">
        {bridge ? (
          <Button className={action} onClick={() => void save()} disabled={saving}><Download />{saving ? t('Saving…') : t('Save')}</Button>
        ) : (
          // Browsers, and desktop apps from before the native save, which still save this way
          // on Windows and Linux.
          <Button asChild className={action}><a href={file.url} download={file.name}><Download />{t('Save')}</a></Button>
        )}
        {shareable && <Button variant="outline" className={action} onClick={() => void share()}><Share2 />{t('Share')}</Button>}
        {imageUrl && !previewFailed && (
          <Button variant="outline" className={action} aria-expanded={preview} onClick={() => setPreview(value => !value)}>
            {preview ? <EyeOff /> : <Eye />}{preview ? t('Hide') : t('Preview')}
          </Button>
        )}
        {saved && bridge && <>
          {saved.canOpen && <Button variant="outline" className={action} disabled={saving} onClick={() => void openSaved(false)}><ExternalLink />{t('Open file')}</Button>}
          <Button variant="outline" className={action} disabled={saving} onClick={() => void openSaved(true)}><FolderOpen />{t('Show in folder')}</Button>
        </>}
        <Button variant="ghost" className={cn(action, 'text-muted-foreground')} onClick={onDiscard} disabled={saving}><Trash2 />{t('Discard')}</Button>
      </div>
      {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>{message}</p>}
      {desktop && !bridge && <p className="text-xs text-muted-foreground">{t('Not saving? Update the desktop app.')}</p>}
    </div>
  );
}

function QueueRow({ item, onRemove }: { item: Queued; onRemove: () => void }) {
  return (
    <li className="flex items-center gap-3 rounded-2xl border border-dashed bg-background p-3">
      <FileTile name={item.file.name} direction="outgoing" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium" dir="auto" title={item.file.name}>{item.file.name}</p>
        <p className="text-sm text-muted-foreground">{fileSize(item.file.size)} · {t('Queued')}</p>
      </div>
      <Button variant="ghost" size="icon" className={iconButton} aria-label={tf('Remove {name}', { name: item.file.name })} onClick={onRemove}>
        <X />
      </Button>
    </li>
  );
}

/** The file on the way first, then the queue, then what is done. */
export function TransferList({ rows, queue, received, onAccept, onAcceptAll, onDecline, onCancel, onUnqueue, onDismiss, onDiscard }: {
  rows: Row[];
  queue: Queued[];
  received: Record<string, ReceivedFile>;
  onAccept: () => void;
  onAcceptAll: () => void;
  onDecline: () => void;
  onCancel: (id: string) => void;
  onUnqueue: (key: string) => void;
  onDismiss: (id: string) => void;
  onDiscard: (id: string) => void;
}) {
  if (!rows.length && !queue.length) return null;
  const row = (item: Row) => (
    <TransferRow
      key={item.id}
      row={item}
      file={item.phase === 'complete' && item.direction === 'incoming' ? received[item.id] : undefined}
      onAccept={onAccept}
      onAcceptAll={onAcceptAll}
      onDecline={onDecline}
      onCancel={() => onCancel(item.id)}
      onDismiss={() => onDismiss(item.id)}
      onDiscard={() => onDiscard(item.id)}
    />
  );
  return (
    <ul className="space-y-2" aria-label={t('Files')}>
      {rows.filter(item => !FINISHED.has(item.phase)).map(row)}
      {queue.map(item => <QueueRow key={item.key} item={item} onRemove={() => onUnqueue(item.key)} />)}
      {rows.filter(item => FINISHED.has(item.phase)).map(row)}
    </ul>
  );
}
