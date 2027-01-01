import { Switch } from '@/components/ui/switch';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Camera, Check, Earth, ImagePlus, Loader2, LockKeyhole, Pencil, Video, X } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Suspense, useId, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';

import { editableMedia } from '@/lib/media/compress';
import { LocalMediaPreview } from '@/components/media/LocalMediaPreview';
import { useDiscardPrompt } from '@/components/DiscardPrompt';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useCloseFriends } from '@/hooks/useStoryPrivacy';
import { usePublishStory } from '@/hooks/useStories';
import { displayName, shortNpub } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { STORY_HOURS, STORY_MEDIA_LIMIT, STORY_TEXT_LIMIT, storyFilterStyle, storyMediaType, type StoryFilter, type StorySlide } from '@/lib/social/stories';
import { cn } from '@/lib/utils';
import { lazy } from '@/lib/lazy';

const MediaEditor = lazy(() => import('@/components/media/MediaEditor').then((module) => ({ default: module.MediaEditor })));

const backgrounds = [
  { color: '#78350f', label: t('Amber') },
  { color: '#164e63', label: t('Ocean') },
  { color: '#312e81', label: t('Indigo') },
];

const filters: { value: StoryFilter; label: string }[] = [
  { value: 'original', label: t('Original') },
  { value: 'warm', label: t('Warm') },
  { value: 'mono', label: t('Mono') },
];

function sameMembers(left: string[], right: string[]) {
  const members = new Set(left);
  return left.length === right.length && right.every(key => members.has(key));
}

interface ComposerProps {
  onClose: () => void;
  onPublished: (slide: StorySlide) => void;
}

function MediaChooser({ label, accept, capture, disabled, onChoose, inputRef, errorId }: {
  label: string; accept: string; capture?: 'environment'; disabled: boolean;
  onChoose: (file?: File) => void; inputRef?: Ref<HTMLInputElement>; errorId?: string;
}) {
  const id = useId();
  const Icon = !capture ? ImagePlus : accept === 'video/*' ? Video : Camera;
  return (
    <div className={capture ? 'hidden max-sm:block pointer-coarse:block' : undefined}>
      <input ref={inputRef} id={id} className="peer sr-only" type="file" accept={accept} capture={capture}
        disabled={disabled} aria-describedby={errorId} onChange={event => {
          const next = event.target.files?.[0];
          event.target.value = '';
          onChoose(next);
        }} />
      <label htmlFor={id} className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm font-medium hover:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:opacity-50">
        <Icon aria-hidden="true" className="size-4" />{label}
      </label>
    </div>
  );
}

function directRecipient(input: string) {
  const value = input.trim().replace(/^nostr:/i, '');
  if (!/^npub1/i.test(value)) return;
  try {
    const decoded = nip19.decode(value);
    if (decoded.type === 'npub' && /^[0-9a-f]{64}$/.test(decoded.data)) return decoded.data;
  } catch { /* Keep partial identifiers in the search field. */ }
}

function FriendPicker({ owner, selected, onChange, disabled }: {
  owner: string; selected: string[]; onChange: (keys: string[]) => void; disabled: boolean;
}) {
  const follows = useFollows(owner);
  // Look up public follows together. Keep the private selection out of relay search requests.
  const profiles = useContactProfiles(follows.data);
  const names = useMemo(() => new Map(profiles.data?.map(p => [p.pubkey, p.metadata])), [profiles.data]);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(30);
  const needle = search.trim().toLowerCase();
  const direct = directRecipient(search);
  const keys = new Set([...selected, ...(follows.data ?? [])]);
  if (direct) keys.add(direct);
  keys.delete(owner);
  const results = [...keys].filter(key => {
    const profile = names.get(key);
    return !needle || key === direct || [profile?.display_name, profile?.name, profile?.nip05, key]
      .some(field => field?.toLowerCase().includes(needle));
  });
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <legend className="sr-only">{t('Close friends')}</legend>
      <Input type="search" dir="auto" aria-label={t('Search people')} placeholder={t('Search follows or enter an npub')}
        value={search} onChange={event => { setSearch(event.target.value); setLimit(30); }} />
      <ScrollArea asChild>
        <ul className="max-h-40 overscroll-contain">
          {results.slice(0, limit).map(key => (
            <li key={key}>
              <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm hover:bg-muted">
                <Switch disabled={disabled}
                  checked={selected.includes(key)} onCheckedChange={checked => onChange(checked
                    ? [...selected, key] : selected.filter(person => person !== key))} />
                <span dir="auto" className="min-w-0 flex-1 truncate">{displayName(key, names.get(key))}</span>
                {(names.get(key)?.display_name || names.get(key)?.name) &&
                  <bdi className="text-xs text-muted-foreground">{shortNpub(key)}</bdi>}
              </label>
            </li>
          ))}
        </ul>
      </ScrollArea>
      {!results.length && <p className="text-sm text-muted-foreground">{follows.isLoading || profiles.isLoading ? t('Loading…') : t('No one found.')}</p>}
      {results.length > limit && <Button type="button" variant="ghost" size="sm" onClick={() => setLimit(limit + 30)}>{t('Show more')}</Button>}
    </fieldset>
  );
}

