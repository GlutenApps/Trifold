import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A stand-in for Electron's NativeImage: a size, a fill of one alpha, and what each encoding was
 * asked for, so the shrinking rules can be checked without Electron.
 */
interface FakeImage {
  width: number;
  height: number;
  alpha: number;
  empty?: boolean;
}
const made: FakeImage[] = [];
function fake(img: FakeImage) {
  return {
    isEmpty: () => !!img.empty,
    getSize: () => ({ width: img.width, height: img.height }),
    resize: ({ width, height }: { width: number; height: number }) =>
      fake({ ...img, width, height }),
    toBitmap: () => {
      const bytes = new Uint8Array(img.width * img.height * 4).fill(200);
      for (let i = 3; i < bytes.length; i += 4) bytes[i] = img.alpha;
      return Buffer.from(bytes);
    },
    toPNG: () => Buffer.from(`png ${img.width}x${img.height}`),
    toJPEG: (quality: number) => Buffer.from(`jpg ${img.width}x${img.height} q${quality}`),
  };
}
let next: FakeImage = { width: 1, height: 1, alpha: 255 };
vi.mock('electron', () => ({
  nativeImage: {
    createFromPath: () => {
      made.push(next);
      return fake(next);
    },
    createFromBuffer: () => {
      made.push(next);
      return fake(next);
    },
  },
}));

const { hasTransparency, importNotePicture, NOTE_PICTURE_LONG_EDGE } = await import('./pictures');

function store() {
  const written: Array<{ path: string; text: string }> = [];
  return {
    written,
    writeBytes: async (path: string, data: Uint8Array) => {
      written.push({ path, text: Buffer.from(data).toString() });
    },
  } as unknown as Parameters<typeof importNotePicture>[0] & { written: typeof written };
}

beforeEach(() => {
  made.length = 0;
});

describe('pictures in notes (DESIGN.md §6.3)', () => {
  it('finds transparency in any pixel', () => {
    expect(hasTransparency(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]))).toBe(false);
    expect(hasTransparency(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 254]))).toBe(true);
  });

  it('shrinks a large map to the long edge as a JPEG in the campaign images', async () => {
    next = { width: 8192, height: 4096, alpha: 255 };
    const s = store();
    const picture = await importNotePicture(s, 'silt', { path: '/maps/World map.png' });
    expect(picture).toMatchObject({
      alt: 'World map',
      width: NOTE_PICTURE_LONG_EDGE,
      height: 1024,
    });
    expect(picture.path).toMatch(/^images\/[0-9A-Z]{26}\.jpg$/);
    expect(s.written).toEqual([
      { path: `campaigns/silt/${picture.path}`, text: 'jpg 2048x1024 q88' },
    ]);
  });

  it('keeps a small picture its size, and as PNG when it has transparency', async () => {
    next = { width: 300, height: 400, alpha: 0 };
    const s = store();
    const picture = await importNotePicture(s, 'silt', {
      bytes: new Uint8Array([1]),
      name: 'Token [old].webp',
    });
    expect(picture).toMatchObject({ alt: 'Token old', width: 300, height: 400 });
    expect(picture.path).toMatch(/\.png$/);
    expect(s.written[0]!.text).toBe('png 300x400');
  });

  it('refuses a file it cannot read, and one of another kind before reading it', async () => {
    next = { width: 0, height: 0, alpha: 255, empty: true };
    await expect(
      importNotePicture(store(), 'silt', { bytes: new Uint8Array([0]) }),
    ).rejects.toThrow('That file could not be read as a picture');
    await expect(importNotePicture(store(), 'silt', { path: 'notes.pdf' })).rejects.toThrow(
      'Supported pictures are PNG, JPG and WebP',
    );
    expect(made).toHaveLength(1);
  });
});
