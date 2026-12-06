import { Image } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useCallback, useContext } from 'react';
import { Link } from 'react-router-dom';

import { ConversationAvatar, ProfileAvatar } from '@/components/chat/UserAvatar';
import { StoriesContext } from '@/contexts/StoriesContext';
import { useAuthor } from '@/hooks/useAuthor';
import type { ContactProfile } from '@/hooks/useContactProfiles';
import type { Conversation } from '@/lib/dm/types';
import { displayName } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import './stories.css';

interface StoryAvatarProps extends ContactProfile {
  className?: string;
  inChat?: boolean;
  railAuthors?: string[];
  /** On a profile the avatar normally opens the full-size photo. */
  profilePhoto?: { open?: () => void };
}

export function StoryAvatar({ pubkey, metadata, emojiTags, className, profilePhoto, inChat, railAuthors }: StoryAvatarProps) {
  const stories = useContext(StoriesContext);
  // Private conversations never contribute a pubkey to the public story discovery query.
  const observe = inChat || railAuthors ? undefined : stories?.observeAvatar;
  // Observe the wrapper so replacing the link with a story button keeps its registration.
  const watch = useCallback((element: HTMLSpanElement | null) => {
    if (element) return observe?.(element, pubkey);
  }, [observe, pubkey]);
  const slides = stories?.byAuthor.get(pubkey);
  const surface = inChat ? 'chat' : profilePhoto ? 'profile' : railAuthors ? 'rail' : 'social';
  const name = displayName(pubkey, metadata);
  const avatar = <ProfileAvatar pubkey={pubkey} metadata={metadata} emojiTags={emojiTags} className={className} />;
  const label = pubkey === stories?.account ? t('View your story') : tf("View {name}'s story", { name });

  let control;
  if (stories && slides?.length) {
    const unseen = slides.some(slide => !stories.seen.has(slide.id));
    control = <button type="button" className="social-story-ring" data-story-state={unseen ? 'unseen' : 'seen'}
      aria-label={label} title={label} aria-description={unseen ? t('Unseen story') : t('Seen story')}
      onClick={() => stories.openStory(pubkey, railAuthors)}>
      {avatar}
    </button>;
  } else if (inChat) {
    control = avatar;
  } else if (profilePhoto) {
    control = <button type="button" className="social-story-photo" aria-label={t('Open profile photo')}
      disabled={!profilePhoto.open} onClick={profilePhoto.open}>
      {avatar}
    </button>;
  } else {
    control = <Link to={'/' + nip19.npubEncode(pubkey)} className="social-story-photo" aria-label={tf("{name}'s profile", { name })}>
      {avatar}
    </Link>;
  }
  return <span ref={watch} className="social-story-avatar" data-story-author={pubkey} data-story-surface={surface}>
    {control}
    {!!slides?.length && profilePhoto?.open && <button type="button" className="social-story-photo-shortcut"
      aria-label={t('Open profile photo')} title={t('Open profile photo')} onClick={profilePhoto.open}>
      <Image aria-hidden="true" className="size-4" />
    </button>}
  </span>;
}

/** The row's stretched link or header's info button remains the target under a plain avatar. */
export function ConversationStoryAvatar({ conversation, className }: { conversation: Conversation; className: string }) {
  const peer = conversation.participants[0];
  if (!peer || conversation.group || conversation.isGroup || conversation.isSelf) {
    return <ConversationAvatar conversation={conversation} className={className} />;
  }
  return <PeerAvatar pubkey={peer} className={className} />;
}

function PeerAvatar({ pubkey, className }: { pubkey: string; className: string }) {
  const author = useAuthor(pubkey);
  return <StoryAvatar inChat pubkey={pubkey} metadata={author.data?.metadata} emojiTags={author.data?.event?.tags} className={className} />;
}
