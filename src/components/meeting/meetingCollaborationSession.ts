import { t, tf } from '@/lib/i18n';
import { ConnectionState, RoomEvent, type Participant, type RemoteParticipant, type Room } from 'livekit-client';
import { askMemory, openAsk, type AskRequest, type Poll, type Question } from './askProtocol';
import { collaborationAuthor, type CollaborationAuthor } from './collaborationAuthor';
import { RoomFiles, type SharedFile } from './meetingFiles';
import { mergeStrokes, openWhiteboard, type Ink, type Stroke } from './whiteboardProtocol';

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
  /** The board's last clear ('' for none): strokes from then or before are gone for good. */
  boardCutoff: string;
  /** Who cleared the board, said under it while it is still empty. */
  boardNotice: string;
  polls: Poll[];
  questions: Question[];
  /** The host who keeps polls and questions, if one is here. */
  keeper?: string;
  /** This person's own choice in each poll they answered. */
  voted: Record<string, number>;
  /** The questions this person raised. */
  upvoted: string[];
  sendingChat: boolean;
  /** In a breakout room: chat reaches that room only. */
  roomOnly: boolean;
  error: string;
}

const NO_ASK = { polls: [], questions: [], voted: {}, upvoted: [] };
const NO_BOARD = { strokes: [], boardCutoff: '', boardNotice: '' };

function chatText(value: string) {
  // Keep tabs and line breaks, strip other controls including bidi overrides.
  return value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, c => c === '\n' || c === '\t' ? c : '').trim();
}

export class MeetingCollaborationSession {
  readonly key = crypto.randomUUID();
  private state: Snapshot = {
    connection: ConnectionState.Disconnected, messages: [], files: [], ...NO_BOARD, ...NO_ASK, sendingChat: false, roomOnly: false, error: '',
  };
  private listeners = new Set<() => void>();
  private connection?: AbortController;
  private board?: ReturnType<typeof openWhiteboard>;
  private asking?: ReturnType<typeof openAsk>;
  private askMemory = askMemory();
  /** Who gets chat lines, in a breakout room; everyone when unset. */
  private audience?: string[];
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

  setAudience(audience?: string[]) {
    this.audience = audience;
    if (this.state.roomOnly !== !!audience) this.update({ roomOnly: !!audience });
  }

  async sendChat(draft: string) {
    const signal = this.connection?.signal;
    const text = chatText(draft);
    if (!signal || this.state.sendingChat || !text || draft.length > CHAT_LENGTH) return false;
    this.update({ sendingChat: true });
    try {
      const to = this.audience;
      // Nobody else in the room: no destination would mean everyone, so nothing is sent.
      if (!to || to.length) await this.room.localParticipant.publishData(encoder.encode(text), { topic: CHAT_TOPIC, reliable: true, destinationIdentities: to });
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
  draw(ink: Ink, points: number[]) { this.board?.draw(ink, points); }
  /** Clears the board for everyone in the meeting. */
  clearBoard() { this.board?.clear(); }
  sync() { this.board?.sync(); }

  /** A poll, a vote, a question and the like, through the host who keeps them. */
  async ask(request: AskRequest) {
    if (!this.asking) return false;
    // A vote or a raised hand shows at once; the counts follow from the keeper.
    if (request.k === 'vote') this.update({ voted: { ...this.state.voted, [request.poll]: request.choice } });
    if (request.k === 'up') this.update({ upvoted: [...this.state.upvoted, request.question] });
    const sent = await this.asking.send(request);
    if (!sent && request.k === 'vote') {
      const voted = { ...this.state.voted };
      delete voted[request.poll];
      this.update({ voted });
    }
    if (!sent && request.k === 'up') this.update({ upvoted: this.state.upvoted.filter(id => id !== request.question) });
    return sent;
  }

  listen = () => {
    const change = (connection: ConnectionState) => {
      if (connection === ConnectionState.Connected && this.connection) return;
      const interrupted = this.state.sendingChat || this.state.files.some(f => f.status !== 'ready');
      this.connection?.abort();
      this.connection = undefined;
      this.board = undefined;
      this.asking = undefined;
      this.room.off(RoomEvent.DataReceived, this.receiveChat);
      if (connection === ConnectionState.Disconnected) {
        this.files.clear();
        this.askMemory = askMemory();
        this.update({ messages: [], ...NO_BOARD, ...NO_ASK, keeper: undefined, error: '' });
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
      this.board = openWhiteboard(this.room, signal, {
        strokes: () => this.state.strokes,
        cutoff: () => this.state.boardCutoff,
        merge: (batch, clear) => {
          const later = clear && clear.cutoff > this.state.boardCutoff ? clear : undefined;
          const strokes = mergeStrokes(this.state.strokes, batch, later?.cutoff ?? this.state.boardCutoff);
          const patch: Partial<Snapshot> = strokes === this.state.strokes ? {} : { strokes };
          if (later) {
            patch.boardCutoff = later.cutoff;
            patch.boardNotice = later.source === 'me' ? ''
              : later.source === 'sync' ? t('The board was cleared.')
              : tf('{name} cleared the board.', { name: collaborationAuthor(later.source).name });
          }
          if (Object.keys(patch).length) this.update(patch);
        },
      }, this.report);
      this.asking = openAsk(this.room, signal, this.askMemory, () => this.state, ({ polls, questions }) => this.update({ polls, questions }),
        keeper => this.update({ keeper }), this.report);
    };
    this.room.on(RoomEvent.ConnectionStateChanged, change);
    change(this.room.state);
    return () => {
      this.room.off(RoomEvent.ConnectionStateChanged, change);
      change(ConnectionState.Disconnected);
    };
  };
}
