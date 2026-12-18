import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { z } from 'zod';

import { makeInvite, PAIRING_EXPIRED, Signaling, verificationCode, type Invite, type Signal } from './signaling';

export { PAIRING_EXPIRED };
export const PAIRING_DECLINED = 'The other device declined.';
export const PEER_LEFT = 'The other device disconnected.';
export const MAX_FILE_BYTES = 128 * 1024 * 1024;
const CHUNK = 16 * 1024;
const BUFFER_LIMIT = 256 * 1024;
/** An offer nobody answers is withdrawn after this; the connection stays up. */
const APPROVAL_TIMEOUT = 2 * 60_000;
const STALL_TIMEOUT = 60_000;
const CHANNEL = 'buzz-connect-file-v1';
const id = z.string().uuid();
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const size = z.number().int().min(0).max(MAX_FILE_BYTES);
const controlSchema = z.discriminatedUnion('type', [
  // `more`: files the sender has queued after this one, so the receiver can accept them all.
  z.object({ type: z.literal('file'), id, name: z.string().min(1).max(240), size, more: z.number().int().min(0).max(9999).optional() }),
  z.object({ type: z.literal('accept'), id }),
  z.object({ type: z.literal('reject'), id }),
  // Either side stops a transfer without closing the connection. The sender also sends it
  // back when the receiver cancels: it marks the end of the bytes that were already on the way.
  z.object({ type: z.literal('cancel'), id }),
  z.object({ type: z.literal('finish'), id, digest }),
  z.object({ type: z.literal('verified'), id, digest }),
]);
type Control = z.infer<typeof controlSchema>;
type Offer = Extract<Control, { type: 'file' }>;

export type TransferPhase =
  | 'offer' | 'waiting' | 'sending' | 'receiving' | 'verifying'
  | 'complete' | 'rejected' | 'cancelled' | 'expired' | 'failed';
export const FINISHED: ReadonlySet<TransferPhase> = new Set(['complete', 'rejected', 'cancelled', 'expired', 'failed']);
export type TransferView = {
  id: string; name: string; size: number; bytes: number; direction: 'incoming' | 'outgoing';
  phase: TransferPhase;
  /** Incoming offers: how many more files the sender has queued. */
  more?: number;
};
export type SessionView = {
  phase: 'waiting' | 'approval' | 'negotiating' | 'connected' | 'closed' | 'error';
  code?: string;
  error?: string;
  transfer?: TransferView;
};

type Incoming = { offer: Offer; accepted: boolean; bytes: number; chunks: ArrayBuffer[]; hash: ReturnType<typeof sha256.create> };
type Outgoing = { id: string; file: File; name: string; accepted: boolean; sent: number; digest?: string };

function safeName(name: string) {
  const cleaned = Array.from(name, character => {
    const code = character.codePointAt(0) ?? 0;
    if (code < 32 || (code >= 127 && code <= 159) || (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069) || '/\\:*?"<>|'.includes(character)) return '_';
    return character;
  }).join('');
  return cleaned.trim().slice(0, 200).replace(/^\.+$/, '') || 'file';
}

async function gather(pc: RTCPeerConnection) {
  if (pc.iceGatheringState === 'complete') return;
  await new Promise<void>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', changed);
      if (pc.iceGatheringState === 'complete') resolve();
      else reject(new Error('Could not gather a network route. Try pairing again.'));
    };
    const changed = () => { if (pc.iceGatheringState === 'complete') finish(); };
    const timer = setTimeout(finish, 15_000);
    pc.addEventListener('icegatheringstatechange', changed);
    changed();
  });
}

function wait(ms: number) { return new Promise<void>(resolve => setTimeout(resolve, ms)); }

export class WebConnectSession {
  readonly invite: Invite;
  readonly host: boolean;
  private readonly key = generateSecretKey();
  private readonly signaling: Signaling;
  private peer?: string;
  private answerApplied = false;
  private pc?: RTCPeerConnection;
  private data?: RTCDataChannel;
  private incoming?: Incoming;
  private outgoing?: Outgoing;
  /** After the receiver cancels: bytes still on the way are skipped until the sender's `cancel`. */
  private draining?: { id: string; budget: number };
  /** Outgoing transfers this side stopped; a late answer to one of them is ignored. */
  private readonly withdrawn = new Set<string>();
  private deadline?: ReturnType<typeof setTimeout>;
  private transferTimer?: ReturnType<typeof setTimeout>;
  private disconnectTimer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private lastProgress = 0;
  private view: SessionView = { phase: 'waiting' };

