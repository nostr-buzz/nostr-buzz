import { useNostr } from "@nostrify/react";
import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import { withClientTag } from "@/lib/clientTag";
import { withWork } from "@/lib/proofOfWork";

import { useCurrentUser } from "./useCurrentUser";

import type { NostrEvent } from "@nostrify/nostrify";

type EventTemplate = Pick<NostrEvent, 'kind' | 'content'> &
  Partial<Pick<NostrEvent, 'tags' | 'created_at'>>;

export function useNostrPublish(): UseMutationResult<
  NostrEvent,
  Error,
  EventTemplate
> {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();

  return useMutation({
    mutationFn: async (t: EventTemplate) => {
      if (user) {
        // Add the client tag if it doesn't exist
        const template = {
          kind: t.kind,
          content: t.content ?? "",
          tags: withClientTag(t.tags ?? []),
          created_at: t.created_at ?? Math.floor(Date.now() / 1000),
        };
        // Work asked for (NIP-13) comes last: it covers everything else in the event.
        template.tags = await withWork({ ...template, pubkey: user.pubkey });

        const event = await user.signer.signEvent(template);

        await nostr.event(event, { signal: AbortSignal.timeout(5000) });
        return event;
      } else {
        throw new Error("User is not logged in");
      }
    },
    onError: (error) => {
      console.error("Failed to publish event:", error);
    },
    onSuccess: (data) => {
      console.log("Event published successfully:", data);
    },
  });
}