import type { CampaignBundle } from '@trifold/api';
import type { Combatant, Encounter, Feature, Scene, Token } from '@trifold/schema';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCampaignStore } from './campaignStore';
import { useCombatStore } from './combatStore';
import { COMBAT_NOTES_SLOT, scheduleSave } from './pendingSaves';
import { useSceneStore } from './sceneStore';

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

const bite: Feature = {
  name: 'Bite',
  displayName: 'Bite',
  text: '',
  tags: [],
  attacks: [
    {
      label: 'Bite',
      toHit: 4,
      damage: '2d4+2',
      damageType: 'piercing',
      extraDamage: [{ damage: '1d6', damageType: 'fire' }],
    },
  ],
  rolls: [],
  saves: [],
};

beforeEach(() => {
  useCombatStore.setState({
    encounterId: 'enc',
    state: {
      round: 1,
      turnIndex: 0,
      combatants: [
        combatant('wolf'),
        combatant('thora', {
          ref: { kind: 'pc', pcId: 'p', name: 'Thora' },
          role: 'ally',
          damageResistances: ['fire'],
        }),
      ],
      log: [],
      startedAt: '2026-09-28T00:00:00.000Z',
    },
    pendingDamage: [],
    selectedId: 'wolf',
  });
});

describe('a PC down at 0 HP', () => {
  it('makes death saves again when marked alive at 0 HP', () => {
    const thora = useCombatStore.getState().state!.combatants[1]!;
    useCombatStore.setState({
      state: {
        ...useCombatStore.getState().state!,
        combatants: [
          useCombatStore.getState().state!.combatants[0]!,
          { ...thora, hp: { ...thora.hp, current: 0 } },
        ],
      },
    });
    useCombatStore.getState().markDead('thora', true);
    useCombatStore.getState().markDead('thora', false);
    expect(useCombatStore.getState().state!.combatants[1]).toMatchObject({
      dead: false,
      deathSaves: { successes: 0, failures: 0 },
    });
    // A monster marked alive gets no tally.
    useCombatStore.getState().markDead('wolf', true);
    useCombatStore.getState().markDead('wolf', false);
    expect(useCombatStore.getState().state!.combatants[0]!.deathSaves).toBeNull();
  });
});

describe('a fighter who leaves', () => {
  it('takes their prompts, rolled damage and selection along', () => {
    useCombatStore.setState({
      selectedId: 'wolf',
      savePrompts: [
        {
          combatantId: 'wolf',
          conditionId: 'c',
          conditionName: 'Frightened',
          ability: 'wis',
          dc: 13,
        },
        {
          combatantId: 'thora',
          conditionId: 'd',
          conditionName: 'Poisoned',
          ability: 'con',
          dc: 11,
        },
      ],
      concentrationPrompts: [],
      pendingDamage: [
        {
          id: 'p1',
          sourceId: 'wolf',
          sourceName: 'wolf',
          featureName: 'Bite',
          label: 'Bite',
          parts: [],
        },
      ],
    });
    useCombatStore.getState().remove('wolf');
    const s = useCombatStore.getState();
    expect(s.selectedId).toBeNull();
    expect(s.savePrompts.map((p) => p.combatantId)).toEqual(['thora']);
    expect(s.pendingDamage).toEqual([]);
  });
});

