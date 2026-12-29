import libheif from 'libheif-js/libheif-wasm/libheif-bundle.mjs';

/** Decodes one HEIC photo away from the page, which stays smooth meanwhile. */
self.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    const { HeifDecoder } = libheif();
    const [image] = new HeifDecoder().decode(new Uint8Array(data));
    if (!image) throw new Error('No picture');
    const width = image.get_width();
    const height = image.get_height();
    // A photo claiming to be larger than any camera makes would only fill the memory.
    if (!(width > 0 && height > 0 && width * height <= 120_000_000)) throw new Error('Bad size');
    image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (shown) => {
      if (shown) self.postMessage({ pixels: shown.data, width, height }, { transfer: [shown.data.buffer] });
      else self.postMessage(null);
    });
  } catch {
    self.postMessage(null);
  }
};
