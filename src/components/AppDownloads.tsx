import { ArrowUpRight, Download, Globe } from 'lucide-react';
import { useState, type ComponentType } from 'react';

import { AppleIcon, LinuxIcon, WindowsIcon } from '@/components/brand/PlatformIcons';
import {
  DESKTOP_DOWNLOADS,
  DESKTOP_RELEASES_URL,
  desktopPlatform,
  WEBSITE_URL,
  type DesktopPlatform,
} from '@/lib/desktop';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface Place {
  id: DesktopPlatform | 'web';
  name: string;
  detail: string;
  href: string;
  Icon: ComponentType<{ className?: string }>;
}

const PLACES: Place[] = [
  { id: 'mac', name: 'Mac', detail: 'macOS 12+', href: DESKTOP_DOWNLOADS.mac, Icon: AppleIcon },
  { id: 'windows', name: 'Windows', detail: 'Windows 10+', href: DESKTOP_DOWNLOADS.windows, Icon: WindowsIcon },
  { id: 'linux', name: 'Linux', detail: 'AppImage', href: DESKTOP_DOWNLOADS.linux, Icon: LinuxIcon },
  { id: 'web', name: 'Web', detail: 'nostr.buzz', href: WEBSITE_URL, Icon: Globe },
];

/**
 * Everywhere nostr.buzz runs: the desktop apps, each a direct download of its latest version,
 * and the site. The one for this computer stands out.
 */
export function AppDownloads({ className, allDownloads = false }: { className?: string; allDownloads?: boolean }) {
  const [here] = useState(desktopPlatform);

  return (
    <div className={className}>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {PLACES.map(({ id, name, detail, href, Icon }) => {
          const web = id === 'web';
          const mine = id === here;
          const Action = web ? ArrowUpRight : Download;
          return (
            <li key={id}>
              <a
                href={href}
                {...(web ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                aria-label={web ? tf('Open {app}', { app: detail }) : tf('Download for {platform}', { platform: name })}
                className={cn(
                  'group relative flex h-full flex-col items-center gap-1 rounded-2xl border bg-card px-3 pt-5 pb-4 text-center shadow-xs transition',
                  'hover:border-amber-400/70 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0',
                  'outline-none focus-visible:border-amber-500 focus-visible:ring-[3px] focus-visible:ring-amber-400/40',
                  mine && 'border-amber-400/80 ring-1 ring-amber-400/40',
                )}
              >
                <span
                  className={cn(
                    'mb-2 grid size-12 place-items-center rounded-xl bg-muted text-foreground transition-colors',
                    'group-hover:bg-amber-400 group-hover:text-stone-950 group-focus-visible:bg-amber-400 group-focus-visible:text-stone-950',
                    mine && 'bg-amber-400 text-stone-950',
                  )}
                >
                  <Icon className="size-6" />
                </span>
                <span className="font-display text-base leading-tight font-bold">{web ? t('Web') : name}</span>
                <span className="text-xs text-muted-foreground" dir="ltr">{detail}</span>
                <Action
                  aria-hidden="true"
                  className="absolute end-2.5 top-2.5 size-4 text-muted-foreground/60 transition-colors group-hover:text-amber-600 dark:group-hover:text-amber-400"
                />
              </a>
            </li>
          );
        })}
      </ul>
      {allDownloads && (
        <p className="mt-3 text-center text-sm">
          <a
            href={DESKTOP_RELEASES_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-amber-400/40"
          >
            {t('All downloads')}
          </a>
        </p>
      )}
    </div>
  );
}
