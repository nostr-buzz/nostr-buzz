/**
 * Reads a zip file piece by piece, without taking all of it into memory: an exported chat can be
 * gigabytes of photos. Only what these exports use: stored and deflated files, also above 4 GB.
 */

interface Entry { at: number; packed: number; size: number; method: number }

const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const ENTRY = 0x02014b50;
const FULL = 0xffffffff;
/** The list of a zip with more in it than any chat has. */
const MAX_LIST = 256 * 1024 * 1024;

const view = async (file: Blob, from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer());
const big = (data: DataView, at: number) => Number(data.getBigUint64(at, true));

export async function openZip(file: Blob): Promise<{ names: string[]; read(name: string, limit?: number): Promise<Blob | undefined> }> {
  const tailAt = Math.max(0, file.size - 65_557);
  const tail = await view(file, tailAt, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error('Not a zip');
  let size = tail.getUint32(end + 12, true);
  let start = tail.getUint32(end + 16, true);
  if (end >= 20 && tail.getUint32(end - 20, true) === LOCATOR64) {
    const at = big(tail, end - 12);
    const wide = await view(file, at, at + 56);
    if (wide.byteLength === 56 && wide.getUint32(0, true) === END64) {
      size = big(wide, 40);
      start = big(wide, 48);
    }
  }
  if (size > MAX_LIST) throw new Error('Not a zip');
  const list = await view(file, start, start + size);
  const entries = new Map<string, Entry>();
  for (let at = 0; at + 46 <= list.byteLength && list.getUint32(at, true) === ENTRY;) {
    const nameLength = list.getUint16(at + 28, true);
    const extraLength = list.getUint16(at + 30, true);
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameLength));
    const entry: Entry = { method: list.getUint16(at + 10, true), packed: list.getUint32(at + 20, true), size: list.getUint32(at + 24, true), at: list.getUint32(at + 42, true) };
    // Sizes that don't fit are in an extra field, in this order, only those that don't.
    const extraEnd = at + 46 + nameLength + extraLength;
    for (let extra = at + 46 + nameLength; extra + 4 <= extraEnd; extra += 4 + list.getUint16(extra + 2, true)) {
      if (list.getUint16(extra, true) !== 1) continue;
      let field = extra + 4;
      for (const key of ['size', 'packed', 'at'] as const) {
        if (entry[key] !== FULL || field + 8 > extraEnd) continue;
        entry[key] = big(list, field);
        field += 8;
      }
    }
    if (!name.endsWith('/')) entries.set(name, entry);
    at = extraEnd + list.getUint16(at + 32, true);
  }
  return {
    names: [...entries.keys()],
    /** Nothing for a file over `limit` bytes, which is not unpacked to find out. */
    async read(name, limit = Infinity) {
      const entry = entries.get(name);
      if (!entry || entry.size > limit) return undefined;
      const head = await view(file, entry.at, entry.at + 30);
      const from = entry.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      const packed = file.slice(from, from + entry.packed);
      if (entry.method === 0) return packed;
      if (entry.method !== 8) return undefined;
      // The list can be wrong about the size, so it is counted on the way too.
      let size = 0;
      let over = false;
      const counted = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          size += chunk.byteLength;
          over = size > limit;
          if (over) controller.error(new Error('Too big'));
          else controller.enqueue(chunk);
        },
      });
      try {
        return await new Response(packed.stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(counted)).blob();
      } catch (error) {
        if (over) return undefined;
        throw error;
      }
    },
  };
}
