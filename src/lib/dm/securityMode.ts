import type { NostrFilter } from '@nostrify/nostrify';

import type { ChatSecurityMode, DMProtocol } from './types';

const pubkeyPattern = /^[a-f0-9]{64}$/;

export function isDirectPeer(owner: string | undefined, peer: string, group: boolean): boolean {
  return !!owner && owner !== peer && !group && pubkeyPattern.test(peer);
}

export function outgoingProtocol(mode: ChatSecurityMode, legacyEnabled: boolean, lastIncoming?: DMProtocol): DMProtocol {
  return mode === 'basic' || (mode === 'automatic' && legacyEnabled && lastIncoming === 'nip04') ? 'nip04' : 'nip17';
}

/** The first p tag identifies the addressee of a kind 4, including an outgoing self-copy. */
export function legacyPeer(event: { pubkey: string; tags: string[][] }, owner: string): string | undefined {
  const recipient = event.tags.find(([tag]) => tag === 'p')?.[1];
  if (!recipient || !pubkeyPattern.test(recipient)) return;
  return event.pubkey === owner ? recipient : recipient === owner ? event.pubkey : undefined;
}

export function legacyFilters(owner: string, all: boolean, peers: string[]): NostrFilter[] {
  if (!all && !peers.length) return [];
  return [
    { kinds: [4], '#p': [owner], ...(!all && { authors: peers }) },
    { kinds: [4], authors: [owner], ...(!all && { '#p': peers }) },
  ];
}

interface Choice {
  mode: ChatSecurityMode;
  basicHistory: boolean;
}

function decodeChoice(raw: string | null): Choice | undefined {
  if (!raw) return;
  try {
    const choice: unknown = JSON.parse(raw);
    if (!choice || typeof choice !== 'object' || !('mode' in choice)) return;
    const { mode } = choice;
    if (mode !== 'automatic' && mode !== 'enhanced' && mode !== 'basic') return;
    return { mode, basicHistory: mode === 'basic' || ('basicHistory' in choice && choice.basicHistory === true) };
  } catch { return; }
}

/** One key per owner/peer so a read receipt or an edit in another chat cannot overwrite a choice. */
export class ChatSecurityPreferences {
  private prefix: string;
  private choices: ReadonlyMap<string, Choice> = new Map();

  constructor(private owner: string | undefined) {
    this.prefix = `nostr-buzz:chat-security:${owner}:`;
    this.reload();
  }

  private reload() {
    const next = new Map<string, Choice>();
    if (this.owner) {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key?.startsWith(this.prefix)) continue;
          const peer = key.slice(this.prefix.length);
          const choice = decodeChoice(localStorage.getItem(key));
          if (choice && isDirectPeer(this.owner, peer, false)) next.set(peer, choice);
        }
      } catch { return; }
    }
    this.choices = next;
  }

  private listeners = new Set<() => void>();
  getSnapshot = () => this.choices;
  subscribe = (listener: () => void) => {
    const sync = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || (event.key !== null && !event.key.startsWith(this.prefix))) return;
      this.reload();
      listener();
    };
    this.listeners.add(listener);
    window.addEventListener('storage', sync);
    this.reload();
    return () => {
      this.listeners.delete(listener);
      window.removeEventListener('storage', sync);
    };
  };

  set(peer: string, mode: ChatSecurityMode) {
    if (!isDirectPeer(this.owner, peer, false)) return;
    const key = this.prefix + peer;
    // Persist before reporting success. A failed write must not revert an explicit choice on reload.
    let choice: Choice;
    try {
      // A second tab may have selected Basic before its storage event arrives here.
      const previous = decodeChoice(localStorage.getItem(key)) ?? this.choices.get(peer);
      choice = { mode, basicHistory: mode === 'basic' || !!previous?.basicHistory };
      localStorage.setItem(key, JSON.stringify(choice));
    } catch { throw new Error('Could not save this chat’s security setting on this device.'); }
    this.choices = new Map(this.choices).set(peer, choice);
    for (const notify of this.listeners) notify();
  }
}
