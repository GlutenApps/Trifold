import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PCCard } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { CampaignPage } from './CampaignPage';
import { blankPc } from './CharacterEditors';

/** The Party tab's Long rest (ADR 0012, ADR 0049): every PC that needs it, through afterLongRest. */
const pc = (id: string, name: string, extra: Partial<PCCard> = {}): PCCard => ({
  ...blankPc(),
  id,
  name,
  classText: 'Fighter',
  level: 3,
  maxHp: 28,
  ac: 16,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

const bundle = (pcs: PCCard[]) => ({
  campaign: { id: 'here', name: 'Copper Ward', slug: 'here', settings: {} },
  pcs,
  encounters: [],
  adventures: [],
  notes: [],
  npcs: [],
  scenes: [],
  counters: [],
  timers: [],
  pinnedRolls: [],
  sessions: [],
});

function open(pcs: PCCard[]) {
  vi.mocked(window.trifold.campaigns.current).mockResolvedValue(bundle(pcs) as never);
  useCampaignStore.setState({ current: bundle(pcs) as never, error: null });
  render(<CampaignPage />);
}

const saved = () => vi.mocked(window.trifold.pcs.save).mock.calls.map((c) => c[0]);

describe('Party › Long rest', () => {
  beforeEach(() => {
    vi.mocked(window.trifold.campaigns.bundles).mockResolvedValue([]);
    vi.mocked(window.trifold.pcs.save).mockImplementation(async (p) => p);
  });

  it('is off when no one is hurt, has temp HP or is exhausted', async () => {
    open([pc('p1', 'Lamplighter'), pc('p2', 'Copper Ward scout', { currentHp: 28 })]);
    expect(await screen.findByRole('button', { name: 'Long rest' })).toBeDisabled();
  });

  it('heals, clears temp HP and takes one Exhaustion level off, for those who need it only', async () => {
    const user = userEvent.setup();
    open([
      pc('hurt', 'Lamplighter', {
        currentHp: 9,
        tempHp: 4,
        conditions: [{ name: 'Poisoned' }, { name: 'Exhaustion', level: 3 }] as never,
      }),
      pc('tired', 'Copper Ward scout', {
        conditions: [{ name: 'Exhaustion', level: 1 }] as never,
      }),
      pc('temp', 'Lantern bearer', { tempHp: 5 }),
      pc('fine', 'Bellringer', { currentHp: 28 }),
    ]);
    await user.click(await screen.findByRole('button', { name: 'Long rest' }));
    await waitFor(() => expect(saved()).toHaveLength(3));

    const byId = Object.fromEntries(saved().map((p) => [p.id, p]));
    expect(Object.keys(byId).sort()).toEqual(['hurt', 'temp', 'tired']);

    // Full HP: no carried current HP left on the card.
    expect(byId.hurt).not.toHaveProperty('currentHp');
    expect(byId.hurt!.tempHp).toBe(0);
    // Other conditions stay; Exhaustion goes down one level.
    expect(byId.hurt!.conditions).toEqual([{ name: 'Poisoned' }, { name: 'Exhaustion', level: 2 }]);
    // Exhaustion 1 is gone after the rest.
    expect(byId.tired!.conditions).toEqual([]);
    expect(byId.temp!.tempHp).toBe(0);
    expect(byId.temp).not.toHaveProperty('conditions');
  });
});
