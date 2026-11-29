/// <reference types="vite/client" />

/** Build identifier, also written to /version.json (see vite.config.ts). */
declare const __APP_VERSION__: string;
declare const __APP_BUILT_AT__: string;

interface ImportMetaEnv {
  /** Base URL of the nostr.buzz push server (see push-server/README.md). */
  readonly VITE_PUSH_SERVER_URL?: string;
  /** Domain for free name@domain addresses (NIP-05). Defaults to nostr.buzz. */
  readonly VITE_NIP05_DOMAIN?: string;
  /** Breez API key for the built-in wallet (free from breez.technology). Without it, the built-in wallet is hidden. */
  readonly VITE_BREEZ_API_KEY?: string;
  /** Own domain for Lightning addresses (CNAME to breez.tips, allowed by Breez). Defaults to breez.tips. */
  readonly VITE_BREEZ_LNURL_DOMAIN?: string;
  /** "regtest" runs the built-in wallet on the Spark test network (play money). */
  readonly VITE_BREEZ_NETWORK?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
