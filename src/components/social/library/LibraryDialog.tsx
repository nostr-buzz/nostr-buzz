import type { NostrEvent } from '@nostrify/nostrify';
import { BlossomUploader } from '@nostrify/nostrify/uploaders';
import { FolderOpen, Loader2, LocateFixed, Upload, X } from 'lucide-react';
import { type ComponentProps, type FormEvent, Suspense, useId, useRef, useState } from 'react';

import { useDiscardPrompt } from '@/components/DiscardPrompt';
import { BlobImage } from '@/components/media/BlobMedia';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ColorField } from '@/components/social/library/ColorField';
import { OcarinaField } from '@/components/social/library/OcarinaField';
import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { usePublishLibrary } from '@/hooks/useLibrary';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { getEffectiveBlossomServers } from '@/lib/appBlossom';
import { t, tf } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';
import type { Field, LibraryForm, SiteFile, Values } from '@/lib/social/libraryForms';
import { lazy } from '@/lib/lazy';

const QuizEditor = lazy(() => import('@/components/social/library/QuizEditor'));

const MAX_SITE_FILES = 300;
const MAX_SITE_FILE = 25 * 1024 * 1024;

/** Where a picked file sits in its folder, as a site path. Hidden files stay out. */
function sitePath(file: File): string | undefined {
  const parts = (file.webkitRelativePath || file.name).split('/').slice(file.webkitRelativePath ? 1 : 0);
  return parts.length && !parts.some((part) => part.startsWith('.')) ? `/${parts.join('/')}` : undefined;
}

/** The window that makes or changes a Library item. Mounted only while open. */
export function LibraryDialog(props: ComponentProps<typeof FormDialog>) {
  // A quiz has more to it than fields.
  if (props.form.id === 'quiz') return <Suspense fallback={null}><QuizEditor base={props.base} onClose={props.onClose} onSaved={props.onSaved} /></Suspense>;
  return <FormDialog {...props} />;
}

