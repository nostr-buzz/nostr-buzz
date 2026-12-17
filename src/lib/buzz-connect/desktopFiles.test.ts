// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import type { DesktopReceivedFilesBridge } from '../desktop';

const script = readFileSync(new URL('../../../desktop/src-tauri/src/page.js', import.meta.url), 'utf8');

function bridgeFor(invoke: (command: string, args: Record<string, unknown>) => Promise<unknown>) {
  const fakeWindow: {
    __TAURI_INTERNALS__: { invoke: typeof invoke };
    nostrBuzzDesktop?: { receivedFiles: DesktopReceivedFilesBridge };
  } = { __TAURI_INTERNALS__: { invoke } };
  runInNewContext(script, { window: fakeWindow, Blob, EventTarget });
  return fakeWindow.nostrBuzzDesktop!.receivedFiles;
}

describe('desktop received file bridge', () => {
  it('streams bytes in order and reports success only after native finish', async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === 'received_save_begin') return '42';
      if (command === 'received_save_finish') return true;
    });
    const bridge = bridgeFor(invoke);
    const bytes = new Uint8Array(256 * 1024 + 2);
    bytes.set([0, 255], bytes.length - 2);
    expect(await bridge.save('photo.png', new Blob([bytes]))).toEqual({ id: '42', canOpen: true });
    expect(invoke).toHaveBeenNthCalledWith(1, 'received_save_begin', { name: 'photo.png', size: bytes.length });
    expect(invoke).toHaveBeenNthCalledWith(2, 'received_save_chunk', { id: '42', offset: 0, hex: '00'.repeat(256 * 1024) });
    expect(invoke).toHaveBeenNthCalledWith(3, 'received_save_chunk', { id: '42', offset: 256 * 1024, hex: '00ff' });
    expect(invoke).toHaveBeenNthCalledWith(4, 'received_save_finish', { id: '42' });
    await bridge.open('42');
    await bridge.reveal('42');
    expect(invoke).toHaveBeenNthCalledWith(5, 'received_open_saved', { id: '42', reveal: false });
    expect(invoke).toHaveBeenNthCalledWith(6, 'received_open_saved', { id: '42', reveal: true });
  });

  it('does not send data or report success if the Save As dialog is cancelled', async () => {
    const invoke = vi.fn(async () => null);
    const bridge = bridgeFor(invoke);
    expect(await bridge.save('photo.png', new Blob(['data']))).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('cancels a partial native write and propagates errors', async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === 'received_save_begin') return '99';
      if (command === 'received_save_chunk') throw new Error('Disk full');
    });
    const bridge = bridgeFor(invoke);
    await expect(bridge.save('photo.png', new Blob(['data']))).rejects.toThrow('Disk full');
    expect(invoke).toHaveBeenLastCalledWith('received_save_cancel', { id: '99' });
  });

  it('saves an empty verified file without sending an empty chunk', async () => {
    const invoke = vi.fn(async (command: string) => command === 'received_save_begin' ? '1' : false);
    expect(await bridgeFor(invoke).save('empty.txt', new Blob([]))).toEqual({ id: '1', canOpen: false });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith('received_save_finish', { id: '1' });
  });
});
