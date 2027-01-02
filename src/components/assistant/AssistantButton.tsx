import { Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useAi } from '@/hooks/useAi';
import { openAssistant, readSubject } from '@/lib/ai/assistant';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Opens the assistant with what is on the screen. Nothing where the browser has no model. */
export function AssistantButton({ className }: { className?: string }) {
  if (!useAi().offered) return null;
  return (
    <Button type="button" variant="ghost" size="icon" aria-label={t('Assistant')} title={t('Assistant')} aria-haspopup="dialog"
      className={cn('size-11 rounded-full bg-muted hover:bg-accent', className)}
      onClick={() => openAssistant({ subject: readSubject() })}>
      <Sparkles aria-hidden="true" className="size-5" />
    </Button>
  );
}
