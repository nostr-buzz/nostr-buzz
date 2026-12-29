import { Loader2 } from 'lucide-react';
import { type FormEvent, type ReactNode, useId, useState } from 'react';

import { PeoplePicker } from '@/components/social/PeoplePicker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t } from '@/lib/i18n';
import { cleanFeedName, FEED_PART_IDS, type FeedForm, type FeedPart, MAX_FEED_NAME, partLabel, topicsOf } from '@/lib/social/feedFilter';

const chip = 'h-10 rounded-full border px-4 pointer-coarse:h-11 data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground';

function Part({ label, children }: { label: string; children: ReactNode }) {
  return <fieldset className="min-w-0 space-y-2"><legend className="mb-2 text-sm font-medium">{label}</legend>{children}</fieldset>;
}

/** Put a feed together: whose posts, what kind, about what. For a tab on Home or on one's profile. */
export function FeedEditor({ title, name: given = '', form: start, taken, onSave, onClose }: {
  title: string;
  name?: string;
  form: FeedForm;
  /** Names already in use. */
  taken: readonly string[];
  /** Resolves once kept. The dialog closes itself then. */
  onSave: (name: string, form: FeedForm) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(given);
  const [form, setForm] = useState(start);
  const [topics, setTopics] = useState(() => start.topics.map((topic) => `#${topic}`).join(' '));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState('');
  const id = useId();
  const change = (patch: Partial<FeedForm>) => setForm((current) => ({ ...current, ...patch }));
  const clean = cleanFeedName(name);
  const used = taken.includes(clean) && clean !== given;
  const ready = !!clean && !used && (form.from !== 'people' || form.people.length > 0);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // The editor may be opened from a page with a form of its own.
    event.stopPropagation();
    if (!ready || saving) return;
    setSaving(true);
    setFailed('');
    try {
      await onSave(clean, { ...form, topics: topicsOf(topics) });
      onClose();
    } catch (error) {
      setFailed(error instanceof Error ? error.message : t('Could not save'));
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(event) => void submit(event)} className="contents">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{t('Choose what it shows.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-6">
            <div className="space-y-2">
              <label htmlFor={`${id}-name`} className="text-sm font-medium">{t('Name')}</label>
              <Input id={`${id}-name`} value={name} onChange={(event) => setName(event.target.value)} maxLength={MAX_FEED_NAME} dir="auto" autoComplete="off" aria-invalid={used} placeholder={t('e.g. Travel photos')} />
              {used && <p role="alert" className="text-sm text-destructive">{t('This name is taken.')}</p>}
            </div>
            <Part label={t('From')}>
              <ToggleGroup type="single" spacing={2} className="flex-wrap" aria-label={t('From')} value={form.from} onValueChange={(from) => from && change({ from: from as FeedForm['from'] })}>
                <ToggleGroupItem value="me" className={chip}>{t('Me')}</ToggleGroupItem>
                <ToggleGroupItem value="follows" className={chip}>{t('People I follow')}</ToggleGroupItem>
                <ToggleGroupItem value="loved" className={chip}>{t('People I love')}</ToggleGroupItem>
                <ToggleGroupItem value="people" className={chip}>{t('Chosen people')}</ToggleGroupItem>
                <ToggleGroupItem value="everyone" className={chip}>{t('Everyone')}</ToggleGroupItem>
              </ToggleGroup>
              {form.from === 'people' && <PeoplePicker people={form.people} onChange={(people) => change({ people })} />}
            </Part>
            <Part label={t('Show')}>
              <ToggleGroup type="multiple" spacing={2} className="flex-wrap" aria-label={t('Show')} value={form.parts} onValueChange={(parts) => change({ parts: parts as FeedPart[] })}>
                {FEED_PART_IDS.map((part) => <ToggleGroupItem key={part} value={part} className={chip}>{partLabel(part)}</ToggleGroupItem>)}
              </ToggleGroup>
              {!form.parts.length && <p className="text-sm text-muted-foreground">{t('None chosen: everything shows.')}</p>}
            </Part>
            <div className="space-y-2">
              <label htmlFor={`${id}-topics`} className="text-sm font-medium">{t('Hashtags')}</label>
              <Input id={`${id}-topics`} value={topics} onChange={(event) => setTopics(event.target.value)} dir="auto" autoComplete="off" autoCapitalize="none" placeholder="#bitcoin #art" />
            </div>
            <div className="space-y-2">
              <label htmlFor={`${id}-words`} className="text-sm font-medium">{t('Words')}</label>
              <Input id={`${id}-words`} value={form.words} onChange={(event) => change({ words: event.target.value })} maxLength={100} dir="auto" autoComplete="off" placeholder={t('e.g. coffee')} />
            </div>
            <div className="divide-y rounded-2xl border px-4">
              <label className="flex min-h-14 items-center justify-between gap-4 font-medium">{t('Only with photos or videos')}<Switch checked={form.media} onCheckedChange={(media) => change({ media })} /></label>
              <label className="flex min-h-14 items-center justify-between gap-4 font-medium">{t('Most popular first')}<Switch checked={form.popular} onCheckedChange={(popular) => change({ popular })} /></label>
            </div>
          </DialogBody>
          <DialogFooter>
            {failed && <p role="alert" className="me-auto text-sm text-destructive">{failed}</p>}
            <Button type="button" variant="ghost" className="rounded-full" disabled={saving} onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" className="rounded-full" disabled={!ready || saving}>{saving && <Loader2 className="motion-safe:animate-spin" />}{t('Save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
