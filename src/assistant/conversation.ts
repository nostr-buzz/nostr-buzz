import { containsCredential } from '../../assistant/api/sensitive.mjs';
import { ApiError, readReply, request, type AssistantConfig, type Message, type Session } from './api';

interface View {
  messages: Message[];
  busy: boolean;
  error: string;
}
const fresh = (): View => ({ messages: [], busy: false, error: '' });

/** Only transient UI state. The frame has no Nostr providers, signer, cookies or persistent storage. */
export class Conversation {
  private view = fresh();
  private listeners = new Set<() => void>();
  private session?: Session;
  private pending?: Promise<Session>;
  private generation = 0;
  private operation?: AbortController;
  private stopping?: Promise<void>;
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
    this.stopping = undefined;
    const token = this.session?.token;
    this.session = undefined;
    this.pending = undefined;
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
    if (!this.operation) return;
    const generation = this.generation;
    const token = this.session?.token;
    const stop = async () => {
      if (token)
        await request('/interrupt', { method: 'POST', token, body: {}, signal: AbortSignal.timeout(5000) });
    };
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
  suspend() {
    if (this.operation) void this.interrupt();
  }
}
