import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { SUPPORTER_OWNER } from './supporters.js';

/** The NIP-58 badge for people who zapped nostr.buzz at least BADGE_SATS. It unlocks bombs in the app. */
export const BADGE_ID = 'nostr-buzz-supporter';
export const BADGE_SATS = 200;
/** Fixed, so republishing the definition and profile always sends the same events. Bump it to change either. */
const DEFINITION_AT = 1796774400;
const HEX64 = /^[0-9a-f]{64}$/;

/**
 * Signs one badge award per supporter with the key that signs this server's zap receipts, the
 * same key apps already trust for payments. An award is made once, kept, and never revoked.
 */
export function openSupporterBadges(db, zapKey) {
  db.exec(`CREATE TABLE IF NOT EXISTS supporter_badges (
    pubkey TEXT PRIMARY KEY, award TEXT NOT NULL
  ) WITHOUT ROWID;`);
  const issuer = getPublicKey(zapKey);
  const coordinate = `30009:${issuer}:${BADGE_ID}`;
  const balance = db.prepare('SELECT sats FROM supporter_balances WHERE recipient=? AND pubkey=?');
  const stored = db.prepare('SELECT award FROM supporter_badges WHERE pubkey=?');
  const keep = db.prepare('INSERT OR IGNORE INTO supporter_badges(pubkey,award) VALUES(?,?)');

  const owed = db.prepare(`SELECT b.pubkey FROM supporter_balances b
    WHERE b.recipient=? AND b.sats>=? AND b.pubkey NOT GLOB 'anon:*'
      AND NOT EXISTS (SELECT 1 FROM supporter_badges s WHERE s.pubkey=b.pubkey) LIMIT 200`);
  const every = db.prepare('SELECT award FROM supporter_badges');

  return {
    issuer,
    coordinate,
    /**
     * Signs the award of everyone whose support has reached BADGE_SATS and who has none yet, and
     * returns the new ones for publishing. A supporter gets the badge when the payment settles,
     * not only once their own app asks for it.
     */
    due() {
      return owed.all(SUPPORTER_OWNER, BADGE_SATS).flatMap(({ pubkey }) => {
        const { award, fresh } = this.lookup(pubkey);
        return fresh ? [award] : [];
      });
    },
    /** Every award made so far. Publishing one again sends the same event. */
    awards: () => every.all().map(row => JSON.parse(row.award)),
    /** A name and picture for the issuer, so apps show the badge (and zap receipts) as from nostr.buzz. */
    profile() {
      return finalizeEvent({
        kind: 0,
        created_at: DEFINITION_AT,
        content: JSON.stringify({
          name: 'nostr.buzz',
          display_name: 'nostr.buzz',
          about: 'The nostr.buzz server. It signs zap receipts and supporter badges for nostr.buzz.',
          picture: 'https://nostr.buzz/bee.png',
          website: 'https://nostr.buzz',
          bot: true,
        }),
        tags: [],
      }, zapKey);
    },
    definition() {
      return finalizeEvent({
        kind: 30009,
        created_at: DEFINITION_AT,
        content: '',
        tags: [
          ['d', BADGE_ID],
          ['name', 'nostr.buzz supporter'],
          ['description', `Zapped nostr.buzz ${BADGE_SATS} sats or more. Unlocks bombs.`],
          ['image', 'https://nostr.buzz/bee.png'],
          ['thumb', 'https://nostr.buzz/bee.png'],
        ],
      }, zapKey);
    },
    /**
     * What this person gave and, from BADGE_SATS on, their award. `fresh` is true only the
     * first time, when the caller should publish it.
     */
    lookup(pubkey) {
      if (typeof pubkey !== 'string' || !HEX64.test(pubkey)) return { sats: 0 };
      const sats = balance.get(SUPPORTER_OWNER, pubkey)?.sats ?? 0;
      const row = stored.get(pubkey);
      if (row) return { sats, award: JSON.parse(row.award) };
      if (sats < BADGE_SATS) return { sats };
      const award = finalizeEvent({
        kind: 8,
        created_at: Math.floor(Date.now() / 1000),
        content: '',
        tags: [['a', coordinate], ['p', pubkey]],
      }, zapKey);
      // Two requests at once: the first stored award wins and is the one everybody gets.
      const fresh = keep.run(pubkey, JSON.stringify(award)).changes > 0;
      return { sats, award: fresh ? award : JSON.parse(stored.get(pubkey).award), fresh };
    },
  };
}
