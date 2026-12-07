/**
 * Photo descriptions (alt text). They travel in a post's imeta tag as `alt <text>` (NIP-92), so
 * screen readers and clients that don't load the photo can say what it shows.
 */

/** Long enough for a careful description; imeta fields are one line. */
export const MAX_ALT_TEXT = 1000;

/** One line, no runs of spaces, within the limit. */
export function cleanAltText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_ALT_TEXT).trim();
}

/** The description among an upload's NIP-94 tags, or ''. */
export function altTextOf(tags: readonly string[][]): string {
  return tags.find(([name]) => name === 'alt')?.[1] ?? '';
}

/** The upload's tags with this description, replacing any other. An empty one removes it. */
export function withAltText(tags: readonly string[][], alt: string): string[][] {
  const rest = tags.filter(([name]) => name !== 'alt');
  const clean = cleanAltText(alt);
  return clean ? [...rest, ['alt', clean]] : rest;
}
