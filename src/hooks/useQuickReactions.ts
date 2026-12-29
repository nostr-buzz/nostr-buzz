import { useMemo } from 'react';

import { useChangeOwnList, useOwnList } from '@/hooks/useLists';
import { QUICK_REACTIONS, type QuickReaction, quickReactionTags, readQuickReactions, USUAL_REACTIONS } from '@/lib/social/quickReactions';

/** The account's own row of reactions, or the usual one, the same on every device. */
export function useQuickReactions() {
  const list = useOwnList(QUICK_REACTIONS);
  const change = useChangeOwnList(QUICK_REACTIONS);
  const chosen = useMemo(() => readQuickReactions(list.data?.tags ?? []), [list.data]);
  return {
    reactions: chosen.length ? chosen : USUAL_REACTIONS,
    chosen: chosen.length > 0,
    save: (next: readonly QuickReaction[]) => change.mutateAsync((tags) => quickReactionTags(tags, next)),
    saving: change.isPending,
  };
}
