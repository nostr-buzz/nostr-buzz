import { useSeoMeta } from '@unhead/react';
import { Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { FeedEmpty } from '@/components/social/FeedList';
import { PackGrid, PackGridSkeleton } from '@/components/social/FollowPacks';
import { ListEditorDialog } from '@/components/social/Lists';
import { SocialHeader } from '@/components/social/SocialLayout';
import { HeaderAction } from '@/components/HeaderAction';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollowPacks } from '@/hooks/useFollowPacks';
import { usePeopleLists } from '@/hooks/useLists';
import { t } from '@/lib/i18n';
import { FOLLOW_PACK, listRoute, type PeopleList } from '@/lib/social/lists';

function PackSection({ title, packs }: { title: string; packs: PeopleList[] }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="pt-5">
      <h2 id={id} className="px-4 pb-3 font-display text-lg font-bold sm:px-6">{title}</h2>
      <PackGrid packs={packs} />
    </section>
  );
}

/** Follow packs (NIP-51 starter packs): groups of people to follow in one tap, and your own. */
export default function FollowPacksPage() {
  useSeoMeta({ title: t('Follow packs · nostr.buzz'), description: t('Follow a group of people in one tap') });
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const own = usePeopleLists(user?.pubkey, FOLLOW_PACK);
  const { network, more, isLoading, isError, refetch } = useFollowPacks();
  const [creating, setCreating] = useState(false);
  const found = network.length + more.length > 0;

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Follow packs')}</h1>
          {user && <HeaderAction icon={Plus} label={t('New pack')} onClick={() => setCreating(true)} />}
        </div>
      </SocialHeader>
      <p className="px-4 pt-3 text-muted-foreground sm:px-6">{t('Follow a group of people in one tap')}</p>
      <div className="pb-8">
        {own.lists.length > 0 && <PackSection title={t('Your packs')} packs={own.lists} />}
        {network.length > 0 && <PackSection title={t('From people you follow')} packs={network} />}
        {more.length > 0 && <PackSection title={network.length ? t('More packs') : t('Packs to explore')} packs={more} />}
        {!found && (isLoading ? <div className="pt-5"><PackGridSkeleton /></div> : (
          <FeedEmpty>
            <p>{isError ? t('Couldn’t reach the relays.') : t('No packs found yet.')}</p>
            <Button variant="outline" className="mt-4 rounded-full" onClick={() => void refetch()}>{t('Try again')}</Button>
          </FeedEmpty>
        ))}
      </div>
      {creating && user && (
        <ListEditorDialog kind={FOLLOW_PACK} onClose={() => setCreating(false)}
          onSaved={(pack) => navigate(listRoute(user.pubkey, pack.d, FOLLOW_PACK))} />
      )}
    </>
  );
}
