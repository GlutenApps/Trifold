import { describe, expect, it, vi } from 'vitest';
import { HANDOUT_PICTURES_MAX, HANDOUT_TEXT_MAX } from '@trifold/schema';
import { makeHandout } from './handout';

const note = (body: string, title = 'Hesper’s letter') => ({ kind: 'note' as const, title, body });

describe('makeHandout (ADR 0103)', () => {
  it('copies the note’s own pictures and names each by its place', async () => {
    const copy = vi.fn(async (src: string) => ({
      path: `messages/pictures/01J${src.length}AAAAAAAAAAAAAAAAAAAAAA.jpg`,
      width: 640,
      height: 480,
    }));
    const { handout, copied } = await makeHandout(
      note(
        'Dear friend,\n\n![The seal](images/seal.jpg)\n\nSee ![map](<images/map.png>) and ![again](images/seal.jpg).\n\n![web](https://example.invalid/x.png)',
      ),
      copy,
    );
    // Each picture once, in order; one not in the campaign is left as it is.
    expect(copy.mock.calls.map((c) => c[0])).toEqual(['images/seal.jpg', 'images/map.png']);
    expect(copied).toHaveLength(2);
    expect(handout).toMatchObject({
      kind: 'handout',
      title: 'Hesper’s letter',
      pictures: [
        { path: copied[0], width: 640, height: 480 },
        { path: copied[1], width: 640, height: 480 },
      ],
    });
    expect(handout.body).toBe(
      'Dear friend,\n\n![The seal](picture:0)\n\nSee ![map](picture:1) and ![again](picture:0).\n\n![web](https://example.invalid/x.png)',
    );
  });

  it('leaves a picture that cannot be copied as it was, and stops at the most pictures', async () => {
    const lost = await makeHandout(note('![gone](images/gone.png)'), async () => null);
    expect(lost.handout.pictures).toEqual([]);
    expect(lost.handout.body).toBe('![gone](images/gone.png)');

    const many = Array.from(
      { length: HANDOUT_PICTURES_MAX + 2 },
      (_, i) => `![p](images/p${i}.png)`,
    );
    let n = 0;
    const made = await makeHandout(note(many.join('\n\n')), async () => ({
      path: `messages/pictures/${String(n++).padStart(26, '0')}.png`,
    }));
    expect(made.handout.pictures).toHaveLength(HANDOUT_PICTURES_MAX);
    expect(made.handout.body).toContain(`![p](images/p${HANDOUT_PICTURES_MAX}.png)`);
  });

  it('refuses a folder and a note too long, and names an untitled note', async () => {
    const copy = async () => null;
    await expect(makeHandout({ kind: 'folder', title: 'World', body: '' }, copy)).rejects.toThrow(
      'Only a note can be sent as a handout.',
    );
    await expect(makeHandout(note('x'.repeat(HANDOUT_TEXT_MAX + 1)), copy)).rejects.toThrow(
      'too long',
    );
    expect((await makeHandout(note('Hi', '  '), copy)).handout.title).toBe('Untitled note');
  });
});
