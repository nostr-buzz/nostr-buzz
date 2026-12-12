import { NRelay1, type NostrEvent, type NSecSigner } from '@nostrify/nostrify';

import { NWC_RELAY, type SparkConnection } from '@/lib/wallet/sparkConnections';
import { readSparkRequest, requestLifetime, signSparkReply } from '@/lib/wallet/sparkNwcEvents';
import { NwcMethodError, runSparkNwcMethod, sparkNwcAnnouncement } from '@/lib/wallet/sparkNwcMethods';
import { hostedBatchItems, type HostedBatchItem } from '@/lib/wallet/sparkHostedBatch';
import { runSparkHoldMethod, type openSparkHoldStore } from '@/lib/wallet/sparkHoldInvoices';
import { serveSparkNotifications, type HostedNotificationStore } from '@/lib/wallet/sparkNwcNotifications';
import type { LightningHistoryRecord, WalletBackend, WalletHistoryQuery, WalletPaymentResult } from '@/lib/wallet/types';
import type { SharedHistoryHit, SharedHistoryLookup, SharedHistoryRef } from './sparkSharedHistory';

export type HostedReservation = 'reserved' | 'pending' | 'limited' | NostrEvent;

/** One durable journal per grant, shared by every host serving that grant. Both operations are synchronous. */
export interface HostedRelayStore {
  /** Atomically insert a pending event ID or return its existing state. Retain it through until (Unix seconds). */
  reserve(request: string, until: number): HostedReservation;
  /** Atomically replace the reserved ID's pending state with its signed reply. Throw on failure. */
  complete(request: string, response: NostrEvent): void;
}

export interface HostedConnectionOptions {
  wallet: WalletBackend & {
    listLightningTransactions?(query: WalletHistoryQuery, lookup?: SharedHistoryLookup): Promise<LightningHistoryRecord[]>;
  };
  grant: SparkConnection;
  signer: NSecSigner;
  /** Abort on shutdown, revocation, or a change to the grant. */
  signal: AbortSignal;
  /** Synchronous host-liveness check immediately before dispatch and wallet mutation. */
  isActive?: () => boolean;
  store: HostedRelayStore;
  notificationStore?: HostedNotificationStore;
  holdStore?: ReturnType<typeof openSparkHoldStore>;
  historyLookup?(event: NostrEvent, refs: SharedHistoryRef[], signal?: AbortSignal): Promise<SharedHistoryHit[]>;
  saveOutgoing?(event: NostrEvent, note: Parameters<NonNullable<WalletBackend['saveSharedOutgoingMessage']>>[0], index?: number, signal?: AbortSignal): Promise<void>;
  relayUrl?: string;
  /** Called once per connection after the relay acknowledges the info event and sends EOSE. */
  onReady?: () => void;
  /** Clears readiness when the acknowledged subscription loses its transport. */
  onOffline?: () => void;
  /** How often a ready connection asks its relay a question, and how long it waits for any answer. */
  alive?: { every: number; timeout: number };
  /** A wallet call outlived the replay window. The host can fence the worker and reopen its durable journal. */
  onStalled?: () => void;
}

type Request = NonNullable<Awaited<ReturnType<typeof readSparkRequest>>>;
const now = () => Math.floor(Date.now() / 1000);
const maxConcurrent = 8;
const relayTimeout = 12_000;
const aliveEvery = 60_000;
const uncertain = 'The earlier wallet operation has an unknown outcome. Check wallet activity before retrying.';
const isHold = (method: string) => method === 'make_hold_invoice' || method === 'settle_hold_invoice';

// Multiple hosted grants can share one live wallet. Keep SDK mutations serial across their subscriptions.
const writes = new WeakMap<WalletBackend, Promise<void>>();
function serializeWrite(wallet: WalletBackend, run: () => Promise<void>) {
  const task = (writes.get(wallet) ?? Promise.resolve()).then(run);
  const tail = task.catch(() => undefined);
  writes.set(wallet, tail);
  void tail.then(() => { if (writes.get(wallet) === tail) writes.delete(wallet); });
  return task;
}

