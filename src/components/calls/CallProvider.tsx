import { AudioLines, Bluetooth, Captions, ChevronDown, Gauge, Headphones, Lock, Mic, MicOff, MonitorUp, Phone, PhoneOff, PictureInPicture2, ScreenShareOff, SwitchCamera, UserPlus, Video, VideoOff, Volume2, VolumeX, X } from 'lucide-react';
import {
  type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode,
  Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react';

import { useNavigate } from 'react-router-dom';

import { ScrollArea } from '@/components/ui/scroll-area';
import { CallSettings } from './CallSettings';
import { CaptionChoices, CaptionsOverlay } from './CaptionsOverlay';
import type { DeviceToggle } from './DeviceSettings';
import { CallEffects } from './EffectsPanel';
import { PipButton, PipOverlay } from './PipTile';
import { SignalBars } from './SignalBars';
import { SystemPip } from './SystemPip';
import { HeldCall, WaitingCall } from './WaitingCall';
import { useLiveCaptions } from './useLiveCaptions';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { CallContext, type CallContextValue, type CallPhase } from '@/contexts/CallContext';
import { useAuthor } from '@/hooks/useAuthor';
import { useCanFlipCamera } from '@/hooks/useCanFlipCamera';
import { useBackDismiss } from '@/hooks/useBackDismiss';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useFloatingTile } from '@/hooks/useFloatingTile';
import { useChatSettings } from '@/hooks/useChatSettings';
import { toast } from '@/hooks/useToast';
import { useSystemPip } from '@/hooks/useSystemPip';
import { useBarColor } from '@/lib/barColor';
import { inAndroidApp } from '@/lib/androidApp';
import { liveMeeting, MAX_GROUP_RING, noteGroupSignal, openGroupCall, ringGroup } from '@/lib/calls/groupCall';
import { groupRinger } from '@/lib/calls/groupRinger';
import { closeGroupRoom, rememberGroupRoom, sweepGroupRooms } from '@/lib/calls/groupRooms';
import { type CallReply, watchCallReply } from '@/lib/calls/callReply';
import { PHONE_CALL_EVENT, phoneAudio, phoneCallAddress, subscribePhoneApp, takePhoneAction, tellPhone } from '@/lib/calls/phoneApp';
import { type CallEvent, type CallOffer, type CallSignal, type GroupCall, mintGroupRoom, onCallEvent, RING_SECONDS } from '@/lib/calls/protocol';
import { ROOM_RING_SECONDS, mintRoomCall, type RoomInvite } from '@/lib/calls/roomKeys';
import { iceServers } from '@/lib/calls/ice';
import { supportsLiveCaptions, supportsNoiseFilter, supportsVideoEffects } from '@/lib/calls/support';
import { voiceCapture } from '@/lib/calls/voiceCapture';
import { captionLanguage } from '@/lib/captions/languages';
import type { VideoEffects } from '@/lib/calls/videoEffects';
import type { InputKind, joinMediaRoom, PeerState } from '@/lib/calls/mediaRoom';
import { qualityRank, weakLink, type LinkQuality } from '@/lib/calls/linkQuality';
import { mirrorSelfView } from '@/lib/calls/selfView';
import { type CallMail, leaveCallMail } from '@/lib/calls/callMail';
import { conversationRoute } from '@/lib/dm/conversation';
import { videoNoteSupported } from '@/hooks/useVideoNoteRecorder';
import { voiceRecordingSupported } from '@/hooks/useVoiceRecorder';
import { displayName } from '@/lib/format';
import { PUSH_SERVER } from '@/lib/push/client';
import { pushGet, saveCallResult, updateCallWake, type WorkerMessage } from '@/lib/push/store';
import { lazy } from '@/lib/lazy';
import { createMeeting, meetingError, meetingPath } from '@/lib/meetings/api';
import { startRinging } from '@/lib/sounds';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
const NewChatDialog = lazy(() => import('@/components/chat/NewChatDialog').then((module) => ({ default: module.NewChatDialog })));

/** Don't wait longer than this for network candidates before sending the offer or answer. */
const ICE_WAIT_MS = 3000;
/** How long a dropped call keeps trying to reconnect. */
const RECONNECT_MS = 30_000;
/** How long setting up the media path may take after the call was accepted. */
const CONNECT_MS = 30_000;
/** How long the other person's app has to say that it can go on in a group call. */
const MOVE_MS = 8000;
/** `theirs`: both sides asked at once, and the call goes to the other one's meeting. */
type MoveAnswer = 'yes' | 'no' | 'theirs';
/** What the offer and the answer may take on their way. */
const MOVE_TRAVEL_MS = 3000;
/** An answer that isn't out by then never will be. */
const MOVE_ANSWER_MS = 20_000;
/** Controls over a video call step aside after this long without a touch. */
const CONTROLS_IDLE_MS = 5000;
/** The camera on calls straight between two devices: HD, at a steady frame rate. */
const LEGACY_CAMERA = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } } satisfies MediaTrackConstraints;
const idlePeer: PeerState = { muted: false, videoPaused: false, speaking: false };

interface Session {
  callId: string;
  peer: string;
  video: boolean;
  incoming: boolean;
  /** The caller's connection description (incoming calls). */
  offerSdp?: string;
  roomCall?: RoomInvite;
  /** A call to a whole group: taking it opens this meeting. */
  group?: GroupCall & { title: string };
  /** Absolute pickup deadline, including time the PWA spent suspended. */
  answerUntil?: number;
  /** When the two sides connected (ms). */
  connectedAt?: number;
  /** The caller is not someone the user follows or chats with. */
  stranger?: boolean;
  /** The other person put this call on hold. */
  onHold?: boolean;
  /** Back from being on hold here. */
  resumed?: boolean;
  /** Why the call ended, shown briefly. */
  ended?: string;
  /** They did not take it: the screen stays a while, to leave a message or to call again. */
  mail?: boolean;
}

type MediaRoom = Awaited<ReturnType<typeof joinMediaRoom>>;
/** A call put on hold: still connected, silent both ways, with what its screen showed. */
interface Held {
  session: Session;
  room: MediaRoom;
  abort: AbortController;
  local: MediaStream | null;
  remote: MediaStream | null;
  remoteScreen: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  facing: 'user' | 'environment';
  quality: { local?: LinkQuality; remote?: LinkQuality };
  peer: PeerState;
  reconnecting: boolean;
}
/** Long enough for the microphone to be let go of, without keeping the next caller waiting. */
const HOLD_MS = 2000;
/** How long a call says how it ended, and how long it offers to leave a message. */
const ENDED_MS = 1600;
const MAIL_MS = 30_000;

/** Resolve once the connection has collected its network candidates (or after a short wait). */
function iceGathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = setTimeout(done, ICE_WAIT_MS);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

/**
 * The same test the media client makes for encrypted calls, done here so placing a call
 * does not wait for that client to download first.
 */
function encryptedCallsSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'RTCRtpScriptTransform' in window ||
    (typeof RTCRtpSender !== 'undefined' && 'createEncodedStreams' in RTCRtpSender.prototype);
}

/** The call service this app places its own calls through. */
const CALL_BROKER = (import.meta.env.VITE_CALL_BROKER_URL?.trim() || 'https://push.nostr.buzz').replace(/\/+$/, '');

/**
 * The app's own call service, which this device already talks to for notifications. An
 * invitation can name any server, and a server the caller picked must not learn this
 * device's address before the call is answered.
 */
function ownCallService(broker: string): boolean {
  try {
    return !!PUSH_SERVER && new URL(broker).origin === new URL(CALL_BROKER).origin && new URL(PUSH_SERVER).origin === new URL(CALL_BROKER).origin;
  } catch { return false; }
}

