import { Lock } from 'lucide-react';

import { ScrollArea } from '@/components/ui/scroll-area';
import { Bee3D } from '@/components/brand/Bee3D';
import { Wordmark } from '@/components/brand/Brand';

import { t } from '@/lib/i18n';
/** Right-hand pane on desktop when no chat is open. (Phones show the chat list instead.) */
const Index = () => {
  return (
    <ScrollArea className="chat-wallpaper flex-1" viewportClassName="flex flex-col items-center overscroll-contain px-8 pt-[max(min(5dvh,2rem),env(safe-area-inset-top))] pb-[max(min(5dvh,2rem),var(--safe-bottom))]">
      <div className="my-auto max-w-sm shrink-0 text-center">
        <Bee3D interactive label={t('The nostr.buzz bee')} className="mx-auto size-[min(16rem,32dvh)]" />
        <h1 className="mt-2 font-display text-4xl font-extrabold tracking-tight">
          {t('Welcome to')} <Wordmark />
        </h1>
        <p className="mt-3 text-lg text-muted-foreground">{t('Pick a chat or start a new one.')}</p>
        <p className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-background/80 px-3 py-1 text-sm text-muted-foreground shadow-sm">
          <Lock className="size-3.5" /> {t('End-to-end encrypted')}
        </p>
      </div>
    </ScrollArea>
  );
};

export default Index;
