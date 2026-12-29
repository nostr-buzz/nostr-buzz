import type { ReactNode } from 'react';

/** The small line above a card in a feed that says what it is. */
export function FeedLine({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 px-4 pt-3 text-[13px] leading-4 font-semibold text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
      <span aria-hidden="true">{icon}</span>{children}
    </p>
  );
}
