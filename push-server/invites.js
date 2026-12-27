import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';

/** The NIP-58 badge for people who brought friends to nostr.buzz. */
export const INVITE_BADGE_ID = 'nostr-buzz-inviter';
export const INVITE_GOAL = 3;
/** Fixed, so publishing the definition again sends the same event. Bump it to change the badge. */
const DEFINITION_AT = 1798329600;
const HEX64 = /^[0-9a-f]{64}$/;

/**
 * Who invited whom. A new account names its inviter once, signed with its own key, and an inviter
 * gets one badge award at INVITE_GOAL. Awards are signed with the key that signs zap receipts.
 */
export function openInvites(db, zapKey) {
  db.exec(`CREATE TABLE IF NOT EXISTS invites (
    invitee TEXT PRIMARY KEY, inviter TEXT NOT NULL, at INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS invites_by ON invites(inviter);
  CREATE TABLE IF NOT EXISTS invite_badges (pubkey TEXT PRIMARY KEY, award TEXT NOT NULL) WITHOUT ROWID;`);
  const issuer = getPublicKey(zapKey);
  const coordinate = `30009:${issuer}:${INVITE_BADGE_ID}`;
  const add = db.prepare('INSERT OR IGNORE INTO invites(invitee,inviter,at) VALUES(?,?,?)');
  const inviterOf = db.prepare('SELECT inviter FROM invites WHERE invitee=?');
  const count = db.prepare('SELECT count(*) AS n FROM invites WHERE inviter=?');
  const stored = db.prepare('SELECT award FROM invite_badges WHERE pubkey=?');
  const keep = db.prepare('INSERT OR IGNORE INTO invite_badges(pubkey,award) VALUES(?,?)');

  const lookup = (pubkey) => {
    const award = stored.get(pubkey)?.award;
    return { count: count.get(pubkey).n, goal: INVITE_GOAL, ...(award && { award: JSON.parse(award) }) };
  };

  return {
    lookup,
    /** Returns the new award when this invite earned one, for the caller to publish. */
    accept(invitee, inviter) {
      if (typeof inviter !== 'string' || !HEX64.test(inviter) || inviter === invitee) return { ok: false };
      // Two accounts can't invite each other, and an account is invited once.
      if (inviterOf.get(inviter)?.inviter === invitee) return { ok: false };
      const at = Math.floor(Date.now() / 1000);
      if (!add.run(invitee, inviter, at).changes) return { ok: false };
      if (count.get(inviter).n < INVITE_GOAL || stored.get(inviter)) return { ok: true };
      const award = finalizeEvent({ kind: 8, created_at: at, content: '', tags: [['a', coordinate], ['p', inviter]] }, zapKey);
      return keep.run(inviter, JSON.stringify(award)).changes ? { ok: true, award } : { ok: true };
    },
    definition: () => finalizeEvent({
      kind: 30009,
      created_at: DEFINITION_AT,
      content: '',
      tags: [
        ['d', INVITE_BADGE_ID],
        ['name', 'nostr.buzz friend maker'],
        ['description', `Brought ${INVITE_GOAL} friends to nostr.buzz.`],
        ['image', 'https://nostr.buzz/bee.png'],
        ['thumb', 'https://nostr.buzz/bee.png'],
      ],
    }, zapKey),
  };
}
