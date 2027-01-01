import { Award, BadgeCheck, Bookmark, Bot, Braces, Cake, Copy, Flag, Link2, MessageCircle, NotebookPen, Pencil, Phone, QrCode, Share2, ShieldCheck, Video, Zap } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ComponentType, type Ref, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { ProfileLink } from '@/components/ProfileLink';
import { LoginArea } from '@/components/auth/LoginArea';
import { GiveBadgeDialog } from '@/components/badges/AwardBadgeDialog';
import { ProfileBadges } from '@/components/badges/ProfileBadges';
import { BuzzButton } from '@/components/chat/BuzzButton';
import { EditProfileDialog } from '@/components/chat/EditProfileDialog';
import { MessageText } from '@/components/chat/MessageText';
import { AuthorName, ProfileEmojiText, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { FollowButton } from '@/components/social/FollowButton';
import { GoalView } from '@/components/social/Goal';
import { ProfileLookButton } from '@/components/social/ProfileLookButton';
import { ProfileLinks, ProfileStatus } from '@/components/social/ProfileLinks';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { RawEventDialog } from '@/components/social/RawEventDialog';
import { StoryAvatar } from '@/components/social/StoryAvatar';
import { BirthdayParty } from '@/components/social/BirthdayParty';
import { ClosePeopleSection } from '@/components/social/ClosePeople';
import { StreakChip } from '@/components/social/StreakChip';
import { TrustBadge } from '@/components/social/TrustBadge';
import { ProfileStoryHighlights } from '@/components/social/StoryHighlights';
import { ProfileSubscription } from '@/components/social/Subscriptions';
import { ZapDialog } from '@/components/social/ZapDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { ScrollArea } from '@/components/ui/scroll-area';
import { formatBirthday, profileExtras } from '@/lib/profileExtras';
import { ContactNoteDialog } from '@/components/social/ContactNoteDialog';
import { useContactNote } from '@/hooks/useContactNote';
import { useAuthor } from '@/hooks/useAuthor';
import { useBlockActions, useIsBlocked } from '@/hooks/useBlockList';
import { useCalls } from '@/hooks/useCalls';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useProfilePath } from '@/lib/profilePath';
import { compactCount } from '@/lib/social/notes';
import { useFollowerCount } from '@/hooks/useFollowerCount';
import { useFollows } from '@/hooks/useFollows';
import { useOpenGoal } from '@/hooks/useGoals';
import { useMediaViewer } from '@/hooks/useMediaViewer';
import { useNip05Verified } from '@/hooks/useNip05';
import { useReportedByFollows } from '@/hooks/useReports';
import { useToast } from '@/hooks/useToast';
import { chatPath } from '@/lib/chatPath';
import { conversationIdFromParticipants } from '@/lib/dm/conversation';
import { LOVE_LIST, TOP_PEOPLE } from '@/lib/social/closePeople';
import { displayName, publicName, prettyLink, prettyNip05, shortNpub } from '@/lib/format';
import { sanitizeUrl } from '@/lib/sanitize';
import { REASON_LABEL } from '@/lib/social/reports';
import { cn } from '@/lib/utils';
import { canZap } from '@/lib/zap';

import { madeWithOurClient } from '@/lib/clientTag';
import { t, tf } from '@/lib/i18n';
import { BeeMark } from '@/components/brand/Brand';
function Tile({
  icon: Icon,
  label,
  onClick,
  iconClassName,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
  iconClassName?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl border bg-card px-2 py-2.5 text-xs font-semibold transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Icon className={cn('size-6', iconClassName)} />
      <span className="truncate">{label}</span>
    </button>
  );
}

