import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankSheet } from '@trifold/rules';
import {
  CHARACTER_SCHEMA_VERSION,
  type CompendiumRecord,
  type PCCard,
  type PlayerSheet,
} from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { blankPc } from '../campaign/CharacterEditors';
import { CampaignPage } from '../campaign/CampaignPage';
import { applyTableSheetShare } from './sheetOffer';

/** A player's sheet on the GM's side (ADR 0078): kept on the PC card, read-only. */

const now = '2026-11-24T00:00:00.000Z';
const brannoc: PCCard = {
  ...blankPc(),
  id: 'brannoc',
  name: 'Brannoc Hale',
  maxHp: 31,
  ac: 16,
  createdAt: now,
  updatedAt: now,
};
const sheet: PlayerSheet = {
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'K1',
  name: 'Brannoc Hale',
  kind: 'trifold',
  edition: '2024',
  numbers: {
    classText: '',
    level: 1,
    maxHp: 10,
    ac: 10,
    initiativeBonus: 0,
    speed: 30,
    passives: { perception: 10, insight: 10, investigation: 10 },
    saves: {},
  },
  sheet: {
    ...blankSheet(),
    classes: [{ name: 'Fighter', subclass: '', level: 5 }],
    attacks: [
      { id: 'a', name: 'Longsword', ability: 'str', proficient: true, bonus: 0, damage: '1d8+3' },
    ],
  },
  createdAt: now,
  updatedAt: now,
};

/** The SRD 5.2.1 Fighter as the snapshot holds it, cut to its first two levels. */
const fighter = {
  schemaVersion: 1,
  sourceId: 'srd-2024',
  edition: '2024',
  tags: [],
  id: 'c1',
  kind: 'class',
  key: 'fighter',
  name: 'Fighter',
  displayName: 'Fighter',
  data: {
    hd: 10,
    proficiency: 'Strength, Constitution, Athletics, Perception',
    numSkills: 2,
    levels: [1, 2].map((level) => ({
      level,
      scoreImprovement: false,
      features: [
        {
          name: level === 1 ? 'Second Wind' : 'Action Surge',
          text: '',
          optional: false,
          rolls: [],
          modifiers: [],
        },
      ],
      counters: [],
    })),
    extra: { casterType: ['NONE'], primaryAbility: ['Strength'], equipment: [] },
  },
} as unknown as CompendiumRecord;

/** A Fighter 2 sheet with one thing outside the class rules: a Wisdom save. */
const offRules: PlayerSheet = {
  ...sheet,
  sheet: {
    ...blankSheet(),
    classes: [{ name: 'Fighter', subclass: '', level: 2 }],
    maxHp: 16,
    saves: ['str', 'con', 'wis'],
    features: [
      { id: 'f1', name: 'Second Wind', from: '', text: '' },
      { id: 'f2', name: 'Action Surge', from: '', text: '' },
    ],
  },
};

beforeEach(() => {
  vi.mocked(window.trifold.compendium.search).mockImplementation(async (q) => ({
    rows: q.kind === 'class' ? [{ id: fighter.id } as never] : [],
    total: 0,
    tookMs: 0,
  }));
  vi.mocked(window.trifold.compendium.get).mockImplementation(async (id) =>
    id === fighter.id ? fighter : null,
  );
});

describe('keeping a shared sheet on the PC card', () => {
  const savePc = vi.fn(async (pc: PCCard) => pc);
  beforeEach(() => {
    savePc.mockClear();
    useCampaignStore.setState({
      current: { campaign: { id: 'c1' }, pcs: [brannoc], scenes: [] } as never,
      savePc: savePc as never,
    });
  });

  it('keeps the sheet with who shared it, changing nothing else on the card', async () => {
    await applyTableSheetShare({ deviceLabel: 'Sam', pcId: 'brannoc', character: sheet });
    const saved = savePc.mock.calls[0]![0];
    expect(saved).toMatchObject({
      name: 'Brannoc Hale',
      maxHp: 31,
      ac: 16,
      playerSheet: { character: sheet, from: 'Sam' },
    });
    expect(Date.parse(saved.playerSheet!.sharedAt)).not.toBeNaN();
  });

  it('takes it off when the player unlinks, and ignores a card that is gone', async () => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1' },
        pcs: [{ ...brannoc, playerSheet: { character: sheet, from: 'Sam', sharedAt: now } }],
        scenes: [],
      } as never,
    });
    await applyTableSheetShare({ deviceLabel: 'Sam', pcId: 'brannoc', character: null });
    expect(savePc.mock.calls[0]![0]).not.toHaveProperty('playerSheet');
    savePc.mockClear();
    await applyTableSheetShare({ deviceLabel: 'Sam', pcId: 'gone', character: sheet });
    expect(savePc).not.toHaveBeenCalled();
  });
});

