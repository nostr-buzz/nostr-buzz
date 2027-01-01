import type { NostrEvent } from '@nostrify/nostrify';
import { Suspense } from 'react';

import { BlobAudio, RemoteFileCard } from '@/components/media/BlobMedia';
import { Skeleton } from '@/components/ui/skeleton';
import { t } from '@/lib/i18n';
import { decodeWaveform } from '@/lib/media/waveform';
import { isLibraryKind } from '@/lib/social/library';
import { isWebxdc } from '@/lib/social/webxdc';
import { parseSharedFile, parseVoiceNote } from '@/lib/social/postKinds';
import { lazy } from '@/lib/lazy';

const KindCard = lazy(() => import('@/components/social/library/KindCard'));

/** The sound of a voice note (NIP-A0), a shared file that is not a photo or video (NIP-94), or a Library item. */
export function PostAttachment({ event, focus }: { event: NostrEvent; focus?: boolean }) {
  if (isLibraryKind(event.kind) || isWebxdc(event)) return <Suspense fallback={<Skeleton className="mt-2 h-20 w-full rounded-xl" />}><KindCard event={event} focus={focus} /></Suspense>;
  const voice = parseVoiceNote(event);
  if (voice) {
    return <div role="group" aria-label={t('Voice note')} className="mt-2"><BlobAudio src={voice.url} waveform={decodeWaveform(voice.waveform, voice.duration)} /></div>;
  }
  const file = parseSharedFile(event);
  if (!file || /^(?:image|video)\//.test(file.mime)) return null;
  return (
    <div className="mt-2">
      {file.mime.startsWith('audio/') ? <BlobAudio src={file.url} /> : <RemoteFileCard src={file.url} file={file} />}
    </div>
  );
}