describe('rolled damage queue', () => {
  it('rolls a horde’s damage once for each member standing (ADR 0047)', () => {
    const hurt = combatant('horde', {
      name: 'Wolf horde',
      hp: { current: 20, max: 44, temp: 0 },
      horde: { size: 4, memberHp: 11 },
    });
    useCombatStore.setState({
      state: { ...useCombatStore.getState().state!, combatants: [hurt] },
    });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    useCombatStore.getState().rollAttackFor('horde', bite, bite.attacks[0]!);
    vi.restoreAllMocks();
    // 20 of 44 HP: 2 of 4 standing, so 2d4+2 twice over (4d4+4) and 1d6 twice (2d6).
    // Each die rolls its middle face under rng 0.5: d4 = 3, d6 = 4.
    const parts = useCombatStore.getState().pendingDamage[0]!.parts;
    expect(parts.map((p) => p.amount)).toEqual([4 * 3 + 4, 2 * 4]);
    const log = useCombatStore.getState().state!.log.map((e) => e.text);
    expect(log.some((t) => t.includes('(2 of 4 standing)'))).toBe(true);
  });

  it('rolls a big horde in groups of three members standing (ADR 0052)', () => {
    const pack = combatant('horde', {
      name: 'Wolf horde',
      hp: { current: 88, max: 88, temp: 0 },
      horde: { size: 8, memberHp: 11 },
    });
    useCombatStore.setState({
      state: { ...useCombatStore.getState().state!, combatants: [pack] },
    });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    useCombatStore.getState().rollAttackFor('horde', bite, bite.attacks[0]!);
    vi.restoreAllMocks();
    // Eight standing: three rolls of 3, 3 and 2 members' damage, each its own pending hit.
    // 2d4+2 three times over is 6d4+6 (d4 = 3): 24; twice over 4d4+4: 16.
    const pending = useCombatStore.getState().pendingDamage;
    expect(pending.map((p) => p.parts[0]!.amount)).toEqual([24, 24, 16]);
    expect(pending.map((p) => p.label)).toEqual([
      'Bite · group 1',
      'Bite · group 2',
      'Bite · group 3',
    ]);
    const log = useCombatStore.getState().state!.log.map((e) => e.text);
    expect(log.filter((t) => t.includes('8 of 8 standing'))).toHaveLength(3);
  });

  it('hurts each horde member an area effect catches, up to its hit points (ADR 0052)', () => {
    const pack = combatant('horde', {
      name: 'Wolf horde',
      hp: { current: 66, max: 66, temp: 0 },
      horde: { size: 6, memberHp: 11 },
    });
    useCombatStore.setState({
      state: { ...useCombatStore.getState().state!, combatants: [pack] },
    });
    // A 28-damage Fireball catching three wolves: 11 each, 33 in all.
    useCombatStore
      .getState()
      .damageTargets([{ id: 'horde', share: 'full', caught: 3 }], [{ amount: 28 }], 'Fireball');
    const after = useCombatStore.getState().state!.combatants[0]!;
    expect(after.hp.current).toBe(33);
    const log = useCombatStore.getState().state!.log.map((e) => e.text);
    expect(log.some((t) => t.includes('Wolf horde, 3 members'))).toBe(true);
  });

  it('fells at most three rats with one hit, and rats bite as a swarm (ADR 0052)', () => {
    const rats = combatant('rats', {
      name: 'Rat horde',
      hp: { current: 20, max: 20, temp: 0 },
      horde: { size: 20, memberHp: 1 },
    });
    useCombatStore.setState({
      state: { ...useCombatStore.getState().state!, combatants: [rats] },
    });
    // A 9-damage sword hit fells three rats, not nine.
    useCombatStore.getState().damage('rats', 9, 'slashing');
    expect(useCombatStore.getState().state!.combatants[0]!.hp.current).toBe(17);
    const log = useCombatStore.getState().state!.log.map((e) => e.text);
    expect(log.some((t) => t.includes('3 to the horde, one hit fells at most 3'))).toBe(true);

    // A 1-damage bite counts as 1d4 per member: a group of three rolls 3d4 (d4 = 3 at rng 0.5).
    const nibble: Feature = {
      ...bite,
      attacks: [{ label: 'Bite', toHit: 2, damage: '1', damageType: 'piercing', extraDamage: [] }],
    };
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    useCombatStore.getState().rollAttackFor('rats', nibble, nibble.attacks[0]!);
    vi.restoreAllMocks();
    const pending = useCombatStore.getState().pendingDamage;
    // 17 standing: five rolls of three and one of two.
    expect(pending.map((p) => p.parts[0]!.amount)).toEqual([9, 9, 9, 9, 9, 6]);
  });

  it('queues each attack roll with its damage parts, then applies them to a chosen target', () => {
    const store = useCombatStore.getState();
    store.rollAttackFor('wolf', bite, bite.attacks[0]!);
    const pending = useCombatStore.getState().pendingDamage;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      sourceId: 'wolf',
      sourceName: 'wolf',
      featureName: 'Bite',
      label: 'Bite',
    });
    expect(pending[0]?.hit?.total).toBeGreaterThanOrEqual(5);
    expect(pending[0]?.parts.map((p) => p.type)).toEqual(['piercing', 'fire']);
    const piercing = pending[0]!.parts[0]!.amount;
    const fire = pending[0]!.parts[1]!.amount;

    useCombatStore.getState().applyPendingDamage(pending[0]!.id, [{ id: 'thora', share: 'full' }]);
    const thora = useCombatStore.getState().state!.combatants[1]!;
    // Fire is resisted (halved, rounded down); piercing lands in full.
    expect(thora.hp.current).toBe(20 - piercing - Math.floor(fire / 2));
    expect(useCombatStore.getState().pendingDamage).toEqual([]);
    const log = useCombatStore.getState().state!.log.map((e) => e.text);
    expect(log.some((t) => t.includes('applied to thora'))).toBe(true);
  });

  it('halves on request and can be dismissed', () => {
    const store = useCombatStore.getState();
    store.rollAttackFor(
      'wolf',
      { ...bite, attacks: [] },
      { label: 'Claw', toHit: 4, damage: '10', extraDamage: [] },
    );
    const [p] = useCombatStore.getState().pendingDamage;
    expect(p?.parts).toEqual([{ amount: 10 }]);
    useCombatStore.getState().applyPendingDamage(p!.id, [{ id: 'thora', share: 'half' }]);
    expect(useCombatStore.getState().state!.combatants[1]!.hp.current).toBe(15);

    store.rollAttackFor('wolf', bite, bite.attacks[0]!);
    const [q] = useCombatStore.getState().pendingDamage;
    useCombatStore.getState().dismissPendingDamage(q!.id);
    expect(useCombatStore.getState().pendingDamage).toEqual([]);
  });
});

