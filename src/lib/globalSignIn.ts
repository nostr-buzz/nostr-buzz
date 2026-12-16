/** Opens sign-in from anywhere: a toast's Join, a locked action. The host lives in AppRouter. */
export const GLOBAL_SIGN_IN_EVENT = 'nostr-buzz:sign-in';

export function openSignIn(): void {
  window.dispatchEvent(new CustomEvent(GLOBAL_SIGN_IN_EVENT));
}
