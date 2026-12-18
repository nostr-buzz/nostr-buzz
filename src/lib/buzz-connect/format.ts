import { formatBytes } from '@/lib/format';
import { locale } from '@/lib/i18n';

/** A file's size, 0 included. */
export function fileSize(bytes: number): string {
  return formatBytes(bytes) || '0 B';
}

/** 2.1 MB/s */
export function formatSpeed(bytesPerSecond: number): string {
  return `${fileSize(bytesPerSecond)}/s`;
}

/** 12s, or 3m once it is a minute or more, in the app's language. */
export function formatDuration(seconds: number): string {
  const whole = Math.max(1, Math.ceil(seconds));
  const [value, unit] = whole < 60 ? [whole, 'second'] : [Math.ceil(whole / 60), 'minute'];
  return new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'narrow' }).format(value);
}

/** A1B2C3D4 → A1B2 C3D4, easier to compare between two screens. */
export function groupCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}

export type FileKind = 'image' | 'video' | 'audio' | 'archive' | 'document' | 'file';

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', zip: 'application/zip',
};
const ARCHIVES = new Set(['zip', 'rar', '7z', 'gz', 'tgz', 'tar', 'bz2', 'xz', 'dmg', 'apk', 'ipa']);
const DOCUMENTS = new Set(['pdf', 'txt', 'md', 'rtf', 'doc', 'docx', 'odt', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp', 'pages', 'numbers', 'key', 'epub']);

function extension(name: string) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Only picks an icon. Nothing is trusted or opened because of a file's name. */
export function fileKind(name: string): FileKind {
  const ext = extension(name);
  const type = TYPES[ext] ?? '';
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  if (ARCHIVES.has(ext)) return 'archive';
  if (DOCUMENTS.has(ext)) return 'document';
  return 'file';
}

/**
 * A type for the system share sheet, so a phone offers "Save Image" for a photo. The share
 * sheet hands the file to another app; this page never renders it because of this type.
 */
export function shareType(name: string): string {
  return TYPES[extension(name)] ?? 'application/octet-stream';
}