describe('approving automatically (ADR 0086)', () => {
  const savePc = vi.fn(async (pc: PCCard) => pc);
  const withSetting = (approveAutomatically: boolean, pc: PCCard = brannoc) =>
    useCampaignStore.setState({
      current: {
        campaign: {
          id: 'c1',
          settings: {
            characterContent: {
              mode: 'sharedAndOwn',
              books: [],
              letPlayersAsk: false,
              ...(approveAutomatically ? { approveAutomatically } : {}),
            },
          },
        },
        pcs: [pc],
        scenes: [],
      } as never,
      savePc: savePc as never,
    });
  beforeEach(() => savePc.mockClear());

  it('approves what a shared sheet has outside the class rules, marked as automatic', async () => {
    withSetting(true);
    await applyTableSheetShare({ deviceLabel: 'Sam', pcId: 'brannoc', character: offRules });
    expect(savePc.mock.calls[0]![0].approvals).toEqual([
      expect.objectContaining({ id: 'save.wis', answer: 'approved', auto: true }),
    ]);
  });

  it('leaves what the GM already answered, and approves nothing when it is off', async () => {
    const declined = { id: 'save.wis', answer: 'declined' as const, at: now };
    withSetting(true, { ...brannoc, approvals: [declined] });
    await applyTableSheetShare({ deviceLabel: 'Sam', pcId: 'brannoc', character: offRules });
    expect(savePc.mock.calls[0]![0].approvals).toEqual([declined]);
    savePc.mockClear();
    withSetting(false);
    await applyTableSheetShare({ deviceLabel: 'Sam', pcId: 'brannoc', character: offRules });
    expect(savePc.mock.calls[0]![0]).not.toHaveProperty('approvals');
  });
});

describe('reading a player’s sheet on the Party tab', () => {
  it('opens it read-only from the row, and offers nothing for a card without one', async () => {
    const bundle = {
      campaign: { id: 'here', name: 'Silt Springs', slug: 'here', settings: {} },
      pcs: [
        { ...brannoc, playerSheet: { character: sheet, from: 'Sam', sharedAt: now } },
        { ...brannoc, id: 'mira', name: 'Mira Fenn' },
      ],
      encounters: [],
      adventures: [],
      notes: [],
      npcs: [],
      scenes: [],
      counters: [],
      timers: [],
      pinnedRolls: [],
      sessions: [],
    };
    vi.mocked(window.trifold.campaigns.current).mockResolvedValue(bundle as never);
    vi.mocked(window.trifold.campaigns.bundles).mockResolvedValue([]);
    await useCampaignStore.getState().load();
    const user = userEvent.setup();
    render(<CampaignPage />);

    await waitFor(() => expect(screen.getAllByTestId('pc-row')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Read Mira Fenn’s sheet' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Read Brannoc Hale’s sheet' }));
    const view = screen.getByTestId('player-sheet');
    expect(view).toHaveTextContent('Shared from Sam’s Trifold');
    expect(within(view).getByTestId('sheet-view')).toHaveTextContent('Fighter 5');
    expect(within(view).getByLabelText('Attacks')).toHaveTextContent('Longsword');
    // Read-only: nothing to edit, and no rolls.
    expect(within(view).queryByRole('button', { name: /^Edit/ })).toBeNull();
    expect(within(view).queryByRole('button', { name: /^Roll / })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to the party' }));
    expect(screen.queryByTestId('player-sheet')).toBeNull();
  });
});

describe('approving from the PC card (ADR 0086)', () => {
  it('counts what waits for the GM on the row, and saves each answer on the card', async () => {
    const bundle = {
      campaign: { id: 'here', name: 'Silt Springs', slug: 'here', settings: {} },
      pcs: [{ ...brannoc, playerSheet: { character: offRules, from: 'Sam', sharedAt: now } }],
      encounters: [],
      adventures: [],
      notes: [],
      npcs: [],
      scenes: [],
      counters: [],
      timers: [],
      pinnedRolls: [],
      sessions: [],
    };
    vi.mocked(window.trifold.campaigns.current).mockResolvedValue(bundle as never);
    vi.mocked(window.trifold.campaigns.bundles).mockResolvedValue([]);
    await useCampaignStore.getState().load();
    const savePc = vi.fn(async (pc: PCCard) => pc);
    useCampaignStore.setState({ savePc: savePc as never });
    const user = userEvent.setup();
    render(<CampaignPage />);

    const badge = await screen.findByRole('button', {
      name: '1 on Brannoc Hale’s sheet to approve',
    });
    expect(badge).toHaveTextContent('1 to approve');
    await user.click(badge);
    const view = screen.getByTestId('player-sheet');
    await user.click(await within(view).findByRole('button', { name: '1 outside of class rules' }));
    await user.click(within(view).getByRole('button', { name: 'Approve Wisdom save' }));
    expect(savePc.mock.calls[0]![0].approvals).toEqual([
      expect.objectContaining({ id: 'save.wis', answer: 'approved' }),
    ]);
  });
});
