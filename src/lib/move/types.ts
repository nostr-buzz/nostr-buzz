/** Chats exported from another app, as read from the file it made. */

export type MovedApp = 'WhatsApp' | 'Telegram';

export interface MovedFile {
  /** Its path in the export. */
  path: string;
  name: string;
  type: string;
  /** Seconds, for sound and video. */
  duration?: number;
  /** A round video message. */
  round?: boolean;
  dim?: string;
}

export interface MovedMessage {
  /** Unix seconds. */
  at: number;
  /** Who wrote it: the id of one of the chat's people. */
  from: string;
  text: string;
  file?: MovedFile;
  /** The words under the file before it, which the app keeps as one message with that file. */
  caption?: boolean;
  /** What the export says, where `text` depends on which files came along: the same message keeps its id. */
  source?: string;
  /** Its number in the app it came from, and the one it answers. */
  number?: number;
  answers?: number;
}

export interface MovedPerson {
  id: string;
  name: string;
}

export interface MovedChat {
  /** Tells it from the other chats of the same export, and the same one of a later export. */
  id: string;
  app: MovedApp;
  title: string;
  /** Everyone who wrote, most messages first. */
  people: MovedPerson[];
  messages: MovedMessage[];
  /** Which of the people is the user, where the export tells. */
  me?: string;
  /** Notes to oneself. */
  saved?: boolean;
}

export interface MovedExport {
  chats: MovedChat[];
  open(path: string): Promise<Blob | undefined>;
}

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', avif: 'image/avif',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp',
  opus: 'audio/ogg', ogg: 'audio/ogg', oga: 'audio/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', amr: 'audio/amr',
  pdf: 'application/pdf', txt: 'text/plain', vcf: 'text/vcard', zip: 'application/zip',
};

export const typeOf = (name: string) => TYPES[/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? ''] ?? 'application/octet-stream';

/** Everyone who wrote, most messages first. */
export function writers(messages: readonly MovedMessage[], name: (id: string) => string): MovedPerson[] {
  const counts = new Map<string, number>();
  for (const { from } of messages) counts.set(from, (counts.get(from) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => ({ id, name: name(id) }));
}

/** A bigger file than this stays behind: it would have to be held in memory to be encrypted. */
export const MAX_FILE = 300 * 1024 * 1024;
