import { containsCredential } from '../../assistant/api/sensitive.mjs';
import {
  ApiError,
  readReply,
  request,
  type AssistantConfig,
  type Grant,
  type Message,
  type Session,
  type Source,
} from './api';
import type { connectVoice, VoiceState } from './voice';

type Voice = Awaited<ReturnType<typeof connectVoice>>;
interface View {
  messages: Message[];
  busy: boolean;
  voice?: VoiceState;
  muted: boolean;
  level: number;
  blocked: boolean;
  error: string;
}
const fresh = (): View => ({ messages: [], busy: false, muted: false, level: 0, blocked: false, error: '' });

/** Only transient UI state. The frame has no Nostr providers, signer, cookies or persistent storage. */
export class Conversation {
  private view = fresh();
  private listeners = new Set<() => void>();
  private session?: Session;
  private pending?: Promise<Session>;
  private generation = 0;
  private operation?: AbortController;
  private voice?: Voice;
  private stopping?: Promise<void>;
  private references?: Source[];
  private timeout?: ReturnType<typeof setTimeout>;

  constructor(readonly config: AssistantConfig) {}
  snapshot = () => this.view;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(next: Partial<View>) {
    this.view = { ...this.view, ...next };
    for (const listener of this.listeners) listener();
  }
  private updateMessage(id: string, transform: (old: Message) => Message) {
    this.update({ messages: this.view.messages.map((m) => (m.id === id ? transform(m) : m)) });
  }
  private status(error: unknown) {
    if (error instanceof ApiError && [401, 410].includes(error.status)) {
      this.clear('Session expired. Start a new conversation to continue.');
      return;
    }
    this.update({
      error:
        error instanceof Error && error.name !== 'TypeError'
          ? error.message
          : 'Could not reach the assistant. Check your connection and try again.',
    });
  }
  private async getSession() {
    if (this.session && this.session.expiresAt > Date.now()) return this.session;
    if (this.pending) return this.pending;
    const generation = this.generation;
    this.pending = (async () => {
      const response = await request('/sessions', {
        method: 'POST',
        body: {},
        signal: AbortSignal.timeout(15000),
      });
      const session: Session = await response.json();
      if (typeof session.token !== 'string' || !Number.isFinite(session.expiresAt))
        throw new Error('Could not start the conversation.');
      if (generation !== this.generation) {
        void request('/sessions', { method: 'DELETE', token: session.token, keepalive: true }).catch(
          () => undefined,
        );
        throw new DOMException('Cancelled', 'AbortError');
      }
      this.session = session;
      this.timeout = setTimeout(
        () => this.clear('Session expired. Start a new conversation to continue.'),
        Math.max(1, session.expiresAt - Date.now()),
      );
      return session;
    })().finally(() => {
      if (this.generation === generation) this.pending = undefined;
    });
    return this.pending;
  }
  clear = (error = '') => {
    this.generation++;
    this.operation?.abort();
    this.operation = undefined;
    this.voice?.stop();
    this.voice = undefined;
    this.stopping = undefined;
    const token = this.session?.token;
    this.session = undefined;
    this.pending = undefined;
    this.references = undefined;
    clearTimeout(this.timeout);
    if (token) void request('/sessions', { method: 'DELETE', token, keepalive: true }).catch(() => undefined);
    this.update({ ...fresh(), error });
  };
  send = async (input: string) => {
    const text = input.trim();
    if (!text || this.operation || this.stopping) return false;
    if (text.length > this.config.maxInputChars) {
      this.update({ error: 'Please shorten your message.' });
      return false;
    }
    if (containsCredential(text)) {
      this.update({ error: 'Remove private keys, passwords and recovery phrases before sending.' });
      return false;
    }
    const operation = new AbortController();
    this.operation = operation;
    const requestId = crypto.randomUUID(),
      id = crypto.randomUUID();
    this.update({
      error: '',
      busy: true,
      messages: [
        ...this.view.messages,
        { id: requestId, role: 'user' as const, content: text },
        { id, role: 'assistant' as const, content: '' },
      ].slice(-120),
    });
    try {
      const { token } = await this.getSession();
      operation.signal.throwIfAborted();
      const response = await request('/chat', {
        method: 'POST',
        token,
        body: { text, requestId },
        signal: operation.signal,
      });
      await readReply(
        response,
        (chunk) => {
          if (!operation.signal.aborted) this.updateMessage(id, (m) => ({ ...m, content: m.content + chunk }));
        },
        (sources) => {
          if (!operation.signal.aborted) this.updateMessage(id, (m) => ({ ...m, sources }));
        },
      );
    } catch (error) {
      if (!operation.signal.aborted) this.status(error);
    } finally {
      if (this.operation === operation) {
        this.operation = undefined;
        this.update({ busy: false });
      }
    }
    return true;
  };
  interrupt = async () => {
    if (this.stopping) return this.stopping;
    const voice = !!this.view.voice;
    if (!voice && !this.operation) return;
    const generation = this.generation;
    const token = this.session?.token;
    const stop = async () => {
      if (token)
        await request('/interrupt', { method: 'POST', token, body: {}, signal: AbortSignal.timeout(5000) });
    };
    if (voice) {
      await stop().catch((error) => {
        if (this.generation === generation) this.status(error);
      });
      return;
    }
    // Wait for the server to cancel this turn before a second submission can start.
    this.operation?.abort();
    this.operation = undefined;
    this.stopping = stop()
      .catch((error) => {
        if (this.generation === generation) this.status(error);
      })
      .finally(() => {
        if (this.generation === generation) {
          this.stopping = undefined;
          this.update({ busy: false });
        }
      });
    return this.stopping;
  };
  startVoice = async (language?: string) => {
    if (!this.config.voiceEnabled || this.operation || this.stopping) return;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      this.update({ error: 'This browser cannot use the microphone. You can continue in text.' });
      return;
    }
    const operation = new AbortController();
    this.operation = operation;
    this.update({ voice: 'Connecting', error: '' });
    try {
      const permission = await navigator.permissions
        ?.query({ name: 'microphone' as PermissionName })
        .catch(() => undefined);
      if (permission?.state === 'denied') throw new DOMException('Denied', 'NotAllowedError');
      operation.signal.throwIfAborted();
      const { token, expiresAt } = await this.getSession();
      operation.signal.throwIfAborted();
      const [voice, response] = await Promise.all([
        import('./voice'),
        request('/voice', {
          method: 'POST',
          token,
          body: language && this.config.languages.includes(language) ? { language } : {},
          signal: operation.signal,
        }),
      ]);
      const grant: Grant = await response.json();
      operation.signal.throwIfAborted();
      this.voice = await voice.connectVoice(grant, operation.signal, {
        state: (value) => this.update({ voice: value }),
        level: (value) => this.update({ level: value }),
        blocked: (value) => this.update({ blocked: value }),
        muted: (value) => this.update({ muted: value }),
        end: (message) => {
          void this.endVoice(message);
        },
        sources: (value) => {
          this.references = value;
        },
        transcript: (id, role, content) => {
          if (containsCredential(content)) content = '[Sensitive information omitted]';
          id = 'voice-' + role + '-' + id;
          const prior = this.view.messages.find((m) => m.id === id);
          if (prior) {
            this.updateMessage(id, (item) => ({ ...item, content }));
            return;
          }
          const sources = role === 'assistant' ? this.references : undefined;
          if (sources) this.references = undefined;
          this.update({ messages: [...this.view.messages, { id, role, content, sources }].slice(-120) });
        },
      });
      this.voice.expireAt(Math.min(expiresAt, grant.expiresAt));
    } catch (error) {
      if (!operation.signal.aborted) {
        const denied = error instanceof Error && ['NotAllowedError', 'PermissionDeniedError'].includes(error.name);
        await this.endVoice(
          denied
            ? 'Microphone access was denied. You can continue in text.'
            : 'Voice is unavailable. You can continue in text.',
        );
      }
    }
  };
  endVoice = (error = ''): Promise<void> => {
    if (this.stopping) return this.stopping;
    if (!this.view.voice) return Promise.resolve();
    this.operation?.abort();
    this.operation = undefined;
    this.voice?.stop();
    this.voice = undefined;
    this.references = undefined;
    const token = this.session?.token,
      generation = this.generation;
    this.update({ voice: undefined, level: 0, muted: false, blocked: false, busy: true, error });
    const release = async () => {
      if (!token) return;
      await request('/voice', { method: 'DELETE', token, signal: AbortSignal.timeout(8000) });
      // Pull committed turns after the agent flushes. Keep partial transcripts visible on failure.
      const response = await request('/history', { token, signal: AbortSignal.timeout(5000) });
      const data = await response.json();
      if (this.generation !== generation || !Array.isArray(data.messages)) return;
      const messages: Message[] = data.messages.slice(-120).flatMap((m: Partial<Message>) => {
        if ((m?.role !== 'assistant' && m?.role !== 'user') || typeof m.content !== 'string' || !m.content)
          return [];
        const previous = this.view.messages.find((prior) => prior.role === m.role && prior.content === m.content);
        return [previous ?? { role: m.role, content: m.content, id: crypto.randomUUID() }];
      });
      if (messages.length) this.update({ messages });
    };
    this.stopping = release()
      .catch(() => undefined)
      .finally(() => {
        if (this.generation === generation) {
          this.stopping = undefined;
          this.update({ busy: false });
        }
      });
    return this.stopping;
  };
  async toggleMute() {
    if (!this.voice) return;
    const current = this.voice,
      muted = !this.view.muted;
    try {
      await current.mute(muted);
    } catch {
      if (current === this.voice) this.update({ error: 'Could not change the microphone.' });
    }
  }
  async play() {
    try {
      await this.voice?.listen();
      this.update({ blocked: false });
    } catch {
      this.update({ error: 'The browser could not play audio. Try again.' });
    }
  }
  suspend() {
    if (this.view.voice) void this.endVoice();
    else if (this.operation) void this.interrupt();
  }
}