  constructor(
    invite: Invite | undefined,
    private readonly onView: (view: SessionView) => void,
    private readonly onFile: (id: string, name: string, blob: Blob) => void,
  ) {
    this.host = !invite;
    this.invite = invite ?? makeInvite(this.key);
    this.signaling = new Signaling(this.key, this.invite);
    if (invite) this.peer = invite.host;
  }

  private update(partial: Partial<SessionView>) {
    this.view = { ...this.view, ...partial };
    this.onView(this.view);
  }

  private transfer(transfer: TransferView) {
    const now = Date.now();
    const progressing = transfer.phase === 'sending' || transfer.phase === 'receiving';
    const previous = this.view.transfer;
    if (progressing && transfer.id === previous?.id && transfer.phase === previous.phase && transfer.bytes < transfer.size && now - this.lastProgress < 100) return;
    this.lastProgress = now;
    this.update({ transfer });
  }

  private connected() { return this.view.phase === 'connected'; }

  /** Connected, with no file on the way in either direction: a new file can be offered. */
  get idle() { return this.connected() && !this.stopped && !this.incoming && !this.outgoing && !this.draining; }

  async start() {
    if (this.stopped) return;
    this.deadline = setTimeout(() => this.fail(PAIRING_EXPIRED), Math.max(0, this.invite.expires * 1000 - Date.now()));
    // Subscribe before publishing so the peer can answer immediately.
    this.signaling.listen((peer, signal) => {
      void this.receiveSignal(peer, signal).catch(() => {
        if (!this.connected() && !this.stopped) this.fail('Could not connect. Try again.');
      });
    });
    if (this.host) this.update({ phase: 'waiting' });
    else {
      this.update({ phase: 'waiting', code: verificationCode(this.invite, getPublicKey(this.key)) });
      try { await this.signaling.send(this.invite.host, { type: 'join' }); }
      catch (error) { if (!this.stopped && this.view.phase === 'waiting') this.fail(error instanceof Error ? error.message : 'Pairing failed.'); }
    }
  }

  private async receiveSignal(peer: string, signal: Signal) {
    if (this.stopped) return;
    if (this.host && signal.type === 'join' && this.view.phase === 'waiting' && !this.peer) {
      this.peer = peer;
      this.update({ phase: 'approval', code: verificationCode(this.invite, peer) });
      return;
    }
    if (peer !== this.peer) return;
    if (!this.host && signal.type === 'decline' && this.view.phase === 'waiting') {
      this.fail(PAIRING_DECLINED); return;
    }
    if (!this.host && signal.type === 'offer' && this.view.phase === 'waiting') {
      this.update({ phase: 'negotiating' });
      const pc = this.newConnection();
      await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gather(pc);
      if (!this.stopped) await this.signaling.send(peer, { type: 'answer', sdp: pc.localDescription?.sdp ?? '' });
      return;
    }
    if (this.host && signal.type === 'answer' && this.view.phase === 'negotiating' && this.pc?.signalingState === 'have-local-offer' && !this.answerApplied) {
      // A duplicate answer can arrive from another relay before setRemoteDescription resolves.
      this.answerApplied = true;
      await this.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
    }
  }

  async approve() {
    if (!this.host || this.view.phase !== 'approval' || !this.peer || this.stopped) return;
    this.update({ phase: 'negotiating' });
    try {
      const pc = this.newConnection();
      this.attach(pc.createDataChannel(CHANNEL, { ordered: true }));
      await pc.setLocalDescription(await pc.createOffer());
      await gather(pc);
      if (!this.stopped) await this.signaling.send(this.peer, { type: 'offer', sdp: pc.localDescription?.sdp ?? '' });
    } catch {
      if (!this.stopped && !this.connected()) this.fail('Could not connect. Try again.');
    }
  }

