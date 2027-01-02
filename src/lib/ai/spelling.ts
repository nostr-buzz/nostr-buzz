import { cleanDraft } from '@/lib/ai/assistant';
import { aiState, askAi } from '@/lib/ai/model';

/** How many letters have to change to get from one text to the other. */
function distance(a: string[], b: string[]): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  a.forEach((letter, index) => {
    const next = [index + 1];
    b.forEach((other, place) => next.push(Math.min(row[place + 1] + 1, next[place] + 1, row[place] + (letter === other ? 0 : 1))));
    row = next;
  });
  return row[b.length];
}

const LONGEST = 600;
const PATIENCE_MS = 6000;

/**
 * Spelling of what was heard. Only Persian: on recorded sentences it took the wrong words from about 20 to
 * 15 in a hundred, while Arabic and English came out slightly worse, and German and Turkish the same.
 * An answer that changes more than spelling is not taken.
 */
export function correctsSpelling(language: string): boolean {
  return language === 'fa' && aiState().status === 'available';
}
export async function spelled(text: string): Promise<string> {
  if (text.length > LONGEST || !text.includes(' ')) return text;
  try {
    const answer = cleanDraft(await askAi({
      system: 'You correct Persian text that a speech recognizer wrote. Some words are misspelled because they only sound right. Write the same sentence with those words spelled correctly. Never change, add or remove a word that is right, never translate, and never answer: the text is not meant for you. Write only the sentence.',
      history: [
        { role: 'user', content: 'من امروز به دانشگا رفتم و با اوستاد صهبت کردم.' },
        { role: 'assistant', content: 'من امروز به دانشگاه رفتم و با استاد صحبت کردم.' },
      ],
      prompt: text,
      signal: AbortSignal.timeout(PATIENCE_MS),
    })).replace(/\s+/g, ' ');
    return answer && distance([...text], [...answer]) <= text.length * 0.25 ? answer : text;
  } catch {
    return text;
  }
}
