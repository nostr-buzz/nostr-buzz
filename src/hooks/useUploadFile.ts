import { t } from '@/lib/i18n';
import { useMutation, type NetworkMode } from "@tanstack/react-query";
import { BlossomUploader } from '@nostrify/nostrify/uploaders';

import { useCurrentUser } from "./useCurrentUser";
import { useAppContext } from "./useAppContext";
import { getEffectiveBlossomServers } from "@/lib/appBlossom";

export function useUploadFile(options?: { networkMode?: NetworkMode; timeoutMs?: number }) {
  const { user } = useCurrentUser();
  const { config } = useAppContext();

  return useMutation({
    ...(options?.networkMode && { networkMode: options.networkMode }),
    mutationFn: async (file: File) => {
      if (!user) {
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
        signer: user.signer,
      });

      const tags = await uploader.upload(file, options?.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : undefined);
      return tags;
    },
  });
}