describe('damage to several targets', () => {
  it('gives each target its own share of one roll', () => {
    const store = useCombatStore.getState();
    useCombatStore.setState({
      state: {
        ...useCombatStore.getState().state!,
        combatants: [...useCombatStore.getState().state!.combatants, combatant('bandit')],
      },
    });
    store.rollAttackFor(
      'wolf',
      { ...bite, attacks: [] },
      { label: 'Breath', damage: '10', damageType: 'fire', extraDamage: [] },
    );
    const [p] = useCombatStore.getState().pendingDamage;
    useCombatStore.getState().applyPendingDamage(p!.id, [
      { id: 'thora', share: 'full' },
      { id: 'bandit', share: 'half' },
    ]);
    const [, thora, bandit] = useCombatStore.getState().state!.combatants;
    // Thora resists fire, so her full 10 lands as 5; the bandit's half share is 5.
    expect(thora!.hp.current).toBe(15);
    expect(bandit!.hp.current).toBe(15);
    const log = useCombatStore.getState().state!.log.map((e) => e.text);
    expect(log).toContain("wolf's Bite applied to thora, bandit (halved)");
  });

  it('applies a called save to the targets the DM picks, PCs included, then closes it', () => {
    useCombatStore.setState({
      saveCall: {
        id: 'call',
        sourceId: 'wolf',
        sourceName: 'wolf',
        featureName: 'Howl',
        ability: 'wis',
        dc: 12,
        halfOnSuccess: true,
        creatures: [],
        pcs: [{ id: 'thora', name: 'Thora', bonus: 2 }],
      },
    });
    useCombatStore.getState().applySaveDamage(9, 'psychic', [{ id: 'thora', share: 'half' }]);
    expect(useCombatStore.getState().state!.combatants[1]!.hp.current).toBe(16);
    expect(useCombatStore.getState().saveCall).toBeNull();
  });
});

describe('roll mode per roll', () => {
  it('rolls one attack with advantage and says so in the log', () => {
    useCombatStore.getState().rollAttackFor('wolf', bite, bite.attacks[0]!, 'advantage');
    const log = useCombatStore.getState().state!.log.map((e) => e.text);
    expect(log.at(-1)).toMatch(/^wolf — Bite \[Bite\] with advantage: to hit/);
    useCombatStore.getState().rollAttackFor('wolf', bite, bite.attacks[0]!);
    expect(useCombatStore.getState().state!.log.at(-1)!.text).toMatch(/^wolf — Bite \[Bite\]: /);
  });
});

