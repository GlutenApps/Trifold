import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle } from '@trifold/api';
import type { Combatant, Scene, Token } from '@trifold/schema';
import { useNavStore } from '../../navigate';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useShellStore } from '../../stores/shellStore';
import { CombatView } from './CombatView';

function combatant(id: string, extra: Partial<Combatant> = {}): Combatant {
  return {
    id,
    name: id,
    maskedName: id,
    revealed: true,
    ref: { kind: 'custom', name: id },
    role: 'enemy',
    initiative: 10,
    initiativeBonus: 0,
    dexterity: 10,
    hp: { current: 20, max: 20, temp: 0 },
    saves: {},
    damageVulnerabilities: [],
    damageResistances: [],
    damageImmunities: [],
    conditionImmunities: [],
    conditions: [],
    concentrating: null,
    counters: [],
    recharges: [],
    deathSaves: null,
    dead: false,
    hidden: false,
    held: false,
    isLair: false,
    ...extra,
  };
}

const hp = (id: string) =>
  useCombatStore.getState().state!.combatants.find((c) => c.id === id)!.hp.current;

beforeEach(() => {
  // No campaign before the fight loads: closing one leaves its fight (combatStore).
  useCampaignStore.setState({ current: null });
  useCombatStore.setState({
    encounterId: 'enc',
    state: {
      round: 1,
      turnIndex: 0,
      combatants: [
        combatant('Wolf'),
        combatant('Thora', { ref: { kind: 'pc', pcId: 'p', name: 'Thora' }, role: 'ally' }),
        combatant('Zed', { ref: { kind: 'pc', pcId: 'z', name: 'Zed' }, role: 'ally' }),
      ],
      log: [],
      startedAt: '2026-09-28T00:00:00.000Z',
    },
    records: {},
    selectedId: 'Wolf',
    pendingDamage: [],
    saveCall: null,
    savePrompts: [],
    concentrationPrompts: [],
    missing: [],
    error: null,
  });
});

