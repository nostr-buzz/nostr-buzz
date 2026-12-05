import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useEmojiLibrary } from '@/hooks/useCustomEmoji';
import { useEmojiPackActions } from '@/hooks/useEmojiPackActions';
import { useToast } from '@/hooks/useToast';
import { sameLibraryItem } from '@/lib/emojiPacks';
import { t } from '@/lib/i18n';

export function useEmojiCollection() {
  const { user } = useCurrentUser();
  const library = useEmojiLibrary();
  const action = useEmojiPackActions(library.relays, library.list);
  const { toast } = useToast();

  async function change(item: string[], add: boolean) {
    try {
      await action.mutateAsync({ type: 'library', item, add });
      toast({ title: add ? t('Added to your emoji picker') : t('Removed from your collection') });
    } catch (error) {
      toast({ title: t('Could not update'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  }

  return { ...library, owner: user?.pubkey, action, busy: action.isPending || library.isLoading, change,
    has: (item: string[]) => library.list?.tags.some(tag => sameLibraryItem(tag, item)) ?? false };
}