describe('the fight and the map (ADR 0012)', () => {
  const now = '2026-09-28T00:00:00.000Z';
  const wolfToken: Token = {
    id: 'w1',
    kind: 'creature',
    ref: { kind: 'custom', name: 'wolf' },
    label: 'wolf',
    x: 2,
    y: 2,
    footprint: 1,
    role: 'enemy',
    hidden: false,
    nameMasked: true,
    dead: false,
  };
  const cave: Scene = {
    schemaVersion: 2,
    id: 's1',
    kind: 'blankGrid',
    title: 'Cave',
    subtitle: '',
    showTitleOverride: null,
    parentId: null,
    order: 0,
    notes: '',
    blank: { cols: 10, rows: 10 },
    tokens: [wolfToken],
    entryMarkers: [],
    playerCamera: { mode: 'fitMap', x: 0, y: 0, zoom: 1 },
    createdAt: now,
    updatedAt: now,
  };
  const enc: Encounter = {
    schemaVersion: 2,
    id: 'enc',
    name: 'Cave fight',
    sceneId: 's1',
    combatants: [
      {
        id: 't-wolf',
        ref: { kind: 'custom', name: 'wolf' },
        quantity: 1,
        role: 'enemy',
        hidden: false,
      },
    ],
    notes: '',
    state: null,
    results: [],
    createdAt: now,
    updatedAt: now,
  };
  const savedScene = () => useCampaignStore.getState().current!.scenes.find((s) => s.id === 's1')!;

  beforeEach(() => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', slug: 'cave', settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [],
        encounters: [enc],
        scenes: [cave],
      } as unknown as CampaignBundle,
    });
    useSceneStore.setState({ selectedId: null, draft: null });
    useCombatStore.setState({
      state: {
        ...useCombatStore.getState().state!,
        combatants: [
          combatant('wolf', { tokenId: 'w1' }),
          combatant('thora', { ref: { kind: 'pc', pcId: 'p', name: 'Thora' }, role: 'ally' }),
        ],
      },
    });
  });

  it('hiding or killing a combatant reaches its token on the map', async () => {
    useCombatStore.getState().toggleHidden('wolf');
    await vi.waitFor(() => expect(savedScene().tokens[0]!.hidden).toBe(true));
    useCombatStore.getState().markDead('wolf', true);
    await vi.waitFor(() => expect(savedScene().tokens[0]!.dead).toBe(true));
    // A draft of that scene (open in the editor) takes the change instead of the saved copy.
    useSceneStore.setState({ selectedId: 's1', draft: savedScene() });
    useCombatStore.getState().toggleHidden('wolf');
    expect(useSceneStore.getState().draft!.tokens[0]!.hidden).toBe(false);
  });

  it('linking a token hands it the fight’s flags and remembers it on the template', async () => {
    useCombatStore.setState({
      state: {
        ...useCombatStore.getState().state!,
        combatants: [combatant('wolf', { hidden: true, templateId: 't-wolf' })],
      },
    });
    useCombatStore.getState().linkToken('wolf', 'w1');
    expect(useCombatStore.getState().state!.combatants[0]!.tokenId).toBe('w1');
    await vi.waitFor(() => expect(savedScene().tokens[0]!.hidden).toBe(true));
    await vi.waitFor(() =>
      expect(window.trifold.encounters.save).toHaveBeenCalledWith(
        expect.objectContaining({
          combatants: [expect.objectContaining({ id: 't-wolf', tokenId: 'w1' })],
        }),
      ),
    );
    useCombatStore.getState().linkToken('wolf', null);
    expect(useCombatStore.getState().state!.combatants[0]!.tokenId).toBeUndefined();
  });

  it('relinks only what needs no judgement, and adds a stranger as a newcomer', async () => {
    const thoraToken: Token = {
      ...wolfToken,
      id: 'p-tok',
      kind: 'pc',
      ref: { kind: 'pc', pcId: 'p', name: 'Thora' },
      label: 'Thora',
    };
    const bear: Token = {
      ...wolfToken,
      id: 'b1',
      ref: { kind: 'custom', name: 'Bear' },
      label: 'Bear',
      hidden: true,
    };
    useCombatStore.getState().relinkTokens([wolfToken, thoraToken, bear]);
    const byId = (id: string) =>
      useCombatStore.getState().state!.combatants.find((c) => c.id === id)!;
    expect(byId('thora').tokenId).toBe('p-tok');

    await useCombatStore.getState().addFromToken(bear);
    const fighters = useCombatStore.getState().state!.combatants;
    expect(fighters.map((c) => c.name)).toEqual(['wolf', 'thora', 'Bear']);
    expect(fighters[2]).toMatchObject({ tokenId: 'b1', hidden: true, hp: { max: 1 } });
    await vi.waitFor(() =>
      expect(window.trifold.encounters.save).toHaveBeenCalledWith(
        expect.objectContaining({
          combatants: expect.arrayContaining([
            expect.objectContaining({ ref: { kind: 'custom', name: 'Bear' } }),
          ]),
        }),
      ),
    );
  });

  it('starts a fight from what the map in play shows, then drives it', async () => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', slug: 'cave', settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [],
        encounters: [enc],
        scenes: [{ ...cave, tokens: [{ ...wolfToken, hidden: true }] }],
      } as unknown as CampaignBundle,
    });
    await useCombatStore.getState().begin(enc, []);
    const wolf = useCombatStore.getState().state!.combatants[0]!;
    expect(wolf).toMatchObject({ name: 'wolf', tokenId: 'w1', hidden: true });
    useCombatStore.getState().toggleHidden(wolf.id);
    await vi.waitFor(() => expect(savedScene().tokens[0]!.hidden).toBe(false));
  });

  it('turns a creature into an NPC that carries its HP, splitting it from its template', async () => {
    useCombatStore.getState().damage('wolf', 5);
    const npc = await useCombatStore.getState().trackAsNpc('wolf');
    expect(npc).toMatchObject({
      name: 'wolf',
      isAlive: true,
      hp: { current: 15, max: 20, temp: 0 },
    });
    expect(useCombatStore.getState().state!.combatants[0]!.ref).toMatchObject({ kind: 'npc' });
    expect(await useCombatStore.getState().trackAsNpc('thora')).toBeNull();
  });
});

