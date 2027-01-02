import { Search } from 'lucide-react';

import { AssistantButton } from '@/components/assistant/AssistantButton';
import { Button } from '@/components/ui/button';
import { openGlobalSearch } from '@/lib/globalSearch';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** The app's search, with the assistant beside it where the browser has one. The chat list leaves it to each chat's own bar. */
export function HeaderSearchButton({ className, assistant = true }: { className?: string; assistant?: boolean }) {
  return (
    <>
      {assistant && <AssistantButton className={className} />}
      <Button type="button" variant="ghost" size="icon"
        aria-label={t('Search everything')} title={t('Search everything')} aria-haspopup="dialog"
        className={cn('size-11 rounded-full bg-muted hover:bg-accent', className)}
        onClick={event => openGlobalSearch(event.currentTarget)}>
        <Search aria-hidden="true" className="size-5" />
      </Button>
    </>
  );
}
