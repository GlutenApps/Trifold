import { describe, expect, it } from 'vitest';
import {
  createMigrator,
  CURRENT_SCHEMA_VERSION,
  migrate,
  MigrationError,
  NewerFileError,
  withSharedSheet,
  type MigrationRegistry,
} from './index';

const versions = {
  appConfig: 1,
  library: 4,
  source: 1,
  record: 1,
  campaign: 1,
  pc: 1,
  encounter: 1,
  adventure: 1,
  note: 1,
  npc: 1,
  scene: 1,
  musicLibrary: 1,
  playlist: 1,
  noteTemplate: 1,
  counter: 1,
  timer: 1,
  pinnedRoll: 1,
  session: 1,
  players: 1,
  joined: 1,
  sheetNotices: 1,
  character: 1,
  conversation: 1,
  messageAttachment: 1,
  joinedMessages: 1,
  joinedHandoffs: 1,
};
const registry: MigrationRegistry = {
  appConfig: [],
  library: [
    { from: 1, to: 2, migrate: (d) => ({ ...d, theme: 'dark' }) },
    { from: 2, to: 3, migrate: (d) => ({ ...d, backups: { enabled: true, keepDays: 14 } }) },
    { from: 3, to: 4, migrate: (d) => ({ ...d, workspace: { presets: [] } }) },
  ],
  source: [],
  record: [],
  campaign: [],
  pc: [],
  encounter: [],
  adventure: [],
  note: [],
  npc: [],
  scene: [],
  musicLibrary: [],
  playlist: [],
  noteTemplate: [],
  counter: [],
  timer: [],
  pinnedRoll: [],
  session: [],
  players: [],
  joined: [],
  sheetNotices: [],
  character: [],
  conversation: [],
  messageAttachment: [],
  joinedMessages: [],
  joinedHandoffs: [],
};
const run = createMigrator(registry, versions);

