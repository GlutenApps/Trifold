import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LibraryStore } from '../library/LibraryStore';
import type { LibrarySession } from '../library/session';
import { testLogger } from '../test/support';
import { TalkService } from './service';

let root: string;
let store: LibraryStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'trifold-talk-service-'));
  store = await LibraryStore.open(root);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function service() {
  const session = {
    store,
    requireStore: () => store,
    requireCampaigns: () => ({
      campaignDir: async (_id: string, part: string) => `campaigns/greyford/${part}`,
    }),
  } as unknown as LibrarySession;
  return new TalkService(session, testLogger());
}

describe('TalkService forgetting a campaign (audit msg-gm#13)', () => {
  it('reads a campaign removed and imported again from its folder, not from memory', async () => {
    const talk = service();
    await talk.start('K1', { from: 'gm', members: ['pc1'], text: 'Psst.' });
    expect(await talk.list('K1')).toHaveLength(1);

    // The campaign's folder goes, with its messages.
    await rm(join(root, 'campaigns'), { recursive: true, force: true });
    expect(await talk.list('K1')).toHaveLength(1);
    talk.forget('K1');
    expect(await talk.list('K1')).toEqual([]);
  });
});
