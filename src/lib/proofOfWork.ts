import type { NostrEvent } from '@nostrify/nostrify';
import { getPow } from 'nostr-tools/nip13';

/**
 * Proof of work (NIP-13): an id that starts with many zero bits took real computing time, which
 * some relays ask for against spam. A `nonce` tag with no value yet asks for it.
 */
const DIFFICULTY = 20;
/** Longer than this and the event goes out without it. */
const MAX_MINING_MS = 90_000;

export interface WorkRequest {
  /** The event as it is hashed: up to the nonce, and from after it. */
  before: string;
  after: string;
  difficulty: number;
  /** Differs per worker, so none repeats another's tries. */
  prefix: string;
}

/** The tag that asks for proof of work; filled in just before signing. */
export const askForWork = (difficulty = DIFFICULTY): string[] => ['nonce', '', String(difficulty)];

/** The work an event proves: what its author aimed for, when the id reaches it. */
export function provenWork(event: Pick<NostrEvent, 'id' | 'tags'>): number {
  const target = Number(event.tags.find(([name]) => name === 'nonce')?.[2]);
  return Number.isInteger(target) && target > 0 && getPow(event.id) >= target ? target : 0;
}

/** Fills in an asked-for nonce. The result must be signed exactly as it is: any change undoes the work. */
export async function withWork(template: Pick<NostrEvent, 'pubkey' | 'created_at' | 'kind' | 'tags' | 'content'>): Promise<string[][]> {
  const wanted = template.tags.find(([name, nonce]) => name === 'nonce' && nonce === '');
  if (!wanted) return template.tags;
  const rest = template.tags.filter((tag) => tag !== wanted);
  const difficulty = Number(wanted[2]) || DIFFICULTY;
  const mark = `nonce-${crypto.randomUUID()}`;
  const [before, after] = JSON.stringify([0, template.pubkey, template.created_at, template.kind, [...rest, ['nonce', mark, String(difficulty)]], template.content]).split(mark);
  const count = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
  const workers = Array.from({ length: count }, () => new Worker(new URL('./proofOfWork.worker.ts', import.meta.url), { type: 'module', name: 'proof-of-work' }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const nonce = await new Promise<string | undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), MAX_MINING_MS);
      let working = workers.length;
      workers.forEach((worker, index) => {
        worker.onmessage = ({ data }: MessageEvent<string>) => resolve(data);
        worker.onerror = () => { if (--working === 0) resolve(undefined); };
        worker.postMessage({ before, after, difficulty, prefix: String(index + 1) } satisfies WorkRequest);
      });
    });
    return nonce ? [...rest, ['nonce', nonce, String(difficulty)]] : rest;
  } finally {
    clearTimeout(timer);
    for (const worker of workers) worker.terminate();
  }
}
