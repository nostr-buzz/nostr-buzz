/** Mirror the local selfie display, including webcams that omit a facing mode. */
export function mirrorSelfView(track: MediaStreamTrack | undefined, selected: 'user' | 'environment' = 'user') {
  if (!track) return false;
  const facing = track.getSettings().facingMode;
  if (facing) return facing === 'user';
  if (/\b(back|rear|environment)\b/i.test(track.label)) return false;
  return selected === 'user';
}
