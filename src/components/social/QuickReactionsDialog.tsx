import { Loader2, Plus, RotateCcw } from 'lucide-react';
import { useState } from 'react';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { OrderList } from '@/components/social/OrderList';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useQuickReactions } from '@/hooks/useQuickReactions';
import { useToast } from '@/hooks/useToast';
import { emojiTagsForText } from '@/lib/customEmoji';
import { t } from '@/lib/i18n';
import { MAX_QUICK, type QuickReaction, reactionKey, USUAL_REACTIONS } from '@/lib/social/quickReactions';

/** Choose the row of reactions offered first in chats and on posts. */
export function QuickReactionsDialog({ onClose }: { onClose: () => void }) {
  const { reactions, save, saving } = useQuickReactions();
  const { toast } = useToast();
  const [items, setItems] = useState<readonly QuickReaction[]>(reactions);
  const keys = (list: readonly QuickReaction[]) => list.map(reactionKey).join('\n');
  const submit = () => void save(items).then(onClose, (error: unknown) =>
    toast({ title: t('Could not save'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }));
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Quick reactions')}</DialogTitle>
          <DialogDescription>{t('Offered first, in chats and on posts.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <OrderList label={t('Quick reactions')} disabled={saving} items={items.map((item) => ({ ...item, key: reactionKey(item), name: item.emoji }))}
            onOrder={setItems} canRemove={() => items.length > 1} onRemove={({ key }) => setItems(items.filter((item) => reactionKey(item) !== key))}
            render={({ emoji, custom }) => <span className="flex-1 text-2xl leading-none [--custom-emoji-size:1.75rem] [--native-emoji-size:1.75rem]"><CustomEmojiText text={emoji} tags={custom ? emojiTagsForText(emoji, [custom]) : []} /></span>} />
          <div className="flex flex-wrap gap-2">
            {items.length < MAX_QUICK && (
              <EmojiPicker sheetOnMobile onSelect={(emoji, custom) => setItems((now) => now.some((item) => reactionKey(item) === reactionKey({ emoji, custom })) ? now : [...now, { emoji, custom }])}>
                <Button type="button" variant="outline" className="rounded-full pointer-coarse:h-11" disabled={saving}><Plus /> {t('Add')}</Button>
              </EmojiPicker>
            )}
            {keys(items) !== keys(USUAL_REACTIONS) && <Button type="button" variant="ghost" className="rounded-full pointer-coarse:h-11" disabled={saving} onClick={() => setItems(USUAL_REACTIONS)}><RotateCcw /> {t('Back to usual')}</Button>}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" className="rounded-full" disabled={saving} onClick={onClose}>{t('Cancel')}</Button>
          <Button type="button" className="rounded-full" disabled={saving || keys(items) === keys(reactions)} onClick={submit}>{saving && <Loader2 className="motion-safe:animate-spin" />}{t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
