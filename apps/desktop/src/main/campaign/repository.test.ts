import { mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LibraryStore } from '../library/LibraryStore';
import { testLogger } from '../test/support';
import {
  CAMPAIGN_SCHEMA_VERSION,
  PC_SCHEMA_VERSION,
  type Combatant,
  type PCCard,
} from '@trifold/schema';
import { CampaignEntities } from './entities';
import { CampaignRepository, entityFile } from './repository';

/** A PC card as the editor sends it: no id, so the repository creates it. */
function card(name: string, extra: Partial<PCCard> = {}): PCCard {
  return {
    schemaVersion: PC_SCHEMA_VERSION,
    id: '',
    name,
    playerName: '',
    classText: '',
    level: 1,
    maxHp: 30,
    ac: 17,
    initiativeBonus: 1,
    speed: 30,
    passives: { perception: 11, insight: 10, investigation: 10 },
    saves: {},
    notes: '',
    createdAt: '',
    updatedAt: '',
    ...extra,
  };
}

const logger = testLogger();
let dir: string;
let store: LibraryStore;
let repo: CampaignRepository;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trifold-campaign-'));
  store = await LibraryStore.open(join(dir, 'Library'));
  repo = new CampaignRepository(store, logger);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('CampaignRepository', () => {
  it('takes an id as a file name, never as a path', async () => {
    expect(entityFile('01JD0000000000000000000000')).toBe('01JD0000000000000000000000.json');
    expect(entityFile('pc-brannoc')).toBe('pc-brannoc.json');
    for (const id of ['', '.', '..', '../library', 'a/b', 'a\\b', 'a\0b']) {
      expect(() => entityFile(id)).toThrow('Bad id');
    }
    await repo.create('The Sunken Keep');
    await expect(repo.getEncounter('../campaign')).rejects.toThrow('Bad id');
    await expect(repo.removePc('../campaign')).rejects.toThrow('Bad id');
    expect((await repo.list())[0]).toMatchObject({ name: 'The Sunken Keep' });
  });

  it('creates a campaign folder with the layout and opens it', async () => {
    const bundle = await repo.create('The Sunken Keep');
    expect(bundle.campaign).toMatchObject({
      name: 'The Sunken Keep',
      slug: 'the-sunken-keep',
      preferredEdition: '2024',
    });
    const entries = await readdir(store.resolvePath('campaigns/the-sunken-keep'));
    for (const folder of [
      'pcs',
      'encounters',
      'scenes',
      'notes',
      'npcs',
      'images',
      'tokens',
      'adventures',
    ]) {
      expect(entries).toContain(folder);
    }
    expect(repo.current).toBe('the-sunken-keep');
    expect((await repo.list())[0]).toMatchObject({
      name: 'The Sunken Keep',
      pcCount: 0,
      encounterCount: 0,
    });
  });

  it('gives duplicate names distinct slugs', async () => {
    await repo.create('Test');
    const second = await repo.create('Test');
    expect(second.campaign.slug).toBe('test-2');
  });

  it("takes a campaign's slug from its folder's name, after a rename in the file manager", async () => {
    const made = await repo.create('The Sunken Keep');
    await repo.close();
    const campaigns = join(dir, 'Library', 'campaigns');
    await rename(join(campaigns, 'the-sunken-keep'), join(campaigns, 'keep'));
    expect((await repo.list())[0]).toMatchObject({ id: made.campaign.id, slug: 'keep' });
    const opened = await repo.open(made.campaign.id);
    expect(opened.campaign.slug).toBe('keep');
    expect(await repo.slugFor('keep')).toBe('keep');
    // The next save writes the folder's name into the file.
    await repo.updateCampaign({ name: 'The Keep' });
    const file = JSON.parse(await readFile(join(campaigns, 'keep', 'campaign.json'), 'utf8'));
    expect(file).toMatchObject({ slug: 'keep', name: 'The Keep' });
  });

  it('keeps a change to the campaign made while entity saves touch its file', async () => {
    await repo.create('The Sunken Keep');
    // Each PC save ends by touching campaign.json; the rename lands among them.
    const [, , renamed] = await Promise.all([
      repo.savePc(card('Thora')),
      repo.savePc(card('Bren')),
      repo.updateCampaign({ name: 'The Drowned Keep' }),
      repo.savePc(card('Odo')),
      repo.touch(),
    ]);
    expect(renamed.name).toBe('The Drowned Keep');
    const bundle = await repo.open('the-sunken-keep');
    expect(bundle.campaign.name).toBe('The Drowned Keep');
    expect(bundle.pcs.map((p) => p.name).sort()).toEqual(['Bren', 'Odo', 'Thora']);
  });

  it('lists an archived campaign as archived, and back again (DESIGN.md §6.3)', async () => {
    const made = await repo.create('The Sunken Keep');
    const slug = await repo.slugFor(made.campaign.id);
    await repo.updateCampaignOf(slug, () => ({ archived: true }));
    expect((await repo.list())[0]).toMatchObject({ name: 'The Sunken Keep', archived: true });
    await repo.updateCampaignOf(slug, () => ({ archived: undefined }));
    expect((await repo.list())[0]).not.toHaveProperty('archived');
    // Nothing else in it changes.
    expect((await repo.open(slug)).campaign.name).toBe('The Sunken Keep');
  });

  it('fails only the campaign change that could not be made', async () => {
    await repo.create('The Sunken Keep');
    const bad = repo.updateCampaign({ name: '' });
    const good = repo.updateCampaign({ name: 'The Drowned Keep' });
    await expect(bad).rejects.toThrow();
    expect((await good).name).toBe('The Drowned Keep');
  });

  it('saves PC cards and lists them in the bundle', async () => {
    await repo.create('Party');
    const thora = await repo.savePc(
      card('Thora', { playerName: 'Sam', level: 5, maxHp: 44, ac: 18 }),
    );
    await repo.savePc(card('Zed'));
    expect(thora.id).not.toBe('');
    expect(thora).toMatchObject({ level: 5, maxHp: 44, ac: 18, initiativeBonus: 1 });
    const bundle = await repo.bundle();
    expect(bundle.pcs.map((p) => p.name)).toEqual(['Thora', 'Zed']);
    await repo.removePc(thora.id);
    expect((await repo.bundle()).pcs).toHaveLength(1);
  });

  it('saves encounters, combat state and results', async () => {
    await repo.create('Fights');
    const e = await repo.saveEncounter({
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: '',
      name: 'Ambush',
      combatants: [],
      notes: '',
      state: null,
      results: [],
      createdAt: '',
      updatedAt: '',
    });
    expect(e.id).toMatch(/^[0-9A-Z]{26}$/);
    const withState = await repo.saveCombatState(e.id, {
      round: 1,
      turnIndex: 0,
      combatants: [],
      log: [],
      startedAt: '2026-09-27T00:00:00.000Z',
    });
    expect(withState.state?.round).toBe(1);
    const finished = await repo.finishEncounter(e.id, {
      endedAt: '2026-09-27T01:00:00.000Z',
      rounds: 3,
      xpEarned: 450,
      casualties: [],
      log: [],
    });
    expect(finished.state).toBeNull();
    expect(finished.results).toHaveLength(1);
    expect((await repo.list())[0]?.encounterCount).toBe(1);
    // A save of that fight landing late does not bring it back; a new run of it saves.
    const late = await repo.saveCombatState(e.id, {
      round: 4,
      turnIndex: 0,
      combatants: [],
      log: [],
      startedAt: '2026-09-27T00:00:00.000Z',
    });
    expect(late.state).toBeNull();
    expect((await repo.getEncounter(e.id)).state).toBeNull();
    const rerun = await repo.saveCombatState(e.id, {
      round: 0,
      turnIndex: -1,
      combatants: [],
      log: [],
      startedAt: '2026-09-27T02:00:00.000Z',
    });
    expect(rerun.state?.round).toBe(0);
  });

  it('starts each run with no campaign open, and remembers none in library.json (ADR 0079)', async () => {
    await repo.create('Persist');
    expect(repo.current).toBe('persist');
    expect(store.getSettings()).not.toHaveProperty('lastOpenCampaignSlug');
    const nextRun = new CampaignRepository(store, logger);
    expect(nextRun.current).toBeNull();
    await repo.close();
    expect(repo.current).toBeNull();
  });

  it('deletes a campaign folder and closes it when it was open', async () => {
    const keep = await repo.create('Keep');
    const gone = await repo.create('Gone');
    await repo.savePc(card('Thora'));
    await repo.remove(gone.campaign.id);
    expect(repo.current).toBeNull();
    expect(await readdir(store.resolvePath('campaigns'))).toEqual(['keep']);
    expect((await repo.list()).map((c) => c.id)).toEqual([keep.campaign.id]);
  });

  it('deletes a closed campaign without touching the open one', async () => {
    const other = await repo.create('Other');
    const open = await repo.create('Open');
    await repo.remove(other.campaign.id);
    expect(repo.current).toBe('open');
    expect((await repo.list()).map((c) => c.id)).toEqual([open.campaign.id]);
    await expect(repo.remove(other.campaign.id)).rejects.toThrow(/not found/);
  });
});