describe('previous turn', () => {
  beforeEach(() => {
    useCombatStore.setState({
      state: {
        ...useCombatStore.getState().state!,
        combatants: [
          combatant('wolf', {
            conditions: [
              {
                id: 'grab',
                name: 'Grappled',
                duration: { kind: 'untilSave', ability: 'str', dc: 12 },
                appliedRound: 1,
              },
            ],
          }),
          combatant('drake', {
            conditions: [
              {
                id: 'slow',
                name: 'Slowed',
                duration: { kind: 'rounds', remaining: 3 },
                appliedRound: 1,
              },
            ],
            recharges: [{ id: 'r', featureName: 'Fire Breath', min: 5, available: false }],
          }),
        ],
      },
      savePrompts: [],
    });
  });

  const drake = () => useCombatStore.getState().state!.combatants[1]!;
  const remaining = () => {
    const d = drake().conditions[0]!.duration;
    return d?.kind === 'rounds' ? d.remaining : null;
  };

  it('undoes the last Next whole, so its turn starts once when Next comes again', () => {
    const store = useCombatStore.getState();
    store.next();
    expect(remaining()).toBe(2);
    expect(useCombatStore.getState().savePrompts).toHaveLength(1);
    store.previous();
    expect(useCombatStore.getState().state!.turnIndex).toBe(0);
    expect(remaining()).toBe(3);
    expect(useCombatStore.getState().savePrompts).toHaveLength(0);
    store.next();
    expect(remaining()).toBe(2);
    expect(useCombatStore.getState().savePrompts).toHaveLength(1);
  });

  it('only steps back once the fight has changed since that Next', () => {
    const store = useCombatStore.getState();
    store.next();
    store.damage('drake', 5, 'fire');
    store.previous();
    expect(useCombatStore.getState().state!.turnIndex).toBe(0);
    expect(drake().hp.current).toBe(15);
    expect(remaining()).toBe(2);
    expect(useCombatStore.getState().savePrompts).toHaveLength(0);
  });
});