export function StoryComposer(props: ComposerProps) {
  const { user } = useCurrentUser();
  return <ComposerForm key={user?.pubkey ?? ''} owner={user?.pubkey} {...props} />;
}

function ComposerForm({ owner, onClose, onPublished }: ComposerProps & { owner?: string }) {
  const publish = usePublishStory();
  const id = useId();
  const chooser = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File>();
  const [editing, setEditing] = useState(false);
  const [background, setBackground] = useState(backgrounds[0].color);
  const [filter, setFilter] = useState<StoryFilter>('original');
  const [hours, setHours] = useState(24);
  const [privateStory, setPrivateStory] = useState(false);
  const privacy = useCloseFriends(privateStory);
  const [selection, setSelection] = useState<{ keys: string[]; baseline?: string[] }>();
  const [lastSave, setLastSave] = useState<{ before: string[]; after: string[] }>();
  const [operation, setOperation] = useState<'save' | 'publish'>();
  const [saveError, setSaveError] = useState('');
  const [fileError, setFileError] = useState('');
  const inFlight = useRef(false);
  const discard = useDiscardPrompt(!!text.trim() || !!file, onClose);
  const busy = Boolean(operation) || publish.isPending;
  const readFailed = Boolean(privacy.error);
  // A publish retry can happen before the list query reflects an acknowledged save.
  const currentList = lastSave && privacy.friends === lastSave.before ? lastSave.after : privacy.friends;
  const saved = currentList.filter(key => key !== owner);
  const recipients = selection?.keys ?? (readFailed ? [] : saved);
  const changed = Boolean(selection && !sameMembers(recipients, saved));
  const needsReload = changed && (!selection?.baseline || !sameMembers(selection.baseline, saved));
  const canSave = privateStory && owner && privacy.supported && !privacy.isLoading && !readFailed && !needsReload && changed;
  const audienceReady = !privateStory || (privacy.supported && !privacy.isLoading && recipients.length > 0);
  const canPublish = owner && Boolean(file || text.trim()) && text.length <= STORY_TEXT_LIMIT && audienceReady && !busy;

  // Lock synchronously across clicks and ignore a late completion after leaving the composer.
  useLayoutEffect(() => () => { inFlight.current = false; }, []);

  function chooseFile(next?: File) {
    if (!next || inFlight.current) return;
    if (!storyMediaType(next.type)) {
      setFileError(t('Choose a photo or a supported video file'));
      return;
    }
    if (!next.size || next.size > STORY_MEDIA_LIMIT) {
      setFileError(next.size
        ? tf('Choose a file up to {size} MB.', { size: STORY_MEDIA_LIMIT / (1024 * 1024) })
        : t('This file is empty.'));
      return;
    }
    setFileError('');
    if (publish.isError) publish.reset();
    setFile(next);
  }

  async function submit(intent: 'publish' | 'save') {
    if (inFlight.current || (intent === 'publish' ? !canPublish : !canSave)) return;
    inFlight.current = true;
    setOperation(intent);
    setFileError('');
    setSaveError('');
    try {
      if (canSave) {
        try {
          await privacy.saveFriends([...recipients]);
        } catch (error) {
          if (inFlight.current) setSaveError(error instanceof Error ? error.message : t('Could not save close friends.'));
          return;
        }
        if (!inFlight.current) return;
        setLastSave({ before: privacy.friends, after: recipients });
        setSelection({ keys: recipients, baseline: recipients });
      }
      if (intent === 'save') return;
      let slide: StorySlide;
      try {
        slide = await publish.mutateAsync({
          text: text.trim(), hours, ...(file ? { file, filter } : { background }),
          ...(privateStory && { recipients: [...recipients] }),
        });
      } catch {
        return; // TanStack exposes the error while the draft remains available for retry.
      }
      if (inFlight.current) {
        onPublished(slide);
        onClose();
      }
    } finally {
      if (inFlight.current) setOperation(undefined);
      inFlight.current = false;
    }
  }

  return (
    <>
    <Dialog open onOpenChange={open => { if (!open && !inFlight.current) discard.close(); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={!busy}
        {...(busy && { onTouchStart: undefined })}>
        <DialogHeader>
          <DialogTitle>{t('New story')}</DialogTitle>
          <DialogDescription className="flex items-center justify-center gap-1.5 sm:justify-start">
            {privateStory ? <LockKeyhole aria-hidden="true" className="size-4" /> : <Earth aria-hidden="true" className="size-4" />}
            {privateStory ? t('Only selected close friends can view this story.') : t('Anyone can view this story.')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3 py-1">
          {file && (
            <figure className="overflow-hidden rounded-xl border bg-muted/50">
              <div style={{ filter: storyFilterStyle(filter) }} className="grid place-items-center bg-black [&_.media-contain]:max-h-[32dvh]">
                <LocalMediaPreview file={file} />
              </div>
              <figcaption className="flex items-center gap-2 ps-3 pe-1 text-sm text-muted-foreground">
                <span dir="auto" className="min-w-0 flex-1 truncate">{file.name}</span>
                {editableMedia(file) && (
                  <Button type="button" variant="ghost" size="icon" className="rounded-full" disabled={busy}
                    aria-label={tf('Edit {name}', { name: file.name })} title={t('Edit')} onClick={() => setEditing(true)}>
                    <Pencil aria-hidden="true" />
                  </Button>
                )}
                <Button type="button" variant="ghost" size="icon" className="rounded-full" disabled={busy}
                  aria-label={storyMediaType(file.type) === 'video' ? t('Remove video') : t('Remove photo')}
                  onClick={() => {
                    setFile(undefined);
                    setFilter('original');
                    setFileError('');
                    if (publish.isError) publish.reset();
                    chooser.current?.focus();
                  }}>
                  <X aria-hidden="true" />
                </Button>
              </figcaption>
              {editing && (
                <Suspense fallback={null}>
                  <MediaEditor file={file} onDone={chooseFile} onClose={() => setEditing(false)} />
                </Suspense>
              )}
            </figure>
          )}
          <ScrollArea asChild className="w-full">
            <textarea
              dir="auto"
              aria-label={file ? t('Caption (optional)') : t('Story text')}
              aria-describedby={id + '-count'}
              placeholder={file ? t('Caption (optional)') : t('Write your story…')}
              value={text}
              maxLength={STORY_TEXT_LIMIT}
              disabled={busy}
              onChange={event => {
                setText(event.target.value);
                if (publish.isError) publish.reset();
              }}
              style={file ? undefined : { backgroundColor: background }}
              className={cn('block w-full resize-none rounded-xl p-4 outline-none focus-visible:ring-2 focus-visible:ring-inset',
                file ? 'min-h-20 border bg-background text-base focus-visible:ring-ring'
                  : 'h-48 content-center text-center font-display text-2xl font-bold text-white placeholder:text-white/80 focus-visible:ring-white')}
            />
          </ScrollArea>
          <div className="flex flex-wrap items-center gap-2">
            {file ? (
              <div role="group" aria-label={t('Media filter')} className="flex gap-1">
                {filters.map(({ value, label }) => (
                  <Button key={value} type="button" size="sm" variant={filter === value ? 'secondary' : 'ghost'}
                    className="rounded-full" aria-pressed={filter === value} disabled={busy} onClick={() => setFilter(value)}>
                    {label}
                  </Button>
                ))}
              </div>
            ) : (
              <div role="group" aria-label={t('Story background')} className="flex gap-1">
                {backgrounds.map(({ color, label }) => (
                  <Button key={color} type="button" size="icon" variant="ghost"
                    aria-label={label} title={label} aria-pressed={color === background} disabled={busy}
                    className="size-9 rounded-full p-1" onClick={() => setBackground(color)}>
                    <span style={{ backgroundColor: color }} className="grid size-full place-items-center rounded-full text-white">
                      {color === background && <Check aria-hidden="true" className="size-4" />}
                    </span>
                  </Button>
                ))}
              </div>
            )}
            <span id={id + '-count'} className="ms-auto text-xs tabular-nums text-muted-foreground">
              <span className="sr-only">{t('Character count')} </span>
              <bdi dir="ltr">{text.length} / {STORY_TEXT_LIMIT}</bdi>
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <MediaChooser label={t('Gallery')} accept="image/*,video/*" disabled={busy} onChoose={chooseFile} inputRef={chooser} errorId={fileError ? id + '-error' : undefined} />
            <MediaChooser label={t('Take photo')} accept="image/*" capture="environment" disabled={busy} onChoose={chooseFile} errorId={fileError ? id + '-error' : undefined} />
            <MediaChooser label={t('Record video')} accept="video/*" capture="environment" disabled={busy} onChoose={chooseFile} errorId={fileError ? id + '-error' : undefined} />
          </div>
          {fileError && <p id={id + '-error'} role="alert" className="text-sm text-destructive">{fileError}</p>}
          <div className="grid grid-cols-2 gap-3 border-t pt-3">
            <div className="space-y-1 text-sm font-medium">
              <label htmlFor={id + '-audience'}>{t('Audience')}</label>
              <Combobox id={id + '-audience'} value={privateStory ? 'friends' : 'public'} disabled={busy}
                options={[
                  { value: 'public', label: t('Public'), icon: <Earth /> },
                  { value: 'friends', label: t('Close friends'), icon: <LockKeyhole /> },
                ]}
                onValueChange={value => { setPrivateStory(value === 'friends'); setSaveError(''); }} />
            </div>
            <div className="space-y-1 text-sm font-medium">
              <label htmlFor={id + '-expiry'}>{t('Expires after')}</label>
              <Combobox id={id + '-expiry'} value={String(hours)} disabled={busy}
                options={STORY_HOURS.map(n => ({ value: String(n), label: n === 1 ? t('1 hour') : tf('{n} hours', { n }) }))}
                onValueChange={value => setHours(Number(value))} />
            </div>
          </div>
          {privateStory && (
            <div className="space-y-2 rounded-xl border p-3">
              {!privacy.supported || !owner ? <p className="text-sm text-muted-foreground">{t('Your signer does not support private stories.')}</p>
                : privacy.isLoading ? <p role="status" className="text-sm text-muted-foreground">{t('Loading close friends…')}</p>
                : <>
                    {readFailed && <p role="alert" className="text-sm text-muted-foreground">{t('Could not load your list. Choose recipients for this story only.')}</p>}
                    {!readFailed && needsReload && <Button type="button" variant="outline" size="sm" disabled={busy}
                      onClick={() => { setSelection(undefined); setLastSave(undefined); setSaveError(''); }}>{t('Use updated friends list')}</Button>}
                    <FriendPicker owner={owner} selected={recipients} disabled={busy}
                      onChange={keys => {
                        setSelection({ keys, baseline: selection ? selection.baseline : readFailed ? undefined : saved });
                        setSaveError('');
                      }} />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span role="status" className="text-xs text-muted-foreground">{tf('{n} selected', { n: recipients.length })}</span>
                      <Button type="button" size="sm" variant="outline" disabled={!canSave || busy} onClick={() => void submit('save')}>
                        {operation === 'save' && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
                        {lastSave && !changed ? t('Saved') : t('Save list')}
                      </Button>
                    </div>
                    {saveError && <p role="alert" className="wrap-anywhere text-sm text-destructive">{saveError}</p>}
                  </>}
            </div>
          )}
          {publish.isError && <p role="alert" className="wrap-anywhere text-sm text-destructive">
            {t('Could not publish story.')} {publish.error instanceof Error && publish.error.message}
          </p>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" className="rounded-full" disabled={busy} onClick={discard.close}>{t('Cancel')}</Button>
          <Button type="button" className="rounded-full px-5 font-bold" disabled={!canPublish} onClick={() => void submit('publish')}>
            {operation === 'publish' && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
            {operation === 'publish' ? t('Publishing…') : canSave ? t('Save and publish') : publish.isError ? t('Retry') : t('Publish')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {discard.prompt}
    </>
  );
}
