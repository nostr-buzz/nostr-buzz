import { Mic } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { voiceSetupCopy } from './voiceLanguage';

function languageName(tag: string) {
  try {
    return new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

export function VoiceSetup({
  languages,
  language,
  locale,
  change,
  start,
  cancel,
}: {
  languages: string[];
  language: string;
  locale: keyof typeof voiceSetupCopy;
  change(language: string): void;
  start(): void;
  cancel(): void;
}) {
  const labels = voiceSetupCopy[locale];
  const select = useRef<HTMLSelectElement>(null);
  const noticeId = useId();
  useEffect(() => {
    select.current?.focus({ preventScroll: true });
  }, []);
  return (
    <form
      className="voice-setup"
      dir={locale === 'en' ? 'ltr' : 'rtl'}
      lang={locale}
      onSubmit={(event) => {
        event.preventDefault();
        start();
      }}
    >
      <label>
        {labels.language}
        <select ref={select} value={language} onChange={(event) => change(event.currentTarget.value)}>
          <option value="">{labels.auto}</option>
          {[...new Set(languages)].map((tag) => (
            <option key={tag} value={tag} lang={tag} dir="auto">
              {languageName(tag)}
            </option>
          ))}
        </select>
      </label>
      <p id={noticeId}>{labels.notice}</p>
      <div className="voice-setup-actions">
        <button type="button" className="mode" onClick={cancel}>
          {labels.cancel}
        </button>
        <button type="submit" className="mode" aria-describedby={noticeId}>
          <Mic aria-hidden="true" />
          {labels.start}
        </button>
      </div>
    </form>
  );
}