describe('migrate', () => {
  it('brings a version 1 file of every kind to its current version, with no step missing', () => {
    for (const [kind, version] of Object.entries(CURRENT_SCHEMA_VERSION)) {
      const doc = migrate(kind as keyof typeof CURRENT_SCHEMA_VERSION, { schemaVersion: 1 });
      expect([kind, doc['schemaVersion']]).toEqual([kind, version]);
    }
  });

  it('returns a current document unchanged, as a copy', () => {
    const doc = { schemaVersion: 1, libraryPath: null };
    expect(migrate('appConfig', doc)).toEqual(doc);
    expect(migrate('appConfig', doc)).not.toBe(doc);
  });

  it('chains forward migrations and stamps the final version', () => {
    expect(run('library', { schemaVersion: 1 })).toEqual({
      schemaVersion: 4,
      theme: 'dark',
      backups: { enabled: true, keepDays: 14 },
      workspace: { presets: [] },
    });
  });

  it('treats a missing schemaVersion as version 1', () => {
    expect(run('library', {})).toMatchObject({ schemaVersion: 4, theme: 'dark' });
  });

  it('refuses documents from a newer app', () => {
    expect(() => run('library', { schemaVersion: 5 })).toThrow(MigrationError);
    expect(() => run('library', { schemaVersion: 5 })).toThrow(NewerFileError);
  });

  it('fails loudly when a step is missing', () => {
    const broken = createMigrator({ ...registry, library: [] }, versions);
    expect(() => broken('library', { schemaVersion: 1 })).toThrow(/no migration/);
  });

  it('resets saved layouts when the Combat tab folds into Encounters (library 2 → 3)', () => {
    const old = {
      schemaVersion: 2,
      theme: 'light',
      workspace: {
        presets: [{ name: 'Mine', layout: { stage: { groups: [{ tabs: ['combat'] }] } } }],
        seeded: true,
        consoles: { keep: { stage: { groups: [{ tabs: ['combat'] }] } } },
      },
    };
    expect(migrate('library', old)).toEqual({
      schemaVersion: 7,
      theme: 'light',
      workspace: { presets: [], seeded: false, consoles: {} },
    });
  });

  it('drops the TV controls dock section but keeps the rest of a layout (library 3 → 4)', () => {
    const dock = {
      state: 'narrow',
      width: 300,
      sections: [
        { tool: 'tv', open: true },
        { tool: 'scenes', open: true },
        { tool: 'music', open: false },
      ],
    };
    const stage = { groups: [{ tabs: ['map'], active: 'map' }], split: 0.5, maximized: null };
    const old = {
      schemaVersion: 3,
      workspace: {
        presets: [{ name: 'Mine', layout: { stage, dock } }],
        seeded: true,
        consoles: { keep: { stage, dock } },
      },
    };
    const kept = {
      stage,
      dock: {
        ...dock,
        sections: [
          { tool: 'scenes', open: true },
          { tool: 'music', open: false },
        ],
      },
    };
    expect(migrate('library', old)).toEqual({
      schemaVersion: 7,
      workspace: {
        presets: [{ name: 'Mine', layout: kept }],
        seeded: true,
        consoles: { keep: kept },
      },
    });
  });

  it('drops the Dice, Hotkeys and Layouts dock sections when they become pop-ups (library 4 → 5)', () => {
    const dock = {
      state: 'wide',
      width: 400,
      sections: [
        { tool: 'dice', open: true },
        { tool: 'music', open: false },
        { tool: 'scenes', open: true },
        { tool: 'hotkeys', open: true },
        { tool: 'layouts', open: false },
      ],
    };
    const stage = {
      groups: [{ tabs: ['campaign'], active: 'campaign' }],
      split: 0.5,
      maximized: null,
    };
    const old = {
      schemaVersion: 4,
      workspace: {
        presets: [{ name: 'Mine', layout: { stage, dock } }],
        seeded: true,
        consoles: { keep: { stage, dock } },
      },
    };
    const kept = {
      stage,
      dock: {
        ...dock,
        sections: [
          { tool: 'music', open: false },
          { tool: 'scenes', open: true },
        ],
      },
    };
    expect(migrate('library', old)).toEqual({
      schemaVersion: 7,
      workspace: {
        presets: [{ name: 'Mine', layout: kept }],
        seeded: true,
        consoles: { keep: kept },
      },
    });
  });

  it('brings a version 5 Library forward unchanged but for its version (library 5 → 7)', () => {
    const old = { schemaVersion: 5, theme: 'light', sourcePriority: ['homebrew'], role: 'player' };
    expect(migrate('library', old)).toEqual({ ...old, schemaVersion: 7 });
  });

  it('brings a version 6 Library forward unchanged but for its version (library 6 → 7)', () => {
    const old = { schemaVersion: 6, theme: 'light', role: 'gm' };
    expect(migrate('library', old)).toEqual({ ...old, schemaVersion: 7 });
  });

  it('refuses a Library from a newer app as newer, not as damaged', () => {
    const refused = () => migrate('library', { schemaVersion: 8 });
    expect(refused).toThrow(NewerFileError);
    expect(refused).toThrow(/newer than this app supports \(7\)/);
  });

  it('brings every version 1 campaign file forward unchanged but for its version (campaign 1 → 2)', () => {
    const kinds = [
      'campaign',
      'encounter',
      'adventure',
      'note',
      'npc',
      'scene',
      'counter',
      'timer',
      'pinnedRoll',
      'session',
      'players',
    ] as const;
    for (const kind of kinds) {
      const old = { schemaVersion: 1, id: 'x', name: 'Old mill', shared: { books: ['b'] } };
      expect(migrate(kind, old)).toEqual({ ...old, schemaVersion: 2 });
      // A newer one is refused, so this build never saves over what it cannot read.
      expect(() => migrate(kind, { schemaVersion: 3 })).toThrow(NewerFileError);
    }
  });

  it('brings a version 1 character forward unchanged but for its version (character 1 → 2)', () => {
    const old = {
      schemaVersion: 1,
      id: 'C1',
      name: 'Lamplighter',
      kind: 'trifold',
      sheet: { coins: { gp: 12 }, hpLog: { rolls: [8] }, pactSlots: { level: 2, count: 2 } },
    };
    expect(migrate('character', old)).toEqual({ ...old, schemaVersion: 5 });
  });

  it('brings a version 3 character forward unchanged but for its version (character 3 → 4 → 5)', () => {
    const old = {
      schemaVersion: 3,
      id: 'C1',
      kind: 'trifold',
      sheet: { classes: [{ name: 'Wizard', level: 3 }], spells: [] },
    };
    expect(migrate('character', old)).toEqual({ ...old, schemaVersion: 5 });
  });

  it('brings a PC card’s version 2 shared sheet to 5, and the card drops its builtFor', () => {
    const pc = {
      schemaVersion: 2,
      id: 'p1',
      name: 'Thora',
      playerSheet: {
        character: { schemaVersion: 2, id: 'K1', builtFor: { campaignId: 'J1', name: 'Greyford' } },
        sharedAt: '2026-12-01T00:00:00.000Z',
      },
    };
    const sheet = (migrate('pc', pc)['playerSheet'] as { character: Record<string, unknown> })
      .character;
    expect(sheet).toMatchObject({ schemaVersion: 5, id: 'K1' });
    // The campaign is the player's own: the card's sheet keeps none (PlayerSheet omits it).
    expect(sheet).not.toHaveProperty('builtFor');
  });

  it('renames builtFor to campaign (character 2 → 3, ADR 0091)', () => {
    const built = { campaignId: 'K1', name: 'Greyford' };
    expect(migrate('character', { schemaVersion: 2, id: 'C1', builtFor: built })).toEqual({
      schemaVersion: 5,
      id: 'C1',
      campaign: built,
    });
    // Built for no campaign: nothing is added.
    expect(migrate('character', { schemaVersion: 2, id: 'C2' })).toEqual({
      schemaVersion: 5,
      id: 'C2',
    });
  });

  it('turns a joined campaign’s link into a pairing with no PC yet (joined 1 → 3, ADR 0091, ADR 0093)', () => {
    expect(
      migrate('joined', {
        schemaVersion: 1,
        campaignId: 'c1',
        characterId: 'K1',
        sheetAnswered: '{"pcId":"p1"}',
      }),
    ).toEqual({
      schemaVersion: 3,
      campaignId: 'c1',
      // The GM's last answer goes (ADR 0093): what was last in step is found at the next connection.
      sheets: [{ pcId: null, characterId: 'K1', synced: null }],
    });
    expect(
      migrate('joined', {
        schemaVersion: 2,
        campaignId: 'c1',
        sheets: [{ pcId: 'p1', characterId: 'K1', answered: '{"pcId":"p1"}' }],
      }),
    ).toEqual({
      schemaVersion: 3,
      campaignId: 'c1',
      sheets: [{ pcId: 'p1', characterId: 'K1', synced: null }],
    });
    expect(
      migrate('joined', {
        schemaVersion: 1,
        campaignId: 'c1',
        characterId: null,
        sheetAnswered: null,
      }),
    ).toEqual({ schemaVersion: 3, campaignId: 'c1', sheets: [] });
  });

  it('refuses a character from a newer app as newer, not as damaged', () => {
    const refused = () => migrate('character', { schemaVersion: 6, id: 'C1' });
    expect(refused).toThrow(NewerFileError);
    try {
      refused();
    } catch (e) {
      expect(e).toMatchObject({ kind: 'character', version: 6, supported: 5 });
    }
  });

  it('rejects non-objects', () => {
    expect(() => migrate('record', 'nope')).toThrow(MigrationError);
    expect(() => migrate('record', [1])).toThrow(MigrationError);
  });
});

