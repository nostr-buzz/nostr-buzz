import { Suspense, useEffect, useState } from 'react';

import { useAi } from '@/hooks/useAi';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type AssistantRequest, onAssistantOpen } from '@/lib/ai/assistant';
import { lazy } from '@/lib/lazy';

const AssistantPanel = lazy(() => import('@/components/assistant/AssistantPanel').then((module) => ({ default: module.AssistantPanel })));

/** The one assistant of the app. Its talk is kept while the app is open, and for one account only. */
export function AssistantHost() {
  const { offered } = useAi();
  const me = useCurrentUser().user?.pubkey;
  const [request, setRequest] = useState<AssistantRequest>();
  const [open, setOpen] = useState(false);

  useEffect(() => onAssistantOpen((next) => { setRequest({ ...next }); setOpen(true); }), []);

  if (!offered || !request) return null;
  return <Suspense fallback={null}><AssistantPanel key={me ?? ''} request={request} open={open} onOpenChange={setOpen} /></Suspense>;
}
