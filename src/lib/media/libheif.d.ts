/** The parts of libheif (LGPL-3.0) this app calls. */
declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  interface Pixels { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }
  interface HeifImage {
    get_width(): number;
    get_height(): number;
    display(target: Pixels, done: (shown: Pixels | null) => void): void;
  }
  export default function libheif(): { HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] } };
}
