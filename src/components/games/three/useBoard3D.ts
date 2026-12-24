import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { BoardStage } from './stage';

export interface BoardScene {
  readonly stage: BoardStage;
  dispose(): void;
}

const VIEW_KEY = 'nostr-buzz:game-view';
const viewListeners = new Set<() => void>();

/** Whether boards are drawn flat. Unless the person chose, a phone gets flat boards: the 3D ones are too small to read there. */
function wantsFlat(): boolean {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === 'flat') return true;
    if (saved === '3d') return false;
  } catch {
    // Storage blocked: the device decides.
  }
  return window.matchMedia('(pointer: coarse), (max-width: 639px)').matches;
}

function watchView(listener: () => void) {
  viewListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    viewListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** Flat (2D) boards or 3D ones, as chosen on this device. */
export function useFlatBoards(): boolean {
  return useSyncExternalStore(watchView, wantsFlat, () => false);
}

export function setFlatBoards(flat: boolean): void {
  try {
    localStorage.setItem(VIEW_KEY, flat ? 'flat' : '3d');
  } catch {
    // Not remembered: nothing else to do.
  }
  for (const listener of viewListeners) listener();
}

/**
 * Builds a 3D board on a canvas and takes it down again. `flat` is true when the person asked
 * for flat boards, or the device cannot draw the 3D one (no WebGL, or the GPU was taken away):
 * the caller then shows its flat board.
 */
export function useBoard3D<S extends BoardScene>(create: (canvas: HTMLCanvasElement) => S) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maker = useRef(create);
  useEffect(() => {
    maker.current = create;
  });
  const [scene, setScene] = useState<S>();
  const [failed, setFailed] = useState(false);
  const asked = useFlatBoards();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (asked || !canvas) return;
    let made: S;
    try {
      made = maker.current(canvas);
    } catch {
      // No WebGL on this device: known only once the canvas is there to try.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFailed(true);
      return;
    }
    made.stage.onLost = () => setFailed(true);
    setScene(made);
    return () => {
      setScene(undefined);
      made.dispose();
    };
  }, [asked]);

  return { canvasRef, scene, flat: asked || failed };
}
