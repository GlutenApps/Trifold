import { PICTURE_BYTES, PICTURE_EDGE, type PictureType, type TablePicture } from '@trifold/rules';

/**
 * A picture made ready to send to the GM's table (ADR 0101): drawn no larger than
 * `PICTURE_EDGE` on its long edge, as a PNG when that fits in `PICTURE_BYTES`, else as WebP,
 * which keeps transparency at a fraction of the size, else as JPEG for a browser that cannot
 * write WebP (Safari on iPhone and iPad), smaller still if it must. Null when it cannot be read
 * or made small enough. A player's Trifold sends its character's picture this
 * way; the phone page can fit a photo the same way before it sends one.
 */
export async function fitTablePicture(
  picture: Blob,
  /** The long edge: a character picture's `PICTURE_EDGE`, or a message's (ADR 0103). */
  longEdge: number = PICTURE_EDGE,
): Promise<(TablePicture & { width?: number; height?: number }) | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(picture);
  } catch {
    // A camera photo decoded at full size can be more than a phone will hold: decoded at twice
    // the edge instead, it is still larger than anything drawn from it.
    try {
      bitmap = await createImageBitmap(picture, {
        resizeWidth: longEdge * 2,
        resizeQuality: 'high',
      });
    } catch {
      return null;
    }
  }
  try {
    const tries: Array<[PictureType, number, number?]> = [
      ['image/png', longEdge],
      ['image/webp', longEdge, 0.85],
      ['image/webp', longEdge, 0.7],
      // A browser that cannot write WebP hands back a PNG for it; JPEG every browser writes.
      ['image/jpeg', longEdge, 0.85],
      ['image/webp', longEdge / 2, 0.8],
      ['image/jpeg', longEdge / 2, 0.8],
    ];
    for (const [type, edge, quality] of tries) {
      const drawn = await draw(bitmap, edge, type, quality);
      if (drawn && drawn.bytes.length <= PICTURE_BYTES) {
        return { type, data: toBase64(drawn.bytes), width: drawn.width, height: drawn.height };
      }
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
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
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
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    width: canvas.width,
    height: canvas.height,
  };
}

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}
