import { PICTURE_BYTES, PICTURE_EDGE, type PictureType, type TablePicture } from '@trifold/rules';

/**
 * A picture made ready to send to the GM's table (ADR 0101): drawn no larger than
 * `PICTURE_EDGE` on its long edge, as a PNG when that fits in `PICTURE_BYTES`, else as WebP,
 * which keeps transparency at a fraction of the size, smaller still if it must. Null when it
 * cannot be read or made small enough. A player's Trifold sends its character's picture this
 * way; the phone page can fit a photo the same way before it sends one.
 */
export async function fitTablePicture(picture: Blob): Promise<TablePicture | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(picture);
  } catch {
    return null;
  }
  try {
    const tries: Array<[PictureType, number, number?]> = [
      ['image/png', PICTURE_EDGE],
      ['image/webp', PICTURE_EDGE, 0.85],
      ['image/webp', PICTURE_EDGE / 2, 0.8],
    ];
    for (const [type, edge, quality] of tries) {
      const bytes = await draw(bitmap, edge, type, quality);
      if (bytes && bytes.length <= PICTURE_BYTES) return { type, data: toBase64(bytes) };
    }
    return null;
  } finally {
    bitmap.close();
  }
}

async function draw(
  bitmap: ImageBitmap,
  edge: number,
  type: PictureType,
  quality?: number,
): Promise<Uint8Array | null> {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));
  // A browser that cannot write WebP hands back a PNG instead: not what was asked for.
  if (!blob || blob.type !== type) return null;
  return new Uint8Array(await blob.arrayBuffer());
}

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}