describe('what a fight leaves behind (ADR 0012)', () => {
  it('carries HP to PC cards and tracked NPCs when the encounter finishes', async () => {
    await repo.create('Carry');
    const thora = await repo.savePc(card('Thora'));
    const pell = await repo.savePc(card('Pell'));
    const grak = await new CampaignEntities(repo).saveNpc({
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: '',
      name: 'Grak',
      role: '',
      location: '',
      notes: '',
      isAlive: true,
      createdAt: '',
      updatedAt: '',
    });
    const e = await repo.saveEncounter({
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: '',
      name: 'Ambush',
      combatants: [],
      notes: '',
      state: null,
      results: [],
      createdAt: '',
      updatedAt: '',
    });
    const fighter = (
      id: string,
      ref: Combatant['ref'],
      hp: Combatant['hp'],
      dead = false,
    ): Combatant => ({
      id,
      name: ref.name,
      maskedName: ref.name,
      revealed: true,
      ref,
      role: 'enemy',
      initiative: 10,
      initiativeBonus: 0,
      dexterity: 10,
      hp,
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
      dead,
      hidden: false,
      held: false,
      isLair: false,
    });
    await repo.saveCombatState(e.id, {
      round: 3,
      turnIndex: 0,
      combatants: [
        {
          ...fighter(
            'a',
            { kind: 'pc', pcId: thora!.id, name: 'Thora' },
            { current: 12, max: 30, temp: 2 },
          ),
          // Conditions carry out too, without durations that only count in a fight (ADR 0049).
          conditions: [
            {
              id: 'fr',
              name: 'Frightened',
              duration: { kind: 'rounds', remaining: 2 },
              appliedRound: 2,
            },
          ],
        },
        // A fight's HP may go below 0; the cards keep 0.
        fighter(
          'b',
          { kind: 'npc', npcId: grak.id, name: 'Grak' },
          { current: -5, max: 20, temp: 0 },
          true,
        ),
        fighter(
          'd',
          { kind: 'pc', pcId: pell.id, name: 'Pell' },
          { current: -3, max: 30, temp: 0 },
        ),
        fighter('c', { kind: 'pc', pcId: 'gone', name: 'Nobody' }, { current: 1, max: 1, temp: 0 }),
      ],
      log: [],
      startedAt: '2026-09-27T00:00:00.000Z',
    });
    await repo.finishEncounter(e.id, {
      endedAt: '2026-09-27T01:00:00.000Z',
      rounds: 3,
      xpEarned: 0,
      casualties: [],
      log: [],
    });
    const bundle = await repo.bundle();
    const byName = (name: string) => bundle.pcs.find((p) => p.name === name)!;
    expect(byName('Thora')).toMatchObject({ maxHp: 30, currentHp: 12, tempHp: 2 });
    expect(byName('Pell')).toMatchObject({ currentHp: 0 });
    expect(byName('Thora').conditions).toEqual([{ id: 'fr', name: 'Frightened', appliedRound: 0 }]);
    expect(bundle.npcs[0]).toMatchObject({
      name: 'Grak',
      isAlive: false,
      hp: { current: 0, max: 20, temp: 0 },
    });
    expect(bundle.encounters[0]!.state).toBeNull();
  });
});

