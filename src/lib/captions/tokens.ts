/**
 * Turns Whisper's token ids back into text. Its vocabulary is GPT-2's byte-level BPE: each token is a
 * run of bytes written with one printable character per byte, so text is those bytes read as UTF-8.
 */

// GPT-2's table from printable characters back to the bytes they stand for.
function byteTable(): Map<string, number> {
  const printable = [
    ...Array.from({ length: 94 }, (_, i) => 33 + i), // '!'..'~'
    ...Array.from({ length: 12 }, (_, i) => 161 + i), // '¡'..'¬'
    ...Array.from({ length: 82 }, (_, i) => 174 + i), // '®'..'ÿ'
  ];
  const table = new Map<string, number>();
  for (const byte of printable) table.set(String.fromCharCode(byte), byte);
  let extra = 0;
  for (let byte = 0; byte < 256; byte++) {
    if (printable.includes(byte)) continue;
    table.set(String.fromCharCode(256 + extra++), byte);
  }
  return table;
}

export class WhisperTokens {
  private readonly pieces: string[] = [];
  private readonly bytes = byteTable();
  private readonly decoder = new TextDecoder('utf-8', { fatal: false });

  /** `vocab` is the model's vocab.json: each token's text and its id. Only ids below `firstSpecial` are text. */
  constructor(vocab: Record<string, number>, private readonly firstSpecial: number) {
    for (const [piece, id] of Object.entries(vocab)) this.pieces[id] = piece;
  }

  decode(ids: readonly number[]): string {
    const out: number[] = [];
    for (const id of ids) {
      if (id >= this.firstSpecial) continue;
      for (const char of this.pieces[id] ?? '') {
        const byte = this.bytes.get(char);
        if (byte !== undefined) out.push(byte);
      }
    }
    return this.decoder.decode(new Uint8Array(out)).trim();
  }
}
