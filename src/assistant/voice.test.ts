import { beforeEach, expect, it, vi } from 'vitest';
import { type RemoteParticipant, RoomEvent, Track } from 'assistant-livekit';
import { connectVoice } from './voice';

const fixture = vi.hoisted(() => ({
  callbacks: new Map<string, (...args: unknown[]) => void>(),
  handlers: new Map<string, (...args: unknown[]) => Promise<void>>(),
  agent: {
    identity: 'voice-agent',
    isAgent: true,
    audioLevel: 0.5,
    attributes: { 'lk.agent.state': 'listening' },
    trackPublications: new Map(),
  },
  stop: vi.fn(),
  disconnect: vi.fn(async () => undefined),
  microphone: vi.fn(async () => undefined),
  connect: vi.fn(async () => undefined),
}));
vi.mock('assistant-livekit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('assistant-livekit')>()),
  Room: class {
    remoteParticipants = new Map([[fixture.agent.identity, fixture.agent]]);
    localParticipant = {
      identity: 'visitor',
      audioLevel: 0.2,
      setMicrophoneEnabled: fixture.microphone,
      trackPublications: new Map([['mic', { track: { stop: fixture.stop } }]]),
    };
    on(name: string, cb: (...args: unknown[]) => void) {
      fixture.callbacks.set(name, cb);
      return this;
    }
    registerTextStreamHandler(name: string, cb: (...args: unknown[]) => Promise<void>) {
      fixture.handlers.set(name, cb);
    }
    connect = fixture.connect;
    disconnect = fixture.disconnect;
  },
}));
const grant = {
  url: 'wss://example.test',
  token: 'fixture',
  participantIdentity: 'visitor',
  agentIdentity: 'voice-agent',
  expiresAt: Date.now() + 60000,
};
const calls = () => ({
  state: vi.fn(),
  transcript: vi.fn(),
  sources: vi.fn(),
  level: vi.fn(),
  end: vi.fn(),
  blocked: vi.fn(),
  muted: vi.fn(),
});

beforeEach(() => {
  vi.clearAllMocks();
  fixture.callbacks.clear();
  fixture.handlers.clear();
  fixture.agent.attributes['lk.agent.state'] = 'listening';
});

it('uses only agent microphone publications, follows link recovery and releases capture on abort', async () => {
  const ctl = new AbortController(),
    cb = calls();
  await connectVoice(grant, ctl.signal, cb);
  expect(fixture.microphone).toHaveBeenCalledWith(true);
  expect(cb.state).toHaveBeenLastCalledWith('Listening');
  fixture.callbacks.get(RoomEvent.Reconnecting)?.();
  expect(cb.state).toHaveBeenLastCalledWith('Reconnecting');
  fixture.agent.attributes['lk.agent.state'] = 'speaking';
  fixture.callbacks.get(RoomEvent.Reconnected)?.();
  expect(cb.state).toHaveBeenLastCalledWith('Speaking');
  const untrusted = {
    identity: 'other',
    isAgent: true,
    trackPublications: new Map([['mic', { source: Track.Source.Microphone, setSubscribed: vi.fn() }]]),
  };
  fixture.callbacks.get(RoomEvent.TrackPublished)?.({}, untrusted);
  expect(untrusted.trackPublications.get('mic')?.setSubscribed).toHaveBeenCalledWith(false);
  fixture.callbacks.get(RoomEvent.TrackMuted)?.({ source: Track.Source.Microphone }, { isLocal: true });
  expect(cb.muted).toHaveBeenCalledWith(true);
  ctl.abort();
  fixture.callbacks.get(RoomEvent.Disconnected)?.();
  expect(fixture.stop).toHaveBeenCalledOnce();
  expect(fixture.disconnect).toHaveBeenCalledOnce();
  expect(cb.end).not.toHaveBeenCalled();
});

it('delivers incremental participant transcripts and ignores sources from others', async () => {
  const ctl = new AbortController(),
    cb = calls();
  const handle = await connectVoice(grant, ctl.signal, cb);
  const transcript = { info: { id: 's1' }, withAbortSignal: () => ['Hi', ' there'] };
  await fixture.handlers.get('lk.transcription')?.(transcript, { identity: 'visitor' });
  expect(cb.transcript).toHaveBeenLastCalledWith('s1', 'user', 'Hi there');
  await fixture.handlers.get('lk.transcription')?.(transcript, { identity: fixture.agent.identity });
  expect(cb.transcript).toHaveBeenLastCalledWith('s1', 'assistant', 'Hi there');
  const sources = { withAbortSignal: () => ['{"sources":[{"title":"NIP-01","url":"https://nostr.com/"}]}'] };
  await fixture.handlers.get('nostr-ai.sources')?.(sources, { identity: 'outsider' } as RemoteParticipant);
  expect(cb.sources).not.toHaveBeenCalled();
  await fixture.handlers.get('nostr-ai.sources')?.(sources, { identity: fixture.agent.identity });
  expect(cb.sources).toHaveBeenCalledWith([{ title: 'NIP-01', url: 'https://nostr.com/' }]);
  handle.stop();
});

it('releases the room when microphone permission is refused', async () => {
  fixture.microphone.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
  await expect(connectVoice(grant, new AbortController().signal, calls())).rejects.toThrow('Denied');
  expect(fixture.disconnect).toHaveBeenCalledOnce();
  expect(fixture.stop).toHaveBeenCalledOnce();
});