function FormDialog({ form, base, initial: start, relays, onClose, onSaved }: {
  form: LibraryForm;
  /** One's own item being edited. */
  base?: NostrEvent;
  /** What the fields start with, when nothing is being edited. */
  initial?: Values;
  /** Relays to publish to as well. */
  relays?: string[];
  onClose: () => void;
  onSaved?: (event: NostrEvent) => void;
}) {
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const publish = usePublishLibrary();
  const upload = useUploadFile();
  const { toast } = useToast();
  const [initial] = useState<Values>(() => ({
    ...Object.fromEntries(form.fields.filter((field) => field.options).map((field) => [field.id, field.options![0].value])),
    ...(form.fields.some((field) => field.type === 'colors') && { colors: '#F59E0B,#FBBF24,#B45309' }),
    ...(base && form.read ? form.read(base) : start),
  }));
  const [values, setValues] = useState(initial);
  const [folder, setFolder] = useState<File[]>([]);
  const [uploading, setUploading] = useState<string>();
  const [progress, setProgress] = useState<number>();
  const picker = useRef<HTMLInputElement>(null);
  const picking = useRef<Field>(undefined);
  const prefix = useId();
  const busy = publish.isPending || progress !== undefined;
  const discard = useDiscardPrompt(folder.length > 0 || JSON.stringify(values) !== JSON.stringify(initial), onClose);
  const set = (id: string, value: string) => setValues((current) => ({ ...current, [id]: value }));
  const ready = !uploading && form.fields.every((field) => !field.required || (field.type === 'folder' ? folder.length > 0 : !!values[field.id]?.trim()));
  const failed = (title: string) => (error: unknown) => toast({ title, description: error instanceof Error ? error.message : undefined, variant: 'destructive' });

  const pick = (field: Field) => {
    const input = picker.current;
    if (!input) return;
    picking.current = field;
    input.accept = field.type === 'image' ? 'image/*' : field.type === 'audio' ? 'audio/*' : field.accept ?? '';
    input.multiple = field.type === 'folder';
    input.webkitdirectory = field.type === 'folder';
    input.click();
  };

  const picked = async (files: File[]) => {
    const field = picking.current;
    if (!field || !files.length) return;
    if (field.type === 'folder') return setFolder(files.filter((file) => sitePath(file)));
    setUploading(field.id);
    try {
      const tags = await upload.mutateAsync(files[0]);
      const url = sanitizeUrl(tags.find(([name]) => name === 'url')?.[1]);
      if (!url) throw new Error(t('The upload server returned an invalid media link.'));
      set(field.id, url);
      if (field.type === 'file') {
        set(`${field.id}:hash`, tags.find(([name]) => name === 'x')?.[1] ?? '');
        set(`${field.id}:size`, String(files[0].size));
      }
    } catch (error) {
      failed(t('Upload failed'))(error);
    } finally {
      setUploading(undefined);
    }
  };

  /** A site's files go up as they are: pictures made smaller would no longer be the files the page names. */
  const uploadSite = async (): Promise<SiteFile[]> => {
    if (folder.length > MAX_SITE_FILES) throw new Error(tf('At most {n} files.', { n: MAX_SITE_FILES }));
    if (folder.some((file) => file.size > MAX_SITE_FILE)) throw new Error(t('A file is bigger than 25 MB.'));
    const servers = getEffectiveBlossomServers(config.blossomServerMetadata, config.useAppBlossomServers);
    if (!servers.length || !user) throw new Error(t('No Blossom servers configured'));
    const uploader = new BlossomUploader({ servers, signer: user.signer });
    const files: SiteFile[] = [];
    for (const [index, file] of folder.entries()) {
      setProgress(index);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
      const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
      const tags = await uploader.upload(file);
      const stored = tags.find(([name]) => name === 'x')?.[1];
      if (stored && stored !== hash) throw new Error(t('The upload server changed a file.'));
      files.push({ path: sitePath(file)!, hash });
    }
    return files;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy || !user) return;
    try {
      const context = { base, pubkey: user.pubkey };
      const site = folder.length ? await uploadSite() : undefined;
      const saved = await publish.mutateAsync({ template: form.build(values, { ...context, site }), base, relays });
      onClose();
      if (onSaved) onSaved(saved);
      else toast({ title: t('Saved') });
    } catch (error) {
      failed(t('Could not save'))(error);
    } finally {
      setProgress(undefined);
    }
  };

  const locate = (field: Field) => navigator.geolocation?.getCurrentPosition(
    ({ coords }) => set(field.id, `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`),
    () => toast({ title: t('Could not find your location'), variant: 'destructive' }), { enableHighAccuracy: true, timeout: 15_000 },
  );

  const control = (field: Field, first: boolean) => {
    const id = `${prefix}${field.id}`;
    const value = values[field.id] ?? '';
    const common = {
      id, value, placeholder: field.placeholder, required: field.required, autoFocus: first, dir: field.ltr ? 'ltr' as const : 'auto' as const,
      'aria-describedby': field.hint ? `${id}-hint` : undefined,
    };
    switch (field.type) {
      case 'choice':
        return <Combobox id={id} value={value} options={field.options ?? []} onValueChange={(next) => set(field.id, next)} />;
      case 'long':
        return <Textarea {...common} rows={field.id === 'content' && form.id === 'wiki' ? 12 : 4} onChange={(event) => set(field.id, event.target.value)} />;
      case 'code':
        return <Textarea {...common} dir="ltr" rows={8} spellCheck={false} className="font-mono text-sm" onChange={(event) => set(field.id, event.target.value)} />;
      case 'folder':
        return (
          <Button id={id} type="button" variant="outline" className="w-full justify-start" onClick={() => pick(field)}>
            <FolderOpen /> {folder.length ? tf('{n} files', { n: folder.length }) : t('Choose a folder')}
          </Button>
        );
      case 'song':
        return <OcarinaField id={id} value={value} onChange={(next) => set(field.id, next)} />;
      case 'colors':
        return <ColorField id={id} value={value} onChange={(next) => set(field.id, next)} />;
      case 'file':
      case 'image':
      case 'audio':
        return (
          <div className="flex items-center gap-2">
            {field.type === 'image' && sanitizeUrl(value) && <BlobImage src={value} variant="avatar" className="size-10 shrink-0 overflow-hidden rounded-lg bg-muted" />}
            <Input {...common} dir="ltr" placeholder="https://" className="min-w-0 flex-1" onChange={(event) => {
              set(field.id, event.target.value);
              // Said about the file chosen before, not about this address.
              if (field.type === 'file') { set(`${field.id}:hash`, ''); set(`${field.id}:size`, ''); }
            }} />
            {value && !uploading
              ? <Button type="button" variant="outline" size="icon" aria-label={t('Clear')} onClick={() => set(field.id, '')}><X /></Button>
              : <Button type="button" variant="outline" size="icon" aria-label={t('Upload')} disabled={!!uploading} onClick={() => pick(field)}>{uploading === field.id ? <Loader2 className="motion-safe:animate-spin" /> : <Upload />}</Button>}
          </div>
        );
      case 'place':
        return (
          <div className="flex items-center gap-2">
            <Input {...common} className="min-w-0 flex-1" onChange={(event) => set(field.id, event.target.value)} />
            <Button type="button" variant="outline" size="icon" aria-label={t('Use my location')} onClick={() => locate(field)}><LocateFixed /></Button>
          </div>
        );
      default:
        return <Input {...common} maxLength={field.ltr ? 4000 : 300} onChange={(event) => set(field.id, event.target.value)} />;
    }
  };

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open && !busy) discard.close(); }}>
        <DialogContent>
          <form onSubmit={(event) => void submit(event)} className="contents">
            <DialogHeader>
              <DialogTitle>{form.title}</DialogTitle>
              <DialogDescription>{t('Anyone on Nostr can see it.')}</DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-4">
              <input ref={picker} type="file" hidden onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = '';
                void picked(files);
              }} />
              {form.fields.map((field, index) => (
                <div key={field.id} className="space-y-2">
                  <Label htmlFor={`${prefix}${field.id}`}>
                    {field.label} {!field.required && field.type !== 'choice' && <span className="font-normal text-muted-foreground">{t('(optional)')}</span>}
                  </Label>
                  {control(field, index === 0)}
                  {field.hint && <p id={`${prefix}${field.id}-hint`} className="text-sm text-muted-foreground">{field.hint}</p>}
                </div>
              ))}
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={discard.close}>{t('Cancel')}</Button>
              <Button type="submit" disabled={!ready || busy}>
                {busy && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
                {progress !== undefined && folder.length ? tf('Uploading {n} of {total}', { n: Math.min(progress + 1, folder.length), total: folder.length }) : base ? t('Save') : form.submit}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {discard.prompt}
    </>
  );
}
