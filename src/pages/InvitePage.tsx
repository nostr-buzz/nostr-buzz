import { useSeoMeta } from '@unhead/react';
import { Link2Off, MessageCircle, UserPlus } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useEffect, useMemo } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';

import { PageHeader } from '@/components/PageHeader';
import { LoginArea } from '@/components/auth/LoginArea';
import { Logo } from '@/components/brand/Brand';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useFollows } from '@/hooks/useFollows';
import { useSetFollowing } from '@/hooks/useFollowActions';
import { chatPath } from '@/lib/chatPath';
import { isInviteAnswer } from '@/lib/dm/inviteAnswer';
import { t } from '@/lib/i18n';
import { inviteCodeOf, rememberInvite } from '@/lib/invites';

function invitedPubkey(npub: string | undefined): string | undefined {
  try {
    const decoded = nip19.decode(npub ?? '');
    return decoded.type === 'npub' ? decoded.data : undefined;
  } catch {
    return undefined;
  }
}

/** /invite/<npub>: a friend's invite. Joining from here connects the two of them. */
export default function InvitePage() {
  const { npub } = useParams<{ npub: string }>();
  const { user } = useCurrentUser();
  const inviter = useMemo(() => invitedPubkey(npub), [npub]);
  const code = inviteCodeOf(useLocation().hash);
  useSeoMeta({ title: t('Join nostr.buzz'), description: t('Chat, post and pay. No phone or email.') });

  const visitor = !user;
  useEffect(() => {
    if (inviter && visitor) rememberInvite({ pubkey: inviter, code });
  }, [inviter, code, visitor]);

  return (
    <div className="chat-wallpaper flex min-h-dvh flex-col">
      <PageHeader className="mx-auto flex w-full max-w-3xl items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <Link to="/" className="rounded-lg"><Logo markClassName="size-7" /></Link>
      </PageHeader>
      <main className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-3xl border bg-background p-8 text-center">
          {!inviter ? (
            <>
              <Link2Off aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
              <h1 className="mt-3 text-xl font-bold">{t('Invalid invite link')}</h1>
              <Button asChild className="mt-6 rounded-full"><Link to="/">{t('Go to nostr.buzz')}</Link></Button>
            </>
          ) : (
            <>
              <UserAvatar pubkey={inviter} className="mx-auto size-24" />
              <h1 className="mt-4 text-xl font-bold"><AuthorName pubkey={inviter} /></h1>
              <p className="mt-1 text-muted-foreground">{t('invited you to nostr.buzz')}</p>
              <div className="mt-6 flex flex-col items-center gap-3">
                {!user ? <LoginArea /> : user.pubkey === inviter ? (
                  <p className="text-sm text-muted-foreground">{t('This is your own link. Send it to a friend.')}</p>
                ) : (
                  <Connect inviter={inviter} code={code} />
                )}
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

/** For someone with an account: one tap follows whoever sent the link, tells them, and opens the chat. */
function Connect({ inviter, code }: { inviter: string; code: string | undefined }) {
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  const { followAll, pending } = useSetFollowing();
  const { answerInvite, getConversation } = useDM();
  const navigate = useNavigate();
  const chat = chatPath(inviter);
  if (follows.data?.includes(inviter)) {
    return <Button asChild className="rounded-full"><Link to={chat}><MessageCircle /> {t('Open chat')}</Link></Button>;
  }
  const connect = () => followAll([inviter], () => {
    // Told once, however often the link is opened.
    if (!getConversation(inviter).messages.some((message) => message.pubkey === user?.pubkey && isInviteAnswer(message))) void answerInvite(inviter, code);
    navigate(chat);
  });
  return <Button className="rounded-full" disabled={pending || follows.isPending} onClick={connect}><UserPlus /> {t('Connect')}</Button>;
}
