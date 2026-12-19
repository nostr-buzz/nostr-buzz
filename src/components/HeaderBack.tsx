import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

/**
 * The back button of a page header: one size, one shape, a finger-sized target on touch screens.
 * `to` makes it a link to a fixed place; `onClick` is for "back to where I came from".
 * (The arrow turns around in right-to-left languages by itself: see index.css.)
 */
export function HeaderBack({ to, onClick, label }: { to?: string; onClick?: () => void; label?: string }) {
  const className = 'shrink-0 rounded-full pointer-coarse:size-11';
  const name = label ?? t('Back');
  const icon = <ArrowLeft aria-hidden="true" className="size-5" />;
  return to !== undefined
    ? <Button asChild variant="ghost" size="icon" className={className}><Link to={to} aria-label={name}>{icon}</Link></Button>
    : <Button type="button" variant="ghost" size="icon" className={className} aria-label={name} onClick={onClick}>{icon}</Button>;
}
