import { t } from '@/lib/i18n';
import { ConnectionState, RoomEvent, type Participant, type RemoteParticipant, type Room } from 'livekit-client';
import { collaborationAuthor, type CollaborationAuthor } from './collaborationAuthor';
import { RoomFiles, type SharedFile } from './meetingFiles';
import { mergeStrokes, openWhiteboard, type Stroke } from './whiteboardProtocol';

const CHAT_TOPIC = 'concord.meeting.chat.v1';
export const CHAT_LENGTH = 2000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

interface ChatLine {
  id: string;
  sender: CollaborationAuthor;
  text: string;
}

interface Snapshot {
  connection: ConnectionState;
  messages: ChatLine[];
  files: SharedFile[];
  strokes: Stroke[];
  sendingChat: boolean;
  error: string;
}

function chatText(value: string) {
  // Keep tabs and line breaks, strip other controls including bidi overrides.
  return value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, c => c === '\n' || c === '\t' ? c : '').trim();
}

export class MeetingCollaborationSession {
  readonly key = crypto.randomUUID();
  private state: Snapshot = {
    connection: ConnectionState.Disconnected, messages: [], files: [], strokes: [], sendingChat: false, error: '',
  };
  private listeners = new Set<() => void>();
  private connection?: AbortController;
  private board?: ReturnType<typeof openWhiteboard>;
  private files: RoomFiles;
  constructor(readonly room: Room) {
    this.files = new RoomFiles(room, files => this.update({ files }), this.report);
  }

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }
  report = (error: string) => { if (error !== this.state.error) this.update({ error }); };

  private append(participant: Participant, text: string) {
    const line = { id: crypto.randomUUID(), sender: collaborationAuthor(participant), text };
    this.update({ messages: [...this.state.messages.slice(-99), line] });
  }

  private receiveChat = (payload: Uint8Array, sender?: RemoteParticipant, _kind?: unknown, topic?: string) => {
    if (topic !== CHAT_TOPIC || !sender?.identity || !payload.length || payload.length > CHAT_LENGTH * 4) return;
    let text: string;
    try { text = decoder.decode(payload); } catch { return; }
    if (text.length > CHAT_LENGTH) return;
    text = chatText(text);
    if (text) this.append(sender, text);
  };

  async sendChat(draft: string) {
    const signal = this.connection?.signal;
    const text = chatText(draft);
    if (!signal || this.state.sendingChat || !text || draft.length > CHAT_LENGTH) return false;
    this.update({ sendingChat: true });
    try {
      await this.room.localParticipant.publishData(encoder.encode(text), { topic: CHAT_TOPIC, reliable: true });
      if (signal.aborted) return false;
      this.append(this.room.localParticipant, text);
      return true;
    } catch {
      if (!signal.aborted) this.report(t('Your message could not be sent. Try again when the room is connected.'));
      return false;
    } finally {
      if (!signal.aborted) this.update({ sendingChat: false });
    }
  }

  sendFile(file: File) { if (this.connection) return this.files.send(file, this.connection.signal); }
  removeFile(id: string) { this.files.remove(id); }
  draw(stroke: Stroke) { return this.board?.draw(stroke); }
  sync() { this.board?.sync(); }

  listen = () => {
    const change = (connection: ConnectionState) => {
      if (connection === ConnectionState.Connected && this.connection) return;
      const interrupted = this.state.sendingChat || this.state.files.some(f => f.status !== 'ready');
      this.connection?.abort();
      this.connection = undefined;
      this.board = undefined;
      this.room.off(RoomEvent.DataReceived, this.receiveChat);
      if (connection === ConnectionState.Disconnected) {
        this.files.clear();
        this.update({ messages: [], strokes: [], error: '' });
      } else if (interrupted) {
        this.report(t('A transfer or message was interrupted. Try sending it again after reconnecting.'));
      }
      this.update({ connection, sendingChat: false });
      if (connection !== ConnectionState.Connected) return;
      this.connection = new AbortController();
      const signal = this.connection.signal;
      this.room.on(RoomEvent.DataReceived, this.receiveChat);
      try { this.files.listen(signal); }
      catch { this.report(t('The room file receiver could not start.')); }
      this.board = openWhiteboard(this.room, signal, () => this.state.strokes, batch => {
        const strokes = mergeStrokes(this.state.strokes, batch);
        if (strokes !== this.state.strokes) this.update({ strokes });
      }, this.report);
    };
    this.room.on(RoomEvent.ConnectionStateChanged, change);
    change(this.room.state);
    return () => {
      this.room.off(RoomEvent.ConnectionStateChanged, change);
      change(ConnectionState.Disconnected);
    };
  };
}
