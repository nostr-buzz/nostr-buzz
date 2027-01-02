/** Reading answers aloud, with a voice that is on the device: voices from the web would be sent the text. */
import { locale } from '@/lib/i18n';

const voices = () => globalThis.speechSynthesis?.getVoices() ?? [];

export function subscribeVoices(listener: () => void): () => void {
  const speech = globalThis.speechSynthesis;
  speech?.addEventListener?.('voiceschanged', listener);
  return () => speech?.removeEventListener?.('voiceschanged', listener);
}
/** Whether an answer in the app's language can be read aloud here. */
export const canReadAloud = () => !!voiceHere();

function voiceHere(): SpeechSynthesisVoice | undefined {
  const code = (locale() ?? navigator.language).split('-')[0];
  const here = voices().filter((voice) => voice.localService && voice.lang.toLowerCase().startsWith(code));
  return here.find((voice) => voice.default) ?? here[0];
}

export function readAloud(text: string, onEnd: () => void): () => void {
  const speech = globalThis.speechSynthesis;
  const words = new SpeechSynthesisUtterance(text);
  const voice = voiceHere();
  if (voice) {
    words.voice = voice;
    words.lang = voice.lang;
  }
  words.onend = words.onerror = onEnd;
  speech.cancel();
  speech.speak(words);
  return () => speech.cancel();
}
