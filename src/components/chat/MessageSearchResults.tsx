import { Link } from 'react-router-dom';

import { PreviewText } from '@/components/chat/MentionSuggestions';
import { AuthorName, ConversationAvatar, ConversationTitle } from '@/components/chat/UserAvatar';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { messagePreview } from '@/lib/dm/conversation';
import { RelativeTime } from '@/components/RelativeTime';
import { findMatch, foldText, type MessageHit, messageRoute, searchableText, snippet } from '@/lib/search';

import { t } from '@/lib/i18n';
/**
 * Single messages (search results, starred messages): tap one to open the chat right at it.
 * With a `query`, the matching part is highlighted.
 */
export function MessageSearchResults({
  hits,
  query = '',
  title = t('Messages'),
  onSelect,
}: {
  hits: MessageHit[];
  query?: string;
  /** Section heading; `null` for none. */
  title?: string | null;
  onSelect?: () => void;
}) {
  const { user } = useCurrentUser();
  const needle = foldText(query.trim());
  if (hits.length === 0) return null;

  return (
    <section aria-label={title ?? t('Messages')}>
      {title && <h3 className="px-3 pt-3 pb-1 text-xs font-bold tracking-wide text-muted-foreground uppercase">{title}</h3>}
      <ul className="space-y-0.5">
        {hits.map(({ conversation, message }) => {
          const text = searchableText(message);
          const match = text !== undefined && needle ? findMatch(text, needle) : undefined;
          const piece = text !== undefined && match ? snippet(text, match) : undefined;
          const mine = message.pubkey === user?.pubkey;
          return (
            <li key={message.id} className="relative flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-accent/70">
              <ConversationAvatar conversation={conversation} className="size-12 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <Link to={messageRoute(conversation.id, message.id)} onClick={onSelect}
                    className="min-w-0 flex-1 after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
                    <ConversationTitle conversation={conversation} className="block truncate font-semibold" />
                  </Link>
                  <RelativeTime seconds={message.created_at} interactive={false} className="shrink-0 text-xs text-muted-foreground" />
                </span>
                <span className="mt-0.5 line-clamp-2 text-sm text-muted-foreground" dir="auto">
                  {(conversation.isGroup || mine) && (
                    <span className="font-medium text-foreground/80">
                      {mine ? t('You') : <AuthorName pubkey={message.pubkey} />}:{' '}
                    </span>
                  )}
                  {piece ? (
                    <>
                      <PreviewText text={piece.before} tags={message.tags} />
                      <mark className="rounded bg-amber-200 px-0.5 text-foreground dark:bg-amber-400/40">{piece.match}</mark>
                      <PreviewText text={piece.after} tags={message.tags} />
                    </>
                  ) : (
                    <PreviewText text={messagePreview(message)} tags={message.tags} />
                  )}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
