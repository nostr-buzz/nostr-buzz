import { useEffect, useState } from 'react';

/**
 * Whether this is a phone or tablet with a camera on each side, so a button can turn the camera
 * around. A computer picks among its cameras in the settings instead. Checked while `active`.
 */
export function useCanFlipCamera(active: boolean) {
  const [cameras, setCameras] = useState<number>();
  const touch = typeof matchMedia === 'function' && matchMedia('(any-pointer: coarse)').matches;
  const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  const listable = !!media?.enumerateDevices;
  useEffect(() => {
    if (!active || !touch || !media || !listable) return;
    let current = true;
    const check = () => {
      void media.enumerateDevices().then(
        list => { if (current) setCameras(list.filter(device => device.kind === 'videoinput').length); },
        () => undefined,
      );
    };
    check();
    media.addEventListener('devicechange', check);
    return () => {
      current = false;
      media.removeEventListener('devicechange', check);
    };
  }, [active, touch, media, listable]);
  // A browser that can't list its cameras gets the button and finds out on the tap. The others show
  // it once the list says there are two, so it never flashes up on a device with one.
  return active && touch && (!listable || (cameras ?? 0) > 1);
}
