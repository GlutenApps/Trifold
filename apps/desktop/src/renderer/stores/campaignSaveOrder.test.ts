import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle } from '@trifold/api';
import type { PCCard } from '@trifold/schema';
import { useCampaignStore } from './campaignStore';

/** Card and scene saves that overlap: each builds on the last, and they reach main in order. */
const T = '2026-12-04T00:00:00.000Z';
const thora = { id: 'p1', name: 'Thora', maxHp: 30, currentHp: 30, updatedAt: T } as PCCard;

const store = () => useCampaignStore.getState();
const held = () => store().current!.pcs.find((p) => p.id === 'p1');
const save = () => vi.mocked(window.trifold.pcs.save);

/** A `pcs.save` the test answers by hand, one call at a time. */
function heldSaves() {
  const answers: Array<{ pc: PCCard; ok(): void; fail(): void }> = [];
  save().mockImplementation(
    (pc) =>
      new Promise<PCCard>((done, refuse) => {
        answers.push({
          pc,
          ok: () => done({ ...pc, updatedAt: `saved-${answers.length}` }),
          fail: () => refuse(new Error('disk full')),
        });
      }),
  );
  return answers;
}

beforeEach(() => {
  useCampaignStore.setState({
    current: {
      campaign: { id: 'c1', slug: 'g' },
      pcs: [thora],
      npcs: [],
      scenes: [],
    } as unknown as CampaignBundle,
    error: null,
  });
  save().mockReset();
});

describe('campaign store: saves of one card that overlap', () => {
  it('shows each change at once, so the next starts from it', async () => {
    const answers = heldSaves();
    const first = store().savePc({ ...held()!, currentHp: 25 });
    expect(held()!.currentHp).toBe(25);
    const second = store().savePc({ ...held()!, tempHp: 4 });
    expect(held()).toMatchObject({ currentHp: 25, tempHp: 4 });
    // Let both land, so no write of this card is left out for the next test.
    answers[0]!.ok();
    await first;
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!.ok();
    await second;
  });

  it('writes them one at a time in order, and puts back only the last answer', async () => {
    const answers = heldSaves();
    const first = store().savePc({ ...held()!, currentHp: 25 });
    const second = store().savePc({ ...held()!, tempHp: 4 });
    // The second write has not been sent: the first is still out.
    expect(answers).toHaveLength(1);
    answers[0]!.ok();
    expect(await first).toMatchObject({ currentHp: 25 });
    // The first answer is older than what the card shows, so it is not put over it.
    expect(held()).toMatchObject({ currentHp: 25, tempHp: 4, updatedAt: T });
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(answers[1]!.pc).toMatchObject({ currentHp: 25, tempHp: 4 });
    answers[1]!.ok();
    await second;
    expect(held()).toMatchObject({ currentHp: 25, tempHp: 4, updatedAt: 'saved-2' });
  });

  it('goes back to the last copy that was saved when the last write fails, and says so', async () => {
    const answers = heldSaves();
    const first = store().savePc({ ...held()!, currentHp: 25 });
    const second = store().savePc({ ...held()!, currentHp: 12 });
    answers[0]!.ok();
    await first;
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!.fail();
    expect(await second).toBeNull();
    expect(held()).toMatchObject({ currentHp: 25, updatedAt: 'saved-1' });
    expect(store().error).toBe('disk full');
  });

  it('does not put a card back that was deleted while its save was out', async () => {
    const answers = heldSaves();
    const saving = store().savePc({ ...held()!, currentHp: 25 });
    const removing = store().removePc('p1');
    // The delete waits for the write, so it is the last thing main does to the card.
    expect(window.trifold.pcs.remove).not.toHaveBeenCalled();
    answers[0]!.ok();
    await saving;
    await removing;
    expect(window.trifold.pcs.remove).toHaveBeenCalledWith('p1');
    expect(held()).toBeUndefined();
  });

  it('saves a new card plainly and adds it when main answers', async () => {
    save().mockImplementation(async (pc) => ({ ...pc, id: 'p2' }));
    const made = await store().savePc({ ...thora, id: '', name: 'Bren' });
    expect(made?.id).toBe('p2');
    expect(store().current!.pcs.map((p) => p.name)).toEqual(['Bren', 'Thora']);
  });
});