describe('CombatView', () => {
  it('opens the picked condition’s rules through a deep link, and says when there are none', async () => {
    useShellStore.setState({ space: 'console' });
    useNavStore.setState({ pending: null });
    window.trifold.compendium.findByKey = vi.fn(async (kind: string, key: string) =>
      kind === 'condition' && key === 'frightened'
        ? [{ id: 'srd-2024:condition:frightened', kind: 'condition', edition: '2024' } as never]
        : [],
    );
    render(<CombatView />);
    const rules = await screen.findByRole('button', { name: 'Rules for Frightened' });
    await userEvent.click(rules);
    await waitFor(() =>
      expect(useNavStore.getState().pending?.target).toEqual({
        type: 'record',
        id: 'srd-2024:condition:frightened',
      }),
    );
    expect(window.trifold.compendium.findByKey).toHaveBeenCalledWith('condition', 'frightened');
    // A tracker-only marker has no rules; a condition no source carries says so.
    await userEvent.selectOptions(screen.getByLabelText('Condition'), 'Hidden');
    expect(screen.getByRole('button', { name: 'Rules for Hidden' })).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText('Condition'), 'Prone');
    await userEvent.click(screen.getByRole('button', { name: 'Rules for Prone' }));
    expect(
      await screen.findByText('No rules text for Prone in the enabled sources.'),
    ).toBeInTheDocument();
  });

  it('keeps Exhaustion at level 6 when it is added again', async () => {
    const state = useCombatStore.getState().state!;
    useCombatStore.setState({
      state: {
        ...state,
        combatants: state.combatants.map((c) =>
          c.id === 'Wolf'
            ? {
                ...c,
                conditions: [{ id: 'x', name: 'Exhaustion', level: 5, appliedRound: 1 }],
              }
            : c,
        ),
      },
    });
    const level = () =>
      useCombatStore
        .getState()
        .state!.combatants.find((c) => c.id === 'Wolf')!
        .conditions.find((k) => k.name === 'Exhaustion')?.level;
    render(<CombatView />);
    await userEvent.selectOptions(screen.getByLabelText('Condition'), 'Exhaustion');
    await userEvent.click(screen.getByRole('button', { name: 'Add condition' }));
    expect(level()).toBe(6);
    await userEvent.click(screen.getByRole('button', { name: 'Add condition' }));
    expect(level()).toBe(6);
  });

  it('puts the way back to the encounter list before the round', () => {
    render(<CombatView />);
    const bar = screen.getByRole('heading', { name: /Round 1/ }).parentElement!;
    const buttons = within(bar).getAllByRole('button');
    expect(buttons[0]).toHaveAccessibleName('Back to encounters');
    expect(screen.queryByRole('group', { name: 'Roll mode' })).not.toBeInTheDocument();
  });

  it('opens the selected combatant’s controls under its row and follows the selection', async () => {
    render(<CombatView />);
    const rows = screen.getAllByTestId('combatant-row');
    expect(rows[0]!.nextElementSibling).toHaveAttribute('data-testid', 'combatant-drawer');
    expect(screen.getByRole('region', { name: 'Wolf controls' })).toBeInTheDocument();

    await userEvent.click(rows[1]!);
    expect(screen.queryByRole('region', { name: 'Wolf controls' })).not.toBeInTheDocument();
    expect(rows[1]!.nextElementSibling).toHaveAttribute('data-testid', 'combatant-drawer');

    // Clicking the open row again folds it away.
    await userEvent.click(rows[1]!);
    expect(screen.queryByTestId('combatant-drawer')).not.toBeInTheDocument();
  });

  it('assigns one rolled attack to several targets, full or half each', async () => {
    render(<CombatView />);
    act(() =>
      useCombatStore.setState({
        pendingDamage: [
          {
            id: 'p1',
            sourceId: 'Wolf',
            sourceName: 'Wolf',
            featureName: 'Bite',
            label: 'Bite',
            parts: [{ amount: 9, type: 'piercing' }],
          },
        ],
      }),
    );
    const popup = screen.getByRole('dialog', { name: 'Wolf — Bite' });
    // The attacker is not a target of its own roll.
    expect(within(popup).queryByRole('group', { name: 'Damage to Wolf' })).not.toBeInTheDocument();
    expect(within(popup).getByRole('button', { name: 'Apply' })).toBeDisabled();

    await userEvent.click(within(popup).getByRole('button', { name: 'Full damage to Thora' }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Half damage to Zed' }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Apply' }));

    expect(hp('Thora')).toBe(11);
    expect(hp('Zed')).toBe(16);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks how many horde members an area effect catches, and says what for (ADR 0052)', async () => {
    render(<CombatView />);
    act(() =>
      useCombatStore.setState({
        state: {
          ...useCombatStore.getState().state!,
          combatants: [
            ...useCombatStore.getState().state!.combatants,
            combatant('Rats', {
              name: 'Rat horde',
              hp: { current: 30, max: 30, temp: 0 },
              horde: { size: 6, memberHp: 5 },
            }),
          ],
        },
        pendingDamage: [
          {
            id: 'p1',
            sourceId: 'Thora',
            sourceName: 'Thora',
            featureName: 'Burning Hands',
            label: 'Burning Hands',
            parts: [{ amount: 12, type: 'fire' }],
          },
        ],
      }),
    );
    const popup = screen.getByRole('dialog', { name: 'Thora — Burning Hands' });
    expect(within(popup).queryByTestId('horde-caught')).not.toBeInTheDocument();
    await userEvent.click(within(popup).getByRole('button', { name: 'Full damage to Rat horde' }));
    const caught = within(popup).getByTestId('horde-caught');
    expect(caught).toHaveTextContent('of 6 standing');
    expect(caught).toHaveTextContent('each member inside it takes the damage, up to 5');
    const field = within(popup).getByRole('spinbutton', {
      name: 'Members of Rat horde in the area',
    });
    fireEvent.change(field, { target: { value: '4' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Apply' }));
    // 12 fire on four rats of 5 HP: 5 each, 20 in all.
    expect(hp('Rats')).toBe(10);
  });

  it('starts a called save from the results and lets the DM set each PC', async () => {
    render(<CombatView />);
    act(() =>
      useCombatStore.setState({
        selectedId: 'Thora',
        state: {
          ...useCombatStore.getState().state!,
          combatants: [
            ...useCombatStore.getState().state!.combatants,
            combatant('Bandit'),
            combatant('Guard'),
          ],
        },
        saveCall: {
          id: 's1',
          sourceId: 'Wolf',
          sourceName: 'Wolf',
          featureName: 'Howl',
          ability: 'con',
          dc: 13,
          halfOnSuccess: true,
          creatures: [
            { id: 'Bandit', name: 'Bandit', total: 8, natural: 6, success: false },
            { id: 'Guard', name: 'Guard', total: 15, natural: 12, success: true },
          ],
          pcs: [
            { id: 'Thora', name: 'Thora', bonus: 3 },
            { id: 'Zed', name: 'Zed', bonus: 1 },
          ],
        },
      }),
    );
    const popup = screen.getByRole('dialog', { name: 'Wolf — Howl' });
    expect(within(popup).getByRole('button', { name: 'Full damage to Bandit' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(popup).getByRole('button', { name: 'Half damage to Guard' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.type(within(popup).getByLabelText('Damage amount'), '10');
    await userEvent.click(within(popup).getByRole('button', { name: 'Half damage to Thora' }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Apply' }));

    expect(hp('Bandit')).toBe(10);
    expect(hp('Guard')).toBe(15);
    expect(hp('Thora')).toBe(15);
    expect(hp('Zed')).toBe(20);
    expect(useCombatStore.getState().saveCall).toBeNull();
  });

  it('deals typed damage to several from the drawer', async () => {
    render(<CombatView />);
    await userEvent.type(screen.getByLabelText('Amount'), '6');
    await userEvent.click(screen.getByRole('button', { name: 'Damage several' }));
    const popup = screen.getByRole('dialog', { name: 'Damage several' });
    // The combatant it was opened from starts at full.
    expect(within(popup).getByRole('button', { name: 'Full damage to Wolf' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(within(popup).getByRole('button', { name: 'Full damage to Zed' }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Apply' }));
    expect(hp('Wolf')).toBe(14);
    expect(hp('Zed')).toBe(14);
    expect(hp('Thora')).toBe(20);
  });

  it('sets a downed PC’s death saves from the pips: a roll made at the table, or a correction', async () => {
    const state = useCombatStore.getState().state!;
    useCombatStore.setState({
      selectedId: 'Thora',
      state: {
        ...state,
        combatants: state.combatants.map((c) =>
          c.id === 'Thora'
            ? {
                ...c,
                hp: { current: 0, max: 20, temp: 0 },
                deathSaves: { successes: 0, failures: 0 },
              }
            : c,
        ),
      },
    });
    render(<CombatView />);
    const saves = () =>
      useCombatStore.getState().state!.combatants.find((c) => c.id === 'Thora')!.deathSaves;
    await userEvent.click(screen.getByRole('button', { name: 'Success 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Failure 2' }));
    expect(saves()).toEqual({ successes: 1, failures: 2 });
    // Pressing the last lit pip takes it back.
    await userEvent.click(screen.getByRole('button', { name: 'Failure 2' }));
    expect(saves()).toEqual({ successes: 1, failures: 1 });
    expect(screen.getByRole('button', { name: 'Death save' })).toBeInTheDocument();
  });

  it('dismisses with Escape', async () => {
    render(<CombatView />);
    act(() =>
      useCombatStore.setState({
        pendingDamage: [
          {
            id: 'p1',
            sourceId: 'Wolf',
            sourceName: 'Wolf',
            featureName: 'Bite',
            label: 'Bite',
            parts: [{ amount: 5 }],
          },
        ],
      }),
    );
    expect(screen.getByRole('dialog')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(useCombatStore.getState().pendingDamage).toEqual([]);
  });
});

describe('CombatView: the row toolbar and the map (ADR 0012)', () => {
  const now = '2026-09-28T00:00:00.000Z';
  const wolfToken: Token = {
    id: 'w1',
    kind: 'creature',
    ref: { kind: 'custom', name: 'Wolf' },
    label: 'Wolf',
    x: 1,
    y: 1,
    footprint: 1,
    role: 'enemy',
    hidden: false,
    nameMasked: true,
    dead: false,
  };
  const cave = {
    schemaVersion: 1,
    id: 's1',
    kind: 'blankGrid',
    title: 'Cave',
    tokens: [wolfToken],
    blank: { cols: 10, rows: 10 },
    createdAt: now,
    updatedAt: now,
  } as unknown as Scene;

  it('ends with a red text button, has no hold button, and offers to track a creature as an NPC', () => {
    useCampaignStore.setState({ current: null });
    render(<CombatView />);
    const end = screen.getByRole('button', { name: 'End combat' });
    expect(end).toHaveClass('btn', 'danger');
    expect(end).toHaveTextContent('End combat');
    expect(screen.queryByRole('button', { name: /hold/i })).not.toBeInTheDocument();
    const wolf = screen.getByRole('region', { name: 'Wolf controls' });
    expect(within(wolf).getByRole('button', { name: 'Mark dead' })).toBeInTheDocument();
    expect(within(wolf).getByRole('button', { name: 'Hide from players' })).toBeInTheDocument();
    expect(within(wolf).getByRole('button', { name: 'Track as NPC' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Link to map' })).not.toBeInTheDocument();
  });

  it('links a combatant to the matching free token on the map in play', async () => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', slug: 'cave', settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [],
        scenes: [cave],
        encounters: [{ id: 'enc', sceneId: 's1', combatants: [] }],
      } as unknown as CampaignBundle,
    });
    render(<CombatView />);
    const wolf = screen.getByRole('region', { name: 'Wolf controls' });
    await userEvent.click(within(wolf).getByRole('button', { name: 'Link to map' }));
    expect(useCombatStore.getState().state!.combatants[0]!.tokenId).toBe('w1');
    expect(screen.getAllByTestId('combatant-row')[0]).toHaveTextContent('map');
    expect(within(wolf).queryByRole('button', { name: 'Link to map' })).not.toBeInTheDocument();
    const unlink = within(wolf).getByRole('button', { name: 'Unlink from map' });
    expect(unlink).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(unlink);
    expect(useCombatStore.getState().state!.combatants[0]!.tokenId).toBeUndefined();
    expect(within(wolf).getByRole('button', { name: 'Link to map' })).toBeInTheDocument();
  });

  it('masks and reveals a name with one toggle', async () => {
    useCampaignStore.setState({ current: null });
    render(<CombatView />);
    const wolf = screen.getByRole('region', { name: 'Wolf controls' });
    const mask = within(wolf).getByRole('button', { name: 'Mask name' });
    expect(mask).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(mask);
    expect(useCombatStore.getState().state!.combatants[0]!.revealed).toBe(false);
    const reveal = within(wolf).getByRole('button', { name: 'Reveal name' });
    expect(reveal).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(reveal);
    expect(useCombatStore.getState().state!.combatants[0]!.revealed).toBe(true);
  });
});

describe('CombatView: adding mid-fight', () => {
  it('opens a panel that adds a waiting PC and a searched creature without leaving the fight', async () => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', slug: 'cave', settings: { initiativeMode: 'perGroup' } },
        pcs: [
          { id: 'z', name: 'Zed', maxHp: 10, ac: 10, initiativeBonus: 0, saves: {} },
          { id: 'b', name: 'Bram', maxHp: 22, ac: 14, initiativeBonus: 0, saves: {} },
        ],
        npcs: [],
        encounters: [{ id: 'enc', combatants: [], results: [] }],
        scenes: [],
        counters: [],
        timers: [],
      } as unknown as CampaignBundle,
    });
    vi.mocked(window.trifold.compendium.search).mockResolvedValueOnce({
      rows: [
        {
          id: 'r1',
          displayName: 'Goblin',
          sourceId: 's',
          sourceName: 'SRD',
          key: 'goblin',
          edition: '2024',
          cr: '1/4',
          type: 'humanoid',
          kind: 'monster',
        },
      ],
      total: 1,
      tookMs: 1,
    } as never);
    render(<CombatView />);
    await userEvent.click(screen.getByRole('button', { name: 'Add to fight' }));
    const panel = screen.getByRole('region', { name: 'Add to the fight' });
    // Zed is already in; Bram is waiting.
    expect(within(panel).queryByRole('button', { name: 'Add Zed' })).not.toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Add Bram' }));
    await waitFor(() => expect(screen.getAllByTestId('combatant-row')).toHaveLength(4));
    expect(within(panel).queryByRole('button', { name: 'Add Bram' })).not.toBeInTheDocument();

    await userEvent.type(within(panel).getByLabelText('How many'), '2', {
      initialSelectionStart: 0,
      initialSelectionEnd: 1,
    });
    await userEvent.type(within(panel).getByLabelText('Add creature'), 'gob');
    await userEvent.click(await within(panel).findByRole('option', { name: /Goblin/ }));
    await waitFor(() => expect(screen.getAllByTestId('combatant-row')).toHaveLength(6));
    const names = useCombatStore.getState().state!.combatants.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['Goblin 1', 'Goblin 2', 'Bram']));
    await userEvent.click(within(panel).getByRole('button', { name: 'Close add to fight' }));
    expect(screen.queryByRole('region', { name: 'Add to the fight' })).not.toBeInTheDocument();
  });
});

describe('CombatView: encounter notes', () => {
  it('shows the notes above the stat block and saves edits with the live state', async () => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', slug: 'cave', settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [],
        encounters: [{ id: 'enc', combatants: [], results: [], notes: 'Whistle brings stalkers' }],
        scenes: [],
        counters: [],
        timers: [],
      } as unknown as CampaignBundle,
    });
    vi.mocked(window.trifold.encounters.save).mockClear();
    render(<CombatView />);
    const notes = screen.getByLabelText('Encounter notes');
    expect(notes).toHaveValue('Whistle brings stalkers');
    await userEvent.type(notes, '.');
    await waitFor(() =>
      expect(window.trifold.encounters.save).toHaveBeenCalledWith(
        expect.objectContaining({
          notes: 'Whistle brings stalkers.',
          state: expect.objectContaining({ round: 1 }),
        }),
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Collapse notes' }));
    expect(screen.queryByLabelText('Encounter notes')).not.toBeInTheDocument();
    expect(screen.getByTestId('encounter-notes')).toHaveTextContent('Whistle brings stalkers.');
  });

  it('writes notes typed just before the fight ends ahead of its result (ADR 0015)', async () => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', slug: 'cave', settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [],
        encounters: [{ id: 'enc', combatants: [], results: [], notes: 'Whistle' }],
        scenes: [],
        counters: [],
        timers: [],
      } as unknown as CampaignBundle,
    });
    const { save, saveState, finish } = window.trifold.encounters;
    vi.mocked(save).mockClear();
    vi.mocked(saveState).mockResolvedValue({} as never);
    vi.mocked(finish).mockResolvedValue({} as never);
    render(<CombatView />);
    await userEvent.type(screen.getByLabelText('Encounter notes'), '!');
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      await useCombatStore.getState().end();
    });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ notes: 'Whistle!' }));
    expect(vi.mocked(save).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(saveState).mock.invocationCallOrder[0]!,
    );
  });
});