/** Check again at the actual SDK call, including after the asynchronous fee quote and authorization. */
function guardedWallet(wallet: HostedConnectionOptions['wallet'], check: () => void, holdStore?: HostedConnectionOptions['holdStore'],
  lookup?: SharedHistoryLookup, save?: WalletBackend['saveSharedOutgoingMessage']): WalletBackend {
  const holds = wallet.holdInvoices;
  const list = wallet.listLightningTransactions?.bind(wallet);
  let submitted: WalletPaymentResult | undefined;
  return {
    kind: wallet.kind, label: wallet.label,
    getInfo: wallet.getInfo?.bind(wallet),
    getBalance: wallet.getBalance.bind(wallet),
    listTransactions: wallet.listTransactions.bind(wallet),
    listLightningTransactions: list && (query => { check(); return list({ ...query, holdRequestId: holdStore?.requestId }, lookup); }),
    estimateFee: wallet.estimateFee?.bind(wallet),
    subscribe: wallet.subscribe?.bind(wallet),
    holdInvoices: holds && holdStore ? {
      identity: () => holds.identity(),
      create: terms => { check(); return holds.create(terms); },
      inspect: (id, hash) => { check(); return holds.inspect(id, hash); },
      claim: preimage => { check(); return holds.claim(preimage); },
    } : undefined,
    close: wallet.close.bind(wallet),
    makeInvoice: (...args) => { check(); return wallet.makeInvoice(...args); },
    payInvoice: async (...args) => { check(); submitted = await wallet.payInvoice(...args); return submitted; },
    saveSharedOutgoingMessage: save && (async note => {
      check();
      if (!submitted || note.paymentHash !== submitted.paymentHash || note.transferId !== submitted.transferId) return;
      submitted = undefined;
      await save(note);
    }),
  };
}

async function respond(
  { wallet, grant, signer, signal, store, isActive, holdStore, historyLookup, saveOutgoing }: HostedConnectionOptions, event: NostrEvent,
  request: Request, mutation: boolean, connection: AbortSignal, item?: HostedBatchItem,
): Promise<NostrEvent | undefined> {
  const { until } = request;
  const method = item ? 'pay_invoice' : request.method;
  const params = item?.params ?? request.params;
  // The signed event commits to the order. A user-supplied d tag is only a response correlator.
  const receiptKey = item ? `${event.id}:${item.index}` : event.id;
  if (connection.aborted || until <= now()) return;
  const check = () => {
    if (signal.aborted || until <= now() || isActive?.() === false) {
      throw new NwcMethodError('RESTRICTED', 'The request expired or access was revoked.');
    }
  };
  let reserved = false;
  let result: Record<string, unknown> | null = null;
  let error: { code: string; message: string } | null = null;
  try {
    check();
    if (method === 'multi_pay_invoice') throw new NwcMethodError('OTHER', 'Supply between 1 and 16 invoices per batch.');
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw new NwcMethodError('OTHER', 'Invalid parameters.');
    if (mutation) {
      const receipt = store.reserve(receiptKey, until);
      reserved = receipt === 'reserved';
      if (isHold(method) && !holdStore) throw new NwcMethodError('RESTRICTED', 'Hold invoices are disabled for this connection.');
      if (typeof receipt === 'object') return receipt;
      // Record a declined request too. Replaying it after a permission upgrade must not trigger a debit.
      if (method === 'pay_invoice' && grant.paymentMode !== 'automatic') {
        throw new NwcMethodError('RESTRICTED', 'This connection does not authorize unattended payments.');
      }
      if (receipt === 'limited') throw new NwcMethodError('RATE_LIMITED', 'Too many recent wallet requests.');
      if (receipt === 'pending') throw new NwcMethodError('INTERNAL', uncertain);
      if (!reserved) throw new NwcMethodError('INTERNAL', 'Could not reserve the wallet request.');
    }
    if (item?.problem) throw new NwcMethodError('OTHER', item.problem);
    const deadline = AbortSignal.timeout(Math.max(0, (until - now()) * 1000));
    const active = AbortSignal.any([connection, deadline]);
    const lookup: SharedHistoryLookup | undefined = grant.allowHistory && historyLookup && (method === 'list_transactions' || method === 'lookup_invoice')
      ? ((refs, signal) => { check(); return historyLookup(event, refs, signal ? AbortSignal.any([active, signal]) : active); }) : undefined;
    const save: WalletBackend['saveSharedOutgoingMessage'] = method === 'pay_invoice' && reserved && grant.paymentMode === 'automatic' && saveOutgoing
      ? (note => saveOutgoing(event, note, item?.index, active)) : undefined;
    const scoped = guardedWallet(wallet, check, holdStore, lookup, save);
    if (isHold(method) && holdStore) {
      result = await runSparkHoldMethod(scoped, method, params as Record<string, unknown>, holdStore, check);
    } else {
      result = await runSparkNwcMethod(scoped, method, params as Record<string, unknown>, grant, async () => { check(); },
        active, true, holdStore);
    }
  } catch (reason) {
    error = reason instanceof NwcMethodError ? { code: reason.code, message: reason.message }
      : { code: 'INTERNAL', message: 'Could not process the wallet request.' };
  }
  if (signal.aborted) return;
  const reply = await signSparkReply(grant, signer, event, request, result, error, item?.id);
  if (signal.aborted) return;
  if (reserved) {
    // A lost relay connection must not discard the outcome. A retry can publish these exact bytes.
    try {
      store.complete(receiptKey, reply);
    } catch {
      return signSparkReply(grant, signer, event, request, null, { code: 'INTERNAL', message: uncertain }, item?.id);
    }
  }
  return reply;
}

