import type { ComponentProps } from 'react';
import { Link } from 'react-router-dom';

import { importedPerson } from '@/lib/move/imported';
import { useProfilePath } from '@/lib/profilePath';

/** A link to someone's page, by their Nostr address as soon as that is confirmed. People of a chat from another app have none. */
export function ProfileLink({ pubkey, ...props }: { pubkey: string } & Omit<ComponentProps<typeof Link>, 'to'>) {
  const path = useProfilePath(pubkey);
  if (importedPerson(pubkey) !== undefined) return <span className={props.className}>{props.children}</span>;
  return <Link {...props} to={path} />;
}
