import type { NUser } from '@nostrify/react/login';

import type { WalletKind } from '@/contexts/WalletContext';

/**
 * The wallet secret (NWC string or recovery phrase) is kept on this device, encrypted to the
 * user's own key (NIP-44) when the signer can, so it isn't sitting in plain text in storage.
 */
interface StoredWallet {
  kind: WalletKind;
  secret: string;
  encrypted: boolean;
  createdAt: number;
  instance: string;
}

const key = (pubkey: string) => `nostr-buzz:wallet:${pubkey}`;

export function readStoredWallet(pubkey: string): StoredWallet | null {
  try {
    const raw = localStorage.getItem(key(pubkey));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<StoredWallet>;
    if ((value.kind !== 'nwc' && value.kind !== 'spark') || typeof value.secret !== 'string') return null;
    const createdAt = Number(value.createdAt) || 0;
    return { kind: value.kind, secret: value.secret, encrypted: value.encrypted === true, createdAt,
      instance: typeof value.instance === 'string' ? value.instance : `legacy-${createdAt}` };
  } catch {
    return null;
  }
}

/** Setup writes a new slot only. Encryption can yield to an account change or setup in another tab. */
export async function saveWallet(
  user: NUser, kind: WalletKind, plain: string, instance: string = crypto.randomUUID(), isActive?: () => boolean,
): Promise<void> {
  const nip44 = user.signer.nip44;
  const secret = nip44 ? await nip44.encrypt(user.pubkey, plain) : plain;
  const slot = key(user.pubkey);
  const save = () => {
    if (isActive && !isActive()) throw new Error('The account changed. Reopen the wallet to pair again.');
    if (readStoredWallet(user.pubkey)) throw new Error('A wallet is already saved for this account. Reload the wallet page to manage it.');
    localStorage.setItem(slot, JSON.stringify({ kind, secret, encrypted: !!nip44, instance, createdAt: Math.floor(Date.now() / 1000) }));
  };
  if (navigator.locks) await navigator.locks.request(slot, save);
  else save();
}

export async function unlockWallet(user: NUser, stored: StoredWallet): Promise<string> {
  if (!stored.encrypted) return stored.secret;
  const nip44 = user.signer.nip44;
  if (!nip44) throw new Error("This login can't unlock the wallet.");
  return nip44.decrypt(user.pubkey, stored.secret);
}

export function forgetWallet(pubkey: string): void {
  try {
    localStorage.removeItem(key(pubkey));
  } catch {
    // Nothing to remove.
  }
}
