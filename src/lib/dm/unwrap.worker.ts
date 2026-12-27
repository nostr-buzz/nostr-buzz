import { NSecSigner } from '@nostrify/nostrify';

import { fromHex } from '@/lib/groups/groups';

import { unwrapGiftWrap } from './nip17';
import type { UnwrapReply, UnwrapRequest } from './unwrapper';

/** Opens gift wraps off the page's thread, so a long history loads without holding up the screen. */
let signer: NSecSigner | undefined;

self.onmessage = (message: MessageEvent<UnwrapRequest>) => {
  const request = message.data;
  if (request.type === 'key') {
    signer = new NSecSigner(fromHex(request.secret));
    return;
  }
  const reply = (answer: UnwrapReply) => self.postMessage(answer);
  if (!signer) {
    reply({ id: request.id, error: 'No key' });
    return;
  }
  unwrapGiftWrap(signer, request.wrap).then(
    rumor => reply({ id: request.id, rumor }),
    (error: unknown) => reply({ id: request.id, error: error instanceof Error ? error.message : 'Could not decrypt' }),
  );
};