  async decline() {
    if (this.host && this.peer && this.view.phase === 'approval') {
      try { await this.signaling.send(this.peer, { type: 'decline' }); } catch { /* peer will time out */ }
    }
    this.close();
  }

  private newConnection() {
    // STUN helps direct ICE routes. No TURN server is configured; files cannot
    // be silently routed through an upload service or a TURN relay.
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    this.pc = pc;
    pc.ondatachannel = event => {
      if (this.host || this.data || event.channel.label !== CHANNEL || !event.channel.ordered ||
          event.channel.maxRetransmits !== null || event.channel.maxPacketLifeTime !== null) {
        event.channel.close(); return;
      }
      this.attach(event.channel);
    };
    pc.onconnectionstatechange = () => {
      clearTimeout(this.disconnectTimer);
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (!this.stopped) this.fail('Connection lost.');
      } else if (pc.connectionState === 'disconnected') {
        this.disconnectTimer = setTimeout(() => this.fail('Connection lost.'), 15_000);
      }
    };
    return pc;
  }

  private attach(channel: RTCDataChannel) {
    this.data = channel;
    channel.binaryType = 'arraybuffer';
    channel.onopen = () => {
      if (this.stopped) return;
      clearTimeout(this.deadline);
      this.update({ phase: 'connected' });
      this.signaling.close();
    };
    channel.onclose = () => { if (!this.stopped) this.fail(PEER_LEFT); };
    // A remote close arrives as an error first: SCTP cause 12, "User-Initiated Abort".
    channel.onerror = event => { if (!this.stopped) this.fail(event.error?.sctpCauseCode === 12 ? PEER_LEFT : 'Connection failed.'); };
    channel.onmessage = event => {
      if (this.stopped) return;
      try {
        if (typeof event.data === 'string') {
          if (event.data.length > 2048) throw new Error('Oversized control message');
          this.control(controlSchema.parse(JSON.parse(event.data)));
        } else if (event.data instanceof ArrayBuffer) {
          this.chunk(event.data);
        } else throw new Error('Unexpected file frame');
      } catch {
        this.fail('Unexpected data. Disconnected to stay safe.');
      }
    };
  }

  private send(message: Control) {
    if (this.stopped || this.data?.readyState !== 'open') throw new Error('Device is not connected.');
    this.data.send(JSON.stringify(message));
  }

  private armTransferTimer(message: string, ms = STALL_TIMEOUT) {
    clearTimeout(this.transferTimer);
    this.transferTimer = setTimeout(() => this.fail(message), ms);
  }

  private incomingView(incoming: Incoming, phase: TransferPhase): TransferView {
    const { id, name, size, more } = incoming.offer;
    return { id, name, size, bytes: incoming.bytes, direction: 'incoming', phase, ...(more ? { more } : {}) };
  }

  private outgoingView(outgoing: Outgoing, phase: TransferPhase): TransferView {
    return { id: outgoing.id, name: outgoing.name, size: outgoing.file.size, bytes: outgoing.sent, direction: 'outgoing', phase };
  }

  private control(message: Control) {
    if (message.type === 'file') {
      if (this.incoming || this.outgoing || this.draining) { this.send({ type: 'reject', id: message.id }); return; }
      const offer = { ...message, name: safeName(message.name) };
      this.incoming = { offer, accepted: false, bytes: 0, chunks: [], hash: sha256.create() };
      // No timer here: the offer waits for this person, and the sender withdraws it if nobody answers.
      this.transfer(this.incomingView(this.incoming, 'offer'));
      return;
    }
    if (message.type === 'cancel') {
      if (this.outgoing?.id === message.id) { this.withdraw('cancelled'); return; }
      const incoming = this.incoming;
      if (incoming?.offer.id === message.id) {
        // Ordered channel: every byte the sender sent before cancelling has already arrived.
        this.incoming = undefined;
        clearTimeout(this.transferTimer);
        this.transfer(this.incomingView(incoming, 'cancelled'));
      } else if (this.draining?.id === message.id) {
        this.draining = undefined;
        clearTimeout(this.transferTimer);
        this.update({});
      }
      // Otherwise both sides cancelled at once, and this one is already handled.
      return;
    }
    // Answers to a transfer this side already stopped, and bytes' end marker after our cancel.
    if (this.withdrawn.has(message.id) || (message.type === 'finish' && this.draining?.id === message.id)) return;
    if (message.type === 'accept' && this.outgoing?.id === message.id && !this.outgoing.accepted) {
      this.outgoing.accepted = true;
      clearTimeout(this.transferTimer);
      const outgoing = this.outgoing;
      this.transfer(this.outgoingView(outgoing, 'sending'));
      void this.pump(outgoing).catch(() => {
        if (!this.stopped) this.fail('Could not send the file.');
      });
      return;
    }
    if (message.type === 'reject' && this.outgoing?.id === message.id && !this.outgoing.accepted) {
      clearTimeout(this.transferTimer);
      const outgoing = this.outgoing;
      this.outgoing = undefined;
      this.transfer(this.outgoingView(outgoing, 'rejected'));
      return;
    }
    if (message.type === 'finish' && this.incoming?.offer.id === message.id && this.incoming.accepted) {
      const incoming = this.incoming;
      if (incoming.bytes !== incoming.offer.size || bytesToHex(incoming.hash.digest()) !== message.digest) {
        this.fail('File check failed. It was discarded.'); return;
      }
      const blob = new Blob(incoming.chunks, { type: 'application/octet-stream' });
      this.incoming = undefined;
      clearTimeout(this.transferTimer);
      this.onFile(incoming.offer.id, incoming.offer.name, blob);
      this.send({ type: 'verified', id: message.id, digest: message.digest });
      this.transfer(this.incomingView(incoming, 'complete'));
      return;
    }
    if (message.type === 'verified' && this.outgoing?.id === message.id && this.outgoing.digest === message.digest) {
      const outgoing = this.outgoing;
      this.outgoing = undefined;
      clearTimeout(this.transferTimer);
      this.transfer(this.outgoingView(outgoing, 'complete'));
      return;
    }
    throw new Error('Unexpected transfer message');
  }

  private chunk(data: ArrayBuffer) {
    const draining = this.draining;
    if (draining) {
      // Sent before the sender saw our cancel. Never more than the file had left.
      if (data.byteLength === 0 || data.byteLength > draining.budget) throw new Error('Unexpected file bytes');
      draining.budget -= data.byteLength;
      return;
    }
    const incoming = this.incoming;
    if (!incoming?.accepted || data.byteLength === 0 ||
        data.byteLength !== Math.min(CHUNK, incoming.offer.size - incoming.bytes)) throw new Error('Unexpected file bytes');
    incoming.hash.update(new Uint8Array(data));
    incoming.chunks.push(data);
    incoming.bytes += data.byteLength;
    this.transfer(this.incomingView(incoming, 'receiving'));
    this.armTransferTimer('Transfer interrupted.');
  }

  /** `more`: files still queued after this one, shown to the receiver. */
  offer(file: File, more = 0) {
    if (!this.idle) throw new Error('Wait for the current transfer to finish.');
    if (file.size > MAX_FILE_BYTES) throw new Error('Choose a file up to 128 MB.');
    const outgoing: Outgoing = { id: crypto.randomUUID(), file, name: safeName(file.name), accepted: false, sent: 0 };
    this.outgoing = outgoing;
    try {
      this.send({ type: 'file', id: outgoing.id, name: outgoing.name, size: file.size, ...(more > 0 ? { more: Math.min(more, 9999) } : {}) });
    } catch (error) { this.outgoing = undefined; throw error; }
    clearTimeout(this.transferTimer);
    this.transferTimer = setTimeout(() => this.withdraw('expired'), APPROVAL_TIMEOUT);
    this.transfer(this.outgoingView(outgoing, 'waiting'));
  }

  accept() {
    const incoming = this.incoming;
    if (!incoming || incoming.accepted) return;
    incoming.accepted = true;
    try {
      this.send({ type: 'accept', id: incoming.offer.id });
      this.transfer(this.incomingView(incoming, 'receiving'));
      this.armTransferTimer('Transfer interrupted.');
    } catch { this.fail('Could not start receiving the file.'); }
  }

  reject() {
    const incoming = this.incoming;
    if (!incoming || incoming.accepted) return;
    try {
      this.send({ type: 'reject', id: incoming.offer.id });
      this.incoming = undefined;
      clearTimeout(this.transferTimer);
      this.transfer(this.incomingView(incoming, 'rejected'));
    } catch { this.fail('Could not decline the transfer.'); }
  }

  /** Stop the file now on the way, in either direction. The devices stay connected. */
  cancel(id: string) {
    if (this.outgoing?.id === id) {
      if (!this.outgoing.digest) this.withdraw('cancelled');
      return;
    }
    const incoming = this.incoming;
    if (incoming?.offer.id !== id) return;
    if (!incoming.accepted) { this.reject(); return; }
    this.incoming = undefined;
    this.draining = { id, budget: incoming.offer.size - incoming.bytes };
    try {
      this.send({ type: 'cancel', id });
    } catch { this.fail('Connection lost.'); return; }
    this.transfer(this.incomingView(incoming, 'cancelled'));
    // The sender answers with its own cancel after the last of its bytes.
    this.armTransferTimer('Transfer interrupted.');
  }

  private withdraw(phase: 'cancelled' | 'expired' | 'failed') {
    const outgoing = this.outgoing;
    if (!outgoing) return;
    this.outgoing = undefined;
    this.withdrawn.add(outgoing.id);
    clearTimeout(this.transferTimer);
    try {
      this.send({ type: 'cancel', id: outgoing.id });
    } catch { this.fail('Connection lost.'); return; }
    this.transfer(this.outgoingView(outgoing, phase));
  }

  private async pump(outgoing: Outgoing) {
    const hash = sha256.create();
    const file = outgoing.file;
    for (let offset = 0; offset < file.size; offset += CHUNK) {
      const bufferDeadline = Date.now() + 30_000;
      while ((this.data?.bufferedAmount ?? 0) > BUFFER_LIMIT) {
        if (this.stopped || this.data?.readyState !== 'open' || Date.now() > bufferDeadline) throw new Error('Transfer stalled');
        await wait(25);
      }
      if (this.stopped || this.data?.readyState !== 'open' || this.outgoing !== outgoing) return;
      let chunk: ArrayBuffer;
      try {
        chunk = await file.slice(offset, offset + CHUNK).arrayBuffer();
      } catch {
        // A folder, or a file deleted or changed since it was chosen: only this file fails.
        if (this.outgoing === outgoing) this.withdraw('failed');
        return;
      }
      if (this.stopped || this.data?.readyState !== 'open' || this.outgoing !== outgoing) return;
      hash.update(new Uint8Array(chunk));
      this.data.send(chunk);
      outgoing.sent = offset + chunk.byteLength;
      this.transfer(this.outgoingView(outgoing, 'sending'));
    }
    if (this.stopped || this.outgoing !== outgoing) return;
    outgoing.digest = bytesToHex(hash.digest());
    this.send({ type: 'finish', id: outgoing.id, digest: outgoing.digest });
    this.transfer(this.outgoingView(outgoing, 'verifying'));
    this.armTransferTimer('The other device did not confirm the file.');
  }

  private dispose() {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.deadline);
    clearTimeout(this.transferTimer);
    clearTimeout(this.disconnectTimer);
    this.signaling.close();
    this.data?.close();
    this.pc?.close();
    this.incoming = undefined;
    this.outgoing = undefined;
    this.draining = undefined;
  }

  private fail(error: string) {
    if (this.stopped) return;
    this.dispose();
    const transfer = this.view.transfer;
    this.update({ phase: 'error', error, transfer: transfer && !FINISHED.has(transfer.phase) ? { ...transfer, phase: 'failed' } : transfer });
  }

  close() {
    if (this.stopped) return;
    this.dispose();
    const transfer = this.view.transfer;
    this.update({ phase: 'closed', transfer: transfer && !FINISHED.has(transfer.phase) ? { ...transfer, phase: 'failed' } : transfer });
  }
}
