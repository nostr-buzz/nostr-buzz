import { t } from '@/lib/i18n';
import type { ByteStreamHandler, ByteStreamReader, Participant, Room } from 'livekit-client';
import { collaborationAuthor, type CollaborationAuthor } from './collaborationAuthor';

const TOPIC = 'concord.meeting.file.v1';
const MIB = 1024 * 1024;
export const FILE_LIMIT = 4 * MIB;
const STORAGE_LIMIT = 16 * MIB;
const FILE_COUNT = 8;
const ACTIVE_LIMIT = 2;
const TRANSFER_TIMEOUT = 120_000;
const BINARY = 'application/octet-stream';

export interface SharedFile {
  id: string;
  name: string;
  sender: CollaborationAuthor;
  size: number;
  status: 'sending' | 'receiving' | 'ready';
  url?: string;
}

function safeName(input: string) {
  const leaf = input.slice(-512).split(/[\\/]/).pop() ?? '';
  const name = leaf.normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}<>:"/\\|?*]/gu, '_')
    .replace(/^[. ]+|[. ]+$/g, '').slice(0, 100) || 'attachment';
  // Preserve common document/image suffixes. Keep active or unfamiliar files
  // inert on disk until the recipient intentionally renames them.
  const safe = /\.(txt|png|jpe?g|webp|gif|pdf|mp3|mp4|webm|wav|download)$/i.test(name) ? name : name + '.download';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(safe) ? '_' + safe : safe;
}

async function readFile(reader: ByteStreamReader, size: number, signal: AbortSignal) {
  const bytes = new Uint8Array(size);
  let offset = 0;
  let chunks = 0;
  for await (const chunk of reader.withAbortSignal(signal)) {
    if (++chunks > 4096 || !chunk.length || offset + chunk.length > size) throw new Error('Invalid file stream');
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  signal.throwIfAborted();
  if (offset !== size) throw new Error('Incomplete file');
  return new Blob([bytes], { type: BINARY });
}

export class RoomFiles {
  private files: SharedFile[] = [];
  constructor(private room: Room, private changed: (files: SharedFile[]) => void,
    private report: (message: string) => void) {}

  private update(files: SharedFile[]) {
    this.files = files;
    this.changed(files);
  }

  private reserve(name: string, size: number | undefined, participant: Participant, status: 'sending' | 'receiving') {
    if (size === undefined || !Number.isSafeInteger(size) || size <= 0 || size > FILE_LIMIT) {
      this.report(t('Choose a nonempty file up to 4 MiB. Incoming files must declare their size.'));
      return;
    }
    if (this.files.filter(f => f.status !== 'ready').length >= ACTIVE_LIMIT) {
      this.report(t('Two transfers are already in progress. Try sharing the file again when one finishes.'));
      return;
    }
    if (this.files.length >= FILE_COUNT || this.files.reduce((sum, f) => sum + f.size, size) > STORAGE_LIMIT) {
      this.report(t('File storage is full. Remove a file from this device to receive or send another.'));
      return;
    }
    const entry: SharedFile = { id: crypto.randomUUID(), name: safeName(name), size, sender: collaborationAuthor(participant), status };
    this.update([...this.files, entry]);
    return entry;
  }

  private complete(entry: SharedFile, blob: Blob) {
    const url = URL.createObjectURL(blob);
    this.update(this.files.map(f => f === entry ? { ...entry, url, status: 'ready' } : f));
  }

  remove(id: string) {
    const entry = this.files.find(f => f.id === id);
    if (!entry) return;
    if (entry.url) URL.revokeObjectURL(entry.url);
    this.update(this.files.filter(f => f !== entry));
  }

  clear() {
    for (const file of this.files) if (file.url) URL.revokeObjectURL(file.url);
    this.update([]);
  }

  listen(signal: AbortSignal) {
    const receive: ByteStreamHandler = async (reader, sender) => {
      const participant = this.room.remoteParticipants.get(sender.identity);
      if (signal.aborted || !participant) return;
      const entry = this.reserve(reader.info.name, reader.info.size, participant, 'receiving');
      if (!entry) return;
      try {
        const transfer = AbortSignal.any([signal, AbortSignal.timeout(TRANSFER_TIMEOUT)]);
        const blob = await readFile(reader, entry.size, transfer);
        transfer.throwIfAborted();
        this.complete(entry, blob);
      } catch {
        this.remove(entry.id);
        if (!signal.aborted) this.report(t('The incoming file was incomplete or interrupted. Ask the sender to share it again.'));
      }
    };
    this.room.registerByteStreamHandler(TOPIC, receive);
    signal.addEventListener('abort', () => {
      this.room.unregisterByteStreamHandler(TOPIC);
      this.update(this.files.filter(f => f.status === 'ready'));
    }, { once: true });
  }

  async send(file: File, signal: AbortSignal) {
    if (!this.room.remoteParticipants.size) { this.report(t('Another participant must be in the room to receive a file.')); return; }
    const entry = this.reserve(file.name, file.size, this.room.localParticipant, 'sending');
    if (!entry) return;
    const transfer = AbortSignal.any([signal, AbortSignal.timeout(TRANSFER_TIMEOUT)]);
    try {
      const writer = await this.room.localParticipant.streamBytes({
        name: entry.name, topic: TOPIC, totalSize: entry.size, mimeType: BINARY,
      });
      try {
        for (let i = 0; i < file.size; i += 32 * 1024) {
          transfer.throwIfAborted();
          const chunk = await file.slice(i, i + 32 * 1024).arrayBuffer();
          transfer.throwIfAborted();
          await writer.write(new Uint8Array(chunk));
        }
      } finally {
        // A short stream ends with a trailer too, so peers detect truncation.
        // Once disconnected, the old writer must never publish into a new session.
        if (!signal.aborted) await writer.close();
      }
      transfer.throwIfAborted();
      this.complete(entry, file.slice(0, file.size, BINARY));
    } catch {
      this.remove(entry.id);
      if (!signal.aborted) this.report(t('The file could not be sent. Check the room connection and try sharing it again.'));
    }
  }
}
