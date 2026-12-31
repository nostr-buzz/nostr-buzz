import { t } from '@/lib/i18n';
import type { NostrMetadata } from '@nostrify/nostrify';
import { useQueryClient } from '@tanstack/react-query';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import type { Conversation } from '@/lib/dm/types';
import { chatsToJson, chatToText, conversationTitle, exportFileName, saveFile } from '@/lib/export';
import { displayName } from '@/lib/format';

/** Save one chat as text, or every chat as JSON, to the user's device. */
export function useChatExport() {
  const queryClient = useQueryClient();
  const { user } = useCurrentUser();
  const { conversations, allConversations } = useDM();
  const { toast } = useToast();

  const nameOf = (pubkey: string) =>
    displayName(pubkey, queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata);

  const run = async (save: () => Promise<boolean>) => {
    try {
      if (await save()) toast({ title: t('Exported') });
    } catch (error) {
      toast({ title: t('Could not export'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  };

  return {
    exportChat: (conversation: Conversation) =>
      run(() =>
        saveFile(exportFileName(conversationTitle(conversation, nameOf), 'txt'), chatToText(conversation, nameOf), 'text/plain;charset=utf-8'),
      ),
    exportAll: () =>
      run(async () => {
        if (!user) throw new Error(t('You need to be logged in.'));
        return saveFile(exportFileName('all-chats', 'json'), chatsToJson(conversations, user.pubkey, nameOf), 'application/json');
      }),
    chatCount: conversations.length,
    /** Locked chats are left out until they are opened. */
    leavesOut: allConversations.length > conversations.length,
  };
}
