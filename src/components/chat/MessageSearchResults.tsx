import { Link } from 'react-router-dom';

import { AuthorName, ConversationAvatar, ConversationTitle } from '@/components/chat/UserAvatar';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { formatListTime } from '@/lib/format';
import { findMatch, foldText, type MessageHit, messageRoute, searchableText, snippet } from '@/lib/search';

/** Search results for single messages: tap one to open the chat right at it. */
export function MessageSearchResults({ hits, query }: { hits: MessageHit[]; query: string }) {
  const { user } = useCurrentUser();
  const needle = foldText(query.trim());
  if (hits.length === 0) return null;

  return (
    <section aria-label="Messages">
      <h3 className="px-3 pt-3 pb-1 text-xs font-bold tracking-wide text-muted-foreground uppercase">Messages</h3>
      <ul className="space-y-0.5">
        {hits.map(({ conversation, message }) => {
          const text = searchableText(message) ?? '';
          const match = findMatch(text, needle);
          const piece = match ? snippet(text, match) : { before: text.slice(0, 80), match: '', after: '' };
          const mine = message.pubkey === user?.pubkey;
          return (
            <li key={message.id}>
              <Link
                to={messageRoute(conversation.id, message.id)}
                className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <ConversationAvatar conversation={conversation} className="size-12 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <ConversationTitle conversation={conversation} className="min-w-0 flex-1 truncate font-semibold" />
                    <span className="shrink-0 text-xs text-muted-foreground">{formatListTime(message.created_at)}</span>
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-sm text-muted-foreground" dir="auto">
                    {(conversation.isGroup || mine) && (
                      <span className="font-medium text-foreground/80">
                        {mine ? 'You' : <AuthorName pubkey={message.pubkey} />}:{' '}
                      </span>
                    )}
                    {piece.before}
                    {piece.match && (
                      <mark className="rounded bg-amber-200 px-0.5 text-foreground dark:bg-amber-400/40">{piece.match}</mark>
                    )}
                    {piece.after}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
