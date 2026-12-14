import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LibraryStore } from '../library/LibraryStore';
import { sweepUnusedMedia, sweptLine, UNUSED_AFTER_MS } from './unusedMedia';

const SLUG = 'greyford';
const id = (n: number) => `01JF${String(n).padStart(22, '0')}`;
const NOW = Date.now();
const OLD = NOW - UNUSED_AFTER_MS - 60_000;

let root: string;
let store: LibraryStore;

/** Writes a picture with its last-written time set to `at`. */
async function picture(path: string, at = OLD, bytes = 10): Promise<void> {
  await store.writeBytes(`campaigns/${SLUG}/${path}`, new Uint8Array(bytes));
  const seconds = at / 1000;
  await utimes(join(root, 'campaigns', SLUG, path), seconds, seconds);
}

const left = async (folder: string) =>
  (await readdir(join(root, 'campaigns', SLUG, folder))).sort();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'trifold-media-'));
  store = await LibraryStore.open(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('sweepUnusedMedia (ADR 0100)', () => {
  it('removes the pictures nothing in the campaign names, and keeps every one something does', async () => {
    const used = {
      scene: `images/${id(1)}.png`,
      display: `images/${id(1)}.display.jpg`,
      background: `images/${id(2)}.jpg`,
      token: `tokens/${id(3)}.png`,
      portrait: `tokens/${id(4)}.png`,
      cover: `tokens/cover-${id(5)}.png`,
      note: `images/${id(6)}.jpg`,
    };
    for (const path of Object.values(used)) await picture(path);
    await picture(`images/${id(7)}.png`, OLD, 1000);
    await picture(`images/${id(7)}.display.jpg`, OLD, 500);
    await picture(`tokens/${id(8)}.png`, OLD, 24);
    await store.writeJson(`campaigns/${SLUG}/campaign.json`, { cover: used.cover });
    await store.writeJson(`campaigns/${SLUG}/scenes/s1.json`, {
      image: { path: used.scene, displayPath: used.display },
      backgrounds: [{ image: { path: used.background, displayPath: used.background } }],
      tokens: [{ art: used.token }],
    });
    await store.writeJson(`campaigns/${SLUG}/npcs/n1.json`, { portrait: used.portrait });
    await store.writeJson(`campaigns/${SLUG}/notes/n1.json`, {
      body: `The harbour:\n\n![Harbour map](${used.note})\n`,
    });

    const result = await sweepUnusedMedia(store, SLUG, NOW);
    expect(result.removed.sort()).toEqual([
      `images/${id(7)}.display.jpg`,
      `images/${id(7)}.png`,
      `tokens/${id(8)}.png`,
    ]);
    expect(result.bytes).toBe(1524);
    expect(sweptLine(result)).toBe('3 unused pictures (0.0 MB)');
    expect(await left('images')).toEqual(
      [used.scene, used.display, used.background, used.note].map((p) => p.slice(7)).sort(),
    );
    expect(await left('tokens')).toEqual(
      [used.token, used.portrait, used.cover].map((p) => p.slice(7)).sort(),
    );
  });

  it('keeps a picture written in the last day, and one whose name Trifold did not give', async () => {
    await picture(`tokens/${id(1)}.png`, NOW - 60_000);
    await picture('images/my handout.png');
    await picture(`images/${id(2)}-copy.png`);
    await store.writeJson(`campaigns/${SLUG}/campaign.json`, {});
    expect(await sweepUnusedMedia(store, SLUG, NOW)).toEqual({ removed: [], bytes: 0 });
    expect(await left('images')).toHaveLength(2);
    expect(await left('tokens')).toHaveLength(1);
  });

  it('counts a mention anywhere: a file set aside, a session, a field it does not know', async () => {
    await picture(`images/${id(1)}.jpg`);
    await picture(`images/${id(2)}.jpg`);
    await store.writeText(
      `campaigns/${SLUG}/players.json.unreadable-2026-12-01`,
      `{"x": "images/${id(1)}.jpg"`,
    );
    await store.writeJson(`campaigns/${SLUG}/sessions/s1.json`, {
      later: { deep: [`images/${id(2)}.jpg`] },
    });
    expect((await sweepUnusedMedia(store, SLUG, NOW)).removed).toEqual([]);
  });

  it('removes a message picture no conversation names: one added and never sent (main-runtime#11)', async () => {
    const sent = `messages/pictures/${id(1)}.png`;
    const handout = `messages/pictures/${id(2)}.jpg`;
    await picture(sent);
    await picture(handout);
    await picture(`messages/pictures/${id(3)}.png`, OLD, 40);
    // Added to the composer a minute ago: perhaps about to be sent.
    await picture(`messages/pictures/${id(4)}.png`, NOW - 60_000);
    await store.writeJson(`campaigns/${SLUG}/messages/01JFCONVERSATION0000000000.json`, {
      messages: [
        { attachment: { kind: 'picture', path: sent } },
        { attachment: { kind: 'handout', pictures: [handout] } },
      ],
    });
    const result = await sweepUnusedMedia(store, SLUG, NOW);
    expect(result.removed).toEqual([`messages/pictures/${id(3)}.png`]);
    expect(await left('messages/pictures')).toEqual(
      [`${id(1)}.png`, `${id(2)}.jpg`, `${id(4)}.png`].sort(),
    );
  });

  it('does nothing for a campaign without picture folders', async () => {
    await store.writeJson(`campaigns/${SLUG}/campaign.json`, {});
    expect(await sweepUnusedMedia(store, SLUG, NOW)).toEqual({ removed: [], bytes: 0 });
  });
});
