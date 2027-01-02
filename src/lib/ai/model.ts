/**
 * The language model built into the browser (Chrome's Prompt API: https://github.com/webmachinelearning/prompt-api).
 * It runs on the person's own computer: what it is asked, and what it answers, is sent nowhere. Chrome has it
 * on computers only, so everything that uses it stays hidden where `aiState()` is `unavailable`.
 */
import { type Language, language } from '@/lib/i18n';

type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';
type Content = string | ({ type: 'text'; value: string } | { type: 'image'; value: Blob })[];
export interface ModelMessage { role: 'system' | 'user' | 'assistant'; content: Content }

interface SessionOptions {
  expectedInputs?: { type: 'text' | 'image'; languages?: string[] }[];
  expectedOutputs?: { type: 'text'; languages?: string[] }[];
}
interface Session {
  promptStreaming(input: string | ModelMessage[], options?: { signal?: AbortSignal }): ReadableStream<string>;
  destroy(): void;
}
interface LanguageModelApi {
  availability(options?: SessionOptions): Promise<Availability>;
  create(options?: SessionOptions & { initialPrompts?: ModelMessage[]; signal?: AbortSignal; monitor?(target: EventTarget): void }): Promise<Session>;
}

const api = (globalThis as typeof globalThis & { LanguageModel?: LanguageModelApi }).LanguageModel;

/** The app's languages that the model officially writes. */
const WRITES: ReadonlySet<Language> = new Set<Language>(['en', 'de', 'es']);
const NAMES: Record<Language, string> = { en: 'English', fa: 'Persian', ar: 'Arabic', de: 'German', es: 'Spanish', tr: 'Turkish' };

/** The app's language, as the model is told it. */
export const replyLanguage = () => NAMES[language()];

function options(image = false): SessionOptions {
  // A language it was not made for can't be named here, or the browser refuses: it is asked for in words.
  const languages = WRITES.has(language()) ? [...new Set(['en', language()])] : ['en'];
  return {
    expectedInputs: [{ type: 'text', languages }, ...(image ? [{ type: 'image' as const }] : [])],
    expectedOutputs: [{ type: 'text', languages }],
  };
}

export interface AiState {
  status: Availability | 'unknown';
  /** 0 to 1 while the model downloads. */
  progress?: number;
  /** In memory: answers start at once. The first one after the browser starts has to wait for this. */
  loaded?: boolean;
}

let state: AiState = { status: api ? 'unknown' : 'unavailable' };
const listeners = new Set<() => void>();
function setState(next: AiState): void {
  state = next;
  for (const listener of listeners) listener();
}

export const aiState = () => state;
export function subscribeAi(listener: () => void): () => void {
  listeners.add(listener);
  if (state.status === 'unknown') void checkAi();
  return () => { listeners.delete(listener); };
}

let checking: Promise<void> | undefined;
function checkAi(): Promise<void> {
  checking ??= (async () => {
    // Right after the browser starts it may say no for a moment, so it is asked once more.
    for (const wait of [0, 5000]) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      const status = await api!.availability(options()).catch(() => 'unavailable' as const);
      if (state.progress !== undefined) return;
      setState({ status });
      if (status !== 'unavailable') return;
    }
  })();
  return checking;
}

let preparing: Promise<void> | undefined;
/** Downloads the model. Call it from a click: the browser asks for one. */
export function prepareAi(): Promise<void> {
  if (!api) return Promise.reject(new Error('No model'));
  preparing ??= (async () => {
    setState({ status: 'downloading', progress: 0 });
    try {
      const session = await api.create({
        ...options(),
        monitor: (target) => target.addEventListener('downloadprogress', (event) => {
          setState({ status: 'downloading', progress: (event as ProgressEvent).loaded });
        }),
      });
      session.destroy();
      setState({ status: 'available' });
    } catch (error) {
      setState({ status: await api.availability(options()).catch(() => 'unavailable' as const) });
      throw error;
    } finally {
      preparing = undefined;
    }
  })();
  return preparing;
}

/** Whether the model can also look at pictures here. */
export const aiSeesPictures = async (): Promise<boolean> =>
  !!api && await api.availability(options(true)).catch(() => 'unavailable') === 'available';

const nowLoaded = () => { if (!state.loaded) setState({ ...state, loaded: true }); };

/** Loads the model into memory ahead of the first question: that alone can take many seconds. */
export function warmAi(): void {
  void api?.create(options()).then((session) => { session.destroy(); nowLoaded(); }, () => {});
}

/** What was asked is longer than the model can take in. */
export const isTooLong = (error: unknown) => error instanceof Error && error.name === 'QuotaExceededError';

/**
 * Asks once. Each question brings all it needs with it, so nothing said in one place is known in another.
 * `onText` gets the whole answer so far.
 */
export async function askAi({ system, history = [], prompt, image, signal, onText }: {
  system: string;
  history?: readonly ModelMessage[];
  prompt: string;
  image?: Blob;
  signal?: AbortSignal;
  onText?: (text: string) => void;
}): Promise<string> {
  if (!api) throw new Error('No model');
  const session = await api.create({ ...options(!!image), initialPrompts: [{ role: 'system', content: system }, ...history], signal });
  nowLoaded();
  try {
    const input: ModelMessage[] = [{ role: 'user', content: image ? [{ type: 'text', value: prompt }, { type: 'image', value: image }] : prompt }];
    const reader = session.promptStreaming(input, { signal }).getReader();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text.trim();
      text += value;
      onText?.(text);
    }
  } finally {
    session.destroy();
  }
}
