import type { ComponentProps } from 'react';
import { Link } from 'react-router-dom';

import { useProfilePath } from '@/lib/profilePath';

/** A link to someone's page, by their Nostr address as soon as that is confirmed. */
export function ProfileLink({ pubkey, ...props }: { pubkey: string } & Omit<ComponentProps<typeof Link>, 'to'>) {
  return <Link {...props} to={useProfilePath(pubkey)} />;
}
