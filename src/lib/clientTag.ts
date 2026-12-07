/** Adds the NIP-89 `client` tag on the real site (not on localhost or a bare IP). */
export function withClientTag(tags: string[][]): string[][] {
  if (typeof location === 'undefined' || tags.some(([name]) => name === 'client')) return tags;
  const { hostname } = location;
  const isLocalhost = hostname === 'localhost' || hostname.endsWith('.localhost');
  const isIpAddress = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith('[');
  if (location.protocol !== 'https:' || isLocalhost || isIpAddress) return tags;
  return [...tags, ['client', hostname]];
}
