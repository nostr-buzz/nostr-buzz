import { useEffect, useRef, useState } from 'react';

import { BeeMark } from '@/components/brand/Brand';
import { cn } from '@/lib/utils';

import { BeeScene } from './beeScene';

export interface Bee3DProps {
  className?: string;
  /** Follow the cursor and buzz on click. */
  interactive?: boolean;
  /** Accessible name; the bee is decorative when omitted. */
  label?: string;
}

/**
 * A bee stays with its canvas while the canvas is in the document: a page put away (kept
 * mounted, hidden) and shown again keeps its bee instead of building WebGL anew. It goes once
 * the canvas leaves the document.
 */
const scenes = new WeakMap<HTMLCanvasElement, { scene: BeeScene; interactive: boolean }>();

/** WebGL canvas that hosts the animated 3D bee. Loaded lazily by <Bee3D />. */
export default function Bee3DCanvas({ className, interactive = false, label }: Bee3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [unsupported, setUnsupported] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let scene: BeeScene | undefined;
    let onScreen = true;
    let size: { width: number; height: number } | undefined;
    const sync = () => {
      if (!scene) return;
      if (onScreen && document.visibilityState === 'visible') scene.play();
      else scene.pause();
    };
    const show = (ready: BeeScene) => {
      scene = ready;
      if (size) scene.setSize(size.width, size.height);
      sync();
    };

    // Building WebGL is heavy: a new bee is made once the page has painted, so showing a page
    // (or switching to it) is never held up by it. A kept one is ready at once.
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const kept = scenes.get(canvas);
    if (kept?.interactive === interactive) {
      show(kept.scene);
    } else {
      kept?.scene.dispose();
      scenes.delete(canvas);
      frame = requestAnimationFrame(() => {
        timer = setTimeout(() => {
          let made: BeeScene;
          try {
            made = new BeeScene(canvas, { interactive, reducedMotion });
          } catch (error) {
            // No WebGL on this device: fall back to the static logo bee.
            console.warn('3D bee unavailable', error);
            setUnsupported(true);
            return;
          }
          scenes.set(canvas, { scene: made, interactive });
          show(made);
        });
      });
    }

    const resize = new ResizeObserver(([entry]) => {
      size = { width: entry.contentRect.width, height: entry.contentRect.height };
      scene?.setSize(size.width, size.height);
    });
    resize.observe(container);

    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      sync();
    });
    visibility.observe(container);
    document.addEventListener('visibilitychange', sync);

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      resize.disconnect();
      visibility.disconnect();
      document.removeEventListener('visibilitychange', sync);
      const shown = scene;
      shown?.pause();
      queueMicrotask(() => {
        if (!shown || canvas.isConnected) return;
        shown.dispose();
        scenes.delete(canvas);
      });
    };
  }, [interactive]);

  return (
    <div
      ref={containerRef}
      className={cn('relative', className)}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {unsupported ? (
        <BeeMark className="absolute inset-0 size-full p-[14%]" />
      ) : (
        <canvas ref={canvasRef} className={cn('absolute inset-0 size-full', interactive && 'cursor-pointer')} />
      )}
    </div>
  );
}
