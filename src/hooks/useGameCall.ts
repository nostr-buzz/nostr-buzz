import { useNostr } from '@nostrify/react';
import { AudioPresets, DisconnectReason, Room, RoomEvent, VideoPresets } from 'livekit-client';
import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';

import { captureOptions, deviceError, publishMeetingDevices } from '@/components/meeting/meetingPreflightMedia';
import type { MeetingParticipant, useRoomMedia } from '@/components/meeting/useMeetingMedia';
import { useCalls } from '@/hooks/useCalls';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { toast, useToast } from '@/hooks/useToast';
import { iceServers, mediaRelay } from '@/lib/calls/ice';
import { filterRoomMicrophone, warmNoiseFilter } from '@/lib/calls/noiseFilter';
import { patientReconnect } from '@/lib/calls/reconnect';
import { voiceCapture } from '@/lib/calls/voiceCapture';
import { clearGameCalls, endGameCall, gameCall, type GameCall, mintGameCall, putGameCall, signGameCall, signGameCallEnd, subscribeGameCall } from '@/lib/games/call';
import { GAME_RELAYS } from '@/lib/games/combs';
import { t } from '@/lib/i18n';
import { createMeeting, endMeeting, getMeeting, joinMeeting, meetingError, MeetingServiceError, temporaryMeetingIdentity } from '@/lib/meetings/api';
import { meetingCameraCodec } from '@/lib/meetings/videoCodec';

/** Rooms this device opened and has not closed yet, so none is left behind on the service. */
const OPENED_KEY = 'nostr-buzz:game-calls';
const STALE_SECONDS = 6 * 3600;
interface Opened { room: string; game: string; at: number }

function opened(): Opened[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(OPENED_KEY) ?? '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((item): item is Opened => !!item && typeof item === 'object' &&
      typeof (item as Opened).room === 'string' && typeof (item as Opened).game === 'string' && typeof (item as Opened).at === 'number');
  } catch {
    return [];
  }
}
const keep = (list: Opened[]) => {
  try {
    localStorage.setItem(OPENED_KEY, JSON.stringify(list.slice(-32)));
  } catch {
    // No storage: the service drops nothing by itself, the next sweep cannot either.
  }
};
const gone = (reason: unknown) => reason instanceof MeetingServiceError && reason.code === 'not_found';

/**
 * The call of one game, for all its players (three or four at a table). Anyone starts it, the
 * others join from the game window; it never rings. It lasts while someone is in it, and at
 * most as long as the game.
 */
