/**
 * Where a call sounds. Computers let a page pick the output by itself. Android phones don't: there
 * Chrome, and the app's web view with it, moves the whole call to the device its microphone is opened
 * on, and takes the loudspeaker when nobody says otherwise.
 */
import { voiceCapture } from './voiceCapture';

export type SoundKind = 'ear' | 'speaker' | 'wired' | 'bluetooth' | 'usb' | 'system' | 'screen' | 'headphones';
export interface SoundPlace {
  /** The device's id. '' is the system's own choice, and nothing when only the phone app knows this place. */
  id?: string;
  kind: SoundKind;
  /** On an Android phone, where the microphone's device carries the sound along. */
  phone?: boolean;
  /** The device's own name, on a computer. */
  name?: string;
}

/** Chrome's own names for a phone's places, the same in every language, in the order it prefers them. */
const PHONE: [string, SoundKind][] = [
  ['Wired headset', 'wired'], ['USB audio', 'usb'], ['Bluetooth headset', 'bluetooth'], ['Speakerphone', 'speaker'], ['Headset earpiece', 'ear'],
];
const onAndroid = typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent);

export const canPickOutput = typeof HTMLMediaElement !== 'undefined' && typeof HTMLMediaElement.prototype.setSinkId === 'function';

export const isHeadset = (kind: SoundKind) => kind === 'wired' || kind === 'usb' || kind === 'bluetooth';

/** The phone's places, best first. None anywhere but on an Android phone, or before the microphone is allowed. */
export function phonePlaces(devices: MediaDeviceInfo[]): SoundPlace[] {
  if (!onAndroid) return [];
  return PHONE.flatMap(([label, kind]) => {
    const device = devices.find((item) => item.kind === 'audioinput' && item.label === label && item.deviceId);
    return device ? [{ id: device.deviceId, kind, phone: true }] : [];
  });
}

/** A computer's outputs, beginning with the system's own choice. */
export function outputPlaces(devices: MediaDeviceInfo[]): SoundPlace[] {
  const outputs = devices.filter((item) => item.kind === 'audiooutput' && item.deviceId);
  if (!canPickOutput || !outputs.length) return [];
  // "Default - AirPods": the system's choice, by name.
  const system = outputs.find((item) => item.deviceId === 'default')?.label.replace(/^[^-]{1,24} - /, '');
  return [{ id: '', kind: 'system', name: system }, ...outputs
    .filter((item) => item.deviceId !== 'default' && item.deviceId !== 'communications')
    .map((item): SoundPlace => ({ id: item.deviceId, name: item.label, kind: kindOf(item.label) }))];
}

function kindOf(label: string): SoundKind {
  if (/head|ear|buds|pods|hands-?free|bluetooth/i.test(label)) return 'headphones';
  return /hdmi|display|monitor|\btv\b/i.test(label) ? 'screen' : 'speaker';
}

/** The ear's device for a voice call about to begin. None with headphones on, which the phone then picks itself. */
export async function earAtStart(): Promise<string | undefined> {
  if (!onAndroid) return undefined;
  const places = phonePlaces(await navigator.mediaDevices.enumerateDevices().catch(() => []));
  return places.some((place) => isHeadset(place.kind)) ? undefined : places.find((place) => place.kind === 'ear')?.id;
}

/** Moves the sound while the microphone stays off: opening a device for a moment is enough, nothing it hears is used. */
export async function touchPlace(deviceId: string): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...voiceCapture, deviceId: { exact: deviceId } } });
  for (const track of stream.getTracks()) track.stop();
}

const KEY = 'nostr-buzz:sound-output';
/** The output picked on this computer, used again for the next call. */
export function savedOutput(): string {
  try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; }
}
export function saveOutput(id: string): void {
  try {
    if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY);
  } catch { /* It holds for this call. */ }
}
