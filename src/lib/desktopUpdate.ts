/**
 * The desktop app's own new versions, offered by the site: the app finds one on GitHub, the site
 * shows it (DesktopUpdate), and on "Update" the app downloads it, puts it in place and restarts
 * into it. Only in desktop apps that offer this (window.nostrBuzzDesktop.update, from 1.0.4 on);
 * anywhere else nothing here does anything.
 */
import type { DesktopUpdateBridge, DesktopUpdateState } from '@/lib/desktop';

export interface DesktopUpdateSnapshot {
  /** Unknown until the app has answered once. */
  state?: DesktopUpdateState;
  /** Goes up each time something asks for the update dialog again, even after "Later". */
  asked: number;
}

const STAGES: readonly DesktopUpdateState['stage'][] = ['none', 'available', 'downloading', 'installing', 'failed'];
/** How often the download's progress is read. */
const WATCH_EVERY_MS = 250;

let snapshot: DesktopUpdateSnapshot = { asked: 0 };
const listeners = new Set<() => void>();
let watching: number | undefined;

function bridge(): DesktopUpdateBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  const update = window.nostrBuzzDesktop?.update;
  return update && typeof update.check === 'function' && typeof update.install === 'function' ? update : undefined;
}

/** True in a desktop app that can update itself from here. */
export function canUpdateDesktopApp(): boolean {
  return bridge() !== undefined;
}

function parse(value: unknown): DesktopUpdateState | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { current, available, stage, progress } = value as Record<string, unknown>;
  const known = STAGES.find((name) => name === stage);
  if (!known || typeof current !== 'string') return undefined;
  return {
    current,
    available: typeof available === 'string' ? available : null,
    stage: known,
    progress: typeof progress === 'number' && Number.isFinite(progress) ? Math.min(Math.max(progress, 0), 1) : null,
  };
}

function publish(next: DesktopUpdateSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

export function subscribeDesktopUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getDesktopUpdate = (): DesktopUpdateSnapshot => snapshot;

async function ask(call: (update: DesktopUpdateBridge) => Promise<unknown>): Promise<DesktopUpdateState | undefined> {
  const update = bridge();
  if (!update) return undefined;
  try {
    const state = parse(await call(update));
    if (state) publish({ ...snapshot, state });
  } catch {
    // The app didn't answer (an older app, say): keep what is known.
  }
  return snapshot.state;
}

const working = (state: DesktopUpdateState | undefined) => state?.stage === 'downloading' || state?.stage === 'installing';

/** Follows the download until the app restarts into the new version, or it fails. */
function watch() {
  if (watching !== undefined) return;
  watching = window.setInterval(() => {
    void ask((update) => update.state()).then((state) => {
      if (!working(state) && watching !== undefined) {
        window.clearInterval(watching);
        watching = undefined;
      }
    });
  }, WATCH_EVERY_MS);
}

/** Asks the app whether GitHub has a newer version of it. */
export function checkDesktopUpdate(): Promise<DesktopUpdateState | undefined> {
  return ask((update) => update.check());
}

/** Downloads the new version in the app, puts it in place and restarts the app. */
export async function installDesktopUpdate(): Promise<void> {
  if (working(await ask((update) => update.install()))) watch();
}

/** Opens the update dialog again, even for a version put off with "Later". */
export function showDesktopUpdate(): void {
  publish({ ...snapshot, asked: snapshot.asked + 1 });
}