/** "Reported by 2 you follow": a warning from people the account trusts, with who and why. */
function ReportedChip({ pubkey }: { pubkey: string }) {
  const reports = useReportedByFollows(pubkey);
  if (!reports.length) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex items-center gap-1 rounded-md bg-red-500/10 px-1.5 py-0.5 text-xs font-medium text-red-700 hover:bg-red-500/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:text-red-400">
          <Flag aria-hidden="true" className="size-3.5" />
          {reports.length === 1 ? t('Reported by 1 you follow') : tf('Reported by {n} you follow', { n: reports.length.toLocaleString() })}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <ScrollArea className="max-h-64">
        <ul className="divide-y">
          {reports.map(report => (
            <li key={report.id}>
              <ProfileLink pubkey={report.reporter} className="flex items-center gap-3 px-3 py-2.5 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none">
                <UserAvatar pubkey={report.reporter} className="size-8" />
                <span className="min-w-0 flex-1">
                  <AuthorName pubkey={report.reporter} className="block truncate text-sm font-semibold" />
                  <span className="block truncate text-xs text-muted-foreground">{t(REASON_LABEL[report.reason])}</span>
                </span>
              </ProfileLink>
            </li>
          ))}
        </ul>
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Banner, avatar, name with the Follow button opposite it, bio, links, and quick actions.
 * Used on the full profile page and in the profile panel of a chat.
 */
export function ProfileHeader({ pubkey, variant, usesClient = false, nameRef }: {
  pubkey: string;
  variant: 'page' | 'sheet';
  /** Known from elsewhere (a chat message) that this person uses nostr.buzz. */
  usesClient?: boolean;
  /** The name on the page, for a bar that takes over once it is scrolled away. */
  nameRef?: Ref<HTMLHeadingElement>;
}) {
  const { user } = useCurrentUser();
  const author = useAuthor(pubkey);
  const theirFollows = useFollows(pubkey);
  const followerCount = useFollowerCount(pubkey);
  const navigate = useNavigate();
  const { toast } = useToast();
  const isMe = user?.pubkey === pubkey;
  const blocked = useIsBlocked(user && !isMe ? pubkey : undefined);
  const { unblock } = useBlockActions();
  const calls = useCalls();
  const [dialog, setDialog] = useState<'share' | 'edit' | 'zap' | 'badge' | 'source' | 'note' | null>(null);

  const metadata = author.data?.metadata;
  const extras = profileExtras(author.data?.event);
  const own = useContactNote(pubkey);
  const name = own?.name ?? displayName(pubkey, metadata);
  const realName = publicName(pubkey, metadata);
  const npub = nip19.npubEncode(pubkey);
  const banner = sanitizeUrl(metadata?.banner);
  const picture = sanitizeUrl(metadata?.picture);
  const viewer = useMediaViewer();
  const openPhoto = picture ? () => viewer.open([{ kind: 'image', src: picture }]) : undefined;
  const website = sanitizeUrl(metadata?.website);
  const chatId = user ? conversationIdFromParticipants([pubkey], user.pubkey) : undefined;
  const followsYou = !!user && !isMe && !!theirFollows.data?.includes(user.pubkey);
  const zappable = !!user && !isMe && !blocked && canZap(metadata);
  const page = variant === 'page';
  const home = useProfilePath(pubkey);
  const verified = useNip05Verified(metadata?.nip05, pubkey);
  // Many people use the same address for NIP-05 and Lightning: show it once.
  const lightning = metadata?.lud16 && metadata.lud16 !== metadata.nip05 ? metadata.lud16 : undefined;

  const copyNpub = async () => {
    try {
      await navigator.clipboard.writeText(npub);
      toast({ title: t('npub copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  // What sits opposite the name.
  const primary = isMe ? (
    <Button variant="outline" className="h-9 rounded-full px-4 font-bold pointer-coarse:h-11" onClick={() => setDialog('edit')}>
      <Pencil /> {t('Edit profile')}
    </Button>
  ) : blocked ? (
    <Button variant="outline" className="h-9 rounded-full px-4 font-bold pointer-coarse:h-11" onClick={() => unblock(pubkey)}>
      <ShieldCheck /> {t('Unblock')}
    </Button>
  ) : user ? (
    <FollowButton pubkey={pubkey} icon={false} className="h-9 min-w-24 px-5 font-bold" />
  ) : page ? (
    <LoginArea className="max-w-32" />
  ) : null;

  const reachable = !!user && !isMe && !blocked;
  const round = 'size-9 rounded-full pointer-coarse:size-11 [&_svg]:size-[18px]';
  const shareButton = (
    <Button variant="outline" size="icon" className={round} aria-label={t('Share')} title={t('Share')} onClick={() => setDialog('share')}><Share2 /></Button>
  );

  return (
    <div>
      <div className="relative">
        <div className={cn('w-full overflow-hidden bg-primary', page ? 'aspect-[3/1]' : 'h-[calc(7.5rem+env(safe-area-inset-top))]')}>
          {banner ? (
            <button type="button" aria-label={t('Open banner')} onClick={() => viewer.open([{ kind: 'image', src: banner }])}
              className="block size-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
              <BlobImage src={banner} lazy={false} className="size-full" fallback={<span />} />
            </button>
          ) : <span aria-hidden="true" className="block size-full bg-[size:3.5rem] opacity-80" style={{ backgroundImage: 'var(--comb-pattern)' }} />}
        </div>
        {page && !blocked && <ProfileLookButton pubkey={pubkey} mine={isMe} className="absolute end-3 top-3" />}
        {/* What they are up to, said from their photo. */}
        {page && !blocked && <ProfileStatus pubkey={pubkey} mine={isMe} className="absolute start-[6.75rem] end-3 bottom-2 z-[1] sm:start-[10.5rem] sm:bottom-4" />}
      </div>

      <div className="px-4 sm:px-5">
        <div className="flex items-start justify-between gap-2">
        <div className={cn('relative flex w-fit shrink-0', page ? '-mt-[11%]' : '-mt-10')}>
          {page && !blocked ? <StoryAvatar pubkey={pubkey} metadata={metadata} emojiTags={author.data?.event?.tags}
            profilePhoto={{ open: openPhoto }} className="size-20 text-3xl ring-4 ring-background sm:size-32 sm:text-5xl" />
            : <button type="button" aria-label={t('Open profile photo')} disabled={!picture} onClick={openPhoto}
                className="rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-default">
                <UserAvatar pubkey={pubkey} className={cn('size-20 text-3xl ring-4 ring-background', page && 'sm:size-32 sm:text-5xl')} />
              </button>}
        </div>
        {/* Opposite the photo: the main button last, the quieter ones before it. */}
        {page && (
          <div className="flex min-w-0 items-center gap-2 pt-2 sm:pt-3">
            {reachable ? (
              <SocialBlockMenu pubkey={pubkey} className={cn(round, 'my-0 border bg-background text-foreground shadow-xs pointer-coarse:my-0')}>
                <DropdownMenuItem onSelect={() => setDialog('share')}><Share2 /> {t('Share')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog('note')}><NotebookPen /> {t('Nickname and note')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog('badge')}><Award /> {t('Give a badge')}</DropdownMenuItem>
                {author.data?.event && <DropdownMenuItem onSelect={() => setDialog('source')}><Braces /> {t('View source')}</DropdownMenuItem>}
              </SocialBlockMenu>
            ) : shareButton}
            {user && isMe && (
              <Button variant="outline" size="icon" className={round} aria-label={t('Saved')} title={t('Saved')} onClick={() => navigate(chatPath(user.pubkey))}><Bookmark /></Button>
            )}
            {reachable && (
              <div className="contents max-sm:hidden">
                {chatId && <BuzzButton conversationId={chatId} variant="icon" className={cn(round, 'border bg-background shadow-xs')} />}
                <Button variant="outline" size="icon" className={round} aria-label={t('Call')} title={t('Call')} onClick={() => calls.startCall(pubkey, false)}><Phone /></Button>
                <Button variant="outline" size="icon" className={round} aria-label={t('Video')} title={t('Video')} onClick={() => calls.startCall(pubkey, true)}><Video /></Button>
                {zappable && <Button variant="outline" size="icon" className={round} aria-label={t('Zap')} title={t('Zap')} onClick={() => setDialog('zap')}><Zap className="fill-amber-400 text-amber-500" /></Button>}
              </div>
            )}
            {reachable && chatId && (
              <Button variant="outline" size="icon" className={round} aria-label={t('Message')} title={t('Message')} onClick={() => navigate(chatPath(chatId))}><MessageCircle /></Button>
            )}
            {primary}
          </div>
        )}
        </div>

        {!page && !blocked && <ProfileStatus pubkey={pubkey} mine={false} className="mt-2" />}

        <div className="mt-2 flex items-center gap-3">
          <div className="min-w-0 flex-1 text-left rtl:text-right">
            <h2 ref={nameRef} className="font-display text-2xl leading-tight font-extrabold break-words" style={{ fontFamily: 'var(--font-name, var(--font-display))' }} dir="auto">
              <ProfileEmojiText text={name} tags={author.data?.event?.tags} />
            </h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] text-muted-foreground">
              {own?.name && own.name !== realName && !realName.startsWith('npub1') && (
                <span dir="auto" className="min-w-0 truncate font-medium text-foreground/80"><ProfileEmojiText text={realName} tags={author.data?.event?.tags} /></span>
              )}
              <button
                type="button"
                onClick={() => void copyNpub()}
                className="inline-flex max-w-full min-w-0 items-center gap-1 rounded hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                aria-label={tf('Copy npub ({npub})', { npub: shortNpub(pubkey) })}
              >
                <span className="truncate">{metadata?.nip05 ? prettyNip05(metadata.nip05) : shortNpub(pubkey)}</span>
                {verified && <BadgeCheck className="size-4 shrink-0 fill-amber-400 text-background" aria-label={t('Verified address')} />}
                <Copy className="size-3.5 shrink-0 opacity-60" />
              </button>
              {extras.bot && <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground/80"><Bot aria-hidden="true" className="size-3.5" />{t('Bot')}</span>}
              {followsYou && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground/80">{t('Follows you')}</span>}
              {(usesClient || madeWithOurClient(author.data?.event?.tags)) && (
                <span title={t('Uses nostr.buzz')} className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-foreground/80">
                  <BeeMark className="size-3.5" /><span className="sr-only">{t('Uses nostr.buzz')}</span><span aria-hidden="true">nostr.buzz</span>
                </span>
              )}
              {!blocked && <StreakChip pubkey={pubkey} />}
              {!blocked && <TrustBadge pubkey={pubkey} />}
              {!isMe && <ReportedChip pubkey={pubkey} />}
            </div>
          </div>
          {!page && primary}
        </div>

        <nav aria-label={t('Profile connections')} className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-[15px]">
          {([['following', t('Following'), theirFollows.data?.length], ['followers', t('Followers'), followerCount || undefined]] as const).map(([list, label, count]) => (
            <Link key={list} to={`${home}?list=${list}`} className="group inline-flex min-h-8 items-center gap-1.5 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              {count !== undefined && <strong className="font-bold text-amber-700 tabular-nums dark:text-amber-400">{compactCount(count)}</strong>}
              <span className="text-muted-foreground group-hover:text-foreground group-hover:underline">{label}</span>
            </Link>
          ))}
        </nav>

        {own?.note && !isMe && (
          <button type="button" onClick={() => setDialog('note')} aria-label={`${t('Nickname and note')}: ${own.note}`}
            className="mt-3 flex w-full items-start gap-2.5 rounded-xl bg-amber-500/10 px-3 py-2.5 text-start text-[15px] transition-colors hover:bg-amber-500/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <NotebookPen aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <span dir="auto" className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{own.note}</span>
          </button>
        )}

        {metadata?.about && <MessageText content={metadata.about} emojiTags={author.data?.event?.tags} previews={false} hashtags className="mt-3 text-[15px] leading-normal" />}

        {/* On wide screens the side column has these (ProfileSidebar). */}
        {(website || lightning || extras.birthday) && (
          <div className={cn('mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-muted-foreground', page && 'lg:hidden')}>
            {website && (
              <a
                href={website}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex min-w-0 items-center gap-1 text-amber-700 hover:underline dark:text-amber-400"
              >
                <Link2 className="size-4 shrink-0" />
                <span className="truncate">{prettyLink(website)}</span>
              </a>
            )}
            {lightning && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <Zap className="size-4 shrink-0" />
                <span className="truncate">{lightning}</span>
              </span>
            )}
            {extras.birthday && (
              <span className="inline-flex items-center gap-1">
                <Cake className="size-4 shrink-0" aria-label={t('Birthday')} />
                {formatBirthday(extras.birthday)}
              </span>
            )}
          </div>
        )}

        {page && !blocked && <BirthdayParty key={`birthday-${pubkey}`} pubkey={pubkey} name={name} birthday={extras.birthday} mine={isMe} canPost={!!user} />}
        {!blocked && <ProfileBadges pubkey={pubkey} mine={isMe} />}
        {!blocked && <ProfileLinks pubkey={pubkey} mine={isMe && page} className={cn(page && 'lg:hidden')} />}

        {/* In the profile panel of a chat, and on phones, where these have no room by the photo. */}
        {(!page || reachable) && (
          <div className={cn('mt-4 grid auto-cols-fr grid-flow-col gap-2', page && 'sm:hidden')}>
            {reachable && chatId && <BuzzButton conversationId={chatId} variant="tile" className="min-w-0 flex-1" />}
            {page && <Tile icon={Phone} label={t('Call')} onClick={() => calls.startCall(pubkey, false)} />}
            {page && <Tile icon={Video} label={t('Video')} onClick={() => calls.startCall(pubkey, true)} />}
            {zappable && <Tile icon={Zap} label={t('Zap')} iconClassName="fill-amber-400 text-amber-500" onClick={() => setDialog('zap')} />}
            {!page && <Tile icon={QrCode} label={t('Share')} onClick={() => setDialog('share')} />}
          </div>
        )}
        {page && !blocked && [TOP_PEOPLE, LOVE_LIST].map((kind) => <ClosePeopleSection key={`${kind}-${pubkey}`} kind={kind as typeof TOP_PEOPLE | typeof LOVE_LIST} pubkey={pubkey} mine={isMe} className="mt-4 rounded-2xl border p-4 lg:hidden" />)}
        {page && !blocked && <ProfileSubscription pubkey={pubkey} mine={isMe} />}
        {page && !blocked && <ProfileGoal pubkey={pubkey} />}
        {page && !blocked && <ProfileStoryHighlights key={pubkey} pubkey={pubkey} mine={isMe} />}
      </div>

      {dialog === 'share' && <ShareProfileDialog pubkey={pubkey} name={realName} emojiTags={author.data?.event?.tags} onClose={() => setDialog(null)} />}
      {dialog === 'source' && author.data?.event && <RawEventDialog event={author.data.event} onClose={() => setDialog(null)} />}
      {dialog === 'note' && <ContactNoteDialog pubkey={pubkey} onClose={() => setDialog(null)} />}
      {dialog === 'badge' && <GiveBadgeDialog pubkey={pubkey} onClose={() => setDialog(null)} onCreate={() => navigate('/social/badges?view=created')} />}
      {dialog === 'zap' && <ZapDialog pubkey={pubkey} open onOpenChange={(open) => !open && setDialog(null)} />}
      {isMe && <EditProfileDialog open={dialog === 'edit'} onOpenChange={(open) => !open && setDialog(null)} />}
    </div>
  );
}

/** The person's newest zap goal that is still open. */
function ProfileGoal({ pubkey }: { pubkey: string }) {
  const goal = useOpenGoal(pubkey);
  if (!goal.data) return null;
  return <div className="mt-4"><GoalView event={goal.data} variant="profile" /></div>;
}

/** QR code and links for a profile. */
function ShareProfileDialog({ pubkey, name, emojiTags, onClose }: { pubkey: string; name: string; emojiTags?: readonly string[][]; onClose: () => void }) {
  const { toast } = useToast();
  const npub = nip19.npubEncode(pubkey);
  const link = window.location.origin + useProfilePath(pubkey);

  const copy = async (value: string, copied: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: copied });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title: name, url: link });
    } catch {
      // Share sheet closed.
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader className="items-center text-center">
          <DialogTitle className="w-full truncate" title={name} dir="auto"><ProfileEmojiText text={name} tags={emojiTags} /></DialogTitle>
          <DialogDescription>{t('Scan to chat on nostr.buzz or any Nostr app.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col items-center gap-4">
          <UserAvatar pubkey={pubkey} className="size-14 shrink-0" />
          <QRCodeCanvas value={`nostr:${npub}`} size={208} className="rounded-2xl bg-white p-2.5" />
          <p className="max-w-full font-mono text-xs break-all text-muted-foreground">{npub}</p>
        </DialogBody>
        <DialogFooter className="flex-col sm:flex-col">
          <div className="grid w-full grid-cols-2 gap-2">
            <Button variant="outline" className="rounded-xl" onClick={() => void copy(npub, t('npub copied'))}>
              <Copy /> {t('Copy npub')}
            </Button>
            <Button variant="outline" className="rounded-xl" onClick={() => void copy(link, t('Link copied'))}>
              <Link2 /> {t('Copy link')}
            </Button>
          </div>
          {typeof navigator.share === 'function' && (
            <Button className="w-full rounded-xl" onClick={() => void share()}>
              <Share2 /> {t('Share')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
