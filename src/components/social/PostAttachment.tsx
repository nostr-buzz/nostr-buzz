import type { NostrEvent } from '@nostrify/nostrify';

import { BlobAudio, RemoteFileCard } from '@/components/media/BlobMedia';
import { t } from '@/lib/i18n';
import { decodeWaveform } from '@/lib/media/waveform';
import { parseSharedFile, parseVoiceNote } from '@/lib/social/postKinds';

/** The sound of a voice note (NIP-A0), or a shared file that is not a photo or video (NIP-94). */
export function PostAttachment({ event }: { event: NostrEvent }) {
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
