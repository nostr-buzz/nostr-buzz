import { useEffect } from 'react';

import { ToastAction } from '@/components/ui/toast';
import { fetchAuthDialog, useJoinDialogs } from '@/hooks/useJoinDialogs';
import { GLOBAL_SIGN_IN_EVENT, openSignIn } from '@/lib/globalSignIn';
import { t } from '@/lib/i18n';

import { JoinDialogs } from './JoinDialogs';

/**
 * Sign-in for the whole app, opened by `openSignIn()`: the same dialogs as the Join button,
 * downloaded only when first opened. Mounted once, beside the routes.
 */
export function SignInHost() {
  const { join, dialogs } = useJoinDialogs();

  useEffect(() => {
    const open = () => void join();
    window.addEventListener(GLOBAL_SIGN_IN_EVENT, open);
    return () => window.removeEventListener(GLOBAL_SIGN_IN_EVENT, open);
  }, [join]);

  return <JoinDialogs state={dialogs} />;
}

/** A toast's Join button, for actions that need an account. */
export function JoinToastAction() {
  // Likely to be tapped: have the dialog ready by then.
  useEffect(fetchAuthDialog, []);
  return <ToastAction altText={t('Join')} onClick={openSignIn}>{t('Join')}</ToastAction>;
}
