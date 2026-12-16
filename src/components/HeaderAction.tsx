import type { LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type HeaderActionProps = Omit<ComponentProps<typeof Button>, 'children' | 'asChild'> & {
  icon: LucideIcon;
  label: string;
  /** Makes it a link to this page. */
  to?: string;
};

/**
 * A page's main button in its top bar: icon and label, and on phones a round icon alone,
 * so a long label never runs under the buttons beside it. The label stays its name.
 */
export function HeaderAction({ icon: Icon, label, to, className, ...props }: HeaderActionProps) {
  const content = (
    <>
      <Icon aria-hidden="true" className="size-4 max-sm:size-5" />
      <span className="max-sm:sr-only">{label}</span>
    </>
  );
  const classes = cn('shrink-0 rounded-full pointer-coarse:h-11 max-sm:size-11 max-sm:has-[>svg]:px-0', className);
  return to ? (
    <Button asChild className={classes} {...props}><Link to={to}>{content}</Link></Button>
  ) : (
    <Button type="button" className={classes} {...props}>{content}</Button>
  );
}
