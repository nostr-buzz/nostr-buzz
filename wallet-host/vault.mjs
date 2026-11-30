import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getPublicKey, nip44 } from 'nostr-tools';
import { historyClient } from './history.mjs';

export function openVault(keyFile, historyUrl) {
  const master = readFileSync(keyFile);
  if (master.length !== 32) throw new Error('A separate 32-byte wallet-host master key is required.');
  const derive = (purpose, salt = '') => Buffer.from(hkdfSync('sha256', master, salt, 'nostr.buzz/wallet-host/v1/' + purpose, 32));
  const transport = derive('enrollment');
  const dataKey = derive('storage');
  const transportPubkey = getPublicKey(transport);
  return {
    ...historyClient(derive('history-reader'), historyUrl),
    transportPubkey,
    unpack(publicKey, ciphertext) {
      const conversation = nip44.v2.utils.getConversationKey(transport, publicKey);
      try { return JSON.parse(nip44.v2.decrypt(ciphertext, conversation)); }
      finally { conversation.fill(0); }
    },
    seal(plaintext, binding) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
      cipher.setAAD(Buffer.from(binding));
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(plaintext), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
    },
    open(blob, binding) {
      const bytes = Buffer.from(blob);
      const cipher = createDecipheriv('aes-256-gcm', dataKey, bytes.subarray(0, 12));
      cipher.setAAD(Buffer.from(binding));
      cipher.setAuthTag(bytes.subarray(12, 28));
      const plain = Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]);
      try { return JSON.parse(plain.toString('utf8')); }
      finally { plain.fill(0); }
    },
    serviceKey(owner, wallet, client) {
      return derive('nwc-service', [owner, wallet, client].join('/'));
    },
  };
}
