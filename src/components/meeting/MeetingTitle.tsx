import { useSeoMeta } from '@unhead/react';

/** The tab title, only while the meeting's own page is open (not its small window). */
export function MeetingTitle({ title }: { title: string }) {
  useSeoMeta({ title: title + ' · nostr.buzz' });
  return null;
}
