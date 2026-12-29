import { downloadBlob } from '@/lib/media/blobs';
import { t } from '@/lib/i18n';

export type ViewableType = 'pdf' | 'epub' | 'model';
export type ModelFormat = 'glb' | 'stl' | 'obj';

/** What the app can open itself, by the file's type or else its name. */
export function viewable(name: string, mime = ''): ViewableType | undefined {
  const type = mime.toLowerCase();
  if (type === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (type === 'application/epub+zip' || /\.epub$/i.test(name)) return 'epub';
  return modelFormat(name, type) ? 'model' : undefined;
}

export function modelFormat(name: string, mime = ''): ModelFormat | undefined {
  const type = mime.toLowerCase();
  if (type === 'model/gltf-binary' || /\.glb$/i.test(name)) return 'glb';
  if (type === 'model/stl' || type === 'model/x.stl-binary' || type === 'application/sla' || /\.stl$/i.test(name)) return 'stl';
  return type === 'model/obj' || /\.obj$/i.test(name) ? 'obj' : undefined;
}

/** Downloads a file and checks it is the one its post names. */
export async function downloadFile(url: string, hash: string | undefined, signal?: AbortSignal, onProgress?: (share: number) => void): Promise<Blob> {
  const blob = await downloadBlob(url, 'file', signal, onProgress);
  if (hash) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    if (Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') !== hash) throw new Error(t('This file was changed.'));
  }
  return blob;
}

const STORE = 'nostr-buzz:reading';
const MAX_KEPT = 100;

function places(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    return value && typeof value === 'object' ? value as Record<string, string> : {};
  } catch {
    return {};
  }
}

/** Where reading stopped, on this device only. */
export const lastPlace = (book: string): string | undefined => { const place = places()[book]; return typeof place === 'string' ? place : undefined; };
export function keepPlace(book: string, place: string): void {
  try {
    const { [book]: _old, ...others } = places();
    localStorage.setItem(STORE, JSON.stringify({ ...Object.fromEntries(Object.entries(others).slice(-MAX_KEPT + 1)), [book]: place }));
  } catch { /* Not remembered. */ }
}
