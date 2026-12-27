/** The app's icon on the home screen, dock and browser tab. The classic one is the brand's own. */
export const APP_ICONS = ['classic', 'white', 'sky', 'mint', 'rose'] as const;
export type AppIcon = (typeof APP_ICONS)[number];

/** What each is called on screen (keys for `t`). */
export const APP_ICON_LABEL: Record<AppIcon, string> = { classic: 'Classic', white: 'White', sky: 'Sky', mint: 'Mint', rose: 'Rose' };

/** Where an icon's files are: icon-512, icon-192, apple-touch-icon, favicon and its own manifest. */
const folder = (icon: AppIcon) => (icon === 'classic' ? '/icons' : `/icons/${icon}`);
export const appIconUrl = (icon: AppIcon) => `${folder(icon)}/icon-192.png`;

/** Points the page at the chosen icon. Browsers read these when the app is installed or updated. */
export function applyAppIcon(icon: AppIcon): void {
  const classic = icon === 'classic';
  const links: Record<string, string> = {
    icon: classic ? '/favicon.png' : `${folder(icon)}/favicon.png`,
    'apple-touch-icon': `${folder(icon)}/apple-touch-icon.png`,
    manifest: classic ? '/manifest.webmanifest' : `${folder(icon)}/manifest.webmanifest`,
  };
  for (const [rel, href] of Object.entries(links)) {
    const link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
    if (link && link.getAttribute('href') !== href) link.setAttribute('href', href);
  }
}
