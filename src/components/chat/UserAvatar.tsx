import type { NostrMetadata } from '@nostrify/nostrify';
import { Bookmark, Megaphone, UserIcon, Users } from 'lucide-react';
import { Fragment } from 'react';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { useAuthor } from '@/hooks/useAuthor';
import { useNickname } from '@/hooks/useContactNote';
import { useBlobUrl } from '@/hooks/useBlobUrl';
import type { Conversation } from '@/lib/dm/types';
import { shapeStyle } from '@/lib/avatarShape';
import { displayName } from '@/lib/format';
import { tokenizeEmojiMessage } from '@/lib/messageParts';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
/** Fallback avatar colors, all ≥ 4.5:1 against white text. */
const FALLBACK_COLORS = ['#b45309', '#7c3aed', '#0f766e', '#be123c', '#1d4ed8', '#4d7c0f', '#c2410c', '#6d28d9'];

function colorFor(pubkey: string): string {
  let hash = 0;
  for (const char of pubkey.slice(0, 12)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}

/** Profile text inside a name or link must keep embedded URLs and code literal. */
export function ProfileEmojiText({ text, tags }: { text: string; tags?: readonly string[][] }) {
  if (!tags?.length || !text.includes(':')) return <CustomEmojiText text={text} />;
  return tokenizeEmojiMessage(text).map((part, index) => part.type === 'text'
    ? <CustomEmojiText key={index} text={part.value} tags={tags} /> : part.value);
}

export function UserAvatar({ pubkey, className }: { pubkey: string; className?: string }) {
  const author = useAuthor(pubkey);
  return <ProfileAvatar pubkey={pubkey} metadata={author.data?.metadata} emojiTags={author.data?.event?.tags} className={className} />;
}

export function ProfileAvatar({ pubkey, metadata, emojiTags, className }: {
  pubkey: string; metadata?: NostrMetadata; emojiTags?: readonly string[][]; className?: string;
}) {
  // Shown from memory (blob:), so the picture's address isn't on the page.
  const picture = useBlobUrl(sanitizeUrl(metadata?.picture), 'avatar');
  const src = picture.src;
  const nickname = useNickname(pubkey);
  const name = nickname || metadata?.display_name?.trim() || metadata?.name?.trim();
  // Only show an initial for real names; "npub1…" would make everyone an "N".
  const firstEmoji = name?.match(/^:[\w-]+:/)?.[0];
  const initial = firstEmoji && emojiTags?.some(([tag, code]) => tag === 'emoji' && `:${code}:` === firstEmoji)
    ? <CustomEmojiText text={firstEmoji} tags={emojiTags} /> : name && [...name][0]?.toUpperCase();

  const shape = shapeStyle((metadata as { shape?: unknown } | undefined)?.shape);

  return (
    <Avatar className={cn('size-10', className)} style={shape}>
      {src && <AvatarImage src={src} alt="" className="object-cover" />}
      <AvatarFallback
        delayMs={picture.loading || src ? 120 : 0}
        className="font-semibold text-white"
        style={{ backgroundColor: colorFor(pubkey), ...(shape && { borderRadius: 0 }) }}
        aria-hidden="true"
      >
        {initial ?? <UserIcon className="size-1/2 opacity-90" />}
      </AvatarFallback>
    </Avatar>
  );
}

/** A named group's picture, from memory (blob:); the group icon until it loads or when there is none. */
function GroupAvatar({ picture, channel, className }: { picture?: string; channel?: boolean; className?: string }) {
  const media = useBlobUrl(picture, 'avatar');
  if (media.src) return <img src={media.src} alt="" className={cn('size-10 shrink-0 rounded-full object-cover', className)} />;
  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-full bg-amber-300 text-stone-900',
        className,
      )}
    >
      {channel ? <Megaphone className="size-[45%]" /> : <Users className="size-[45%]" />}
    </div>
  );
}

export function ConversationAvatar({ conversation, className }: { conversation: Conversation; className?: string }) {
  if (conversation.isSelf) {
    return (
      <div
        aria-hidden="true"
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground',
          className,
        )}
      >
        <Bookmark className="size-[45%]" />
      </div>
    );
  }

  if (conversation.group) return <GroupAvatar picture={sanitizeUrl(conversation.group.picture)} channel={conversation.group.channel !== undefined} className={className} />;

  if (conversation.isGroup && conversation.participants.length > 1) {
    const [first, second] = conversation.participants;
    return (
      <div aria-hidden="true" className={cn('relative size-10 shrink-0', className)}>
        <UserAvatar pubkey={first} className="absolute top-0 start-0 size-[70%] ring-2 ring-background" />
        <UserAvatar pubkey={second} className="absolute end-0 bottom-0 size-[70%] ring-2 ring-background" />
      </div>
    );
  }

  return <UserAvatar pubkey={conversation.participants[0]} className={cn('shrink-0', className)} />;
}

export function AuthorName({ pubkey, className }: { pubkey: string; className?: string }) {
  const author = useAuthor(pubkey);
  const nickname = useNickname(pubkey);
  if (nickname) return <span className={className} dir="auto"><CustomEmojiText text={nickname} /></span>;
  if (!author.data && author.isLoading && author.failureCount === 0) {
    return (
      <span className={className}>
        <span className="sr-only">{displayName(pubkey)}</span>
        <span aria-hidden="true" className="inline-block h-3 w-20 max-w-full rounded bg-muted align-middle motion-safe:animate-pulse" />
      </span>
    );
  }
  return (
    <span className={className} dir="auto">
      <ProfileEmojiText text={displayName(pubkey, author.data?.metadata)} tags={author.data?.event?.tags} />
    </span>
  );
}

export function ConversationTitle({ conversation, className }: { conversation: Conversation; className?: string }) {
  if (conversation.isSelf) return <span className={className}>{t('Saved messages')}</span>;
  if (conversation.subject) {
    return (
      <span className={className} dir="auto">
        {conversation.subject}
      </span>
    );
  }
  if (!conversation.isGroup) return <AuthorName pubkey={conversation.participants[0]} className={className} />;

  const shown = conversation.participants.slice(0, 3);
  const extra = conversation.participants.length - shown.length;
  return (
    <span className={className}>
      {shown.map((pubkey, index) => (
        <Fragment key={pubkey}>
          {index > 0 && ', '}
          <AuthorName pubkey={pubkey} />
        </Fragment>
      ))}
      {extra > 0 && ` +${extra}`}
    </span>
  );
}