function mediaError(error: unknown, video: boolean): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return video ? t('Camera or microphone is blocked') : t('Microphone is blocked');
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return video ? t('No camera or microphone found') : t('No microphone found');
  return t('Could not start the call');
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  return `${String(minutes).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** A call someone makes to us, as its screen shows it. */
const incomingSession = (offer: CallOffer, answerUntil: number): Session => ({
  callId: offer.callId,
  peer: offer.from,
  video: offer.video,
  incoming: true,
  offerSdp: offer.sdp,
  roomCall: offer.roomCall,
  group: offer.group && { ...offer.group, title: offer.group.chat ? offer.groupName ?? t('Group') : '' },
  answerUntil,
  stranger: offer.stranger,
});

/**
 * Owns the call in progress, one more on hold and one waiting to be answered: the WebRTC connection, the microphone and
 * camera, ringing, and the full-screen call UI. Signaling goes through the DM engine.
 */
export function CallProvider({ children }: { children: ReactNode }) {
  const { user } = useCurrentUser();
  const { sendRoomSignal, sendCallSignal, canEncrypt, usesBasicSecurity } = useDM();
  const navigate = useNavigate();
  const me = user?.pubkey;
  const { settings: { callDataSaver, noiseRemoval, videoEffects, liveCaptions, captionLanguage: spoken, captionTranslate }, updateSettings } = useChatSettings();
  /** Read when a call joins; later changes go to the room under way. */
  const dataSaver = useRef(callDataSaver);
  const noiseFilter = useRef(noiseRemoval);
  const effects = useRef(videoEffects);

  const [session, setSession] = useState<Session | null>(null);
  const activeSession = useRef<Session | null>(null);
  const joinAbort = useRef<AbortController | null>(null);
  const room = useRef<MediaRoom | null>(null);
  const [roomReady, setRoomReady] = useState(false);
  const [controlError, setControlError] = useState('');
  const controlInFlight = useRef(false);
  const [phase, setPhase] = useState<CallPhase>('idle');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteScreen, setRemoteScreen] = useState<MediaStream | null>(null);
  const [sharing, setSharing] = useState(false);
  const [sharePending, setSharePending] = useState(false);
  const shareBusy = useRef(false);
  const legacyScreen = useRef<MediaStreamTrack | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [flipping, setFlipping] = useState(false);
  const flipBusy = useRef(false);
  /** The other device confirmed it is ringing. */
  const [ringing, setRinging] = useState(false);
  /** The media path dropped and is being re-established. */
  const [reconnecting, setReconnecting] = useState(false);
  /** How well this device's and the other person's connections carry the call. */
  const [quality, setQuality] = useState<{ local?: LinkQuality; remote?: LinkQuality }>({});
  /** The other person's microphone, speech and picture, as the call server reports them. */
  const [peer, setPeer] = useState<PeerState>(idlePeer);
  /** Shrunk to a small floating window so the user can keep using the app. */
  const [minimized, setMinimized] = useState(false);
  const small = useRef(false);
  useEffect(() => { small.current = minimized; }, [minimized]);
  /** Shown in its own window over other apps (desktop picture in picture). */
  const [systemPip, setSystemPip] = useState(false);

  /** The call the async setup steps belong to; a different id means "this call is over". */
  const activeId = useRef<string | undefined>(undefined);
  const accepting = useRef(false);
  /** This call is becoming a meeting, once the other person's app says it goes along. */
  /** The other person asked to go on as a meeting and our answer is on its way. `left`: they are gone from the call already. */
  const following = useRef<{ callId: string; left?: () => void } | undefined>(undefined);
  /** The call the other person isn't in any more, without having said that it is over. */
  const peerGone = useRef<string | undefined>(undefined);
  const moving = useRef<{ room: string; peer: string; agreed(answer: MoveAnswer): void } | undefined>(undefined);
  /** Chosen here while the other side was moving the call too: they are called into that meeting. */
  const joining = useRef<{ people: string[]; video: boolean } | undefined>(undefined);
  /** The microphone and camera as they are this moment, for what was started before they last changed. */
  const devices = useRef({ muted, cameraOff });
  useEffect(() => { devices.current = { muted, cameraOff }; }, [muted, cameraOff]);
  /** The latest live call that arrived without ringing. */
  const quietOffer = useRef<CallOffer | undefined>(undefined);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** The one call on hold, and who the screen says it is with. */
  const held = useRef<Held | undefined>(undefined);
  const [heldPeer, setHeldPeer] = useState<string>();
  /** Someone else is calling during this call. */
  const waitingCall = useRef<Session | undefined>(undefined);
  const [waiting, setWaiting] = useState<Session>();
  const timers = useRef<{ ring?: number; close?: number; lost?: number }>({});

  const supported = typeof RTCPeerConnection !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  /** The screen lets go of the call, which may go on without it. */
  const detach = useCallback(() => {
    accepting.current = false;
    activeId.current = undefined;
    activeSession.current = null;
    joinAbort.current = null;
    room.current = null;
    controlInFlight.current = false;
    shareBusy.current = false;
    legacyScreen.current = null;
    setSharePending(false);
    setSharing(false);
    setRemoteScreen(null);
    setRoomReady(false);
    setQuality({});
    setPeer(idlePeer);
    setControlError('');
    window.clearTimeout(timers.current.close);
    window.clearTimeout(timers.current.ring);
    window.clearTimeout(timers.current.lost);
    timers.current.lost = undefined;
    pcRef.current = null;
    streamRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
  }, []);

  const release = useCallback(() => {
    joinAbort.current?.abort();
    room.current?.close();
    legacyScreen.current?.stop();
    pcRef.current?.close();
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    detach();
  }, [detach]);

  /** The call on hold is over. */
  const dropHeld = useCallback((tell: boolean) => {
    const call = held.current;
    if (!call) return;
    held.current = undefined;
    setHeldPeer(undefined);
    const { callId, peer, connectedAt } = call.session;
    if (tell) void sendRoomSignal(peer, callId, 'end');
    if (me && connectedAt) void saveCallResult(me, callId, { end: 'answered', seconds: Math.round((Date.now() - connectedAt) / 1000) });
    call.abort.abort();
    call.room.close();
  }, [me, sendRoomSignal]);

  /** The call on hold takes the screen again, and the microphone once `ready`: a phone lends it to one call at a time. */
  const resumeHeld = useCallback((ready?: Promise<unknown>): boolean => {
    const call = held.current;
    if (!call) return false;
    held.current = undefined;
    setHeldPeer(undefined);
    const session: Session = { ...call.session, resumed: true };
    window.clearTimeout(timers.current.close);
    activeId.current = session.callId;
    activeSession.current = session;
    joinAbort.current = call.abort;
    room.current = call.room;
    setSession(session);
    setPhase('active');
    setLocalStream(call.local);
    setRemoteStream(call.remote);
    setRemoteScreen(call.remoteScreen);
    setMuted(call.muted);
    setCameraOff(call.cameraOff);
    setFacing(call.facing);
    setQuality(call.quality);
    setPeer(call.peer);
    setReconnecting(call.reconnecting);
    setRinging(false);
    setRoomReady(true);
    void sendRoomSignal(session.peer, session.callId, 'resume');
    void Promise.resolve(ready).catch(() => undefined).then(() => {
      // Ended, or switched away from again, in the meantime.
      if (activeId.current === session.callId && !call.abort.signal.aborted) return call.room.setHeld(false);
    }).catch(() => {
      if (activeId.current === session.callId) setControlError(t('Could not change the microphone'));
    });
    return true;
  }, [sendRoomSignal]);

  const takeWaiting = useCallback((): Session | undefined => {
    const call = waitingCall.current;
    waitingCall.current = undefined;
    setWaiting(undefined);
    return call;
  }, []);

  const beginSession = useCallback((next: Session) => {
    window.clearTimeout(timers.current.close);
    activeId.current = next.callId;
    activeSession.current = next;
    setSession(next);
    setPhase(next.incoming ? 'incoming' : 'outgoing');
    setCameraOff(!next.video);
    setMuted(false);
    setFacing('user');
    setRinging(false);
    setMinimized(false);
    setReconnecting(false);
    setControlError('');
  }, []);

  /** Tear the call down and show why for a moment. */
  const finish = useCallback(
    (reason: string) => {
      const call = activeSession.current;
      if (!activeId.current) return;
      const mail = !!call && !call.incoming && [t('No answer'), t('Busy'), t('Declined')].includes(reason) &&
        !small.current && !held.current && !waitingCall.current;
      release();
      setReconnecting(false);
      setSession((current) => (current ? { ...current, ended: reason, mail } : current));
      setPhase('ended');
      timers.current.close = window.setTimeout(() => {
        if (resumeHeld()) return;
        // Whoever called in the meantime rings like any call now.
        const next = takeWaiting();
        if (next) { beginSession(next); return; }
        setSession(null);
        setPhase('idle');
        setMuted(false);
        setCameraOff(false);
        setFacing('user');
        setRinging(false);
        setMinimized(false);
      }, mail ? MAIL_MS : ENDED_MS);
    },
    [release, resumeHeld, takeWaiting, beginSession],
  );

  const openPeer = useCallback(
    async (callId: string, video: boolean): Promise<RTCPeerConnection | undefined> => {
      const [stream, servers] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          audio: voiceCapture,
          video: video ? { facingMode: 'user', ...LEGACY_CAMERA } : false,
        }),
        iceServers(),
      ]);
      if (activeId.current !== callId) {
        for (const track of stream.getTracks()) track.stop();
        return undefined;
      }
      streamRef.current = stream;
      setLocalStream(stream);

      const pc = new RTCPeerConnection({ iceServers: servers });
      pcRef.current = pc;
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      // Peers can send voice and video in different streams or without stream IDs.
      const received = new Map<string, MediaStreamTrack>();
      const syncReceived = () => {
        if (pcRef.current === pc) setRemoteStream(new MediaStream([...received.values()]));
      };
      pc.addEventListener('track', ({ track }) => {
        if (pcRef.current !== pc || received.get(track.kind) === track) return;
        received.set(track.kind, track);
        syncReceived();
        track.addEventListener('ended', () => {
          if (received.get(track.kind) !== track) return;
          received.delete(track.kind);
          syncReceived();
        }, { once: true });
      });
      let everConnected = false;
      pc.addEventListener('connectionstatechange', () => {
        if (activeId.current !== callId) return;
        const state = pc.connectionState;
        if (state === 'connected') {
          everConnected = true;
          window.clearTimeout(timers.current.ring);
          window.clearTimeout(timers.current.lost);
          timers.current.lost = undefined;
          setReconnecting(false);
          setSession((current) => (current && !current.connectedAt ? { ...current, connectedAt: Date.now() } : current));
          setPhase('active');
        } else if (state === 'failed' && !everConnected) {
          finish('Connection failed');
        } else if ((state === 'disconnected' || state === 'failed') && everConnected && !timers.current.lost) {
          // The network changed or dropped: keep the call and rebuild the media path.
          setReconnecting(true);
          timers.current.lost = window.setTimeout(() => finish('Connection lost'), RECONNECT_MS);
        }
      });
      return pc;
    },
    [finish],
  );

  const connectRoom = useCallback(async (next: Session) => {
    if (!next.roomCall || joinAbort.current || activeId.current !== next.callId) return;
    const controller = new AbortController();
    joinAbort.current = controller;
    const current = () => !controller.signal.aborted && activeId.current === next.callId;
    // On hold: what its screen will show once it is back.
    const keep = (news: Partial<Held>) => { if (held.current?.session.callId === next.callId) Object.assign(held.current, news); };
    const end = (message: string) => {
      if (!current()) return;
      void sendRoomSignal(next.peer, next.callId, 'end');
      finish(message);
    };
    try {
      const { joinMediaRoom } = await import('@/lib/calls/mediaRoom');
      if (!current()) return;
      const connected = await joinMediaRoom(next.roomCall, next.video, controller.signal, {
        onLocal: stream => { if (current()) setLocalStream(stream); else keep({ local: stream }); },
        onMicrophoneMuted: value => { if (current()) setMuted(value); },
        onRemote: stream => { if (current()) setRemoteStream(stream); else keep({ remote: stream }); },
        onRemoteScreen: stream => { if (current()) setRemoteScreen(stream); else keep({ remoteScreen: stream }); },
        onSharing: enabled => { if (current()) setSharing(enabled); },
        onConnected: () => {
          keep({ reconnecting: false });
          if (!current()) return;
          window.clearTimeout(timers.current.ring);
          setPhase('active');
          setReconnecting(false);
          setSession(previous => previous && { ...previous, connectedAt: previous.connectedAt ?? Date.now() });
        },
        onReconnecting: () => { if (current()) setReconnecting(true); else keep({ reconnecting: true }); },
        onQuality: measured => { if (current()) setQuality(measured); else keep({ quality: measured }); },
        onPeerState: state => { if (current()) setPeer(state); else keep({ peer: state }); },
        onPeerGone: gone => {
          if (gone) peerGone.current = next.callId;
          else if (peerGone.current === next.callId) peerGone.current = undefined;
        },
        onEnded: () => {
          if (held.current?.session.callId === next.callId) { dropHeld(true); return; }
          const over = () => end(t('Call ended'));
          // They may have gone ahead to the meeting: what became of our answer tells.
          if (following.current?.callId === next.callId) following.current.left = over;
          else over();
        },
      }, { dataSaver: dataSaver.current, noiseFilter: noiseFilter.current, videoEffects: effects.current });
      if (current()) {
        room.current = connected;
        setRoomReady(true);
      } else connected.close();
    } catch (error) {
      const detail = error instanceof Error ? error.name : '';
      const reason = detail === 'NotSupportedError' ? t('This browser does not support encrypted calls')
        : detail === 'NotAllowedError' || detail === 'NotFoundError' ? mediaError(error, next.video)
        : error instanceof Error && error.cause === 503 ? t('Call service unavailable')
        : t('Could not connect to the call service');
      end(reason);
    }
  }, [finish, sendRoomSignal, dropHeld]);

  /** `ready`: the call before this one lets go of the microphone first. */
  const answerRoom = useCallback((next: Session, ready?: Promise<unknown>) => {
    const { callId, peer } = next;
    accepting.current = true;
    window.clearTimeout(timers.current.ring);
    setPhase('connecting');
    timers.current.ring = window.setTimeout(() => {
      void sendRoomSignal(peer, callId, 'end');
      finish(t('Could not connect'));
    }, CONNECT_MS);
    void sendRoomSignal(peer, callId, 'answer');
    if (ready) void ready.then(() => connectRoom(next));
    else void connectRoom(next);
  }, [sendRoomSignal, connectRoom, finish]);

  const startCall = useCallback((peer: string, video: boolean, options?: { small?: boolean }) => {
    if (!supported || !me || peer === me || activeId.current || held.current) return;
    // They are calling right now, without ringing here. A second call would cross with theirs,
    // and each side could wait for the other: answer the one they started.
    const waiting = quietOffer.current;
    const answerUntil = waiting ? (waiting.createdAt + ROOM_RING_SECONDS) * 1000 : 0;
    if (waiting?.from === peer) quietOffer.current = undefined;
    if (waiting?.from === peer && waiting.roomCall && Date.now() < answerUntil) {
      const incoming: Session = { callId: waiting.callId, peer, incoming: true, video: video && waiting.video, roomCall: waiting.roomCall, answerUntil };
      beginSession(incoming);
      if (options?.small) setMinimized(true);
      answerRoom(incoming);
      return;
    }
    const { callId, secret } = mintRoomCall();
    const broker = CALL_BROKER;
    const invite = { secret, broker };
    const next = { callId, peer, incoming: false, video, roomCall: invite };
    beginSession(next);
    if (options?.small) setMinimized(true);
    timers.current.ring = window.setTimeout(() => {
      if (activeId.current !== callId) return;
      void sendRoomSignal(peer, callId, 'end');
      finish(t('No answer'));
    }, ROOM_RING_SECONDS * 1000);
    if (!encryptedCallsSupported()) {
      finish(t('Update your browser to make an encrypted call'));
      return;
    }
    // The media client is a large download. Fetch it while the invitation goes out
    // instead of making the other phone wait for it before it can ring.
    void import('@/lib/calls/mediaRoom').catch(() => undefined);
    void iceServers();
    // The signed room grant already checks service health. A separate probe can lag
    // behind a successful pickup and used to cancel a call that was already connecting.
    void sendRoomSignal(peer, callId, 'offer', invite, video).catch(() => false).then(sent => {
      if (activeId.current !== callId || joinAbort.current) return;
      if (sent) void connectRoom(next);
      else finish(t('Could not deliver the call invitation'));
    });
  }, [supported, me, beginSession, answerRoom, sendRoomSignal, connectRoom, finish]);

  /** A group's call is a meeting: say yes, close the ringing screen and go in. */
  const answerGroup = (next: Session, { room: slug, title, chat }: NonNullable<Session['group']>) => {
    void sendRoomSignal(next.peer, next.callId, 'answer', undefined, false, { chat, room: slug });
    if (me && !chat) void saveCallResult(me, next.callId, { end: 'answered' });
    goToMeeting(next, { room: slug, chat: chat ?? next.peer, title, video: next.video });
  };

  /** `end` is what the chat says about it. */
  const closeWaiting = (end: 'missed' | 'declined' | 'answered') => {
    const call = takeWaiting();
    if (call && me && !call.group?.chat) void saveCallResult(me, call.callId, { end });
    return call;
  };
  const declineWaiting = () => {
    const call = closeWaiting('declined');
    if (call) void sendRoomSignal(call.peer, call.callId, 'decline', undefined, false, call.group);
  };

  /** From the call screen into a meeting, without "Call ended" in between. */
  const goToMeeting = (from: Session, to: Parameters<typeof openGroupCall>[0]) => {
    tellPhone({ do: 'call', id: from.callId, peer: from.peer, out: !from.incoming, video: from.video, state: 'ended', visible: document.visibilityState === 'visible' });
    release();
    dropHeld(true);
    // Nothing waits behind a meeting.
    declineWaiting();
    setSession(null);
    setPhase('idle');
    setMinimized(false);
    openGroupCall(to);
    void navigate(meetingPath(to.room));
  };

  /** A call for two goes on as a meeting, with the microphone and camera as they are. */
  const moveCall = (from: Session, slug: string) => {
    if (me && from.connectedAt) void saveCallResult(me, from.callId, { end: 'answered', seconds: Math.round((Date.now() - from.connectedAt) / 1000) });
    goToMeeting(from, { room: slug, chat: from.peer, title: '', video: !devices.current.cameraOff, microphone: !devices.current.muted });
  };

  /**
   * Adds people to a call for two. The other person's app is asked first and moves by itself; an
   * older one doesn't answer, and then the call stays as it is.
   */
  const addPeople = async (people: string[]) => {
    const from = session;
    if (!user || !from?.roomCall || phase !== 'active' || moving.current || following.current || people.length === 0) return;
    setControlError('');
    const slug = mintGroupRoom();
    const video = !cameraOff;
    let agreed: (answer: MoveAnswer) => void = () => {};
    let theirs = false;
    /** Hung up, also when the other side had said yes already. */
    let off = false;
    const answer = new Promise<MoveAnswer>((resolve) => { agreed = resolve; });
    moving.current = { room: slug, peer: from.peer, agreed: (said) => {
      if (said === 'theirs') { theirs = true; joining.current = { people, video }; }
      if (said === 'no') off = true;
      agreed(said);
    } };
    let timer: number | undefined;
    let opened = false;
    try {
      sweepGroupRooms(user);
      await createMeeting(slug, 'Group call', '', user, AbortSignal.timeout(20_000));
      opened = true;
      rememberGroupRoom(slug, user.pubkey);
      if (!theirs) await sendRoomSignal(from.peer, mintRoomCall().callId, 'offer', undefined, video, { room: slug, moves: from.callId });
      timer = window.setTimeout(() => agreed('no'), MOVE_MS);
      const reply = await answer;
      const said = off ? 'no' : reply;
      if (said === 'theirs') { void closeGroupRoom(slug, user); return; }
      if (said === 'no') {
        // Hung up meanwhile: nothing to add people to, and nothing to say.
        if (activeId.current !== from.callId) { void closeGroupRoom(slug, user); return; }
        throw new Error(t('Their app can’t do this yet.'));
      }
      ringGroup({ room: slug }, people, video, groupRinger(sendRoomSignal, user.pubkey));
      moveCall(from, slug);
    } catch (reason) {
      if (opened) void closeGroupRoom(slug, user);
      // The call covers the screen and its toasts, so it says this itself.
      if (activeId.current === from.callId) setControlError(`${t('Could not add people')}: ${meetingError(reason)}`);
    } finally {
      window.clearTimeout(timer);
      moving.current = undefined;
    }
  };

  const acceptSession = (next: Session, ready?: Promise<unknown>) => {
    const { callId, peer, video, offerSdp, roomCall } = next;
    if (activeId.current !== callId || accepting.current) return;
    if (next.answerUntil !== undefined && Date.now() >= next.answerUntil) {
      finish(t('Missed call'));
      return;
    }
    if (next.group) { answerGroup(next, next.group); return; }
    if (roomCall) { answerRoom(next, ready); return; }
    accepting.current = true;
    window.clearTimeout(timers.current.ring);
    setPhase('connecting');
    timers.current.ring = window.setTimeout(() => {
      void sendCallSignal(peer, callId, 'hangup');
      finish(t('Could not connect'));
    }, CONNECT_MS);
    if (!offerSdp) { finish(t('Invalid call invitation')); return; }
    void (async () => {
      try {
        const pc = await openPeer(callId, video);
        if (!pc) return;
        await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
        await pc.setLocalDescription(await pc.createAnswer());
        await iceGathered(pc);
        if (activeId.current !== callId) return;
        // The copy to ourselves stops the ringing on our other devices.
        const sent = await sendCallSignal(peer, callId, 'answer', pc.localDescription?.sdp ?? '', { copySelf: true });
        if (activeId.current === callId && !sent) finish(t('Could not connect'));
      } catch (error) {
        if (activeId.current === callId) {
          void sendCallSignal(peer, callId, 'reject');
          finish(mediaError(error, video));
        }
      }
    })();
  };

  const accept = () => {
    if (!session || phase !== 'incoming') return;
    acceptSession(session);
    // Answered in the middle of a game: the call goes small, so the board stays in view.
    if (document.querySelector('[data-game-window]')) setMinimized(true);
  };

  const declineSession = (incoming: Session) => {
    if (activeSession.current !== incoming || activeId.current !== incoming.callId || accepting.current) return;
    if (incoming.answerUntil !== undefined && Date.now() >= incoming.answerUntil) {
      finish(t('Missed call'));
      return;
    }
    const sending = incoming.group || incoming.roomCall ? sendRoomSignal(incoming.peer, incoming.callId, 'decline', undefined, false, incoming.group)
      : sendCallSignal(incoming.peer, incoming.callId, 'reject', '', { copySelf: true });
    finish(t('Declined'));
    void sending.catch(() => false).then(async sent => {
      if (sent) return;
      const title = t('Call silenced. Could not notify the caller.');
      toast({ title, variant: 'destructive' });
      if (document.visibilityState === 'visible' || (await pushGet('state'))?.me !== me) return;
      const registration = await navigator.serviceWorker?.getRegistration();
      await registration?.showNotification(title, { silent: true, data: { url: '/' } });
    }).catch(() => undefined);
  };

  const actFromNotification = useEffectEvent(async () => {
    const incoming = activeSession.current;
    if (!me || !incoming?.incoming || phase !== 'incoming') return;
    if ((incoming.roomCall || incoming.group) && await updateCallWake(me, incoming.peer, incoming.callId, 'consume-decline')) {
      declineSession(incoming);
      return;
    }
    // In the Android app the phone's own call screen may still hold the focus.
    if (document.visibilityState !== 'visible' || !(document.hasFocus() || inAndroidApp())) return;
    if (await updateCallWake(me, incoming.peer, incoming.callId, 'consume-answer') &&
        activeSession.current === incoming && activeId.current === incoming.callId) acceptSession(incoming);
  });

  useEffect(() => {
    if (phase !== 'incoming' || !session) return;
    const check = () => { void actFromNotification(); };
    const onMessage = (event: MessageEvent<WorkerMessage>) => {
      const type = event.data?.type;
      if (event.origin === location.origin && (type === 'call-answer' || type === 'call-decline') &&
          event.data.owner === me && event.data.callId === session.callId) check();
    };
    // Answered or declined on the phone's own call screen.
    const onPhone = () => {
      const chosen = takePhoneAction();
      if (!chosen || chosen.action === 'hangup' || !me || chosen.me !== me || chosen.peer !== session.peer || chosen.id !== session.callId) { check(); return; }
      void updateCallWake(me, chosen.peer, chosen.id, chosen.action, Date.now() + ROOM_RING_SECONDS * 1000).then(check);
    };
    onPhone();
    window.addEventListener(PHONE_CALL_EVENT, onPhone);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener(PHONE_CALL_EVENT, onPhone);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
  }, [phase, session, me]);

  const decline = () => {
    if (session && phase === 'incoming') declineSession(session);
  };

  /** Puts the call on the screen on hold. Settles once it has let go of the microphone. */
  const hold = (): Promise<unknown> | undefined => {
    const handle = room.current;
    const abort = joinAbort.current;
    if (!session?.roomCall || phase !== 'active' || !handle || !abort || held.current || moving.current) return undefined;
    held.current = {
      session, room: handle, abort, local: localStream, remote: remoteStream, remoteScreen, muted, cameraOff, facing, quality, peer, reconnecting,
    };
    setHeldPeer(session.peer);
    detach();
    handle.setRemoteVideoVisible(false);
    void sendRoomSignal(session.peer, session.callId, 'hold');
    return Promise.race([handle.setHeld(true).catch(() => undefined), new Promise((resolve) => { window.setTimeout(resolve, HOLD_MS); })]);
  };

  /** The call on the screen goes on hold, and the other one comes back. */
  const switchCalls = () => {
    const next = held.current;
    if (!next || phase !== 'active') return;
    held.current = undefined;
    const ready = hold();
    if (!ready) { held.current = next; return; }
    const other = held.current;
    held.current = next;
    resumeHeld(ready);
    held.current = other;
    setHeldPeer(session?.peer);
  };

  /** A group's call is a meeting of its own: nothing waits behind it. */
  const canHold = (next: Session) => !next.group && !!session?.roomCall && phase === 'active' && roomReady;

  const answerWaiting = (keep: boolean) => {
    const next = waitingCall.current;
    if (!next) return;
    const ready = keep ? hold() : undefined;
    if (keep && !ready) return;
    takeWaiting();
    if (!keep && session && phase !== 'ended') {
      // That call was becoming a meeting: nobody goes there now.
      moving.current?.agreed('no');
      if (session.roomCall) void sendRoomSignal(session.peer, session.callId, 'end');
      else void sendCallSignal(session.peer, session.callId, 'hangup', '', { store: phase === 'outgoing' });
      if (me) {
        void saveCallResult(me, session.callId, session.connectedAt
          ? { end: 'answered', seconds: Math.round((Date.now() - session.connectedAt) / 1000) } : { end: session.incoming ? 'answered' : 'unanswered' });
      }
      release();
    }
    beginSession(next);
    acceptSession(next, ready);
  };

  const actOnWaiting = useEffectEvent(async (check: boolean) => {
    const call = waitingCall.current;
    if (!call || !me) return;
    if (call.answerUntil !== undefined && Date.now() >= call.answerUntil) { closeWaiting('missed'); return; }
    if (!check) return;
    // Answered or declined on its notification.
    if (await updateCallWake(me, call.peer, call.callId, 'consume-decline')) {
      if (waitingCall.current === call) declineWaiting();
    } else if (document.visibilityState === 'visible' && await updateCallWake(me, call.peer, call.callId, 'consume-answer') && waitingCall.current === call) {
      answerWaiting(canHold(call));
    }
  });
  const waitingUntil = waiting?.answerUntil;
  useEffect(() => {
    if (!waitingUntil) return;
    const timer = window.setTimeout(() => void actOnWaiting(false), Math.max(0, waitingUntil - Date.now()) + 50);
    const check = () => void actOnWaiting(true);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    navigator.serviceWorker?.addEventListener('message', check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      navigator.serviceWorker?.removeEventListener('message', check);
    };
  }, [waitingUntil]);

  const hangUp = () => {
    moving.current?.agreed('no');
    if (!session || phase === 'ended' || phase === 'idle') return;
    if (session.roomCall) void sendRoomSignal(session.peer, session.callId, 'end');
    else void sendCallSignal(session.peer, session.callId, 'hangup', '', { store: phase === 'outgoing' });
    finish(phase === 'outgoing' ? t('Cancelled') : t('Call ended'));
  };

  // With the microphone and camera as they are now, not as they were when the other side asked.
  const goAlong = useEffectEvent((from: Session, room: string) => {
    if (activeId.current !== from.callId || phase !== 'active') return false;
    const more = joining.current;
    if (more && user) ringGroup({ room }, more.people, more.video, groupRinger(sendRoomSignal, user.pubkey));
    moveCall(from, room);
    toast({ title: t('Now a group call'), description: t('No longer end-to-end encrypted.') });
    return true;
  });

  /** Done with the screen of a call nobody took. */
  const closeEnded = () => {
    if (phase !== 'ended') return;
    window.clearTimeout(timers.current.close);
    setSession(null);
    setPhase('idle');
    setMuted(false);
    setRinging(false);
  };
  const leaveMail = (kind: CallMail) => {
    if (!session?.mail) return;
    closeEnded();
    leaveCallMail(session.peer, kind);
    void navigate(conversationRoute(session.peer));
  };

  const onOffer = useEffectEvent((offer: CallOffer) => {
    if (!supported || !me || offer.from === me) return;
    const answerUntil = (offer.createdAt + (offer.roomCall || offer.group ? ROOM_RING_SECONDS : RING_SECONDS)) * 1000;
    if (answerUntil <= Date.now()) return;
    const previous = activeSession.current;
    if (offer.group?.moves) {
      // Only the person in this call can take it somewhere else.
      if (!session?.roomCall || session.callId !== offer.group.moves || session.peer !== offer.from || phase !== 'active') return;
      const { room } = offer.group;
      if (following.current) return;
      if (moving.current) {
        // Both asked at once: both sides pick the same one of the two meetings.
        if (me < offer.from) return;
        moving.current.agreed('theirs');
      }
      const answer: { callId: string; left?: () => void } = { callId: session.callId };
      following.current = answer;
      // The call for two is left only once the answer is out, and while the other side still waits for it.
      const asked = Date.now();
      const pause = (ms: number) => new Promise<false>((resolve) => setTimeout(() => resolve(false), ms));
      void Promise.race([
        sendRoomSignal(offer.from, offer.callId, 'answer', undefined, false, offer.group).catch(() => false),
        pause(MOVE_ANSWER_MS),
      ]).then(async (out) => {
        let sent = out && Date.now() - asked < MOVE_MS - MOVE_TRAVEL_MS;
        if (!sent) {
          // Late, or so it seems: they have given up, or it reached them after all and they are in the meeting.
          // Their leaving tells, unless they hang up, which they say in a moment.
          let gone = 0;
          for (let waited = 0; gone < 1500 && waited < MOVE_MS; waited += 250) {
            await pause(250);
            gone = answer.left || peerGone.current === answer.callId ? gone + 250 : 0;
          }
          sent = gone > 0;
        }
        following.current = undefined;
        if (!sent || !goAlong(session, room)) {
          answer.left?.();
          if (joining.current) setControlError(t('Could not add people'));
        }
        joining.current = undefined;
      });
      return;
    }
    if ([previous, waitingCall.current, held.current?.session].some((call) => call?.callId === offer.callId)) return;
    const crossing = previous?.roomCall && offer.roomCall && previous.peer === offer.from && !previous.incoming && phase === 'outgoing';
    // In that meeting already, through the group's message.
    if (offer.group && liveMeeting() === offer.group.room) return;
    if (previous && !crossing && !liveMeeting() && (offer.roomCall || offer.group) && ['outgoing', 'connecting', 'active'].includes(phase) &&
        !held.current && !waitingCall.current && !moving.current) {
      const next = incomingSession(offer, answerUntil);
      waitingCall.current = next;
      setWaiting(next);
      if (offer.roomCall) void import('@/lib/calls/mediaRoom').catch(() => undefined);
      if (user?.method === 'nsec') void sendRoomSignal(offer.from, offer.callId, 'ringing', undefined, false, offer.group);
      return;
    }
    if (offer.group && (previous || liveMeeting())) {
      if (user?.method === 'nsec') void sendRoomSignal(offer.from, offer.callId, 'busy', undefined, false, offer.group);
      return;
    }
    if (previous && !crossing) {
      void saveCallResult(me, offer.callId, { end: 'missed' });
      if (offer.roomCall) {
        if (user?.method === 'nsec') void sendRoomSignal(offer.from, offer.callId, 'busy');
      } else void sendCallSignal(offer.from, offer.callId, 'busy');
      return;
    }
    if (crossing) {
      const merged = me < offer.from ? offer.callId : previous.callId;
      void saveCallResult(me, merged, { end: 'merged' });
      if (merged === offer.callId) return;
      release();
    }
    const next = incomingSession(offer, answerUntil);
    if (crossing) next.video = previous.video && offer.video;
    beginSession(next);
    if (crossing) { acceptSession(next); return; }
    if (offer.group) {
      if (user?.method === 'nsec') void sendRoomSignal(offer.from, offer.callId, 'ringing', undefined, false, offer.group);
    } else if (offer.roomCall) {
      // Load our media client while ringing so pickup doesn't wait for the download.
      const invite = offer.roomCall;
      void import('@/lib/calls/mediaRoom').then(({ prepareGrant }) => {
        if (activeSession.current === next && !accepting.current && ownCallService(invite.broker)) prepareGrant(invite);
      }).catch(() => undefined);
      // Our own push server: asking it for the relay tells no one else about this device.
      void iceServers();
      if (user?.method === 'nsec') void sendRoomSignal(offer.from, offer.callId, 'ringing');
    } else void sendCallSignal(offer.from, offer.callId, 'ringing');
  });

  const onQuietOffer = useEffectEvent((offer: CallOffer) => {
    const current = activeSession.current;
    // The user is already calling them: the two calls meet as usual.
    if (current?.peer === offer.from && !current.incoming) onOffer(offer);
    else quietOffer.current = offer;
  });

  const onSignal = useEffectEvent((signal: CallSignal) => {
    if (signal.group?.moves) {
      if (signal.type === 'answer' && moving.current?.room === signal.group.room && moving.current.peer === signal.from) moving.current.agreed('yes');
      return;
    }
    // They gave up, or it was answered on another device.
    if (signal.callId === quietOffer.current?.callId) quietOffer.current = undefined;
    const second = waitingCall.current;
    if (second && signal.callId === second.callId) {
      if (signal.from === me) {
        if (signal.peer === second.peer && (signal.type === 'answer' || signal.type === 'reject')) closeWaiting(signal.type === 'answer' ? 'answered' : 'declined');
      } else if (signal.from === second.peer && signal.type === 'hangup') closeWaiting('missed');
      return;
    }
    const quiet = held.current;
    if (quiet && signal.callId === quiet.session.callId) {
      if (signal.from !== quiet.session.peer) return;
      if (signal.type === 'hangup') dropHeld(false);
      else if (signal.type === 'hold' || signal.type === 'resume') quiet.session = { ...quiet.session, onHold: signal.type === 'hold' };
      return;
    }
    const session = activeSession.current;
    if (!session || signal.callId !== session.callId || !!signal.roomCall !== !!(session.roomCall || session.group)) return;
    if (signal.from === me) {
      if (signal.roomCall && signal.peer !== session.peer) return;
      if (session.incoming && phase === 'incoming' && (signal.type === 'answer' || signal.type === 'reject')) {
        finish(signal.type === 'answer' ? t('Answered on another device') : t('Declined'));
      }
      return;
    }
    if (signal.from !== session.peer) return;
    if (session.roomCall && signal.type === 'answer') {
      if (session.incoming || phase === 'active') return;
      setPhase('connecting');
      window.clearTimeout(timers.current.ring);
      timers.current.ring = window.setTimeout(() => {
        void sendRoomSignal(session.peer, session.callId, 'end');
        finish(t('Could not connect'));
      }, CONNECT_MS);
      void connectRoom(session);
      return;
    }
    if (signal.type === 'hold' || signal.type === 'resume') {
      setSession((current) => current && { ...current, onHold: signal.type === 'hold' });
      return;
    }
    const pc = pcRef.current;
    if (signal.type === 'ringing') {
      if (phase === 'outgoing') setRinging(true);
    } else if (signal.type === 'restart') {
      // The caller rebuilt its side after a network change: answer with ours.
      if (!pc || !signal.sdp || !session.incoming) return;
      const { peer, callId } = session;
      const offerSdp = signal.sdp;
      void (async () => {
        try {
          await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
          await pc.setLocalDescription(await pc.createAnswer());
          await iceGathered(pc);
          if (activeId.current === callId) void sendCallSignal(peer, callId, 'restart-answer', pc.localDescription?.sdp ?? '');
        } catch {
          // The caller retries with a new offer.
        }
      })();
    } else if (signal.type === 'reject') {
      if (phase !== 'active' && phase !== 'connecting') finish(t('Declined'));
    } else if (signal.type === 'busy') {
      if (phase !== 'active' && phase !== 'connecting') finish(t('Busy'));
    } else if (signal.type === 'hangup') {
      finish(phase === 'incoming' ? t('Missed call') : t('Call ended'));
    }
  });

  useEffect(
    () =>
      onCallEvent((event: CallEvent) => {
        if (event.kind === 'offer') onOffer(event.offer);
        else if (event.kind === 'quiet-offer') onQuietOffer(event.offer);
        else {
          noteGroupSignal(event.signal);
          onSignal(event.signal);
        }
      }),
    [],
  );

  // The other phone rang or declined while its app was closed.
  const onReply = useEffectEvent((reply: CallReply) => {
    if (!session || phase !== 'outgoing') return;
    if (reply === 'ringing') { setRinging(true); return; }
    // Their other devices stop ringing too.
    void sendRoomSignal(session.peer, session.callId, 'end');
    finish(reply === 'busy' ? t('Busy') : t('Declined'));
  });
  const waitingFor = phase === 'outgoing' && session?.roomCall ? session.callId : undefined;
  useEffect(() => {
    if (!waitingFor) return;
    const controller = new AbortController();
    void watchCallReply(waitingFor, controller.signal, onReply);
    return () => controller.abort();
  }, [waitingFor]);

  // Ended from a headset or a car, through the Android app.
  const onHeadset = useEffectEvent(() => {
    if (!session || phase === 'incoming') return;
    const chosen = takePhoneAction();
    if (chosen?.action === 'hangup' && chosen.id === session.callId) hangUp();
  });
  useEffect(() => {
    window.addEventListener(PHONE_CALL_EVENT, onHeadset);
    return () => window.removeEventListener(PHONE_CALL_EVENT, onHeadset);
  }, []);

  // The Android app keeps the phone's call list, and stops ringing when the page takes over.
  const callId = session?.callId;
  const outcome = session?.ended === t('Declined') ? 'declined' : session?.ended === t('Missed call') ? 'missed'
    : session?.ended === t('Answered on another device') ? 'elsewhere' : undefined;
  useEffect(() => {
    const call = session;
    if (!call || !callId || phase === 'idle') return;
    const tell = () => tellPhone({
      do: 'call', id: callId, peer: call.peer, out: !call.incoming, video: call.video,
      state: phase === 'ended' ? 'ended' : phase === 'active' || phase === 'connecting' && call.incoming ? 'active' : 'ringing',
      visible: document.visibilityState === 'visible', outcome, resumed: call.resumed,
    });
    tell();
    if (phase === 'ended') return;
    document.addEventListener('visibilitychange', tell);
    // The app ends its side of the call when it stops hearing from the page.
    const timer = window.setInterval(tell, 20_000);
    return () => {
      document.removeEventListener('visibilitychange', tell);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `session` changes with every small update.
  }, [phase, callId, outcome]);

  // How it went, for the call's row in the chat and in Calls. Noted once they are connected,
  // so closing the page in the middle doesn't leave it looking missed.
  const connectedAt = session?.connectedAt;
  const noteResult = useEffectEvent(() => {
    if (!me || !session || session.group?.chat) return;
    if (connectedAt) {
      void saveCallResult(me, session.callId, { end: 'answered', ...(phase === 'ended' && { seconds: Math.round((Date.now() - connectedAt) / 1000) }) });
    } else if (phase === 'ended') {
      const end = session.ended === t('Declined') ? 'declined'
        : session.incoming ? (outcome === 'elsewhere' ? 'answered' : 'missed')
        : session.ended === t('Busy') ? 'busy' : 'unanswered';
      void saveCallResult(me, session.callId, { end });
    }
  });
  useEffect(() => { noteResult(); }, [callId, connectedAt, phase]);

  // Ring while waiting for someone to pick up.
  useEffect(() => {
    if (phase !== 'incoming' && phase !== 'outgoing') return;
    if (phase === 'outgoing') return startRinging(phase);
    const incoming = activeSession.current;
    if (!incoming?.answerUntil) return;
    const deadline = incoming.answerUntil;
    const expire = () => {
      if (activeSession.current === incoming && !accepting.current && Date.now() >= deadline) {
        finish(t('Missed call'));
      }
    };
    let stop = () => {};
    let sounding = false;
    // Behind other apps, the Android app rings instead.
    const sound = () => {
      if (sounding || phoneCallAddress() && document.visibilityState !== 'visible') return;
      sounding = true;
      stop = startRinging('incoming', deadline);
    };
    sound();
    expire();
    const timer = window.setTimeout(expire, Math.max(0, deadline - Date.now()) + 50);
    document.addEventListener('visibilitychange', sound);
    document.addEventListener('visibilitychange', expire);
    window.addEventListener('pageshow', expire);
    return () => {
      window.clearTimeout(timer);
      stop();
      document.removeEventListener('visibilitychange', sound);
      document.removeEventListener('visibilitychange', expire);
      window.removeEventListener('pageshow', expire);
    };
  }, [phase, session?.callId, finish]);

  useEffect(() => {
    if (!roomReady) return;
    // The small floating windows still show their video: only a hidden page stops it,
    // and not while the call has a window of its own over other apps.
    const update = () => room.current?.setRemoteVideoVisible(systemPip || document.visibilityState === 'visible');
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [roomReady, systemPip, callId]);

  useEffect(() => {
    dataSaver.current = callDataSaver;
    if (roomReady) room.current?.setDataSaver(callDataSaver).catch(() => setControlError(t('Could not change the camera')));
  }, [roomReady, callId, callDataSaver]);
  useEffect(() => {
    noiseFilter.current = noiseRemoval;
    if (roomReady) room.current?.setNoiseFilter(noiseRemoval).catch(() => undefined);
  }, [roomReady, callId, noiseRemoval]);
  const { background, touchUp, look, face } = videoEffects;
  useEffect(() => {
    const next = { background, touchUp, look, face };
    effects.current = next;
    if (roomReady) room.current?.setVideoEffects(next).catch(() => undefined);
  }, [roomReady, callId, background, touchUp, look, face]);

  // A small window needs only a small picture: the bandwidth it saves goes to the sound.
  useEffect(() => {
    if (roomReady) room.current?.setRemoteVideoSize(systemPip ? 'medium' : minimized ? 'small' : 'large');
  }, [roomReady, callId, minimized, systemPip]);

  // Only when this goes away: what it calls may be made anew during a call, as when a group's keys change.
  const tearDown = useEffectEvent(() => { release(); dropHeld(true); });
  // Leaving the page ends the call for the other side too.
  const leave = useEffectEvent(() => {
    const other = held.current?.session;
    if (other) void sendRoomSignal(other.peer, other.callId, 'end');
    if (session && (phase === 'outgoing' || phase === 'connecting' || phase === 'active')) {
      if (session.roomCall) void sendRoomSignal(session.peer, session.callId, 'end');
      else void sendCallSignal(session.peer, session.callId, 'hangup');
    }
  });
  useEffect(() => {
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      tearDown();
    };
  }, []);

  const changeControl = async (operation: () => Promise<unknown>, error: string, apply?: () => void) => {
    const id = activeId.current;
    if (!id || controlInFlight.current) return;
    controlInFlight.current = true;
    setControlError('');
    try {
      await operation();
      if (activeId.current === id) apply?.();
    } catch {
      if (activeId.current === id) setControlError(error);
    } finally {
      if (activeId.current === id) controlInFlight.current = false;
    }
  };

  const toggleMute = () => {
    const next = !muted;
    const activeRoom = room.current;
    if (session?.roomCall) {
      if (activeRoom) void changeControl(() => activeRoom.setMuted(next), t('Could not change the microphone'));
      return;
    }
    for (const track of localStream?.getAudioTracks() ?? []) track.enabled = !next;
    setMuted(next);
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    const activeRoom = room.current;
    if (session?.roomCall) {
      if (activeRoom) void changeControl(() => activeRoom.setCamera(!next), t('Could not change the camera'), () => setCameraOff(next));
      return;
    }
    for (const track of localStream?.getVideoTracks() ?? []) track.enabled = !next;
    setCameraOff(next);
  };

  const toggleShare = async () => {
    const id = activeId.current;
    if (!id || shareBusy.current) return;
    const activeRoom = room.current;
    const sender = pcRef.current?.getSenders().find(item => item.track?.kind === 'video');
    if (!activeRoom && !sender) {
      setControlError(t('Start a new call from this app to share your screen.'));
      return;
    }
    if (!sharing && !navigator.mediaDevices?.getDisplayMedia) {
      setControlError(t('This browser can view a shared screen. To share your own, open the call in a browser with screen sharing.'));
      return;
    }
    shareBusy.current = true;
    setSharePending(true);
    setControlError('');
    try {
      if (activeRoom) {
        await activeRoom.setScreenShare(!sharing);
      } else if (sender) {
        // Older video calls have a single negotiated video sender.
        const restore = async () => {
          if (activeId.current !== id) return;
          legacyScreen.current?.stop();
          legacyScreen.current = null;
          setSharing(false);
          await sender.replaceTrack(streamRef.current?.getVideoTracks()[0] ?? null);
        };
        if (legacyScreen.current) {
          await restore();
        } else {
          const capture = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
          const [track] = capture.getVideoTracks();
          for (const item of capture.getTracks()) if (item !== track || activeId.current !== id) item.stop();
          if (!track || activeId.current !== id) return;
          legacyScreen.current = track;
          try { await sender.replaceTrack(track); }
          catch (error) {
            track.stop();
            if (legacyScreen.current === track) legacyScreen.current = null;
            throw error;
          }
          if (activeId.current !== id) return;
          if (track.readyState === 'ended') { await restore(); return; }
          track.addEventListener('ended', () => {
            if (legacyScreen.current === track) void restore().catch(() => {
              if (activeId.current === id) setControlError('Could not restore the camera');
            });
          }, { once: true });
          setSharing(true);
        }
      }
    } catch (error) {
      if (activeId.current === id) {
        const denied = error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name);
        setControlError(denied ? t('Screen sharing was not started.') : t('Could not change screen sharing. Try again.'));
      }
    } finally {
      if (activeId.current === id) { shareBusy.current = false; setSharePending(false); }
    }
  };

  const flipCamera = async () => {
    if (flipBusy.current) return;
    flipBusy.current = true;
    setFlipping(true);
    try {
      await flipTo(facing === 'user' ? 'environment' : 'user');
    } finally {
      flipBusy.current = false;
      setFlipping(false);
    }
  };

  const flipTo = async (next: 'user' | 'environment') => {
    const activeRoom = room.current;
    if (session?.roomCall) {
      if (activeRoom && !cameraOff) await changeControl(() => activeRoom.switchCamera(next), t('This camera is unavailable'), () => setFacing(next));
      return;
    }
    const pc = pcRef.current;
    const stream = streamRef.current;
    const sender = pc?.getSenders().find((item) => item.track?.kind === 'video');
    if (!pc || !stream || !sender || shareBusy.current || legacyScreen.current) return;
    const open = (side: 'user' | 'environment') => navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: side }, ...LEGACY_CAMERA } });
    // Phones open one camera at a time: this one closes before the other can open.
    for (const old of stream.getVideoTracks()) {
      stream.removeTrack(old);
      old.stop();
    }
    let side = next;
    let fresh: MediaStream | undefined;
    try {
      fresh = await open(next);
    } catch {
      // Only one camera, or the other one is busy: the one that was on comes back.
      side = facing;
      fresh = await open(facing).catch(() => navigator.mediaDevices.getUserMedia({ video: LEGACY_CAMERA }).catch(() => undefined));
      setControlError(t('This camera is unavailable'));
    }
    const [track] = fresh?.getVideoTracks() ?? [];
    if (!track || pcRef.current !== pc || shareBusy.current || legacyScreen.current) {
      for (const item of fresh?.getTracks() ?? []) item.stop();
      return;
    }
    await sender.replaceTrack(track).catch(() => undefined);
    track.enabled = !cameraOff;
    stream.addTrack(track);
    setFacing(side);
    setLocalStream(new MediaStream(stream.getTracks()));
  };

  /** Move to another microphone or camera; the settings panel shows the error when it can't. */
  const chooseInput = async (kind: InputKind, deviceId: string) => {
    const activeRoom = room.current;
    if (session?.roomCall) {
      if (!activeRoom) throw new Error('The call is not connected yet.');
      await activeRoom.setInput(kind, deviceId);
      if (kind === 'videoinput') setFacing('user');
      return;
    }
    // Older calls: open the device and put it on the one connection in place of the old one.
    const id = activeId.current;
    const pc = pcRef.current;
    const stream = streamRef.current;
    if (!pc || !stream) throw new Error('The call is not connected yet.');
    const audio = kind === 'audioinput';
    const fresh = await navigator.mediaDevices.getUserMedia(audio
      ? { audio: { ...voiceCapture, deviceId: { exact: deviceId } } }
      : { video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } } });
    const [track] = audio ? fresh.getAudioTracks() : fresh.getVideoTracks();
    const sender = pc.getSenders().find((item) => item.track?.kind === (audio ? 'audio' : 'video'));
    if (!track || !sender || pcRef.current !== pc || activeId.current !== id) {
      for (const item of fresh.getTracks()) item.stop();
      return;
    }
    // Keep the replacement silent until it has inherited the current mute state.
    track.enabled = false;
    try {
      // A shared screen keeps the video sender until sharing stops.
      if (audio || !legacyScreen.current) await sender.replaceTrack(track);
    } catch (error) {
      track.stop();
      throw error;
    }
    if (pcRef.current !== pc || activeId.current !== id) {
      track.stop();
      return;
    }
    const previous = audio ? stream.getAudioTracks() : stream.getVideoTracks();
    track.enabled = previous[0]?.enabled ?? (audio ? !muted : !cameraOff);
    for (const old of previous) {
      stream.removeTrack(old);
      old.stop();
    }
    stream.addTrack(track);
    if (!audio) setFacing('user');
    setLocalStream(new MediaStream(stream.getTracks()));
  };

  const inputDevice = (kind: InputKind) => {
    if (session?.roomCall) return room.current?.inputDevice(kind) ?? '';
    const track = kind === 'audioinput' ? localStream?.getAudioTracks()[0] : localStream?.getVideoTracks()[0];
    return track?.getSettings().deviceId ?? '';
  };
  const toggles: DeviceToggle[] = [
    // Older calls run straight between the two devices, without these.
    ...(!session?.roomCall ? [] : [
      ...(supportsNoiseFilter() ? [{
        label: t('Noise removal'), description: t('Keeps only your voice'), icon: <AudioLines />, checked: noiseRemoval,
        onChange: (on: boolean) => updateSettings({ noiseRemoval: on }),
      }] : []),
      { label: t('Use less data'), description: t('Video at 360p'), icon: <Gauge />, checked: callDataSaver, onChange: (on: boolean) => updateSettings({ callDataSaver: on }) },
    ]),
    ...(supportsLiveCaptions() ? [{
      label: t('Live captions'), description: t('Written on this device'), icon: <Captions />, checked: liveCaptions,
      onChange: (on: boolean) => updateSettings({ liveCaptions: on }),
      detail: <CaptionChoices />,
    }] : []),
  ];

  const value = useMemo<CallContextValue>(() => ({ supported, phase, startCall }), [supported, phase, startCall]);

  return (
    <CallContext.Provider value={value}>
      {children}
      {session && phase !== 'idle' && (
        <CallScreen
          key={session.callId}
          session={session}
          phase={phase}
          localStream={localStream}
          remoteStream={remoteStream}
          remoteScreen={remoteScreen}
          sharing={sharing}
          sharePending={sharePending}
          onToggleShare={() => void toggleShare()}
          controlsReady={session.roomCall ? roomReady : !!localStream}
          controlError={controlError}
          muted={muted}
          cameraOff={cameraOff}
          mirrored={mirrorSelfView(localStream?.getVideoTracks()[0], facing)}
          ringing={ringing}
          reconnecting={reconnecting}
          quality={quality}
          peer={peer}
          minimized={minimized}
          onMinimize={setMinimized}
          onAddPeople={addPeople}
          heldPeer={heldPeer}
          onSwitch={switchCalls}
          canLeaveMail={canEncrypt && !usesBasicSecurity(session.peer)}
          onLeaveMail={leaveMail}
          onCallAgain={() => startCall(session.peer, session.video)}
          onClose={closeEnded}
          onSystemPip={setSystemPip}
          onAccept={accept}
          onDecline={decline}
          onHangUp={hangUp}
          onToggleMute={toggleMute}
          onToggleCamera={toggleCamera}
          onFlipCamera={() => void flipCamera()}
          flipping={flipping}
          onChooseInput={chooseInput}
          inputDevice={inputDevice}
          toggles={toggles}
          captions={{ enabled: liveCaptions && supportsLiveCaptions(), language: captionLanguage(spoken), translate: captionTranslate, gpu: !callDataSaver }}
          videoEffects={videoEffects}
          effectsAvailable={!!session.roomCall && supportsVideoEffects()}
          onVideoEffects={next => updateSettings({ videoEffects: next })}
        />
      )}
      {waiting?.answerUntil && (
        <WaitingCall key={waiting.callId} peer={waiting.peer} video={waiting.video} group={waiting.group?.title} until={waiting.answerUntil}
          onDecline={declineWaiting} onEndAndAnswer={() => answerWaiting(false)} onHoldAndAnswer={canHold(waiting) ? () => answerWaiting(true) : undefined} />
      )}
    </CallContext.Provider>
  );
}

/* --------------------------------- screen --------------------------------- */

interface CallScreenProps {
  session: Session;
  phase: CallPhase;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  remoteScreen: MediaStream | null;
  sharing: boolean;
  sharePending: boolean;
  onToggleShare: () => void;
  controlsReady: boolean;
  controlError: string;
  muted: boolean;
  cameraOff: boolean;
  mirrored: boolean;
  ringing: boolean;
  reconnecting: boolean;
  quality: { local?: LinkQuality; remote?: LinkQuality };
  peer: PeerState;
  minimized: boolean;
  onMinimize: (minimized: boolean) => void;
  onAddPeople: (people: string[]) => Promise<void>;
  /** Who is on hold meanwhile. */
  heldPeer?: string;
  canLeaveMail: boolean;
  onLeaveMail: (kind: CallMail) => void;
  onCallAgain: () => void;
  onClose: () => void;
  onSwitch: () => void;
  /** Whether the call has a window of its own over other apps. */
  onSystemPip: (open: boolean) => void;
  onAccept: () => void;
  onDecline: () => void;
  onHangUp: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onFlipCamera: () => void;
  /** The camera is changing sides. */
  flipping: boolean;
  onChooseInput: (kind: InputKind, deviceId: string) => Promise<void>;
  inputDevice: (kind: InputKind) => string;
  toggles: DeviceToggle[];
  /** Live captions of what the other person says; `gpu` may use the larger model. */
  captions: { enabled: boolean; language: string; translate: string; gpu: boolean };
  videoEffects: VideoEffects;
  /** Effects run on calls through our media server, in browsers that can draw them. */
  effectsAvailable: boolean;
  onVideoEffects: (next: VideoEffects) => void;
}

function CallScreen(props: CallScreenProps) {
  const { session, phase, localStream, remoteStream, muted, cameraOff, ringing, reconnecting, minimized, onSystemPip } = props;
  const author = useAuthor(session.peer);
  const person = displayName(session.peer, author.data?.metadata);
  const name = session.group?.title || person;
  const remoteRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const remoteAudio = remoteStream?.getAudioTracks()[0];
  const screenVideo = props.remoteScreen?.getVideoTracks()[0];
  const remoteVideo = screenVideo ?? remoteStream?.getVideoTracks()[0];
  // Shrunk, nobody reads them: the model rests until the call is opened again.
  const captions = useLiveCaptions({ ...props.captions, enabled: props.captions.enabled && phase === 'active' && !minimized, tracks: remoteAudio ? [remoteAudio] : [] });

  useEffect(() => {
    if (remoteRef.current) remoteRef.current.srcObject = remoteVideo ? new MediaStream([remoteVideo]) : null;
  }, [remoteVideo]);

  // A camera held the same way as this screen fills it, like a phone call. A picture of the
  // other shape (a laptop camera on a phone) is shown whole, so nobody is cropped out.
  const [fillVideo, setFillVideo] = useState(false);
  useEffect(() => {
    const video = remoteRef.current;
    if (!video) return;
    const fit = () => {
      if (!video.videoWidth || !video.videoHeight) return;
      setFillVideo((video.videoWidth >= video.videoHeight) === (window.innerWidth >= window.innerHeight));
    };
    fit();
    video.addEventListener('loadedmetadata', fit);
    video.addEventListener('resize', fit);
    window.addEventListener('resize', fit);
    return () => {
      video.removeEventListener('loadedmetadata', fit);
      video.removeEventListener('resize', fit);
      window.removeEventListener('resize', fit);
    };
  }, [remoteVideo]);

  const playRemoteAudio = useCallback(() => {
    const audio = audioRef.current;
    const stream = audio?.srcObject;
    if (!audio || !stream) return;
    void audio.play().catch(() => {
      // A replaced track can reject its pending play after the new track is already audible.
      if (audio.srcObject === stream && audio.paused) setAudioBlocked(true);
    });
  }, [setAudioBlocked]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !remoteAudio) return;
    audio.srcObject = new MediaStream([remoteAudio]);
    playRemoteAudio();
    const resume = () => {
      if (audio.paused && remoteAudio.readyState === 'live' && document.visibilityState === 'visible') playRemoteAudio();
    };
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    remoteAudio.addEventListener('unmute', resume);
    return () => {
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
      remoteAudio.removeEventListener('unmute', resume);
      audio.srcObject = null;
    };
  }, [remoteAudio, playRemoteAudio]);

  useEffect(() => {
    if (phase !== 'active') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  // Move focus into the call when it takes over the screen, so a screen reader announces it
  // and keys no longer reach the page behind. Focus goes to the screen itself, not to a
  // button: someone typing must not answer or decline with the next key press.
  const screenRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    screenRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  // Keep the screen on during a call.
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let released = false;
    navigator.wakeLock
      ?.request('screen')
      .then((sentinel) => {
        if (released) void sentinel.release();
        else lock = sentinel;
      })
      .catch(() => undefined);
    return () => {
      released = true;
      void lock?.release().catch(() => undefined);
    };
  }, []);

  const kind = session.video ? 'video' : 'voice';
  const status =
    phase === 'ended'
      ? (session.ended ?? t('Call ended'))
      : phase === 'incoming'
        ? session.group ? session.group.title ? tf('{name} is calling the group', { name: person }) : t('Incoming group call') : (kind === 'video' ? t('Incoming video call') : t('Incoming voice call'))
        : phase === 'outgoing'
          ? ringing
            ? t('Ringing…')
            : t('Calling…')
          : phase === 'connecting'
            ? t('Connecting…')
            : reconnecting
              ? t('Reconnecting…')
              : session.onHold ? t('You are on hold')
              : formatDuration(now - (session.connectedAt ?? now));

  const showRemoteVideo = phase === 'active' && !!remoteVideo;
  const showLocalVideo = !!localStream?.getVideoTracks().length && !cameraOff && phase !== 'ended';
  const canFlip = useCanFlipCamera(showLocalVideo);

  // Shrinking the call only makes sense once it is under way; a ringing phone stays full screen.
  const canMinimize = phase === 'outgoing' || phase === 'connecting' || phase === 'active';
  // Hung up from the small window: it says so there, rather than filling the screen.
  const collapsed = minimized && (canMinimize || phase === 'ended');
  // Back shrinks the call to a small window instead of leaving the page under it.
  useBackDismiss(canMinimize && !collapsed, () => props.onMinimize(true));
  const offersMail = phase === 'ended' && !!session.mail && !collapsed;
  useBackDismiss(offersMail, props.onClose);
  useBarColor(collapsed ? undefined : '#0c0a09');
  const tile = useFloatingTile(screenRef);
  useEffect(() => {
    if (!collapsed) screenRef.current?.focus({ preventScroll: true });
  }, [collapsed]);
  // On a computer the call can also float over other apps, like Google Meet's.
  const callLabel = kind === 'video' ? tf('Video call with {name}', { name }) : tf('Voice call with {name}', { name });
  const pip = useSystemPip({ live: canMinimize });
  const away = !!pip.window;
  useEffect(() => {
    onSystemPip(away);
    return () => onSystemPip(false);
  }, [away, onSystemPip]);
  const attachPipVideo = useCallback((element: HTMLVideoElement | null) => {
    if (element) element.srcObject = remoteVideo ? new MediaStream([remoteVideo]) : null;
  }, [remoteVideo]);
  const attachPipSelf = useCallback((element: HTMLVideoElement | null) => {
    if (element) element.srcObject = localStream;
  }, [localStream]);
  const popOut = () => {
    void pip.open();
    props.onMinimize(true);
  };
  const returnFromPip = () => {
    pip.close();
    props.onMinimize(false);
    window.focus();
  };

  // The weaker of the two connections, and whose it is.
  const weakSide = weakLink(props.quality.local) ? 'local' : weakLink(props.quality.remote) ? 'remote' : undefined;
  const shownQuality = [props.quality.local, props.quality.remote].reduce<LinkQuality | undefined>(
    (worst, next) => !next ? worst : !worst || qualityRank[next] < qualityRank[worst] ? next : worst, undefined);
  const peerVideoPaused = showRemoteVideo && !screenVideo && props.peer.videoPaused;

  // Over the other person's picture the controls step aside after a few seconds, like a video
  // player, and a tap brings them back. Anything that needs attention keeps them in view.
  const immersive = phase === 'active' && showRemoteVideo && !collapsed;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [effectsOpen, setEffectsOpen] = useState(false);
  const effectsShown = phase === 'active' && props.effectsAvailable && !cameraOff;
  const needsAudioTap = audioBlocked && remoteAudio?.readyState === 'live' && phase === 'active';
  const holdControls = reconnecting || !!props.controlError || needsAudioTap || !!weakSide || props.sharing || peerVideoPaused || settingsOpen || effectsOpen;
  const [idle, setIdle] = useState(false);
  const [activity, setActivity] = useState(0);
  useEffect(() => {
    if (!immersive || holdControls) return;
    const timer = window.setTimeout(() => setIdle(true), CONTROLS_IDLE_MS);
    return () => window.clearTimeout(timer);
  }, [immersive, holdControls, activity]);
  useEffect(() => {
    if (!immersive) return;
    return () => setIdle(false);
  }, [immersive]);
  const controlsHidden = immersive && idle && !holdControls;
  const wake = () => {
    setIdle(false);
    setActivity((count) => count + 1);
  };
  const onScreenClick = (event: ReactMouseEvent) => {
    // Clicks in the settings panel reach here through its portal, but aren't on the call screen.
    if (!(event.target instanceof Node) || !screenRef.current?.contains(event.target)) return;
    if (event.target instanceof Element && event.target.closest('button, a, [data-self-view]')) wake();
    else if (controlsHidden) wake();
    else setIdle(true);
  };
  // A moving mouse keeps them up too, counted at most once a second.
  const lastMove = useRef(0);
  const onPointerMove = (event: ReactPointerEvent) => {
    if (event.pointerType !== 'mouse' || (!controlsHidden && event.timeStamp - lastMove.current < 1000)) return;
    lastMove.current = event.timeStamp;
    wake();
  };
  const fade = cn('transition-opacity duration-300 motion-reduce:transition-none', controlsHidden && 'pointer-events-none opacity-0');
  const compactStatus = needsAudioTap ? (
    <button type="button" onClick={playRemoteAudio} aria-label={t('Tap to hear the call')} title={t('Tap to hear the call')}
      className="pointer-events-auto grid size-10 place-items-center rounded-full text-amber-300 focus-visible:outline-2">
      <VolumeX aria-hidden="true" className="size-5" />
    </button>
  ) : status;

  return (
    <div
      ref={screenRef}
      tabIndex={-1}
      data-call-screen=""
      role={collapsed ? 'region' : 'dialog'}
      aria-modal={collapsed ? undefined : true}
      aria-label={callLabel}
      onPointerDown={collapsed ? tile.onPointerDown : undefined}
      onClick={immersive ? onScreenClick : undefined}
      onPointerMove={immersive ? onPointerMove : undefined}
      onKeyDown={immersive ? wake : undefined}
      onFocus={immersive ? wake : undefined}
      className={cn(
        // An open window (a dialog) switches the page behind it off: a call must still answer to touch.
        'pointer-events-auto overflow-hidden text-white outline-none',
        collapsed
          ? tile.className
          : 'fixed inset-0 z-[95] flex flex-col bg-stone-950 animate-in fade-in duration-200 motion-reduce:animate-none',
        // Its own window is showing it: the small one in the app steps aside, sound and all kept.
        collapsed && away && 'hidden',
        controlsHidden && 'cursor-none',
      )}
    >
      {pip.window && (
        <SystemPip window={pip.window} label={callLabel}>
          {showRemoteVideo ? (
            <video ref={attachPipVideo} autoPlay playsInline muted aria-label={screenVideo ? tf("{name}'s shared screen", { name }) : tf("{name}'s video", { name })}
              className={cn('absolute inset-0 size-full', screenVideo ? 'object-contain' : 'object-cover')} />
          ) : (
            <div aria-hidden="true" className="absolute inset-0 grid place-items-center bg-stone-950 pb-16">
              <UserAvatar pubkey={session.peer} className="size-20 ring-2 ring-white/15" />
            </div>
          )}
          {showLocalVideo && !screenVideo && (
            <video ref={attachPipSelf} autoPlay playsInline muted aria-label={t('Your camera')}
              className={cn('absolute end-2 top-10 aspect-[3/4] w-16 rounded-lg bg-stone-800 object-cover shadow-lg ring-1 ring-white/20', props.mirrored && '-scale-x-100')} />
          )}
          <PipOverlay status={compactStatus} name={name} expandLabel={t('Return to call')} onExpand={returnFromPip}>
            {phase !== 'ended' && <>
            <PipButton label={muted ? t('Unmute') : t('Mute')} aria-pressed={muted} disabled={!props.controlsReady} onClick={props.onToggleMute}>
              {muted ? <MicOff /> : <Mic />}
            </PipButton>
            <PipButton label={t('Hang up')} tone="danger" onClick={props.onHangUp}>
              <PhoneOff />
            </PipButton>
            </>}
          </PipOverlay>
        </SystemPip>
      )}
      {collapsed && !showRemoteVideo && (
        <div aria-hidden="true" className="absolute inset-0 grid place-items-center bg-stone-950 pb-16 sm:pb-10">
          <UserAvatar pubkey={session.peer} className="size-14 ring-2 ring-white/15 sm:size-12" />
        </div>
      )}
      {collapsed && (
        <PipOverlay status={compactStatus} name={name} expandLabel={t('Return to call')} onExpand={() => props.onMinimize(false)}>
          {phase !== 'ended' && <>
          <PipButton label={muted ? t('Unmute') : t('Mute')} aria-pressed={muted} disabled={!props.controlsReady} onClick={props.onToggleMute}>
            {muted ? <MicOff /> : <Mic />}
          </PipButton>
          <PipButton label={t('Hang up')} tone="danger" onClick={props.onHangUp}>
            <PhoneOff />
          </PipButton>
          </>}
        </PipOverlay>
      )}
      {canMinimize && !collapsed && (
        <button
          type="button"
          aria-label={t('Minimize call')}
          onClick={() => props.onMinimize(true)}
          className={cn('absolute top-[max(0.75rem,env(safe-area-inset-top))] start-3 z-20 flex size-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-md hover:bg-white/25 focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none', fade)}
        >
          <ChevronDown className="size-6" />
        </button>
      )}
      {offersMail && (
        <button
          type="button"
          aria-label={t('Close')}
          onClick={props.onClose}
          className="absolute top-[max(0.75rem,env(safe-area-inset-top))] start-3 z-20 flex size-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-md hover:bg-white/25 focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none"
        >
          <X className="size-6" />
        </button>
      )}
      {pip.supported && canMinimize && !collapsed && (
        <button
          type="button"
          aria-label={t('Picture in picture')}
          title={t('Picture in picture')}
          onClick={popOut}
          className={cn('absolute top-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)] start-3 z-20 flex size-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-md hover:bg-white/25 focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none', fade)}
        >
          <PictureInPicture2 className="size-5" />
        </button>
      )}
      {phase === 'active' && session.roomCall && !collapsed && (
        <button
          type="button"
          aria-label={t('Add people')}
          title={t('Add people')}
          aria-haspopup="dialog"
          // Small while choosing, so the list is not behind the call.
          onClick={() => { setAdding(true); props.onMinimize(true); }}
          className={cn('absolute start-3 z-20 flex size-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-md hover:bg-white/25 focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none',
            pip.supported ? 'top-[calc(max(0.75rem,env(safe-area-inset-top))+6.5rem)]' : 'top-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)]', fade)}
        >
          <UserPlus className="size-5" />
        </button>
      )}
      {adding && phase === 'active' && (
        <Suspense fallback={null}>
          <NewChatDialog open onOpenChange={(open) => { if (!open) { setAdding(false); props.onMinimize(false); } }} pick={{
            title: t('Add people'), confirmLabel: t('Call'), note: t('Group calls are not end-to-end encrypted.'),
            exclude: [session.peer], max: MAX_GROUP_RING - 1, onConfirm: props.onAddPeople,
          }} />
        </Suspense>
      )}
      <audio ref={audioRef} autoPlay onPlaying={() => setAudioBlocked(false)}
        onPause={event => { if (event.currentTarget.srcObject && event.currentTarget.paused) setAudioBlocked(true); }} />
      <video
        ref={remoteRef}
        autoPlay
        playsInline
        muted
        aria-label={screenVideo ? tf("{name}'s shared screen", { name }) : tf("{name}'s video", { name })}
        className={cn(
          collapsed ? cn('absolute inset-0 size-full', screenVideo ? 'object-contain' : 'object-cover')
          : screenVideo ? 'order-1 min-h-0 w-full flex-1 object-contain' : cn('absolute inset-0 size-full', fillVideo ? 'object-cover' : 'object-contain'),
          !showRemoteVideo && 'hidden')}
      />
      {!showRemoteVideo && !collapsed && <div aria-hidden="true" className="absolute inset-0 bg-stone-950" />}
      {/* The last frame would sit frozen: say why the picture stopped, and that the sound goes on. */}
      {peerVideoPaused && (
        <div className="absolute inset-0 grid place-items-center bg-stone-950/75 backdrop-blur-md">
          <div className="flex flex-col items-center gap-4 px-6 text-center">
            <UserAvatar pubkey={session.peer} className={cn(collapsed ? 'size-14' : 'size-24', 'ring-4 ring-white/10')} />
            {!collapsed && (
              <p role="status" className="flex items-center gap-1.5 rounded-full bg-black/50 px-3 py-1.5 text-sm text-white">
                <VideoOff aria-hidden="true" className="size-4" />
                {t('Video paused, weak network')}
              </p>
            )}
          </div>
        </div>
      )}

      {showLocalVideo && !screenVideo && !collapsed && (
        <SelfView stream={localStream} mirrored={props.mirrored} raised={!controlsHidden}
          onFlip={canFlip ? props.onFlipCamera : undefined} flipping={props.flipping}
          flipDisabled={!props.controlsReady || (!session.roomCall && (props.sharing || props.sharePending))} />
      )}

      <ScrollArea
        className={cn('z-[5] flex-1', screenVideo && 'max-h-[35%] flex-none', collapsed && 'hidden', fade)}
        viewportClassName={cn(
          'flex flex-col overscroll-contain px-6',
          // Over live video the name moves to the top left, clear of the self view.
          screenVideo ? 'items-start py-3 pe-4 ps-16 text-start'
          : showRemoteVideo
            ? 'items-start pt-[max(1.25rem,env(safe-area-inset-top))] pe-36 ps-16 text-start sm:pe-44'
            : 'items-center pt-[max(4rem,calc(env(safe-area-inset-top)+3rem))] text-center',
        )}
      >
        {!showRemoteVideo && (
          // A soft glow while they talk: on a quiet line it shows their voice is arriving.
          <div className={cn('rounded-full transition-shadow duration-300 motion-reduce:transition-none',
            phase === 'active' && props.peer.speaking && 'shadow-[0_0_0_6px_rgb(52_211_153/0.55),0_0_48px_8px_rgb(52_211_153/0.3)]')}>
            <UserAvatar pubkey={session.peer} className={cn('size-32 ring-4 ring-white/10 [&_[data-slot=avatar-fallback]]:text-5xl', (phase === 'incoming' || phase === 'outgoing') && 'animate-pulse motion-reduce:animate-none')} />
          </div>
        )}
        <h2 className={cn('max-w-full truncate font-display font-bold drop-shadow', showRemoteVideo ? 'text-xl' : 'mt-6 text-3xl')} dir="auto">
          {name}
        </h2>
        <div className={cn('mt-1 flex items-center gap-2', !showRemoteVideo && 'justify-center')}>
          <p role="status" aria-live="polite" className={cn('text-white/75 drop-shadow tabular-nums', showRemoteVideo ? 'text-sm' : 'text-lg')}>
            {status}
          </p>
          {phase === 'active' && !reconnecting && shownQuality && <SignalBars quality={shownQuality} side={weakSide} />}
        </div>
        {session.stranger && !session.group && phase === 'incoming' && (
          <p className="mt-3 rounded-full bg-white/10 px-3 py-1 text-sm text-white/85">{t('Not in your contacts')}</p>
        )}
        {session.roomCall && !showRemoteVideo && phase !== 'ended' && (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-white/60">
            <Lock aria-hidden="true" className="size-3.5" />
            {t('End-to-end encrypted')}
          </p>
        )}
        {phase === 'active' && props.peer.muted && !session.onHold && (
          <p role="status" className="mt-2 flex items-center gap-1.5 rounded-full bg-black/40 px-3 py-1 text-sm text-white">
            <MicOff aria-hidden="true" className="size-4" />
            <span aria-hidden="true">{t('Mic off')}</span>
            <span className="sr-only">{tf('{name} is muted', { name })}</span>
          </p>
        )}
        {phase === 'active' && !reconnecting && weakSide && (
          <div role="status" className="mt-2 flex flex-wrap items-center gap-2 rounded-2xl bg-amber-900/85 py-1 ps-3 pe-1 text-sm text-amber-50">
            <span className="py-1">{weakSide === 'local' ? t('Your network is weak') : t('Their network is weak')}</span>
            {/* Your own picture costs the most of what you send: one tap gives it all to the sound. */}
            {weakSide === 'local' && showLocalVideo && props.controlsReady && (
              <button type="button" onClick={props.onToggleCamera}
                className="rounded-full bg-white px-3 py-1 text-sm font-semibold text-stone-950 hover:bg-amber-50 focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none">
                {t('Turn camera off')}
              </button>
            )}
          </div>
        )}
        {props.controlError && <p role="alert" className="mt-2 text-sm text-amber-100">{props.controlError}</p>}
        {props.sharing && <p role="status" className="mt-2 rounded-full bg-emerald-900 px-3 py-1 text-sm text-white">{t('You’re sharing your screen')}</p>}
        {!collapsed && needsAudioTap && (
          <button type="button" className="mt-3 rounded-full bg-white px-4 py-2 text-sm font-semibold text-stone-950"
            onClick={playRemoteAudio}>
            {t('Tap to hear the call')}
          </button>
        )}
      </ScrollArea>

      {!collapsed && <CaptionsOverlay {...captions} className="relative z-[5] order-2 shrink-0 px-3" />}

      {props.heldPeer && !collapsed && (
        <div className={cn('relative z-[5] order-2 mx-auto w-full max-w-lg shrink-0 px-3 pt-3 sm:px-6', fade)}>
          <HeldCall peer={props.heldPeer} onSwitch={phase === 'active' && props.controlsReady ? props.onSwitch : undefined} />
        </div>
      )}

      <div className={cn('relative z-[5] order-2 mx-auto flex w-full max-w-lg shrink-0 items-start px-3 pt-6 pb-[max(1.25rem,calc(env(safe-area-inset-bottom)+1rem))] sm:px-6',
        phase === 'incoming' || offersMail ? 'justify-around' : 'justify-center',
        showRemoteVideo && 'max-w-none bg-black/55', collapsed && 'hidden', fade)}>
        {phase === 'incoming' ? (
          <>
            <RoundButton label={t('Decline')} caption={t('Decline')} tone="danger" large onClick={props.onDecline}>
              <PhoneOff className="size-8" />
            </RoundButton>
            <RoundButton label={t('Accept')} caption={t('Accept')} tone="accept" large onClick={props.onAccept}>
              {session.video ? <Video className="size-8" /> : <Phone className="size-8" />}
            </RoundButton>
          </>
        ) : offersMail ? (
          <>
            {props.canLeaveMail && voiceRecordingSupported() && (
              <RoundButton label={t('Voice message')} caption={t('Voice message')} large onClick={() => props.onLeaveMail('voice')}>
                <Mic className="size-8" />
              </RoundButton>
            )}
            {props.canLeaveMail && videoNoteSupported() && (
              <RoundButton label={t('Video message')} caption={t('Video message')} large onClick={() => props.onLeaveMail('video')}>
                <Video className="size-8" />
              </RoundButton>
            )}
            <RoundButton label={t('Call again')} caption={t('Call again')} tone="accept" large onClick={props.onCallAgain}>
              <Phone className="size-8" />
            </RoundButton>
          </>
        ) : phase === 'ended' ? null : (
          <>
            <RoundButton label={muted ? t('Unmute') : t('Mute')} caption={muted ? t('Unmute') : t('Mute')} disabled={!props.controlsReady} active={muted} onClick={props.onToggleMute}>
              {muted ? <MicOff className="size-6" /> : <Mic className="size-6" />}
            </RoundButton>
            <SoundButton />
            {phase === 'active' && (
              <div className="flex max-w-20 min-w-0 flex-1 basis-0 flex-col items-center gap-1.5">
                <CallSettings audioRef={audioRef} inputDevice={props.inputDevice} microphoneTrack={localStream?.getAudioTracks()[0]}
                  video={!!(session.video || session.roomCall)} visible={!collapsed}
                  onOpenChange={setSettingsOpen} onChooseInput={props.onChooseInput} toggles={props.toggles} />
                <span aria-hidden="true" className="max-w-full truncate text-xs text-white/80">{t('Settings')}</span>
              </div>
            )}
            {(session.video || session.roomCall) && (
              <>
                <RoundButton label={cameraOff ? t('Turn camera on') : t('Turn camera off')} caption={t('Camera')} disabled={!props.controlsReady} active={!cameraOff} onClick={props.onToggleCamera}>
                  {cameraOff ? <VideoOff className="size-6" /> : <Video className="size-6" />}
                </RoundButton>
                {/* Turning the camera around sits on your own picture, where you see what it shows. */}
              </>
            )}
            {effectsShown && (
              <div className="flex max-w-20 min-w-0 flex-1 basis-0 flex-col items-center gap-1.5">
                <CallEffects effects={props.videoEffects} onChange={props.onVideoEffects} visible={!collapsed} onOpenChange={setEffectsOpen} />
                <span aria-hidden="true" className="max-w-full truncate text-xs text-white/80">{t('Effects')}</span>
              </div>
            )}
            {/* Phones can't share their screen from a browser: no button that only says so. */}
            {phase === 'active' && (props.sharing || !!navigator.mediaDevices?.getDisplayMedia) && (
              <RoundButton label={props.sharing ? t('Stop sharing') : t('Share screen')} caption={props.sharing ? t('Stop') : t('Share')} active={props.sharing}
                disabled={props.sharePending || !props.controlsReady} onClick={props.onToggleShare}>
                {props.sharing ? <ScreenShareOff className="size-6" /> : <MonitorUp className="size-6" />}
              </RoundButton>
            )}
            <RoundButton label={t('Hang up')} caption={t('End')} tone="danger" onClick={props.onHangUp}>
              <PhoneOff className="size-6" />
            </RoundButton>
          </>
        )}
      </div>
    </div>
  );
}

type Corner = 'top-end' | 'top-start' | 'bottom-end' | 'bottom-start';
const cornerClass: Record<Corner, string> = {
  'top-end': 'top-[max(1rem,env(safe-area-inset-top))] end-4',
  // Below the buttons that shrink the call.
  'top-start': 'top-[calc(max(0.75rem,env(safe-area-inset-top))+10.5rem)] start-4',
  'bottom-end': 'end-4',
  'bottom-start': 'start-4',
};

/**
 * Your own camera in a corner. Drag it to any other corner, out of the way of their face. On a phone
 * it carries the button that turns the camera around, right where you see what it shows.
 */
function SelfView({ stream, mirrored, raised, onFlip, flipping, flipDisabled }: {
  stream: MediaStream | null;
  mirrored: boolean;
  raised: boolean;
  /** Turn the camera around; none where there is only one side to show. */
  onFlip?: () => void;
  flipping: boolean;
  flipDisabled: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [corner, setCorner] = useState<Corner>('top-end');
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const dropped = useRef<DOMRect | null>(null);

  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
  }, [stream]);

  // Glide from where it was let go into its corner.
  const glide = (from: DOMRect) => {
    const element = ref.current;
    if (!element || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const to = element.getBoundingClientRect();
    element.style.transition = 'none';
    element.style.translate = `${from.left - to.left}px ${from.top - to.top}px`;
    void element.offsetWidth;
    element.style.transition = 'translate 260ms cubic-bezier(0.2, 0.8, 0.2, 1), bottom 300ms ease';
    element.style.translate = '';
  };
  useLayoutEffect(() => {
    const from = dropped.current;
    dropped.current = null;
    if (from) glide(from);
  }, [corner]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) return;
    event.stopPropagation();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* The pointer already let go. */ }
    event.currentTarget.style.transition = 'none';
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    const dx = event.clientX - state.x;
    const dy = event.clientY - state.y;
    if (!state.moved && Math.hypot(dx, dy) < 6) return;
    state.moved = true;
    event.currentTarget.style.translate = `${dx}px ${dy}px`;
  };
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    const element = event.currentTarget;
    if (!state || state.id !== event.pointerId) return;
    drag.current = null;
    element.style.transition = '';
    if (!state.moved) return;
    const rect = element.getBoundingClientRect();
    const left = rect.left + rect.width / 2 < window.innerWidth / 2;
    const rtl = getComputedStyle(element).direction === 'rtl';
    const next: Corner = `${rect.top + rect.height / 2 < window.innerHeight / 2 ? 'top' : 'bottom'}-${left !== rtl ? 'start' : 'end'}`;
    element.style.translate = '';
    if (next === corner) glide(rect);
    else {
      dropped.current = rect;
      setCorner(next);
    }
  };

  return (
    <div
      ref={ref}
      data-self-view
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      className={cn('absolute z-10 aspect-[3/4] w-28 cursor-grab touch-none overflow-hidden rounded-2xl bg-stone-800 shadow-lg ring-1 ring-white/20 select-none active:cursor-grabbing sm:w-36',
        'transition-[bottom] duration-300 motion-reduce:transition-none',
        cornerClass[corner],
        corner.startsWith('bottom') && (raised ? 'bottom-[calc(env(safe-area-inset-bottom)+8.5rem)]' : 'bottom-[max(1rem,env(safe-area-inset-bottom))]'))}
    >
      <video
        ref={video}
        autoPlay
        playsInline
        muted
        aria-label={t('Your camera')}
        className={cn('size-full object-cover transition-[filter,scale] duration-300 motion-reduce:transition-none',
          mirrored && '-scale-x-100', flipping && 'blur-md')}
      />
      {onFlip && (
        <button
          type="button"
          aria-label={t('Switch camera')}
          title={t('Switch camera')}
          aria-busy={flipping || undefined}
          disabled={flipDisabled || flipping}
          onClick={onFlip}
          className="absolute end-1.5 bottom-1.5 grid size-10 place-items-center rounded-full bg-black/50 text-white shadow-md ring-1 ring-white/25 backdrop-blur-md transition-[background-color,scale] hover:bg-black/65 active:scale-90 disabled:opacity-60 focus-visible:ring-4 focus-visible:ring-white/60 focus-visible:outline-none motion-reduce:transition-none"
        >
          <SwitchCamera aria-hidden="true" className={cn('size-5 transition-transform duration-500 motion-reduce:transition-none', flipping && 'rotate-180')} />
        </button>
      )}
    </div>
  );
}

/** Ear, speaker or headphones, inside the Android app only: elsewhere the browser decides. */
function SoundButton() {
  const audio = useSyncExternalStore(subscribePhoneApp, phoneAudio);
  if (!audio || audio.routes.length < 2) return null;
  const { route, routes } = audio;
  const next = routes[(routes.indexOf(route) + 1) % routes.length];
  const headphones = route === 'bluetooth' || route === 'wired';
  return (
    <RoundButton label={t('Speaker')} caption={headphones ? t('Headphones') : t('Speaker')} active={route === 'speaker'}
      onClick={() => tellPhone({ do: 'route', to: next })}>
      {route === 'bluetooth' ? <Bluetooth className="size-6" /> : route === 'wired' ? <Headphones className="size-6" /> : <Volume2 className="size-6" />}
    </RoundButton>
  );
}

function RoundButton({
  label,
  caption,
  tone = 'neutral',
  active,
  large,
  disabled,
  className,
  onClick,
  children,
}: {
  label: string;
  /** A word under the button, so nobody has to guess an icon in the middle of a call. */
  caption?: string;
  tone?: 'neutral' | 'danger' | 'accept';
  active?: boolean;
  large?: boolean;
  disabled?: boolean;
  className?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex flex-col items-center gap-1.5', large ? 'w-24 shrink-0' : 'max-w-20 min-w-0 flex-1 basis-0', className)}>
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={disabled}
        aria-pressed={active}
        onClick={onClick}
        className={cn(
          'flex shrink-0 items-center justify-center rounded-full shadow-lg backdrop-blur-md transition-transform active:scale-95 disabled:opacity-50 focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none motion-reduce:transition-none',
          large ? 'size-[4.5rem]' : 'size-13 sm:size-14',
          tone === 'danger' && 'bg-red-600 text-white hover:bg-red-500',
          tone === 'accept' && 'bg-emerald-600 text-white hover:bg-emerald-500',
          tone === 'neutral' && (active ? 'bg-white text-stone-950' : 'bg-white/15 text-white hover:bg-white/25'),
        )}
      >
        {children}
      </button>
      {caption && <span aria-hidden="true" className={cn('max-w-full text-white/80', large ? 'text-center text-sm' : 'truncate text-xs')}>{caption}</span>}
    </div>
  );
}
