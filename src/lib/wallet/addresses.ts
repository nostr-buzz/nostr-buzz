import type { NostrSigner } from '@nostrify/nostrify';

import {
  checkNip05Name,
  claimNip05Name,
  lightningLinkText,
  linkLightningAddress,
  lookupLightningAddress,
  lookupNip05Name,
  NIP05_DOMAIN,
  renameLightningAddress,
  unlinkLightningAddress,
} from '@/lib/nip05';
import type { LightningAddressService } from '@/lib/wallet/types';

/**
 * A built-in wallet starts with its owner's NIP-05 name. Its receiving address can then
 * be renamed independently. Invoices always go directly to the linked Spark wallet.
 */
export function nostrBuzzAddresses(
  signer: NostrSigner,
  pubkey: string,
  sparkIdentity: () => Promise<string>,
  /** Signs a text with the wallet's own key. */
  sparkSign: (text: string) => Promise<string>,
): LightningAddressService {
  return {
    domain: NIP05_DOMAIN,
    ownedName: async () => (await lookupNip05Name(pubkey)) ?? undefined,
    get: async () => (await lookupLightningAddress(pubkey)).address ?? undefined,
    available: async (username) => {
      if ((await lookupNip05Name(pubkey)) === username) return true;
      return (await checkNip05Name(username)).available;
    },
    register: async (username) => {
      // Claiming the name first is what makes it ours; then it pays this wallet.
      if ((await lookupNip05Name(pubkey)) !== username) await claimNip05Name(signer, username);
      const spark = (await sparkIdentity()).toLowerCase();
      const { address } = await linkLightningAddress(signer, spark, await sparkSign(lightningLinkText(pubkey, spark)));
      return address;
    },
    rename: async (previous, username) => {
      const { address } = await renameLightningAddress(signer, previous, username, await sparkIdentity());
      return address;
    },
    remove: async () => {
      await unlinkLightningAddress(signer);
    },
  };
}
