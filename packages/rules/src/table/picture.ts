/**
 * A picture travelling from a player to the GM's Trifold (ADR 0101): a player's character
 * picture, which becomes their PC's portrait and token art. The sender fits it; the GM's table
 * checks what it got against these limits and keeps the bytes as they came, never decoding them
 * in the main process: the console draws them, as it draws every picture.
 */

/** The long edge a picture is fitted to, as the GM's own token art is. */
export const PICTURE_EDGE = 512;

/** The most a picture may hold, so its message stays inside the socket's payload limit. */
export const PICTURE_BYTES = 180 * 1024;

/** What a picture may be, by its type, with the file extension the GM's Trifold gives it. */
export const PICTURE_TYPES = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
} as const;

export type PictureType = keyof typeof PICTURE_TYPES;

/** A picture as a table message carries it: its type and its bytes in base64. */
export interface TablePicture {
  type: PictureType;
  data: string;
}

/** The longest base64 text a picture of `PICTURE_BYTES` can be. */
export const PICTURE_BASE64_LENGTH = Math.ceil(PICTURE_BYTES / 3) * 4;

/**
 * What the bytes are by their first bytes, whatever they claim to be: PNG, JPEG or WebP, or null
 * for anything else.
 */
export function pictureTypeOf(bytes: Uint8Array): PictureType | null {
  const at = (i: number, ...want: number[]) => want.every((b, k) => bytes[i + k] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}
