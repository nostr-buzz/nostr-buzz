// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { receivedImageType } from './receivedPreview';

describe('received file preview', () => {
  it('recognizes raster image bytes from the verified octet-stream', async () => {
    for (const [bytes, mime] of [
      [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/png'],
      [[0xff, 0xd8, 0xff], 'image/jpeg'],
      [[0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 'image/gif'],
      [[0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 'image/webp'],
    ] as const) {
      expect(await receivedImageType(new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }))).toBe(mime);
    }
  });

  it('does not preview active content, misleading MIME types or incomplete signatures', async () => {
    for (const blob of [
      new Blob(['<svg onload="alert(1)"/>'], { type: 'image/png' }),
      new Blob(['<html><script>evil()</script></html>']),
      new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])]),
      new Blob([]),
    ]) {
      expect(await receivedImageType(blob)).toBeUndefined();
    }
  });
});
