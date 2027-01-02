import { ArrowRight } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';

import { PLACES } from '@/lib/ai/assistant';
import { t } from '@/lib/i18n';

/** Bold, code and the app's own places. Other links stay words: what the model read could have put them there. */
function inline(line: string, go: (path: string) => void): ReactNode[] {
  return line.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\])/).map((part, index) => {
    if (part.startsWith('**') && part.length > 4) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.length > 2) return <code key={index} className="rounded bg-foreground/10 px-1 text-[0.9em]">{part.slice(1, -1)}</code>;
    if (part.startsWith('[[')) {
      const path = part.slice(2, -2).trim();
      if (!Object.hasOwn(PLACES, path)) return null;
      return (
        <button key={index} type="button" onClick={() => go(path)}
          className="mx-0.5 inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 align-baseline text-sm font-semibold text-primary-foreground outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring">
          {t(PLACES[path])}<ArrowRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
        </button>
      );
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}

/** An answer of the model, drawn as text only: never as HTML. */
export function AnswerText({ text, go }: { text: string; go: (path: string) => void }) {
  // While it is being written, a mark that is not finished yet is not shown.
  const lines = text.replace(/\[\[?[^\]\n]*$/, '').split('\n').filter((line) => line.trim());
  return (
    <div className="space-y-2 leading-relaxed wrap-anywhere">
      {lines.map((line, index) => {
        const item = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
        if (item) return (
          <div key={index} dir="auto" className="flex gap-2">
            <span aria-hidden={!item[1]} className="shrink-0 text-muted-foreground">{item[1] ? `${item[1]}.` : '•'}</span>
            <p className="min-w-0 flex-1">{inline(item[2], go)}</p>
          </div>
        );
        const heading = /^#{1,6}\s+(.*)$/.exec(line);
        return <p key={index} dir="auto" className={heading ? 'font-bold' : undefined}>{inline(heading ? heading[1].replaceAll('**', '') : line, go)}</p>;
      })}
    </div>
  );
}