async function publish(relay: NRelay1, event: NostrEvent, signal: AbortSignal) {
  signal.throwIfAborted();
  try {
    await relay.event(event, { signal: AbortSignal.any([signal, AbortSignal.timeout(relayTimeout)]) });
  } catch (reason) {
    if (!(reason instanceof Error && reason.message.startsWith('duplicate:'))) throw reason;
  }
}

/**
 * Node keeps a socket that was closed while still connecting in CLOSING for good, with its close
 * event already sent. NRelay1.close() then waits for an event that never comes, and the grant
 * would never reach its relay again.
 */
export async function closeRelay(relay: Pick<NRelay1, 'close'>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<void>(resolve => { timer = setTimeout(resolve, 2000); });
  await Promise.race([relay.close().catch(() => undefined), waited]);
  clearTimeout(timer);
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    if (signal.aborted) finish();
    else signal.addEventListener('abort', finish, { once: true });
  });
}

/** Aborting closes the subscription. Outstanding wallet calls drain before the returned promise settles. */
export async function serveHostedConnection(options: HostedConnectionOptions): Promise<void> {
  const { wallet, signer, signal, relayUrl = NWC_RELAY, onReady } = options;
  if (signal.aborted) return;
  const holdStore = options.grant.allowHolds === true && options.holdStore?.grantId === options.grant.id && wallet.holdInvoices
    ? options.holdStore : undefined;
  // The host has no interactive approval channel. Advertise the same permissions that it executes.
  const grant: SparkConnection = {
    ...options.grant,
    paymentMode: options.grant.paymentMode === 'automatic' ? 'automatic' : 'blocked',
    allowHistory: options.grant.allowHistory === true,
    allowHolds: !!holdStore,
  };
  if (wallet.kind !== 'spark' || await signer.getPublicKey() !== grant.id) throw new Error('Invalid hosted Spark wallet or signer.');
  const service = { ...options, grant, holdStore };
  const info = await signer.signEvent({
    kind: 13194, created_at: Math.max(now(), grant.infoUpdatedAt ?? 0),
    ...sparkNwcAnnouncement(grant, true),
  });
  const pending = new Set<Promise<void>>();
  // One consumer waits for capacity. Repeated Promise.race calls would retain a callback on a slow payment for every read.
  let resume: (() => void) | undefined;
  const wake = () => resume?.();
  let backoff = 500;
  try {
    while (!signal.aborted) {
      const relay = new NRelay1(relayUrl, { backoff: false, idleTimeout: false });
      const disconnected = new AbortController();
      const connection = AbortSignal.any([signal, disconnected.signal]);
      let ready = false;
      const disconnect = () => {
        disconnected.abort();
        if (ready) {
          ready = false;
          options.onOffline?.();
        }
      };
      const socket = relay.socket.underlyingWebsocket;
      socket.addEventListener('close', disconnect);
      socket.addEventListener('error', disconnect);
      connection.addEventListener('abort', wake);
      const startup = setTimeout(disconnect, relayTimeout);
      let notifications: Promise<void> | undefined;
      let alive: ReturnType<typeof setInterval> | undefined;
      try {
        const announced = publish(relay, info, connection).catch(disconnect);
        const filter = { kinds: [23194], authors: [grant.client], '#p': [grant.id], since: now() - requestLifetime };
        for await (const message of relay.req([filter], { signal: connection })) {
          if (connection.aborted) break;
          if (message[0] === 'EOSE' && !ready) {
            await announced;
            if (connection.aborted) break;
            clearTimeout(startup);
            ready = true;
            backoff = 500;
            if (grant.allowHistory && options.notificationStore) {
              notifications = serveSparkNotifications({
                wallet: holdStore ? guardedWallet(wallet, () => connection.throwIfAborted(), holdStore) : wallet,
                grant, signer, signal: connection, store: options.notificationStore, isActive: options.isActive,
                publish: event => {
                  if (options.isActive?.() === false) throw new Error('Hosted grant is inactive.');
                  return publish(relay, event, connection);
                },
              }).catch(disconnect);
            }
            onReady?.();
            // A relay can stop delivering without closing the socket, which would leave this grant
            // deaf while it looks connected. Ask it something small each minute: no answer at all
            // means the connection is dead. A refusal or an empty answer is still an answer.
            alive = setInterval(() => {
              const deadline = AbortSignal.timeout(options.alive?.timeout ?? relayTimeout);
              void relay.query([{ kinds: [13194], authors: [grant.id], limit: 1 }], { signal: AbortSignal.any([connection, deadline]) })
                .catch(() => { if (deadline.aborted) disconnect(); });
            }, options.alive?.every ?? aliveEvery);
          }
          if (message[0] !== 'EVENT') continue;
          if (pending.size >= maxConcurrent) {
            await new Promise<void>(resolve => { resume = resolve; });
            resume = undefined;
            if (connection.aborted) break;
          }
          const event = message[2];
          const request = await readSparkRequest(grant, signer, event).catch(() => undefined);
          if (!request || connection.aborted) continue;
          const batch = request.method === 'multi_pay_invoice';
          const mutation = batch || request.method === 'pay_invoice' || request.method === 'make_invoice' ||
            isHold(request.method);
          const respondToItem = async (item?: HostedBatchItem) => {
            // Racing a hung SDK write against a timeout could start the next mutation while the first still runs.
            const timer = options.onStalled && setTimeout(options.onStalled, (requestLifetime + 30) * 1000);
            let reply;
            try {
              reply = await respond(service, event, request, mutation, connection, item);
            } finally {
              clearTimeout(timer);
            }
            if (reply && !connection.aborted && request.until > now()) await publish(relay, reply, connection);
          };
          const run = async () => {
            const items = batch && hostedBatchItems(request.params);
            if (!items) return respondToItem();
            for (const item of items) {
              if (connection.aborted || request.until <= now()) break;
              await respondToItem(item);
            }
          };
          const task = (mutation ? serializeWrite(wallet, run) : run()).catch(disconnect);
          pending.add(task);
          void task.then(() => {
            pending.delete(task);
            wake();
          });
        }
      } catch {
        // Subscription closure, publication failure and network loss all get a fresh replay window.
      } finally {
        disconnect();
        clearTimeout(startup);
        clearInterval(alive);
        connection.removeEventListener('abort', wake);
        socket.removeEventListener('close', disconnect);
        socket.removeEventListener('error', disconnect);
        await closeRelay(relay);
        if (notifications) {
          const timer = options.onStalled && setTimeout(options.onStalled, relayTimeout);
          try { await notifications; } finally { clearTimeout(timer); }
        }
      }
      if (!signal.aborted) await pause(backoff, signal);
      backoff = Math.min(15_000, backoff * 2);
    }
  } finally {
    await Promise.all(pending);
  }
}
