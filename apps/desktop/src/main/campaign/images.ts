import { extname } from 'node:path';
import { nativeImage } from 'electron';
import { ulid } from 'ulid';
import type { SceneImage } from '@trifold/schema';
import type { LibraryStore } from '../library/LibraryStore';

/**
 * Scene image import (DESIGN.md §6.5): the original is copied into the campaign folder so the
 * campaign stays portable, and a display-size copy is written beside it for the TV. Both files
 * go through `LibraryStore`'s atomic write so a half-written image never shows up in a scene.
 */
/** Long edge of the copy the player window shows (DESIGN.md §6.5). */
export const DISPLAY_LONG_EDGE = 4096;
// Not WebP: Electron's nativeImage reads PNG and JPEG only (tried on Electron 42: a WebP comes
// back empty), and these pictures are decoded in main.
const ALLOWED = new Set(['.png', '.jpg', '.jpeg']);

/**
 * Copies an image into `campaigns/<slug>/images/` (so campaigns stay portable) and writes a
 * display-size JPEG beside it. Uses Electron's nativeImage: no native image dependency.
 */
export async function importSceneImage(
  store: LibraryStore,
  slug: string,
  sourcePath: string,
): Promise<SceneImage> {
  const ext = extname(sourcePath).toLowerCase();
  if (!ALLOWED.has(ext)) throw new Error('Supported images are PNG and JPG');
  const image = nativeImage.createFromPath(sourcePath);
  if (image.isEmpty()) throw new Error('That file could not be read as an image');
  const { width, height } = image.getSize();

  const id = ulid();
  const dir = `campaigns/${slug}/images`;
  const originalName = `${id}${ext === '.jpeg' ? '.jpg' : ext}`;
  const displayName = `${id}.display.jpg`;

  await store.importFile(sourcePath, `${dir}/${originalName}`);

  const scale = Math.min(1, DISPLAY_LONG_EDGE / Math.max(width, height));
  const display =
    scale < 1
      ? image.resize({
          width: Math.round(width * scale),
          height: Math.round(height * scale),
          quality: 'best',
        })
      : image;
  await store.writeBytes(`${dir}/${displayName}`, display.toJPEG(88));
  return { path: `images/${originalName}`, displayPath: `images/${displayName}`, width, height };
}
