import { wordlist } from 'assistant-bip39/wordlists/english.js';
import { wordlist as chineseSimplified } from 'assistant-bip39/wordlists/simplified-chinese.js';
import { wordlist as chineseTraditional } from 'assistant-bip39/wordlists/traditional-chinese.js';
import { wordlist as czech } from 'assistant-bip39/wordlists/czech.js';
import { wordlist as french } from 'assistant-bip39/wordlists/french.js';
import { wordlist as italian } from 'assistant-bip39/wordlists/italian.js';
import { wordlist as japanese } from 'assistant-bip39/wordlists/japanese.js';
import { wordlist as korean } from 'assistant-bip39/wordlists/korean.js';
import { wordlist as portuguese } from 'assistant-bip39/wordlists/portuguese.js';
import { wordlist as spanish } from 'assistant-bip39/wordlists/spanish.js';

const lists = [
  wordlist,
  chineseSimplified,
  chineseTraditional,
  czech,
  french,
  italian,
  japanese,
  korean,
  portuguese,
  spanish,
];
const dictionaries = lists.map((words) => new Set(words.map((w) => w.normalize('NFKC'))));
const seedWord = (word) => dictionaries.some((dict) => dict.has(word));
const secret =
  /(?:nsec1|ncryptsec1)[a-z0-9]{6,}|(?:bunker|nostr\+walletconnect|nostrwalletconnect):\/\/|(?:^|[^a-z0-9])[a-f0-9]{64}(?:$|[^a-z0-9])|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:cashu[AB][A-Za-z0-9_-]{12,}|sk-[a-zA-Z0-9_-]{10,}|gh[pousr]_[a-zA-Z0-9]{10,}|xox[baprs]-[a-zA-Z0-9-]{10,})|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/iu;
const labeled =
  /(?:password|passphrase|seed phrase|recovery phrase|mnemonic|api[ _-]?key|access[ _-]?token|private key|authorization|رمز عبور|عبارت بازیابی|کلید خصوصی|كلمة المرور|عبارة الاسترداد|المفتاح الخاص)\s*[:=]\s*\S+|\b(?:my|our)\s+(?:password|passphrase|private key|seed phrase|recovery phrase|mnemonic|api key|access token)\s+is\s+\S+|(?:رمز عبور|عبارت بازیابی|کلید خصوصی)\s+من\s*[:=]?\s+\S+|(?:كلمة مروري|مفتاحي الخاص)\s+(?:هي|هو)\s+\S+/iu;

/** Keep recognizable credentials off the wire. The first check also runs in the widget. */
export function containsCredential(value) {
  const normalized = value.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/gu, '');
  if (secret.test(normalized) || labeled.test(normalized)) return true;
  const words = normalized.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];
  for (const dictionary of dictionaries) {
    let consecutive = 0;
    for (const word of words) {
      consecutive = dictionary.has(word) ? consecutive + 1 : 0;
      if (consecutive >= 12) return true;
    }
  }
  return false;
}

/** Keep unfinished tokens, credential labels and potential recovery phrases private between chunks. */
export function safePrefixLength(text) {
  const tokens = Array.from(text.matchAll(/\S+/gu));
  const boundary = tokens[Math.max(0, tokens.length - 5)]?.index ?? 0;
  const words = Array.from(text.matchAll(/[\p{L}\p{M}]+/gu));
  // The last word may be a partial seed word that is not in the dictionary yet.
  let start = words.length - 1;
  while (start > 0 && seedWord(words[start - 1][0].normalize('NFKC').toLowerCase())) start--;
  return Math.min(boundary, words[start]?.index ?? boundary);
}