describe('concentration after damage', () => {
  beforeEach(() => {
    useCombatStore.setState({
      state: {
        ...useCombatStore.getState().state!,
        combatants: [
          combatant('mage', {
            concentrating: { on: 'Fly', since: 1 },
            hp: { current: 60, max: 60, temp: 0 },
          }),
          combatant('cleric', {
            concentrating: { on: 'Bless', since: 1 },
            hp: { current: 60, max: 60, temp: 0 },
          }),
        ],
      },
      concentrationPrompts: [],
    });
  });
  const prompts = () => useCombatStore.getState().concentrationPrompts;

  it('asks one save at half the whole hit, not its last part', () => {
    useCombatStore.getState().damageTargets(
      [{ id: 'mage', share: 'full' }],
      [
        { amount: 30, type: 'fire' },
        { amount: 9, type: 'slashing' },
      ],
    );
    expect(prompts()).toEqual([{ combatantId: 'mage', name: 'mage', dc: 19 }]);
  });

  it('asks each concentrator a hit reaches, and none of one it drops', () => {
    useCombatStore.getState().damageTargets(
      [
        { id: 'mage', share: 'full' },
        { id: 'cleric', share: 'half' },
      ],
      [{ amount: 40, type: 'fire' }],
    );
    expect(prompts().map((p) => [p.combatantId, p.dc])).toEqual([
      ['mage', 20],
      ['cleric', 10],
    ]);
    useCombatStore.getState().damage('mage', 30);
    expect(prompts().map((p) => p.combatantId)).toEqual(['cleric']);
    useCombatStore.getState().dismissConcentration('cleric');
    expect(prompts()).toEqual([]);
  });
});

describe('death saves', () => {
  const down = (deathSaves: Combatant['deathSaves']) =>
    useCombatStore.setState({
      state: {
        ...useCombatStore.getState().state!,
        combatants: [
          combatant('thora', {
            ref: { kind: 'pc', pcId: 'p', name: 'Thora' },
            role: 'ally',
            hp: { current: 0, max: 20, temp: 0 },
            deathSaves,
          }),
        ],
      },
    });
  const thora = () => useCombatStore.getState().state!.combatants[0]!;

  it('keeps a third success as stable and rolls no more saves', () => {
    down({ successes: 2, failures: 1 });
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0.6); // a 13
    useCombatStore.getState().deathSave('thora');
    expect(thora().deathSaves).toEqual({ successes: 3, failures: 1 });
    useCombatStore.getState().deathSave('thora');
    expect(roll).toHaveBeenCalledTimes(1);
    roll.mockRestore();
  });

  it('counts damage at 0 HP as a failure, ending stable, and a third as death', () => {
    down({ successes: 3, failures: 1 });
    useCombatStore.getState().damage('thora', 4, 'slashing');
    expect(thora().deathSaves).toEqual({ successes: 0, failures: 1 });
    useCombatStore.getState().damage('thora', 4, 'slashing');
    useCombatStore.getState().damage('thora', 4, 'slashing');
    expect(thora()).toMatchObject({ dead: true, deathSaves: null });
  });

  it('counts a critical hit on a PC at 0 HP as two failures', () => {
    down({ successes: 1, failures: 0 });
    useCombatStore.setState({
      pendingDamage: [
        {
          id: 'pd',
          sourceId: 'x',
          sourceName: 'Goblin',
          featureName: 'Scimitar',
          label: 'Scimitar',
          hit: { total: 25, natural: 20, crit: true, fumble: false },
          parts: [{ amount: 9, type: 'slashing' }],
        },
      ],
    });
    useCombatStore.getState().applyPendingDamage('pd', [{ id: 'thora', share: 'full' }]);
    expect(thora().deathSaves).toEqual({ successes: 1, failures: 2 });
  });

  it('sets the tally by hand: a save rolled at the table, a correction, stable and dead', () => {
    down({ successes: 0, failures: 0 });
    const store = () => useCombatStore.getState();
    store().setDeathSaves('thora', { successes: 1, failures: 0 });
    store().setDeathSaves('thora', { successes: 1, failures: 2 });
    store().setDeathSaves('thora', { successes: 1, failures: 1 });
    expect(thora().deathSaves).toEqual({ successes: 1, failures: 1 });
    store().setDeathSaves('thora', { successes: 3, failures: 1 });
    expect(thora().deathSaves).toEqual({ successes: 3, failures: 1 });
    store().setDeathSaves('thora', { successes: 3, failures: 3 });
    expect(thora()).toMatchObject({ dead: true, deathSaves: null });
    // A dead PC's tally is not set again.
    store().setDeathSaves('thora', { successes: 0, failures: 0 });
    expect(thora()).toMatchObject({ dead: true, deathSaves: null });
  });

  it('counts one failure for a hit of two damage types, and none for the hit that dropped them', () => {
    down({ successes: 0, failures: 0 });
    useCombatStore.getState().damageTargets(
      [{ id: 'thora', share: 'full' }],
      [
        { amount: 4, type: 'fire' },
        { amount: 3, type: 'slashing' },
      ],
    );
    expect(thora().deathSaves).toEqual({ successes: 0, failures: 1 });
    useCombatStore.setState({
      state: {
        ...useCombatStore.getState().state!,
        combatants: [{ ...thora(), hp: { current: 5, max: 20, temp: 0 }, deathSaves: null }],
      },
    });
    useCombatStore.getState().damageTargets(
      [{ id: 'thora', share: 'full' }],
      [
        { amount: 6, type: 'fire' },
        { amount: 3, type: 'slashing' },
      ],
    );
    expect(thora().deathSaves).toEqual({ successes: 0, failures: 0 });
  });
});

