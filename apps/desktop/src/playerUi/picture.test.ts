import { PICTURE_BYTES } from '@trifold/rules';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitTablePicture } from './picture';

/**
 * A fake canvas: each `toBlob` gives `size(type, quality, width)` bytes of the type asked for, or
 * the type `answer` says when the browser would hand back something else.
 */
let size: (type: string, quality: number | undefined, width: number) => number;
let answer: (type: string) => string = (type) => type;
const close = vi.fn();
const bitmap = (width: number, height: number) =>
  ({ width, height, close }) as unknown as ImageBitmap;

beforeEach(() => {
  close.mockClear();
  answer = (type) => type;
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => bitmap(2000, 1000)),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    imageSmoothingQuality: 'low',
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done: BlobCallback,
    type?: string,
    quality?: number,
  ) {
    const bytes = new Uint8Array(size(type ?? 'image/png', quality, this.width));
    done(new Blob([bytes], { type: answer(type ?? 'image/png') }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('fitTablePicture (ADR 0101)', () => {
  it('sends a PNG no larger than the long edge when one fits', async () => {
    size = () => 1000;
    const picture = await fitTablePicture(new Blob(['x']), 512);
    expect(picture).toMatchObject({ type: 'image/png', width: 512, height: 256 });
    expect(atob(picture!.data)).toHaveLength(1000);
    expect(close).toHaveBeenCalled();
  });

  it('falls back to WebP, then smaller, when a PNG is over the byte cap', async () => {
    // PNG and the first two WebP tries are too large; the half-size one fits.
    size = (type, _quality, width) =>
      type === 'image/webp' && width <= 256 ? 100 : PICTURE_BYTES + 1;
    const picture = await fitTablePicture(new Blob(['x']), 512);
    expect(picture).toMatchObject({ type: 'image/webp', width: 256, height: 128 });
  });

  it('gives nothing when the browser hands back a PNG for WebP and the PNG is too large', async () => {
    size = () => PICTURE_BYTES + 1;
    answer = () => 'image/png';
    expect(await fitTablePicture(new Blob(['x']), 512)).toBeNull();
    expect(close).toHaveBeenCalled();
  });

  it('sends a JPEG from a browser that cannot write WebP, as Safari on an iPhone', async () => {
    // A photo: far over the cap as PNG, and the browser hands back a PNG for WebP.
    size = (type) => (type === 'image/jpeg' ? 90_000 : PICTURE_BYTES * 4);
    answer = (type) => (type === 'image/webp' ? 'image/png' : type);
    const picture = await fitTablePicture(new Blob(['x']), 1024);
    expect(picture).toMatchObject({ type: 'image/jpeg', width: 1024, height: 512 });
  });

  it('decodes a photo too large to hold at full size at twice the edge instead', async () => {
    const decode = vi.fn(async (_blob: Blob, options?: ImageBitmapOptions) => {
      if (!options) throw new Error('out of memory');
      return bitmap(options.resizeWidth!, options.resizeWidth! / 2);
    });
    vi.stubGlobal('createImageBitmap', decode);
    size = () => 1000;
    const picture = await fitTablePicture(new Blob(['x']), 512);
    expect(decode).toHaveBeenLastCalledWith(expect.any(Blob), {
      resizeWidth: 1024,
      resizeQuality: 'high',
    });
    expect(picture).toMatchObject({ type: 'image/png', width: 512, height: 256 });
  });

  it('gives nothing for a file it cannot read', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => Promise.reject(new Error('not a picture'))),
    );
    size = () => 10;
    expect(await fitTablePicture(new Blob(['x']), 512)).toBeNull();
  });
});
