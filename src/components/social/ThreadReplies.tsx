import { ChevronDown, CornerDownRight } from 'lucide-react';
import { Link } from 'react-router-dom';

import { PostCard } from '@/components/social/PostCard';
import type { usePostStats } from '@/hooks/useSocial';
import { locale, t, tf } from '@/lib/i18n';
import { postRoute } from '@/lib/social/notes';
import type { ThreadNode } from '@/lib/social/thread';

type Stats = ReturnType<typeof usePostStats>;

const row = 'flex w-full items-center gap-2 border-b px-4 py-3 text-start text-sm font-medium text-amber-700 transition-colors hover:bg-accent/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none dark:text-amber-400 pointer-coarse:min-h-12';

function MoreReplies({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <button type="button" className={row} onClick={onClick}>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
      {count === 1 ? t('Show 1 more reply') : tf('Show {n} more replies', { n: new Intl.NumberFormat(locale()).format(count) })}
    </button>
  );
}

/** A reply, with the replies to it nested under a line from its avatar. */
function ReplyBranch({ node, depth, stats, onMore }: { node: ThreadNode; depth: number; stats: Stats; onMore: (id: string) => void }) {
  const nested = node.children.length > 0 || node.hidden > 0 || node.continues;
  return (
    <div className="relative">
      <PostCard event={node.event} stats={stats} threadLine={nested} inThread />
      {nested && (
        <>
          {/* Centered under the 40px avatar, from just below it to the end of the branch. */}
          <span aria-hidden="true" className="pointer-events-none absolute start-[calc(--spacing(9)-1px)] top-14 bottom-0 w-0.5 rounded-full bg-border" />
          <div role="group" aria-label={t('Replies')} className="ms-9">
            <ThreadReplies nodes={node.children} hidden={node.hidden} parentId={node.event.id} depth={depth + 1} stats={stats} onMore={onMore} />
            {node.continues && (
              <Link to={postRoute(node.event)} className={row}>
                <CornerDownRight aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />
                {t('Continue this thread')}
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Replies under a post, a few levels deep, with "Show more" where some are folded away. */
export function ThreadReplies({ nodes, hidden, parentId, depth = 1, stats, onMore }: {
  nodes: readonly ThreadNode[];
  hidden: number;
  parentId: string;
  depth?: number;
  stats: Stats;
  /** Show more of the replies to this post. */
  onMore: (id: string) => void;
}) {
  return (
    <>
      {nodes.map(node => <ReplyBranch key={node.event.id} node={node} depth={depth} stats={stats} onMore={onMore} />)}
      {hidden > 0 && <MoreReplies count={hidden} onClick={() => onMore(parentId)} />}
    </>
  );
}