describe('adding to a running fight', () => {
  beforeEach(() => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', slug: 'cave', settings: { initiativeMode: 'perGroup' } },
        pcs: [
          { id: 'p', name: 'Thora', maxHp: 30, ac: 16, initiativeBonus: 2, saves: {} },
          { id: 'b', name: 'Bram', maxHp: 22, ac: 14, initiativeBonus: 0, saves: {} },
        ],
        npcs: [],
        encounters: [{ id: 'enc', combatants: [], results: [] }],
        scenes: [],
        counters: [],
        timers: [],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({
      state: {
        ...useCombatStore.getState().state!,
        combatants: [
          combatant('wolf'),
          combatant('thora', { ref: { kind: 'pc', pcId: 'p', name: 'Thora' }, role: 'ally' }),
        ],
      },
    });
  });

  it('numbers newcomers after the ones already there and keeps them on the encounter', async () => {
    await useCombatStore.getState().addToFight({
      id: 't',
      ref: { kind: 'custom', name: 'wolf' },
      quantity: 2,
      role: 'enemy',
      hidden: false,
      cache: { xp: 50, cr: '1/4', type: 'beast', hp: 11, ac: 13 },
    });
    const names = useCombatStore.getState().state!.combatants.map((c) => c.name);
    expect(names).toEqual(['wolf', 'thora', 'wolf 2', 'wolf 3']);
    expect(useCombatStore.getState().state!.combatants[2]!.hp).toEqual({
      current: 11,
      max: 11,
      temp: 0,
    });
    await vi.waitFor(() =>
      expect(window.trifold.encounters.save).toHaveBeenCalledWith(
        expect.objectContaining({
          combatants: [expect.objectContaining({ id: 't', quantity: 2 })],
        }),
      ),
    );
  });

  it('counts enemies added during the fight in the XP it ends with', async () => {
    const { saveState, finish } = window.trifold.encounters;
    vi.mocked(saveState).mockResolvedValue({} as never);
    vi.mocked(finish).mockResolvedValue({} as never);
    await useCombatStore.getState().addToFight({
      id: 't',
      ref: { kind: 'custom', name: 'wolf' },
      quantity: 2,
      role: 'enemy',
      hidden: false,
      cache: { xp: 50, cr: '1/4', type: 'beast', hp: 11, ac: 13 },
    });
    const result = await useCombatStore.getState().end();
    expect(result?.xpEarned).toBe(100);
    expect(finish).toHaveBeenCalledWith('enc', expect.objectContaining({ xpEarned: 100 }));
  });

  it('adds a waiting PC from the card and leaves one already fighting alone', async () => {
    const pcTemplate = (pcId: string, name: string) =>
      ({
        id: `t-${pcId}`,
        ref: { kind: 'pc', pcId, name },
        quantity: 1,
        role: 'ally',
        hidden: false,
      }) as const;
    await useCombatStore.getState().addToFight(pcTemplate('p', 'Thora'));
    expect(useCombatStore.getState().state!.combatants).toHaveLength(2);
    await useCombatStore.getState().addToFight(pcTemplate('b', 'Bram'));
    const bram = useCombatStore.getState().state!.combatants.find((c) => c.name === 'Bram')!;
    expect(bram).toMatchObject({
      ref: { kind: 'pc', pcId: 'b' },
      hp: { max: 22 },
      initiative: null,
    });
  });
});

