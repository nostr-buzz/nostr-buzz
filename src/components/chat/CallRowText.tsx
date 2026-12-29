import { Phone, PhoneMissed, Video } from 'lucide-react';
import type { ReactNode } from 'react';

import { useCallResults } from '@/hooks/useCallResults';
import { describeCall } from '@/lib/calls/describeCall';
import { cn } from '@/lib/utils';

/** Two people who call each other at once make two calls, and one goes on: the other has no row. */
export function UnlessMerged({ callId, children }: { callId: string; children: ReactNode }) {
  return useCallResults()[callId]?.end === 'merged' ? null : children;
}

/** A call's icon and words in a chat: which way it went, and how it ended. */
export function CallRowText({ outgoing, video, callId }: { outgoing: boolean; video: boolean; callId: string }) {
  const { title, detail, missed } = describeCall({ outgoing, video }, useCallResults()[callId]);
  const Icon = missed ? PhoneMissed : video ? Video : Phone;
  return (
    <>
      <Icon aria-hidden="true" className={cn('size-4 shrink-0', missed ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400')} />
      <span className="min-w-0">
        <span className="block truncate">{title}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground tabular-nums">{detail}</span>}
      </span>
    </>
  );
}
