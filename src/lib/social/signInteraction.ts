import { t } from '@/lib/i18n';
import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';
import { getEventHash, verifyEvent } from 'nostr-tools/pure';

/** Bind an approval to the exact account, amount, targets and content shown before signing. */
export async function signInteraction(user: { pubkey: string; signer: NostrSigner },
  template: Pick<NostrEvent, 'kind' | 'created_at' | 'content' | 'tags'>): Promise<NostrEvent> {
  const expected = getEventHash({ ...template, pubkey: user.pubkey });
  const { id, sig, pubkey, kind, created_at, content, tags } = await user.signer.signEvent(template);
  const signed = { id, sig, pubkey, kind, created_at, content, tags };
  if (id !== expected || pubkey !== user.pubkey || !verifyEvent(signed)) {
    throw new Error(t('Your signer returned a different event. Please review and try again.'));
  }
  return signed;
}
