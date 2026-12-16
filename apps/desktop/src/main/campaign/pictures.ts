import { basename, extname } from 'node:path';
import { nativeImage, type NativeImage } from 'electron';
import { ulid } from 'ulid';
import type { NotePicture } from '@trifold/api';
import type { LibraryStore } from '../library/LibraryStore';

/**
 * Pictures put into a note (DESIGN.md §6.3, §10 item 65): shrunk on the way in and copied into
 * the campaign's `images/`, which goes with campaign export, Duplicate and backups as scene images
 * do. `fitPicture` is the shrinking any later picture upload can share.
 */

/** Long edge of a note's picture: room for a world map on a large screen, not the print scan. */
export const NOTE_PICTURE_LONG_EDGE = 2048;

// Not WebP: Electron's nativeImage reads PNG and JPEG only (tried on Electron 42: a WebP comes
// back empty), and these pictures are decoded in main.
const READABLE = new Set(['.png', '.jpg', '.jpeg']);

/** True when any pixel is not fully opaque (a BGRA bitmap's every fourth byte). */
export function hasTransparency(bitmap: Uint8Array): boolean {
  for (let i = 3; i < bitmap.length; i += 4) if (bitmap[i]! < 255) return true;
  return false;
}

/**
 * The picture no larger than `longEdge` on its long edge, never enlarged: PNG when it has
 * transparency, JPEG otherwise, so a photo or a scanned map stays small.
 */
export function fitPicture(
  image: NativeImage,
  longEdge: number,
): { bytes: Buffer; ext: '.png' | '.jpg'; width: number; height: number } {
  const { width, height } = image.getSize();
  const scale = Math.min(1, longEdge / Math.max(width, height));
  const fitted =
    scale < 1
      ? image.resize({
          width: Math.max(1, Math.round(width * scale)),
          height: Math.max(1, Math.round(height * scale)),
          quality: 'best',
        })
      : image;
  const size = fitted.getSize();
  return hasTransparency(fitted.toBitmap())
    ? { bytes: fitted.toPNG(), ext: '.png', ...size }
    : { bytes: fitted.toJPEG(88), ext: '.jpg', ...size };
}

/** A picked file, or the bytes of a pasted or dropped one with the name it came with. */
export type PictureInput = { path: string } | { bytes: Uint8Array; name?: string };

/** "World map.png" → "World map": the picture's alt text, readable in the note's markdown. */
function altOf(name: string | undefined): string {
  if (!name) return '';
  return basename(name, extname(name))
    .replace(/[[\]\r\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function importNotePicture(
  store: LibraryStore,
  slug: string,
  input: PictureInput,
  /** The campaign folder it goes in: a note's `images/`, or a message's (ADR 0103). */
  folder = 'images',
  /** The long edge it is fitted to. */
  longEdge = NOTE_PICTURE_LONG_EDGE,
): Promise<NotePicture & { bytes: number }> {
  let image: NativeImage;
  let name: string | undefined;
  if ('path' in input) {
    if (!READABLE.has(extname(input.path).toLowerCase())) {
      throw new Error('Supported pictures are PNG and JPG');
    }
    image = nativeImage.createFromPath(input.path);
    name = basename(input.path);
  } else {
    image = nativeImage.createFromBuffer(Buffer.from(input.bytes));
    name = input.name;
  }
  if (image.isEmpty()) throw new Error('That file could not be read as a picture');
  const fitted = fitPicture(image, longEdge);
  const path = `${folder}/${ulid()}${fitted.ext}`;
  await store.writeBytes(`campaigns/${slug}/${path}`, fitted.bytes);
  return {
    path,
    alt: altOf(name),
    width: fitted.width,
    height: fitted.height,
    bytes: fitted.bytes.length,
  };
}
