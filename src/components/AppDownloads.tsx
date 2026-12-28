import { Globe } from 'lucide-react';
import { useState, type ComponentType } from 'react';

import { AndroidIcon, AppleIcon, LinuxIcon, WindowsIcon } from '@/components/brand/PlatformIcons';
import {
  ANDROID_DOWNLOAD,
  DESKTOP_DOWNLOADS,
  DESKTOP_RELEASES_URL,
  desktopPlatform,
  WEBSITE_URL,
  type DesktopPlatform,
} from '@/lib/desktop';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface Place {
  id: DesktopPlatform | 'android' | 'web';
  name: string;
  detail: string;
  href: string;
  Icon: ComponentType<{ className?: string }>;
}

const PLACES: Place[] = [
  { id: 'mac', name: 'Mac', detail: 'macOS 12+', href: DESKTOP_DOWNLOADS.mac, Icon: AppleIcon },
  { id: 'windows', name: 'Windows', detail: 'Windows 10+', href: DESKTOP_DOWNLOADS.windows, Icon: WindowsIcon },
  { id: 'linux', name: 'Linux', detail: 'AppImage', href: DESKTOP_DOWNLOADS.linux, Icon: LinuxIcon },
  { id: 'android', name: 'Android', detail: 'APK', href: ANDROID_DOWNLOAD, Icon: AndroidIcon },
  { id: 'web', name: 'Web', detail: 'nostr.buzz', href: WEBSITE_URL, Icon: Globe },
];

/** The one of these places this device is. */
function thisDevice(): Place['id'] | undefined {
  return desktopPlatform() ?? (/Android/i.test(navigator.userAgent) ? 'android' : undefined);
}

/**
 * Everywhere nostr.buzz runs, in one row: the desktop and Android apps, each a direct download of its
 * latest version, and the site. On phones only the icons show. The one for this device
 * stands out.
 */
export function AppDownloads({ className, allDownloads = false }: { className?: string; allDownloads?: boolean }) {
  const [here] = useState(thisDevice);

  return (
    <div className={cn('flex flex-col items-center gap-2', className)}>
      <ul className="flex flex-nowrap items-center justify-center gap-2">
        {PLACES.map(({ id, name, detail, href, Icon }) => {
          const web = id === 'web';
          const label = web ? t('Web') : name;
          return (
            <li key={id}>
              <a
                href={href}
                {...(web ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                aria-label={web ? tf('Open {app}', { app: detail }) : tf('Download for {platform}', { platform: name })}
                title={`${label} · ${detail}`}
                className={cn(
                  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border bg-card text-sm font-medium text-foreground/80 shadow-xs transition',
                  'size-9 sm:w-auto sm:px-3.5',
                  'hover:border-amber-400/70 hover:bg-amber-400/10 hover:text-foreground',
                  'outline-none focus-visible:border-amber-500 focus-visible:ring-[3px] focus-visible:ring-amber-400/40',
                  id === here && 'border-amber-400/80 bg-amber-400/15 text-foreground',
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span className="hidden sm:inline">{label}</span>
              </a>
            </li>
          );
        })}
      </ul>
      {allDownloads && (
        <a
          href={DESKTOP_RELEASES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-sm text-xs text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-amber-400/40"
        >
          {t('All downloads')}
        </a>
      )}
    </div>
  );
}
