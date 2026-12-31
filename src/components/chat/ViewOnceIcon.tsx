import { cn } from '@/lib/utils';

/** A "1" in a ring: dashed while it can still be opened, thin and closed once it was. */
export function ViewOnceIcon({ opened = false, className }: { opened?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={cn('size-5', className)}>
      <circle cx="12" cy="12" r="9.5" strokeWidth={opened ? 1.5 : 2} strokeDasharray={opened ? undefined : '4.2 3.26'} />
      {!opened && <path d="M10.2 9.2 12.4 7.8v8.4" strokeWidth="2" />}
    </svg>
  );
}
