import { type RefObject, useEffect } from 'react';

/** The upright end of the dialog's opening flip: flat to the eye, but still a 3D transform. */
const UPRIGHT = /^perspective\(\d+px\) rotate[XY]\(0deg\) scale\(1\)$/;

/**
 * Once the dialog has opened, drop its leftover 3D transform. Under one, map tiles are drawn
 * one by one and leave hairline seams between them.
 */
export function useFlatOnceOpen(inside: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let frame = 0;
    let tries = 0;
    const check = () => {
      // The portal mounts the dialog a moment after this effect runs.
      const element = inside.current?.closest<HTMLElement>('[data-slot="dialog-content"]');
      // Motion writes its styles again on every render, so a stylesheet rule keeps it flat (index.css).
      if (element && UPRIGHT.test(element.style.transform) && !element.getAnimations().some((animation) => animation.playState === 'running')) {
        element.setAttribute('data-flat', '');
      } else if (tries++ < 240) {
        frame = requestAnimationFrame(check);
      }
    };
    frame = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frame);
  }, [inside]);
}
