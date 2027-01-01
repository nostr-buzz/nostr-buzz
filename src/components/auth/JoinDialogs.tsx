import { Suspense } from 'react';

import { type JoinDialogsState, loadAuthDialog } from '@/hooks/useJoinDialogs';
import { lazy } from '@/lib/lazy';

// Downloaded only when first shown, so the landing page's first download stays small.
const AuthDialog = lazy(loadAuthDialog);
const QuickLoginDialog = lazy(() => import('./QuickLoginDialog').then((module) => ({ default: module.QuickLoginDialog })));

/** The sign-in dialogs behind Join, driven by `useJoinDialogs`. */
export function JoinDialogs({ state }: { state: JoinDialogsState }) {
  return (
    <>
      {state.quickLoginPubkey && (
        <Suspense>
          <QuickLoginDialog
            isOpen
            pubkey={state.quickLoginPubkey}
            onClose={state.closeQuickLogin}
            onOtherLogin={state.otherLogin}
          />
        </Suspense>
      )}

      {state.authUsed && (
        <Suspense>
          <AuthDialog isOpen={state.authOpen} onClose={state.closeAuth} />
        </Suspense>
      )}
    </>
  );
}