export function useGameCall(gameId: string, players: readonly string[], { open, over }: { open: boolean; over: boolean }) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const calls = useCalls();
  const { toast } = useToast();
  const { settings: { callDataSaver, noiseRemoval } } = useChatSettings();
  const me = user?.pubkey ?? '';
  const invite = useSyncExternalStore(subscribeGameCall, () => gameCall(gameId));
  const [room, setRoom] = useState<Room | null>(null);
  const [busy, setBusy] = useState(false);
  const session = useRef<{ room: Room; call: GameCall } | null>(null);
  const attempt = useRef<AbortController | null>(null);
  // Read by the room's events, which outlive the render that set them up.
  const noise = useRef(noiseRemoval);
  useEffect(() => { noise.current = noiseRemoval; }, [noiseRemoval]);

  /** Closes a room this player opened, for everyone, and says so. */
  const closing = useRef(new Set<string>());
  const close = useCallback(async (slug: string) => {
    if (!user || closing.current.has(slug)) return;
    closing.current.add(slug);
    endGameCall(gameId, slug, user.pubkey);
    try {
      await endMeeting(slug, user, AbortSignal.timeout(15_000)).catch((reason) => { if (!gone(reason)) throw reason; });
      keep(opened().filter((item) => item.room !== slug));
      await nostr.event(await signGameCallEnd(user.signer, gameId, slug), { relays: GAME_RELAYS, signal: AbortSignal.timeout(10_000) });
    } catch {
      // Offline, or the signer said no: a room still listed is closed by a later sweep.
    }
  }, [user, gameId, nostr]);

  const connect = async (call: GameCall, video: boolean, signal: AbortSignal) => {
    void iceServers();
    if (noise.current) warmNoiseFilter();
    // The key lets a player in; the name says which player this is.
    const grant = await joinMeeting(call.room, me, call.key, signal, temporaryMeetingIdentity());
    if ('waiting' in grant) throw new Error(t('The meeting service is unavailable. Please try again.'));
    const live = new Room({
      adaptiveStream: callDataSaver ? { pixelDensity: 1 } : true, dynacast: true, singlePeerConnection: false, reconnectPolicy: patientReconnect,
      audioCaptureDefaults: voiceCapture,
      // The pictures are small beside a board.
      videoCaptureDefaults: { resolution: VideoPresets.h360.resolution },
      publishDefaults: { videoCodec: meetingCameraCodec(), ...(callDataSaver && { audioPreset: AudioPresets.speech }) },
    });
    filterRoomMicrophone(live, () => noise.current);
    live.on(RoomEvent.Disconnected, (reason) => {
      if (session.current?.room !== live) return;
      session.current = null;
      setRoom(null);
      if (reason === DisconnectReason.ROOM_DELETED) endGameCall(gameId, call.room, call.by);
    });
    try {
      const relay = await mediaRelay(grant.url);
      signal.throwIfAborted();
      await live.connect(grant.url, grant.token, relay && { rtcConfig: { iceServers: relay } });
      signal.throwIfAborted();
    } catch (reason) {
      void live.disconnect();
      throw reason;
    }
    session.current = { room: live, call };
    setRoom(live);
    const media = await publishMeetingDevices(live, { microphone: true, camera: video });
    const warnings = Object.values(media).flatMap((device) => (device.status === 'failed' ? [device.message] : []));
    if (warnings.length && session.current?.room === live) toast({ title: t('Check your devices'), description: warnings.join(' ') });
  };

  const able = calls.supported && calls.phase === 'idle' && !!user?.signer.nip44 && open;

  /** One try at getting into a call: `work` makes or picks the room. */
  const enter = async (title: string, work: (signal: AbortSignal) => Promise<void>) => {
    if (!able || session.current || attempt.current) return;
    const controller = new AbortController();
    attempt.current = controller;
    setBusy(true);
    try {
      await work(controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted) toast({ title, description: meetingError(reason), variant: 'destructive' });
    } finally {
      if (attempt.current === controller) {
        attempt.current = null;
        setBusy(false);
      }
    }
  };

  /** Opens a room, tells the other players, and goes in. */
  const start = (video: boolean) => enter(t('Could not start the call'), async (signal) => {
    if (!user || invite) return;
    // Rooms of games long forgotten go first: an account may only hold a few.
    const now = Math.floor(Date.now() / 1000);
    for (const old of opened()) {
      if (now - old.at > STALE_SECONDS) void endMeeting(old.room, user, AbortSignal.timeout(15_000)).then(() => keep(opened().filter((item) => item.room !== old.room)), () => undefined);
    }
    const call = mintGameCall(user.pubkey, video);
    await createMeeting(call.room, 'Game', call.key, user, signal);
    keep([...opened(), { room: call.room, game: gameId, at: call.at }]);
    try {
      const events = await signGameCall(user.signer, gameId, players, call);
      signal.throwIfAborted();
      await Promise.all(events.map((event) => nostr.event(event, { relays: GAME_RELAYS, signal: AbortSignal.timeout(10_000) })));
      putGameCall(gameId, call);
      await connect(call, video, signal);
    } catch (reason) {
      // Nobody can be in a room that could not be announced or entered.
      if (session.current?.call.room !== call.room) void close(call.room);
      throw reason;
    }
  });

  /** Goes into the call another player opened. */
  const join = () => enter(t('Could not join the call'), async (signal) => {
    if (!invite) return;
    try {
      await connect(invite, false, signal);
    } catch (reason) {
      if (gone(reason)) endGameCall(gameId, invite.room, invite.by);
      throw reason;
    }
  });

  /** Out of the call. The one who opened it closes it when nobody else is left inside. */
  const leave = () => {
    attempt.current?.abort();
    attempt.current = null;
    setBusy(false);
    const mine = session.current;
    session.current = null;
    setRoom(null);
    if (!mine) return;
    const alone = mine.room.remoteParticipants.size === 0;
    void mine.room.disconnect();
    if (mine.call.by === me && alone) void close(mine.call.room);
  };
  const quit = useEffectEvent(leave);

  // The window closed, the page went away, or the game ended: the call does not go on unseen.
  useEffect(() => {
    if (!open) return;
    const away = () => quit();
    window.addEventListener('pagehide', away);
    return () => {
      window.removeEventListener('pagehide', away);
      quit();
    };
  }, [open]);

  // The game's end closes the window's call (above) and every room this player opened for it.
  const finish = useEffectEvent(() => {
    for (const item of opened()) if (item.game === gameId) void close(item.room);
    clearGameCalls(gameId);
  });
  useEffect(() => {
    if (over) finish();
  }, [over, gameId]);

  // An invitation read from the relays may be of a room that is closed by now.
  const known = invite?.room;
  const by = invite?.by;
  useEffect(() => {
    if (!open || !known || !by) return;
    const controller = new AbortController();
    void getMeeting(known, controller.signal).catch((reason) => {
      if (gone(reason) && !controller.signal.aborted) endGameCall(gameId, known, by);
    });
    return () => controller.abort();
  }, [open, known, by, gameId]);

  // Two players opened a room at once: the one in the later room moves to the earlier.
  const move = useEffectEvent(() => {
    const mine = session.current;
    if (!mine || !invite || invite.room === mine.call.room) return;
    session.current = null;
    setRoom(null);
    void mine.room.disconnect();
    if (mine.call.by === me) void close(mine.call.room);
    void join();
  });
  useEffect(() => {
    if (known) move();
  }, [known]);

  return { invite, room, busy, able, start, join, leave };
}

export type GameCallState = ReturnType<typeof useGameCall>;
export type GameCallMedia = ReturnType<typeof useRoomMedia>;

/** The players who are in the call, in the order of their seats. Each joined under their own key. */
export function callPeople(media: GameCallMedia, players: readonly string[], me: string): { pubkey: string; person: MeetingParticipant }[] {
  if (!media) return [];
  const found = new Map<string, MeetingParticipant>([[me, media.local]]);
  for (const person of media.remotes) {
    if (players.includes(person.name) && !found.has(person.name)) found.set(person.name, person);
  }
  return players.flatMap((pubkey) => {
    const person = found.get(pubkey);
    return person ? [{ pubkey, person }] : [];
  });
}

/** Turns this player's microphone or camera on or off. */
export async function switchDevice(room: Room, device: 'microphone' | 'camera', on: boolean) {
  try {
    if (device === 'camera') await room.localParticipant.setCameraEnabled(on, on ? captureOptions('camera') : undefined);
    else await room.localParticipant.setMicrophoneEnabled(on);
  } catch (reason) {
    toast({ title: deviceError(device, reason), variant: 'destructive' });
  }
}
