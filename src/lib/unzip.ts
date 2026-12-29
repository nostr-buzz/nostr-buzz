/** Reads a ZIP file in memory: EPUB books and webxdc apps. Nothing is written anywhere. */

const MAX_ENTRY = 60 * 1024 * 1024;
const MAX_ENTRIES = 10_000;

export interface Zip {
  names: string[];
  has: (name: string) => boolean;
  read: (name: string) => Promise<Uint8Array<ArrayBuffer>>;
  text: (name: string) => Promise<string>;
}

async function inflate(data: Uint8Array<ArrayBuffer>, expected: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const out = new Uint8Array(expected);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // More than the file said it would be: a bomb, or broken.
    if (size + value.length > expected) { void reader.cancel(); throw new Error('Broken file'); }
    out.set(value, size);
    size += value.length;
  }
  return out.subarray(0, size);
}

export async function openZip(file: Blob): Promise<Zip> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  let end = bytes.length - 22;
  while (end >= 0 && end > bytes.length - 65_600 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error('Not a ZIP file');
  const count = Math.min(view.getUint16(end + 10, true), MAX_ENTRIES);
  let at = view.getUint32(end + 16, true);
  const entries = new Map<string, { method: number; packed: number; size: number; offset: number }>();
  for (let index = 0; index < count; index++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) break;
    const [nameLength, extra, comment] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true)];
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (!name.endsWith('/')) entries.set(name, { method: view.getUint16(at + 10, true), packed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), offset: view.getUint32(at + 42, true) });
    at += 46 + nameLength + extra + comment;
  }
  const read = async (name: string) => {
    const entry = entries.get(name);
    if (!entry || entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== 0x04034b50) throw new Error(`Missing: ${name}`);
    if (entry.size > MAX_ENTRY) throw new Error('Too big');
    const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
    const data = bytes.slice(start, start + entry.packed);
    if (entry.method === 0) return data;
    if (entry.method !== 8) throw new Error('Unknown packing');
    return inflate(data, entry.size);
  };
  return { names: [...entries.keys()], has: (name) => entries.has(name), read, text: async (name) => new TextDecoder().decode(await read(name)) };
}
