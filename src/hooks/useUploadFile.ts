import { t } from '@/lib/i18n';
import { useMutation, type NetworkMode } from "@tanstack/react-query";
import type { NostrSigner } from '@nostrify/nostrify';
import { BlossomUploader } from '@nostrify/nostrify/uploaders';

import { useCurrentUser } from "./useCurrentUser";
import { useAppContext } from "./useAppContext";
import { DEFAULT_CHAT_SETTINGS } from "./useChatSettings";
import { getEffectiveBlossomServers } from "@/lib/appBlossom";
import { prepareUpload } from "@/lib/media/compress";

export function useUploadFile(options?: {
  networkMode?: NetworkMode;
  timeoutMs?: number;
  /** Signs the upload instead of the logged-in account, e.g. for an account still being created. */
  signer?: NostrSigner;
}) {
  const { user } = useCurrentUser();
  const { config } = useAppContext();

  return useMutation({
    ...(options?.networkMode && { networkMode: options.networkMode }),
    mutationFn: async (file: File) => {
      const signer = options?.signer ?? user?.signer;
      if (!signer) {
        throw new Error(t('Must be logged in to upload files'));
      }

      const servers = getEffectiveBlossomServers(
        config.blossomServerMetadata,
        config.useAppBlossomServers,
      );

      if (servers.length === 0) {
        throw new Error(t('No Blossom servers configured'));
      }

      const uploader = new BlossomUploader({
        servers,
        signer,
      });

      // Photos are scaled and videos compressed, both without camera metadata (location), before
      // they leave the device. Callers that show compression progress prepare the file first.
      const ready = await prepareUpload(file, { videos: config.chat?.compressVideos ?? DEFAULT_CHAT_SETTINGS.compressVideos });
      const tags = await uploader.upload(ready, options?.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : undefined);
      return tags;
    },
  });
}
