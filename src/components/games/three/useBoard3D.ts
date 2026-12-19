import { useEffect, useRef, useState } from 'react';

import type { BoardStage } from './stage';

export interface BoardScene {
  readonly stage: BoardStage;
  dispose(): void;
}

/**
 * Builds a 3D board on a canvas and takes it down again. `flat` turns true when the device
 * cannot draw it (no WebGL, or the GPU was taken away): the caller then shows its flat board.
 */
export function useBoard3D<S extends BoardScene>(create: (canvas: HTMLCanvasElement) => S) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maker = useRef(create);
  const [scene, setScene] = useState<S>();
  const [flat, setFlat] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let made: S;
    try {
      made = maker.current(canvas);
    } catch {
      // No WebGL on this device: known only once the canvas is there to try.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFlat(true);
      return;
    }
    made.stage.onLost = () => setFlat(true);
    setScene(made);
    return () => {
      setScene(undefined);
      made.dispose();
    };
  }, []);

  return { canvasRef, scene, flat };
}
