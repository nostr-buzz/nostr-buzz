/** Backgrounds behind a chat. All drawn in CSS (see index.css), in step with light and dark. */
export const CHAT_WALLPAPERS = ['honeycomb', 'plain', 'dots', 'lines', 'mint', 'sky', 'rose'] as const;
export type ChatWallpaper = (typeof CHAT_WALLPAPERS)[number];

/** What each is called on screen (keys for `t`). */
export const WALLPAPER_LABEL: Record<ChatWallpaper, string> = {
  honeycomb: 'Honeycomb',
  plain: 'Plain',
  dots: 'Dots',
  lines: 'Lines',
  mint: 'Mint green',
  sky: 'Sky',
  rose: 'Rose',
};

/** Currencies the wallet can show amounts in (the ones the price source quotes). */
export const FIAT_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'CHF', 'AUD', 'JPY'] as const;
export type FiatCurrency = (typeof FIAT_CURRENCIES)[number];