describe('a PC card’s shared sheet', () => {
  // A character schema one version on, as the first bump will make it.
  const character = (doc: unknown) => {
    const sheet = doc as { schemaVersion?: number };
    if ((sheet.schemaVersion ?? 1) > 2) throw new MigrationError('character: newer');
    return { ...sheet, schemaVersion: 2, added: true };
  };
  const card = (sheetVersion: number) => ({
    schemaVersion: 1,
    id: 'p1',
    name: 'Thora',
    playerSheet: {
      character: { schemaVersion: sheetVersion, name: 'Thora' },
      from: 'Sam',
      sharedAt: '2026-12-01T00:00:00.000Z',
    },
  });

  it('comes forward with the card', () => {
    expect(withSharedSheet(card(1), character)['playerSheet']).toEqual({
      character: { schemaVersion: 2, name: 'Thora', added: true },
      from: 'Sam',
      sharedAt: '2026-12-01T00:00:00.000Z',
    });
  });

  it('is left out when it cannot be read, and the card stays', () => {
    const out = withSharedSheet(card(3), character);
    expect(out).toEqual({ schemaVersion: 1, id: 'p1', name: 'Thora' });
    expect(withSharedSheet({ id: 'p1', playerSheet: 'x' }, character)).toEqual({ id: 'p1' });
  });

  it('is reached by migrate for a pc, and a card without one is untouched', () => {
    expect(migrate('pc', { schemaVersion: 1, id: 'p1' })).not.toHaveProperty('playerSheet');
    const out = migrate('pc', card(99));
    expect(out).not.toHaveProperty('playerSheet');
    expect(out['name']).toBe('Thora');
  });
});
