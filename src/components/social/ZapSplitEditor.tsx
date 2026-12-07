import { Loader2, Minus, Plus, Search, Split, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { AuthorName, ProfileAvatar, ProfileEmojiText, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { ContactProfile } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDebounced, useProfileSearch } from '@/hooks/useProfileSearch';
import { displayName, shortNpub } from '@/lib/format';
import { locale, t, tf } from '@/lib/i18n';
import { MAX_SPLITS, MAX_WEIGHT, type SplitDraft, meaningfulSplit, withShares } from '@/lib/social/zapSplits';

const percent = (share: number) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(share);
const number = (value: number) => new Intl.NumberFormat(locale()).format(value);

/**
 * Who a new post's zaps go to, and how much of each one (NIP-57 zap splits). It starts with the
 * author; people are added by search, and each person's share is set with a small stepper.
 */
export function ZapSplitEditor({ value, onChange, onOpenChange }: {
  value: SplitDraft | null;
  onChange: (splits: SplitDraft | null) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const { user } = useCurrentUser();
  const me = user?.pubkey;
  const [splits, setSplits] = useState<SplitDraft>(() => value ?? (me ? [{ pubkey: me, weight: 1 }] : []));
  const [input, setInput] = useState('');
  const term = useDebounced(input.trim(), 300);
  const search = useProfileSearch(term, !!term);
  const shares = useMemo(() => new Map(withShares(splits).map(split => [split.pubkey, split.share])), [splits]);
  const full = splits.length >= MAX_SPLITS;
  const results = (search.data ?? []).filter(profile => !splits.some(split => split.pubkey === profile.pubkey)).slice(0, 6);

  const add = (profile: ContactProfile) => {
    if (full) return;
    setSplits(current => [...current, { pubkey: profile.pubkey, weight: 1 }]);
    setInput('');
  };
  const setWeight = (pubkey: string, weight: number) =>
    setSplits(current => current.map(split => split.pubkey === pubkey ? { ...split, weight: Math.min(MAX_WEIGHT, Math.max(1, weight)) } : split));
  const remove = (pubkey: string) => setSplits(current => current.filter(split => split.pubkey !== pubkey));
  const save = () => {
    onChange(meaningfulSplit(splits, me) ? splits : null);
    onOpenChange(false);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Split aria-hidden="true" className="size-5 text-amber-500" />{t('Split zaps')}</DialogTitle>
          <DialogDescription>{t('Zaps on this post go to these people.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {splits.length > 0 && (
            <ul aria-label={t('Split between')} className="divide-y rounded-xl border">
              {splits.map(split => {
                const mine = split.pubkey === me;
                return (
                  <li key={split.pubkey} className="flex min-h-14 items-center gap-3 px-3 py-2">
                    <UserAvatar pubkey={split.pubkey} className="size-9 shrink-0" />
                    <div className="min-w-0 flex-1">
                      {mine ? <span className="block truncate font-medium">{t('You')}</span> : <AuthorName pubkey={split.pubkey} className="block truncate font-medium" />}
                      <span className="text-sm text-muted-foreground tabular-nums">{percent(shares.get(split.pubkey) ?? 0)}</span>
                    </div>
                    <div role="group" aria-label={t('Share of zaps')} className="flex shrink-0 items-center rounded-full border">
                      <Button type="button" variant="ghost" size="icon" className="size-9 rounded-full" aria-label={t('Less')}
                        disabled={split.weight <= 1} onClick={() => setWeight(split.pubkey, split.weight - 1)}>
                        <Minus />
                      </Button>
                      <span aria-live="polite" className="w-6 text-center text-sm font-semibold tabular-nums">{number(split.weight)}</span>
                      <Button type="button" variant="ghost" size="icon" className="size-9 rounded-full" aria-label={t('More')}
                        disabled={split.weight >= MAX_WEIGHT} onClick={() => setWeight(split.pubkey, split.weight + 1)}>
                        <Plus />
                      </Button>
                    </div>
                    <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0 rounded-full text-muted-foreground" aria-label={t('Remove')}
                      onClick={() => remove(split.pubkey)}>
                      <X />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}

          <div>
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input dir="auto" value={input} onChange={change => setInput(change.target.value)} disabled={full} className="h-11 rounded-xl ps-9"
                placeholder={full ? tf('Up to {n} people', { n: number(MAX_SPLITS) }) : t('Add someone by name or npub')} aria-label={t('Search people')} />
              {search.isFetching && <Loader2 aria-hidden="true" className="absolute top-1/2 end-3 size-4 -translate-y-1/2 text-muted-foreground motion-safe:animate-spin" />}
            </div>
            {term && results.length > 0 && (
              <ul aria-label={t('Search results')} className="mt-2 space-y-0.5">
                {results.map(profile => (
                  <li key={profile.pubkey}>
                    <button type="button" onClick={() => add(profile)}
                      className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 py-1.5 text-start hover:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                      <ProfileAvatar pubkey={profile.pubkey} metadata={profile.metadata} emojiTags={profile.emojiTags} className="size-9 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium" dir="auto"><ProfileEmojiText text={displayName(profile.pubkey, profile.metadata)} tags={profile.emojiTags} /></span>
                        <span className="block truncate text-xs text-muted-foreground" dir="ltr">{shortNpub(profile.pubkey)}</span>
                      </span>
                      <Plus aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {term && !search.isFetching && results.length === 0 && <p className="mt-2 px-2 text-sm text-muted-foreground">{t('No one found.')}</p>}
          </div>
        </DialogBody>
        <DialogFooter>
          {value && <Button type="button" variant="ghost" onClick={() => { onChange(null); onOpenChange(false); }}>{t('Don\'t split')}</Button>}
          <Button type="button" onClick={save} disabled={!meaningfulSplit(splits, me) && !value}>{t('Done')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Under the post being written: who its zaps go to, with a way to change or drop the split. */
export function ZapSplitChip({ splits, onEdit, onClear }: { splits: SplitDraft; onEdit: () => void; onClear: () => void }) {
  return (
    <div className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary/15 ps-3 pe-1 text-sm text-amber-900 dark:text-amber-200">
      <Split aria-hidden="true" className="size-4 shrink-0" />
      <button type="button" onClick={onEdit} className="min-h-8 truncate rounded-full px-1 font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        {tf('Zaps split with {n} people', { n: number(splits.length) })}
      </button>
      <Button type="button" variant="ghost" size="icon-sm" className="rounded-full" aria-label={t('Don\'t split')} onClick={onClear}>
        <X />
      </Button>
    </div>
  );
}
