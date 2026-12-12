/// <reference types="vite/client" />

/** Build identifier, also written to /version.json (see vite.config.ts). */
declare const __APP_VERSION__: string;
/** The version number, like 1.0.3. Empty when git has no release tag. */
declare const __APP_RELEASE__: string;
declare const __APP_COMMIT__: string;
declare const __APP_BUILT_AT__: string;

interface ImportMetaEnv {
  /** Isolated HTTPS origin serving the anonymous assistant embed. */
  readonly VITE_ASSISTANT_ORIGIN?: string;
  /** Base URL of the nostr.buzz push server (see push-server/README.md). */
  readonly VITE_PUSH_SERVER_URL?: string;
  /** HTTPS origin of the CORD-07 broker for outgoing calls. */
  readonly VITE_CALL_BROKER_URL?: string;
  /** Domain for free name@domain addresses (NIP-05). Defaults to nostr.buzz. */
  readonly VITE_NIP05_DOMAIN?: string;
  /** KLIPY app key for GIF search (src/lib/gifs.ts). Public; without it GIF search is hidden. */
  readonly VITE_KLIPY_APP_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** The smaller hls.js build (no subtitles or DRM) ships without its own types. */
declare module 'hls.js/light' {
  import Hls from 'hls.js';
  export default Hls;
}
