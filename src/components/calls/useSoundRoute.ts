import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';

import { type PhoneRoute, phoneAudio, subscribePhoneApp, tellPhone } from '@/lib/calls/phoneApp';
import { isHeadset, outputPlaces, phonePlaces, savedOutput, saveOutput, type SoundKind, type SoundPlace, touchPlace } from '@/lib/calls/soundRoute';

export interface SoundRouteOptions {
  /** The sound and the microphone are there to be moved. Another value is another call. */
  active: string | false;
  /** No picture on either side: a phone is held to the ear. */
  voice: boolean;
  muted: boolean;
  /** The microphone in use, and how to move to another one. Undefined without one: a phone then can't be told where to play. */
  input: () => string | undefined;
  chooseInput: (deviceId: string) => Promise<void>;
  output: () => string;
  chooseOutput: (deviceId: string) => Promise<void>;
  /** A call for two, which the Android app keeps as a phone call. */
  phoneCall?: boolean;
}

const toApp = (kind: SoundKind): PhoneRoute | undefined =>
  kind === 'ear' ? 'earpiece' : kind === 'speaker' || kind === 'bluetooth' ? kind : kind === 'wired' || kind === 'usb' ? 'wired' : undefined;
const fromApp: Record<PhoneRoute, SoundKind> = { earpiece: 'ear', speaker: 'speaker', bluetooth: 'bluetooth', wired: 'wired' };
/** Android doesn't always say that headphones came or went. */
const LOOK_MS = 4_000;

/** Where the call sounds, where it could, and moving it there. Follows headphones as they come and go. */
export function useSoundRoute(options: SoundRouteOptions) {
  const { active, voice, muted } = options;
  const app = useSyncExternalStore(subscribePhoneApp, phoneAudio);
  const [places, setPlaces] = useState<SoundPlace[]>([]);
  const [current, setCurrent] = useState<SoundPlace>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const moving = useRef(false);
  /** The headphones there were at the last look, in this call. */
  const before = useRef<{ call: string; headsets: SoundKind[]; voice: boolean } | undefined>(undefined);
  /** What the app was last asked, so a phone that refuses isn't asked forever. */
  const asked = useRef('');

  const move = async (place: SoundPlace) => {
    const route = options.phoneCall ? toApp(place.kind) : undefined;
    if (place.id !== undefined) {
      if (place.phone) {
        await options.chooseInput(place.id);
        if (options.muted) await touchPlace(place.id);
      } else await options.chooseOutput(place.id);
    }
    if (route) tellPhone({ do: 'route', to: route });
  };

  const look = useEffectEvent(async () => {
    if (!active || moving.current) return;
    const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [];
    if (moving.current || active !== options.active) return;
    const input = options.input();
    const phone = input === undefined ? [] : phonePlaces(devices);
    // Older phones keep Bluetooth from the page, and only the app knows of it.
    const extra = !options.phoneCall || !app ? [] : app.routes.map((route) => fromApp[route])
      .filter((kind) => !phone.some((place) => place.kind === kind || (kind === 'wired' && place.kind === 'usb')))
      .map((kind): SoundPlace => ({ kind, phone: true }));
    const onPhone = phone.length > 0 || extra.length > 0;
    const all = onPhone ? [...phone, ...extra] : outputPlaces(devices);
    let now = onPhone
      ? extra.find((place) => app && place.kind === fromApp[app.route])
        // Without a device of its own, Chrome takes the first of its list.
        ?? phone.find((place) => place.id === input) ?? phone[0]
      : all.find((place) => place.id === options.output()) ?? all[0];

    let next: SoundPlace | undefined;
    const last = before.current?.call === active ? before.current : undefined;
    const headsets = all.map((place) => place.kind).filter(isHeadset);
    if (onPhone) {
      const fresh = all.find((place) => isHeadset(place.kind) && last && !last.headsets.some((kind) => kind === place.kind));
      const gone = last?.headsets.some((kind) => !headsets.some((left) => left === kind)) && !isHeadset(now?.kind ?? 'speaker');
      const quiet = all.find((place) => place.kind === (voice ? 'ear' : 'speaker'));
      if (fresh) next = fresh;
      // Headphones taken off, a voice call that just began, or a picture that came up.
      else if (!headsets.length && (gone || (!last && voice) || (last?.voice && !voice))) next = quiet;
    } else {
      const saved = savedOutput();
      const wanted = all.find((place) => place.id === saved);
      if (all.length) next = wanted ?? all[0];
    }
    before.current = { call: active, headsets, voice };
    // An output that is gone still counts as chosen, and plays nothing.
    if (next && (onPhone ? next !== now : next.id !== options.output())) {
      moving.current = true;
      try {
        await move(next);
        now = next;
      } catch { /* It stays where it is. */ } finally {
        moving.current = false;
      }
    }
    setPlaces((old) => JSON.stringify(old) === JSON.stringify(all) ? old : all);
    setCurrent((old) => old && now && old.id === now.id && old.kind === now.kind && old.name === now.name ? old : now);
    // The phone's own idea of the call, which darkens the screen at the ear, goes along.
    const route = now && toApp(now.kind);
    if (options.phoneCall && app && route && route !== app.route && app.routes.includes(route)) {
      const ask = `${active} ${app.route} ${route}`;
      if (asked.current !== ask) {
        asked.current = ask;
        tellPhone({ do: 'route', to: route });
      }
    }
  });

  useEffect(() => {
    if (!active) return;
    const media = navigator.mediaDevices;
    const again = () => void look();
    again();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') again(); }, LOOK_MS);
    media?.addEventListener?.('devicechange', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.clearInterval(timer);
      media?.removeEventListener?.('devicechange', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [active, voice, muted, app]);

  /** False when the sound stayed where it was. */
  const choose = async (place: SoundPlace): Promise<boolean> => {
    if (moving.current) return false;
    moving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await move(place);
      if (!place.phone) saveOutput(place.id ?? '');
      setCurrent(place);
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      moving.current = false;
      setBusy(false);
    }
  };

  return { places: active ? places : [], current, choose, busy, failed };
}
