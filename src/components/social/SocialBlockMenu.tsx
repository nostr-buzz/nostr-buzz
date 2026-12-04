import { Ban } from 'lucide-react';

import { BlockDialog } from '@/components/chat/BlockControls';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { shortNpub } from '@/lib/format';

import { t, tf } from '@/lib/i18n';
export function SocialBlockMenu({ pubkey }: { pubkey: string }) {
  const { user } = useCurrentUser();
  if (!user || user.pubkey === pubkey) return null;
  return (
    <BlockDialog key={user.pubkey + pubkey} pubkey={pubkey}>
      <Button type="button" variant="ghost" size="icon" title={t('Block account')} aria-label={tf('Block {name}', { name: shortNpub(pubkey) })}
        className="relative z-10 rounded-full text-muted-foreground hover:text-destructive">
        <Ban aria-hidden="true" />
      </Button>
    </BlockDialog>
  );
}
