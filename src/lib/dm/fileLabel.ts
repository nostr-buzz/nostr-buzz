import { t } from '@/lib/i18n';

type FileGroup = 'document' | 'spreadsheet' | 'presentation' | 'compressed';

const TYPES: Readonly<Record<string, readonly [FileGroup, string]>> = {
  'application/pdf': ['document', 'pdf'],
  'application/msword': ['document', 'doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['document', 'docx'],
  'application/vnd.oasis.opendocument.text': ['document', 'odt'],
  'application/rtf': ['document', 'rtf'],
  'application/epub+zip': ['document', 'epub'],
  'text/plain': ['document', 'txt'],
  'text/markdown': ['document', 'md'],
  'application/vnd.ms-excel': ['spreadsheet', 'xls'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['spreadsheet', 'xlsx'],
  'application/vnd.oasis.opendocument.spreadsheet': ['spreadsheet', 'ods'],
  'text/csv': ['spreadsheet', 'csv'],
  'application/vnd.ms-powerpoint': ['presentation', 'ppt'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['presentation', 'pptx'],
  'application/vnd.oasis.opendocument.presentation': ['presentation', 'odp'],
  'application/zip': ['compressed', 'zip'],
  'application/x-zip-compressed': ['compressed', 'zip'],
  'application/vnd.rar': ['compressed', 'rar'],
  'application/x-rar-compressed': ['compressed', 'rar'],
  'application/x-7z-compressed': ['compressed', '7z'],
  'application/gzip': ['compressed', 'gz'],
  'application/x-tar': ['compressed', 'tar'],
};

/** What a file is, in words, and the ending its name would have: for a file that came without a name. */
export function fileTypeOf(mimeType: string): { label: string; extension?: string } {
  const known = TYPES[mimeType];
  if (known) {
    const [group, extension] = known;
    const label = group === 'document' ? t('Document') : group === 'spreadsheet' ? t('Spreadsheet')
      : group === 'presentation' ? t('Presentation') : t('Compressed file');
    return { label, extension };
  }
  // "image/png" and "application/json" name their ending themselves.
  const subtype = mimeType.split('/')[1] ?? '';
  return { label: t('File'), extension: /^[a-z0-9]{2,5}$/.test(subtype) && subtype !== 'octet' ? subtype : undefined };
}

/**
 * A file name from a message, made safe to show and to save under: no control or direction
 * characters (a name must not disguise its ending), no folders, not endless.
 */
export function cleanFileName(value: string | undefined): string | undefined {
  const name = value
    ?.replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
    .split(/[/\\]/).pop()
    ?.trim();
  if (!name || /^\.+$/.test(name)) return undefined;
  if (name.length <= 160) return name;
  const [stem, ending] = splitFileName(name);
  return stem.slice(0, 160 - ending.length) + ending;
}

/** The name a plain (not encrypted) file has at its address, when the address ends in one. */
export function urlFileName(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    return /\.[A-Za-z0-9]{1,10}$/.test(last) ? cleanFileName(last) : undefined;
  } catch {
    return undefined;
  }
}

/** "report.final.pdf" as ["report.final", ".pdf"]; a name without an ending keeps it empty. */
export function splitFileName(name: string): [stem: string, ending: string] {
  const ending = /^.+(\.[A-Za-z0-9]{1,10})$/.exec(name)?.[1] ?? '';
  return [ending ? name.slice(0, -ending.length) : name, ending];
}
