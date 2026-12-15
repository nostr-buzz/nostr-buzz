import { useSeoMeta } from '@unhead/react';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import { BeeMark } from '@/components/brand/Brand';
import { ResolveNip05Link } from '@/components/profile/ResolveNip05Link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { t } from '@/lib/i18n';
import { nostrLinkTarget } from '@/lib/nostrLinks';

const missingLink = 'No Nostr link found.';
const privateKey = 'This is a private key (nsec). Never share it.';

export default function OpenLinkPage() {
  const [params] = useSearchParams();
  const location = useLocation();
  useSeoMeta({ title: t('Open link · nostr.buzz') });

  const profile = params.get('profile');
  if (profile !== null && params.size === 1) return <ResolveNip05Link address={profile} />;
  if (location.search) {
    const targets = ['uri', 'url', 'text', 'title'].map(key => nostrLinkTarget(params.get(key) ?? ''));
    const secret = targets.some(target => target && 'secret' in target);
    const destination = targets.find(target => target !== undefined && 'path' in target);
    if (!secret && destination) return <Navigate replace to={destination.path} />;
    // Drop the original share from browser history, including any accidentally shared private key.
    return <Navigate replace to="/open" state={secret ? privateKey : missingLink} />;
  }
  const error = location.state === privateKey || location.state === missingLink ? location.state : '';
  return <OpenLinkForm key={location.key} initialError={error} />;
}

function OpenLinkForm({ initialError }: { initialError: string }) {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const [error, setError] = useState(initialError);
  const [registration, setRegistration] = useState('');

  function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = nostrLinkTarget(value);
    if (target && 'path' in target) {
      navigate(target.path);
    } else {
      if (target) setValue('');
      setError(target ? privateKey : missingLink);
    }
  }

  function register() {
    try {
      navigator.registerProtocolHandler('web+nostr', '/open?uri=%s');
      setRegistration('Your browser manages this choice in its protocol handler settings.');
    } catch {
      setRegistration('This browser could not register Buzz. You can still paste a link above.');
    }
  }

  return (
    <main className="chat-wallpaper flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-md rounded-3xl border bg-background p-6 text-center shadow-sm sm:p-8">
        <BeeMark className="mx-auto size-16" />
        <h1 className="mt-4 font-display text-3xl font-bold sm:text-4xl">{t('Open a Nostr link')}</h1>
        <form className="mt-6 space-y-2 text-start" onSubmit={open}>
          <label htmlFor="nostr-link" className="font-medium">{t('Paste a Nostr or njump link')}</label>
          <Input id="nostr-link" dir="auto" autoComplete="off" autoCapitalize="none" spellCheck={false}
            placeholder="nostr:…"
            className="h-12" value={value} onChange={event => { setValue(event.target.value); setError(''); }}
            aria-invalid={Boolean(error)} aria-describedby={error ? 'link-error' : undefined} />
          {error && <p id="link-error" role="alert" className="text-sm text-destructive">{t(error)}</p>}
          <Button type="submit" className="mt-2 h-12 w-full rounded-full" disabled={!value.trim()}>{t('Open in Buzz')}</Button>
        </form>
        {typeof navigator.registerProtocolHandler === 'function' && (
          <Button type="button" variant="link" className="mt-4 h-auto whitespace-normal" onClick={register}>
            {t('Use Buzz for web+nostr links')}
          </Button>
        )}
        {registration && <p role="status" className="mt-2 text-sm text-muted-foreground">{t(registration)}</p>}
        <Button asChild variant="ghost" className="mx-auto mt-2 flex w-fit rounded-full px-6">
          <Link to="/">{t('Back to chats')}</Link>
        </Button>
      </div>
    </main>
  );
}
