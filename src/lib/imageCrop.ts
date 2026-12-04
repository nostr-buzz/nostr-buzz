import { t } from '@/lib/i18n';
/** The part of the source image to keep, in source pixels. */
export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

function canEncodeWebp(): boolean {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    return canvas.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    return false;
  }
}

/**
 * Cut `rect` out of `image` and save it at `width` × `height` (never larger than the source allows).
 * WebP keeps transparency where the browser can encode it; otherwise JPEG on white.
 */
export async function cropImage(image: HTMLImageElement, rect: CropRect, width: number, height: number, name: string): Promise<File> {
  const factor = Math.min(1, rect.sw / width);
  const outWidth = Math.max(1, Math.round(width * factor));
  const outHeight = Math.max(1, Math.round(height * factor));
  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error(t("This browser can't edit images."));
  const webp = canEncodeWebp();
  if (!webp) {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, outWidth, outHeight);
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, outWidth, outHeight);
  const type = webp ? 'image/webp' : 'image/jpeg';
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  if (!blob) throw new Error(t("Couldn't prepare the image."));
  return new File([blob], `${name}.${webp ? 'webp' : 'jpg'}`, { type });
}
