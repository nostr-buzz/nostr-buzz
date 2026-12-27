/** Things to be interested in, for a new account: the hashtag to follow, and its name on screen. */
export const INTEREST_CHOICES: readonly { tag: string; label: string; emoji: string }[] = [
  { tag: 'bitcoin', label: 'Bitcoin', emoji: '₿' },
  { tag: 'nostr', label: 'Nostr', emoji: '🐝' },
  { tag: 'technology', label: 'Technology', emoji: '💻' },
  { tag: 'ai', label: 'AI', emoji: '🤖' },
  { tag: 'art', label: 'Art', emoji: '🎨' },
  { tag: 'photography', label: 'Photography', emoji: '📷' },
  { tag: 'music', label: 'Music', emoji: '🎵' },
  { tag: 'movies', label: 'Movies', emoji: '🎬' },
  { tag: 'books', label: 'Books', emoji: '📚' },
  { tag: 'gaming', label: 'Gaming', emoji: '🎮' },
  { tag: 'sports', label: 'Sports', emoji: '⚽' },
  { tag: 'food', label: 'Food', emoji: '🍽️' },
  { tag: 'travel', label: 'Travel', emoji: '✈️' },
  { tag: 'nature', label: 'Nature', emoji: '🌿' },
  { tag: 'science', label: 'Science', emoji: '🔬' },
  { tag: 'health', label: 'Health', emoji: '💪' },
  { tag: 'news', label: 'News', emoji: '📰' },
  { tag: 'memes', label: 'Memes', emoji: '😂' },
];

const KEY = 'nostr-buzz:welcome:';

/** A new account has just been made here: Home greets it with the short introduction, once. */
export function askForWelcome(pubkey: string): void {
  try {
    localStorage.setItem(KEY + pubkey, '1');
  } catch {
    // Storage is off: the "Get started" card still offers it.
  }
}

export function welcomeWaiting(pubkey: string): boolean {
  try {
    return localStorage.getItem(KEY + pubkey) === '1';
  } catch {
    return false;
  }
}

export function welcomeSeen(pubkey: string): void {
  try {
    localStorage.removeItem(KEY + pubkey);
  } catch {
    // Nothing was stored.
  }
}
