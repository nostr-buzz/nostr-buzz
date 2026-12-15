import { Globe, X } from 'lucide-react';
import { t } from '@/lib/i18n';
import { useEffect, useRef, useState } from 'react';

function isolatedOrigin(configured?: string) {
  if (!configured) return;
  try {
    const url = new URL(configured);
    const local = import.meta.env.DEV && ['localhost', '127.0.0.1'].includes(url.hostname);
    if (
      (url.protocol === 'https:' || (local && url.protocol === 'http:')) &&
      !url.username &&
      !url.password &&
      url.origin !== window.location.origin
    )
      return url.origin;
  } catch {
    /* An incomplete configuration leaves the launcher off. */
  }
}

export function AssistantLauncher() {
  const origin = isolatedOrigin(import.meta.env.VITE_ASSISTANT_ORIGIN);
  const [name, setName] = useState('');
  const [used, setUsed] = useState(false);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const launcher = useRef<HTMLButtonElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const panel = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!origin) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    void fetch(origin + '/api/assistant/config', {
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((config) => {
        if (config?.enabled === true && typeof config.name === 'string') setName(config.name.slice(0, 80));
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [origin]);

  useEffect(() => {
    if (!used || !origin) return;
    const dialog = panel.current;
    const viewport = window.visualViewport;
    const mobile = window.matchMedia('(max-width: 639px)');
    const resize = () => {
      if (!dialog) return;
      if (mobile.matches && viewport) {
        dialog.style.setProperty('--assistant-height', viewport.height + 'px');
        dialog.style.setProperty('--assistant-top', viewport.offsetTop + 'px');
      }
      if (!open) {
        dialog.close();
        launcher.current?.focus({ preventScroll: true });
        return;
      }
      if (dialog.open && dialog.matches(':modal') === mobile.matches) return;
      if (dialog.open) dialog.close();
      if (mobile.matches) dialog.showModal();
      else dialog.show();
    };
    const theme = () =>
      frame.current?.contentWindow?.postMessage(
        {
          type: 'nostr-ai:display',
          open,
          expanded,
          mobile: mobile.matches,
          dark: document.documentElement.classList.contains('dark'),
        },
        origin,
      );
    const receive = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      switch (event.data?.type) {
        case 'nostr-ai:ready':
          setReady(true);
          setUnavailable(false);
          theme();
          break;
        case 'nostr-ai:minimize':
          setOpen(false);
          launcher.current?.focus();
          break;
        case 'nostr-ai:expand':
          setExpanded((value) => !value);
          break;
      }
    };
    resize();
    theme();
    const observer = new MutationObserver(theme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('message', receive);
    mobile.addEventListener('change', resize);
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', resize);
    return () => {
      observer.disconnect();
      window.removeEventListener('message', receive);
      mobile.removeEventListener('change', resize);
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
    };
  }, [origin, used, open, expanded]);

  useEffect(() => {
    if (!open || ready) return;
    const timeout = window.setTimeout(() => setUnavailable(true), 10000);
    return () => window.clearTimeout(timeout);
  }, [open, ready, attempt]);
  if (!origin || !name) return null;
  return (
    <>
      <button
        ref={launcher}
        type="button"
        hidden={open}
        aria-label={name}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setUsed(true);
          setOpen(true);
        }}
        className="fixed end-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 inline-flex h-12 items-center gap-2 rounded-full border border-amber-400 bg-amber-400 px-4 font-semibold text-stone-950 shadow-md hover:bg-amber-300 focus-visible:outline-2 max-md:bottom-[calc(var(--mobile-nav-offset)+1rem)] sm:end-6 md:bottom-6"
      >
        <Globe size={20} aria-hidden="true" />
        {name}
      </button>
      {used && (
        <dialog
          ref={panel}
          aria-label={name}
          onCancel={(event) => {
            event.preventDefault();
            setOpen(false);
            launcher.current?.focus();
          }}
          className={
            'fixed inset-auto end-5 bottom-5 z-50 m-0 w-[min(26rem,calc(100vw-2rem))] max-w-none overflow-hidden rounded-3xl border bg-background p-0 shadow-xl max-sm:inset-x-0 max-sm:top-[var(--assistant-top,0px)] max-sm:bottom-auto max-sm:h-[var(--assistant-height,100dvh)] max-sm:max-h-none max-sm:w-full max-sm:rounded-none max-sm:border-0 max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)] ' +
            (expanded
              ? 'sm:h-[min(48rem,calc(100dvh-2.5rem))] sm:w-[min(44rem,calc(100vw-2.5rem))]'
              : 'sm:h-[min(40rem,calc(100dvh-2.5rem))]')
          }
        >
          {!ready && (
            <div className="absolute inset-0 z-10 grid content-center justify-items-center gap-3 bg-background p-6 text-center">
              <p role="status">{unavailable ? t('Assistant unavailable') : t('Loading…')}</p>
              {unavailable && (
                <button
                  type="button"
                  className="rounded-full border px-4 py-2"
                  onClick={() => {
                    setUnavailable(false);
                    setAttempt((n) => n + 1);
                  }}
                >
                  {t('Try again')}
                </button>
              )}
              <button
                type="button"
                aria-label={t('Close')}
                className="absolute end-2 top-2 grid size-11 place-items-center rounded-full"
                onClick={() => {
                  setOpen(false);
                  launcher.current?.focus();
                }}
              >
                <X size={18} />
              </button>
            </div>
          )}
          <iframe
            key={attempt}
            ref={frame}
            src={origin + '/assistant.html'}
            title={name}
            allow="microphone; clipboard-write"
            referrerPolicy="origin"
            sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            className="block h-full w-full border-0"
          />
        </dialog>
      )}
    </>
  );
}