describe('copying from another campaign', () => {
  it('copies a PC card at full HP with its portrait, leaving the original alone', async () => {
    const from = await repo.create('First');
    await store.writeText('campaigns/first/tokens/thora.png', 'png bytes');
    const original = await repo.savePc(
      card('Thora', { currentHp: 4, tempHp: 3, portrait: 'tokens/thora.png', notes: 'Owes Pell' }),
    );
    await repo.create('Second');

    const copy = await repo.copyPcFrom(from.campaign.id, original.id);
    expect(copy.id).not.toBe(original.id);
    expect(copy).toMatchObject({ name: 'Thora', maxHp: 30, notes: 'Owes Pell' });
    expect(copy.currentHp).toBeUndefined();
    expect(copy.tempHp).toBeUndefined();
    expect(copy.portrait).toMatch(/^tokens\/\w+\.png$/);
    expect(copy.portrait).not.toBe('tokens/thora.png');
    expect(await readdir(store.resolvePath('campaigns/second/tokens'))).toHaveLength(1);
    expect((await repo.bundle()).pcs.map((p) => p.id)).toEqual([copy.id]);

    const untouched = await repo.bundleOf('first');
    expect(untouched.pcs[0]).toMatchObject({ id: original.id, currentHp: 4 });
  });

  it('copies an NPC alive, without carried HP, keeping its stat block link', async () => {
    const from = await repo.create('First');
    const entities = new CampaignEntities(repo);
    const recordRef = {
      recordId: 'r1',
      sourceId: 's1',
      key: 'bandit captain',
      edition: '2014' as const,
    };
    const mara = await entities.saveNpc({
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: '',
      name: 'Mara Venn',
      recordRef,
      role: 'Bandit captain',
      location: 'The mill',
      notes: '',
      isAlive: false,
      hp: { current: 0, max: 65, temp: 0 },
      createdAt: '',
      updatedAt: '',
    });
    await repo.create('Second');

    const copy = await entities.copyNpcFrom(from.campaign.id, mara.id);
    expect(copy).toMatchObject({
      name: 'Mara Venn',
      role: 'Bandit captain',
      recordRef,
      isAlive: true,
    });
    expect(copy.hp).toBeUndefined();
    expect(copy.id).not.toBe(mara.id);
    expect((await repo.bundle()).npcs.map((n) => n.name)).toEqual(['Mara Venn']);
  });

  it('drops a portrait whose file is missing rather than pointing at nothing', async () => {
    const from = await repo.create('First');
    const original = await repo.savePc(card('Zed', { portrait: 'tokens/gone.png' }));
    await repo.create('Second');
    const copy = await repo.copyPcFrom(from.campaign.id, original.id);
    expect(copy.portrait).toBeUndefined();
  });
});
