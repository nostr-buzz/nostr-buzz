import { AudioLines } from 'lucide-react';

import { Button } from '@/components/ui/button';
import type { DictationControl } from '@/hooks/useDictation';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Speak instead of typing. Not there where nothing can listen. */
export function DictationButton({ dictation, disabled, className, iconClassName }: { dictation: DictationControl; disabled?: boolean; className?: string; iconClassName?: string }) {
  if (!dictation.offered) return null;
  return (
    <Button type="button" variant="ghost" size="icon" className={cn('shrink-0 rounded-full', className)} aria-label={t('Dictate')} title={t('Dictate')}
      aria-pressed={dictation.active} disabled={disabled}
      // The field keeps its caret: that is where the words go.
      onMouseDown={(event) => event.preventDefault()}
      onClick={dictation.active ? dictation.stop : dictation.start}>
      <AudioLines className={iconClassName} />
    </Button>
  );
}
