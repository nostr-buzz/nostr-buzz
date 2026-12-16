import { ScrollArea } from '@/components/ui/scroll-area';
import { Eye, EyeOff, Plus } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useContext, useId, useMemo } from 'react';
import { Link } from 'react-router-dom';

import { ProfileEmojiText } from '@/components/chat/UserAvatar';
import { StoryAvatar } from '@/components/social/StoryAvatar';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { StoriesContext } from '@/contexts/StoriesContext';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { displayName } from '@/lib/format';
import { t, tf } from '@/lib/i18n';

export function StoryReceiptSetting() {
  const stories = useContext(StoriesContext);
  const id = useId();
  if (!stories?.account) return null;
  return <div className="flex items-center justify-between gap-4 px-4 py-3.5">
    <div className="min-w-0">
      <label htmlFor={id} className="cursor-pointer font-medium">{t('Share story views')}</label>
      <p id={id + '-description'} className="mt-0.5 text-sm text-muted-foreground">
        {stories.canSendReceipts
          ? t('Off by default. Send a private view receipt only to the story author.')
          : t('Your signer must support private messages to send story view receipts.')}
      </p>
    </div>
    <Switch id={id} data-testid="story-receipts" checked={stories.canSendReceipts && stories.receiptsEnabled}
      disabled={!stories.canSendReceipts} onCheckedChange={stories.setReceiptsEnabled} aria-describedby={id + '-description'} />
  </div>;
}

export function StoryRail() {
  const stories = useContext(StoriesContext);
  const account = stories?.account;
  const groups = stories?.byAuthor;
  const follows = stories?.follows;
  const seen = stories?.seen;
  const authors = useMemo(() => {
    if (!account || !groups || !follows || !seen) return [];
    return [...groups].filter(([key]) => key === account || follows.has(key)).map(([pubkey, slides]) => ({
      pubkey,
      unseen: slides.some(slide => !seen.has(slide.id)),
      latest: slides.reduce((latest, slide) => Math.max(latest, slide.createdAt), 0),
    })).sort((a, b) => Number(b.pubkey === account) - Number(a.pubkey === account)
      || Number(b.unseen) - Number(a.unseen) || b.latest - a.latest || a.pubkey.localeCompare(b.pubkey));
  }, [account, groups, follows, seen]);
  // The metadata request stays the same when reading a story reorders the rail.
  const railAuthors = useMemo(() => authors.map(author => author.pubkey), [authors]);
  const keys = useMemo(() => [...railAuthors].sort(), [railAuthors]);
  const profiles = useContactProfiles(keys);
  const people = useMemo(() => new Map(profiles.data?.map(person => [person.pubkey, person])), [profiles.data]);
  if (!stories || !account) return null;

  const sharing = stories.canSendReceipts && stories.receiptsEnabled;
  const PrivacyIcon = sharing ? Eye : EyeOff;
  return <section aria-label={t('Stories')} data-testid="story-rail"
    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 border-b px-4 pt-2 pb-2 sm:px-6 md:pt-[calc(var(--safe-top)+0.5rem)]">
    <ScrollArea asChild axis="x">
      <ul className="social-stories-strip">
        <li>
          <button type="button" className="social-story-tile social-story-add" onClick={stories.compose}>
            <span className="social-story-add-icon"><Plus aria-hidden="true" className="size-6" /></span>
            <span>{t('Add story')}</span>
          </button>
        </li>
        {authors.map(({ pubkey }) => {
          const person = people.get(pubkey);
          const name = displayName(pubkey, person?.metadata);
          return <li key={pubkey} className="social-story-tile">
            <StoryAvatar pubkey={pubkey} metadata={person?.metadata} emojiTags={person?.emojiTags} railAuthors={railAuthors} className="size-12" />
            <Link to={'/' + nip19.npubEncode(pubkey)} aria-label={tf("{name}'s profile", { name })}
              className="block w-full truncate rounded text-center hover:underline focus-visible:outline-2 focus-visible:outline-ring" dir="auto">
              {pubkey === account ? t('Your profile') : <ProfileEmojiText text={name} tags={person?.emojiTags} />}
            </Link>
          </li>;
        })}
        {stories.isLoading && !authors.length && <li aria-label={t('Loading stories')} aria-busy="true" className="social-story-tile">
          <Skeleton className="size-12 rounded-full" /><Skeleton className="h-3 w-12" />
        </li>}
      </ul>
    </ScrollArea>
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full text-muted-foreground">
          <PrivacyIcon aria-hidden="true" />{sharing ? t('View receipts on') : t('View receipts off')}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={t('Story privacy')} className="w-80 max-w-[calc(100vw-2rem)] p-0">
        <StoryReceiptSetting />
      </PopoverContent>
    </Popover>
    {stories.error && <div role="status" className="col-span-full flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      {t('Could not load stories.')}<Button type="button" size="sm" variant="ghost" onClick={stories.retry}>{t('Try again')}</Button>
    </div>}
  </section>;
}