describe('pausing fights (ADR 0022)', () => {
  const waiting = (id: string, name: string): Encounter =>
    ({
      schemaVersion: 2,
      id,
      name,
      combatants: [],
      notes: '',
      state: null,
      results: [],
      createdAt: '2026-11-10T00:00:00.000Z',
      updatedAt: '2026-11-10T00:00:00.000Z',
    }) as Encounter;

  beforeEach(() => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', slug: 'split', settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [],
        encounters: [waiting('enc', 'Bridge'), waiting('other', 'Crypt')],
        scenes: [],
      } as unknown as CampaignBundle,
    });
    vi.mocked(window.trifold.encounters.saveState).mockImplementation(async (id, state) => ({
      ...waiting(id, id === 'enc' ? 'Bridge' : 'Crypt'),
      state,
    }));
  });

  it('saves the loaded fight to its encounter and unloads it', async () => {
    const fight = useCombatStore.getState().state;
    expect(await useCombatStore.getState().pause()).toBe(true);
    expect(window.trifold.encounters.saveState).toHaveBeenCalledWith('enc', fight);
    expect(useCombatStore.getState().encounterId).toBeNull();
    const saved = useCampaignStore.getState().current!.encounters.find((e) => e.id === 'enc');
    expect(saved?.state).toEqual(fight);
  });

  it('writes a change made while pausing, so the encounter list holds it', async () => {
    vi.mocked(window.trifold.encounters.saveState).mockImplementationOnce(async (id, state) => {
      // A player's HP from a phone, arriving while the first write is in flight.
      useCombatStore.getState().damage('wolf', 5);
      return { ...waiting(id, 'Bridge'), state };
    });
    expect(await useCombatStore.getState().pause()).toBe(true);
    const saved = useCampaignStore.getState().current!.encounters.find((e) => e.id === 'enc');
    expect(saved?.state?.combatants[0]!.hp.current).toBe(15);
  });

  it('ends with a change made while the end was being written', async () => {
    vi.mocked(window.trifold.encounters.finish).mockResolvedValue({} as never);
    vi.mocked(window.trifold.encounters.saveState).mockImplementationOnce(async (id, state) => {
      useCombatStore.getState().damage('wolf', 5);
      return { ...waiting(id, 'Bridge'), state };
    });
    await useCombatStore.getState().end();
    const calls = vi.mocked(window.trifold.encounters.saveState).mock.calls;
    expect(calls.at(-1)![1]!.combatants[0]!.hp.current).toBe(15);
    expect(
      vi.mocked(window.trifold.encounters.saveState).mock.invocationCallOrder.at(-1),
    ).toBeLessThan(vi.mocked(window.trifold.encounters.finish).mock.invocationCallOrder.at(-1)!);
    expect(useCombatStore.getState().encounterId).toBeNull();
  });

  it('starting another fight pauses the loaded one, so both stay in progress', async () => {
    await useCombatStore.getState().begin(waiting('other', 'Crypt'), []);
    expect(useCombatStore.getState().encounterId).toBe('other');
    const encounters = useCampaignStore.getState().current!.encounters;
    expect(encounters.find((e) => e.id === 'enc')?.state?.round).toBe(1);
  });

  it('writes notes typed a moment before Back with the fight (renderer-encounters-combat#7)', async () => {
    scheduleSave(
      COMBAT_NOTES_SLOT,
      () => useCombatStore.getState().setNotes('Last words', 'enc'),
      400,
    );
    expect(await useCombatStore.getState().pause()).toBe(true);
    expect(window.trifold.encounters.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'enc', notes: 'Last words' }),
    );
    expect(vi.mocked(window.trifold.encounters.save).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(window.trifold.encounters.saveState).mock.invocationCallOrder[0]!,
    );
  });

  it('writes a notes save that runs after the fight was left to its own encounter', async () => {
    useCombatStore.getState().leave();
    await useCombatStore.getState().begin(waiting('other', 'Crypt'), []);
    await useCombatStore.getState().setNotes('Typed for the bridge', 'enc');
    const encounters = useCampaignStore.getState().current!.encounters;
    expect(encounters.find((e) => e.id === 'enc')?.notes).toBe('Typed for the bridge');
    expect(encounters.find((e) => e.id === 'other')?.notes).toBe('');
  });

  it('keeps the fight loaded when the save fails', async () => {
    vi.mocked(window.trifold.encounters.saveState).mockRejectedValueOnce(new Error('disk full'));
    expect(await useCombatStore.getState().pause()).toBe(false);
    expect(useCombatStore.getState().encounterId).toBe('enc');
    expect(useCombatStore.getState().error).toBe('disk full');
  });
});
