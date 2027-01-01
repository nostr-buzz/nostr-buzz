import { Suspense } from 'react';

import { cn } from '@/lib/utils';

import type { Bee3DProps } from './Bee3DCanvas';
import { lazy } from '@/lib/lazy';

const Bee3DCanvas = lazy(() => import('./Bee3DCanvas'));

/**
 * Animated 3D nostr.buzz bee (flapping wings, blinking eyes, follows the cursor).
 * Reserves its space while three.js loads, then animates in.
 */
export function Bee3D(props: Bee3DProps) {
  return (
    <Suspense fallback={<div className={cn('relative', props.className)} aria-hidden="true" />}>
      <Bee3DCanvas {...props} />
    </Suspense>
  );
}
