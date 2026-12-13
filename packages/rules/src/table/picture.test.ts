import { describe, expect, it } from 'vitest';
import { PICTURE_BASE64_LENGTH, PICTURE_BYTES, pictureTypeOf } from './picture';

describe('a picture from a player (ADR 0101)', () => {
  const bytes = (...head: number[]) => Uint8Array.from([...head, ...new Array<number>(16).fill(0)]);

  it('knows PNG, JPEG and WebP by their first bytes, and nothing else', () => {
    expect(pictureTypeOf(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
    expect(pictureTypeOf(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    const webp = bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50);
    expect(pictureTypeOf(webp)).toBe('image/webp');
    // RIFF that is not WebP, SVG text, a GIF and nothing at all.
    expect(
      pictureTypeOf(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45)),
    ).toBeNull();
    expect(pictureTypeOf(Uint8Array.from('<svg/>', (ch) => ch.charCodeAt(0)))).toBeNull();
    expect(pictureTypeOf(bytes(0x47, 0x49, 0x46, 0x38))).toBeNull();
    expect(pictureTypeOf(new Uint8Array())).toBeNull();
  });

  it('allows base64 text just long enough for the largest picture', () => {
    // Four characters for every three bytes, the last group padded.
    expect(PICTURE_BASE64_LENGTH).toBe(4 * Math.ceil(PICTURE_BYTES / 3));
    expect(PICTURE_BASE64_LENGTH).toBe(245_760);
  });
});
