import { describe, expect, it } from 'vitest';
import { AppConfig, defaultAppConfig } from './appConfig';
import { SheetRef, Sheet as SheetSchema } from './character';
import {
  Conversation,
  CONVERSATION_SCHEMA_VERSION,
  Message,
  MessagePicture,
  NEWER_MESSAGE_TEXT,
  readTalkUpdate,
  TALK_UPDATE_CONVERSATIONS_MAX,
} from './messages';
import {
  defaultLibrarySettings,
  isWebTabKey,
  isWebUrl,
  LIBRARY_SCHEMA_VERSION,
  normalizeWebUrl,
  LibrarySettings,
  PlayerShellLayout,
  ShellLayout,
  StageGroup,
  WebTab,
  webTabId,
  webTabKey,
} from './library';
import {
  Campaign,
  CAMPAIGN_SCHEMA_VERSION,
  clampQuantity,
  MAX_QUANTITY,
  NPC,
  PCCard,
  Scene,
  PC_SCHEMA_VERSION,
} from './campaign';
import {
  Character,
  CharacterBuild,
  CHARACTER_SCHEMA_VERSION,
  PlayerSheet,
  SheetUrl,
} from './character';
import { Source } from './source';
import { migrate } from '../migrations/index';

describe('LibrarySettings', () => {
  it('fills every default from just a schemaVersion', () => {
    expect(defaultLibrarySettings()).toEqual({
      schemaVersion: LIBRARY_SCHEMA_VERSION,
      indexVersion: 0,
      campaignOpenedAt: {},
      theme: 'dark',
      playerDisplayId: null,
      edition2024Books: [],
      books: {},
      collections: [],
      duplicateChoices: {},
      disabledSourceIds: [],
      sourcePriority: [],
      backups: { enabled: true, keepDays: 14 },
      music: {
        outputDeviceId: null,
        masterVolume: 0.8,
        musicVolume: 0.8,
        ambienceVolume: 0.6,
        sfxVolume: 0.8,
        crossfadeSec: 4,
      },
      workspace: {
        presets: [],
        seeded: false,
        consoles: {},
        webTabs: [],
        playerConsoles: {},
        playerPresets: [],
      },
      sampleCampaign: { added: false },
      role: null,
    });
  });

  it('rejects an unknown schemaVersion', () => {
    expect(LibrarySettings.safeParse({ schemaVersion: LIBRARY_SCHEMA_VERSION + 1 }).success).toBe(
      false,
    );
  });

  it('keeps explicit values', () => {
    const parsed = LibrarySettings.parse({
      schemaVersion: LIBRARY_SCHEMA_VERSION,
      theme: 'light',
      playerDisplayId: 42,
    });
    expect(parsed.theme).toBe('light');
    expect(parsed.playerDisplayId).toBe(42);
  });

  it('reads a file that still carries the removed lastOpenCampaignSlug and checkForUpdates', () => {
    const parsed = LibrarySettings.parse({
      schemaVersion: LIBRARY_SCHEMA_VERSION,
      lastOpenCampaignSlug: 'greyford',
      checkForUpdates: true,
      theme: 'light',
    });
    expect(parsed.theme).toBe('light');
    expect(parsed).not.toHaveProperty('lastOpenCampaignSlug');
    expect(parsed).not.toHaveProperty('checkForUpdates');
  });
});

describe('Campaign', () => {
  it('reads a file that still carries the removed enabledSourceIds', () => {
    const parsed = Campaign.parse({
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: '01J0000000000000000000000A',
      name: 'Greyford',
      slug: 'greyford',
      enabledSourceIds: ['srd-2024'],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(parsed.name).toBe('Greyford');
    expect(parsed).not.toHaveProperty('enabledSourceIds');
  });
});

describe('PlayerShellLayout (docs/PLAYER-MODE.md)', () => {
  const layout = {
    stage: { groups: [{ tabs: ['table', 'sheets', 'web:01A'], active: 'table' }] },
    dock: { sections: [{ tool: 'myCharacters', open: true }, { tool: 'initiative' }] },
  };

  it('takes the player kinds and web tabs, with the stage and dock defaults', () => {
    const parsed = PlayerShellLayout.parse(layout);
    expect(parsed.stage.groups[0]?.tabs).toEqual(['table', 'sheets', 'web:01A']);
    expect(parsed.stage.split).toBe(0.5);
    expect(parsed.dock.state).toBe('wide');
    expect(parsed.dock.sections[1]).toEqual({ tool: 'initiative', open: false });
  });

  it('refuses the GM console kinds, and the GM layout refuses the player kinds', () => {
    const gmTab = { ...layout, stage: { groups: [{ tabs: ['encounters'], active: null }] } };
    expect(PlayerShellLayout.safeParse(gmTab).success).toBe(false);
    const gmTool = { ...layout, dock: { sections: [{ tool: 'scenes' }] } };
    expect(PlayerShellLayout.safeParse(gmTool).success).toBe(false);
    expect(
      ShellLayout.safeParse({
        stage: { groups: [{ tabs: ['table'], active: null }] },
        dock: {},
      }).success,
    ).toBe(false);
  });

  it('is kept per joined campaign in the workspace, beside the GM consoles', () => {
    const parsed = LibrarySettings.parse({
      schemaVersion: LIBRARY_SCHEMA_VERSION,
      workspace: { playerConsoles: { '01HZXCAMPAIGN': layout } },
    });
    expect(parsed.workspace.playerConsoles['01HZXCAMPAIGN']?.dock.sections).toHaveLength(2);
    expect(parsed.workspace.consoles).toEqual({});
  });
});

describe('ShellLayout tray (ADR 0023)', () => {
  const base = {
    stage: { groups: [{ tabs: ['campaign'], active: 'campaign' }] },
    dock: {},
  };

  it('gives a layout saved before the tray existed VTT, Music and Encounters', () => {
    expect(ShellLayout.parse(base).tray).toEqual(['map', 'music', 'encounters']);
  });

  it('drops unknown items, repeats and anything past the fourth instead of failing', () => {
    const tray = ['music', 'music', 'nonsense', 7, 'timer:01A', 'counter:01B', 'map', 'encounters'];
    expect(ShellLayout.parse({ ...base, tray }).tray).toEqual([
      'music',
      'timer:01A',
      'counter:01B',
      'map',
    ]);
  });

  it('keeps an empty tray empty', () => {
    expect(ShellLayout.parse({ ...base, tray: [] }).tray).toEqual([]);
  });
});

describe('AppConfig', () => {
  it('has sane defaults', () => {
    expect(defaultAppConfig()).toEqual({
      schemaVersion: 1,
      libraryPath: null,
      recentLibraries: [],
      consoleWindow: null,
      audioSource: 'computer',
      phoneAudioDevices: [],
      backupCopy: { folder: null, lastCopyAt: null, lastError: null },
      updates: {
        enabled: false,
        asked: false,
        lastCheckAt: null,
        available: null,
        dismissedVersion: null,
        lastError: null,
      },
      tableServerPort: null,
      textSize: 'default',
    });
  });

  it('reads a config.json written before the update check existed, with the check off', () => {
    const old = { schemaVersion: 1, libraryPath: 'D:\\Library' };
    expect(AppConfig.parse(old).updates).toMatchObject({ enabled: false, asked: false });
  });

  it('reads a config.json written before the backup copy folder existed', () => {
    const old = { schemaVersion: 1, libraryPath: 'D:\\Library' };
    expect(AppConfig.parse(old).backupCopy).toEqual({
      folder: null,
      lastCopyAt: null,
      lastError: null,
    });
  });
});

describe('Source', () => {
  it('accepts the documented shape from DATA-FORMATS.md §5.1', () => {
    const parsed = Source.parse({
      schemaVersion: 1,
      id: '01JABCDEFGHJKMNPQRSTVWXYZ0',
      name: 'My compendium',
      kind: 'xml',
      filePath: 'original.xml',
      fileHash: 'sha256:abc',
      enabled: true,
      defaultEdition: '2014',
      edition2024Books: ['Example Book (2024)'],
      license: { nonSrd: true, attribution: null },
      importedAt: '2026-09-27T18:42:00Z',
      recordCounts: { monster: 3, spell: 1 },
      warnings: ['1 monster missing cr'],
    });
    expect(parsed.importerVersion).toBe(0);
    expect(parsed.recordCounts.monster).toBe(3);
    expect(parsed.recordCounts.item).toBeUndefined();
  });

  it('rejects a non-ISO importedAt', () => {
    const result = Source.safeParse({
      schemaVersion: 2,
      id: 'x',
      name: 'x',
      kind: 'xml',
      license: { nonSrd: false },
      importedAt: 'yesterday',
    });
    expect(result.success).toBe(false);
  });
});

describe('Scene', () => {
  const base = {
    schemaVersion: CAMPAIGN_SCHEMA_VERSION,
    id: 's1',
    kind: 'map',
    title: 'Old mill',
    image: { path: 'images/a.png', displayPath: 'images/a.jpg', width: 1400, height: 1000 },
    createdAt: '2026-09-28T00:00:00.000Z',
    updatedAt: '2026-09-28T00:00:00.000Z',
  };

  it('reads a map saved before background variants existed', () => {
    const parsed = Scene.parse(base);
    expect(parsed.backgrounds).toBeUndefined();
    expect(parsed.image?.width).toBe(1400);
  });

  it('keeps background variants and the active one', () => {
    const parsed = Scene.parse({
      ...base,
      backgrounds: [
        { id: 'b1', name: 'Day', image: base.image },
        {
          id: 'b2',
          name: 'Night',
          image: { path: 'images/b.png', displayPath: 'images/b.jpg', width: 1400, height: 1000 },
        },
      ],
      activeBackgroundId: 'b2',
    });
    expect(parsed.backgrounds?.map((b) => b.name)).toEqual(['Day', 'Night']);
    expect(parsed.activeBackgroundId).toBe('b2');
  });
});

describe('stage tabs', () => {
  it('accepts majors and web tab keys, nothing else', () => {
    expect(StageGroup.parse({ tabs: ['campaign', 'web:01ARZ3'], active: 'web:01ARZ3' })).toEqual({
      tabs: ['campaign', 'web:01ARZ3'],
      active: 'web:01ARZ3',
    });
    expect(StageGroup.safeParse({ tabs: ['browser'] }).success).toBe(false);
    expect(StageGroup.safeParse({ tabs: ['web:'] }).success).toBe(false);
  });

  it('round-trips a web tab key', () => {
    const key = webTabKey('abc');
    expect(key).toBe('web:abc');
    expect(isWebTabKey(key)).toBe(true);
    expect(isWebTabKey('campaign')).toBe(false);
    expect(webTabId(key)).toBe('abc');
  });

  it('defaults a web tab to following the page title', () => {
    expect(WebTab.parse({ id: 'a', title: 'Docs', url: 'https://example.com' }).autoTitle).toBe(
      true,
    );
  });
});

describe('web URLs', () => {
  it('accepts http and https only', () => {
    expect(isWebUrl('https://example.com/doc')).toBe(true);
    expect(isWebUrl('http://localhost:8080')).toBe(true);
    expect(isWebUrl('file:///C:/secrets.txt')).toBe(false);
    expect(isWebUrl('javascript:alert(1)')).toBe(false);
    expect(isWebUrl('not a url')).toBe(false);
  });

  it('adds https to a bare host and keeps an explicit scheme', () => {
    expect(normalizeWebUrl('example.com/page')).toBe('https://example.com/page');
    expect(normalizeWebUrl('  http://example.com ')).toBe('http://example.com');
  });

  it('refuses blanks and non-web schemes', () => {
    expect(normalizeWebUrl('')).toBeNull();
    expect(normalizeWebUrl('file:///tmp/x')).toBeNull();
  });
});

describe('what a fight leaves behind (ADR 0012)', () => {
  const now = '2026-09-27T00:00:00.000Z';

  it('reads a PC card saved before current HP existed, and keeps one with it', () => {
    const base = {
      schemaVersion: PC_SCHEMA_VERSION,
      id: 'p',
      name: 'Thora',
      createdAt: now,
      updatedAt: now,
    };
    expect(PCCard.parse(base)).toMatchObject({ maxHp: 10 });
    expect(PCCard.parse(base).currentHp).toBeUndefined();
    expect(PCCard.parse({ ...base, currentHp: 4, tempHp: 2 })).toMatchObject({
      currentHp: 4,
      tempHp: 2,
    });
  });

  it('brings a PC card from version 1 forward: dndBeyondUrl becomes sheetUrl (ADR 0070)', () => {
    const v1 = { schemaVersion: 1, id: 'p', name: 'Thora', createdAt: now, updatedAt: now };
    const moved = PCCard.parse(migrate('pc', { ...v1, dndBeyondUrl: 'https://example.test/c/1' }));
    expect(moved).toMatchObject({
      schemaVersion: PC_SCHEMA_VERSION,
      sheetUrl: 'https://example.test/c/1',
    });
    expect(moved).not.toHaveProperty('dndBeyondUrl');
    // Something that is not a web address is dropped, not kept where nothing could open it.
    expect(PCCard.parse(migrate('pc', { ...v1, dndBeyondUrl: 'not a link' }))).not.toHaveProperty(
      'sheetUrl',
    );
    // Too long for a sheet link is dropped too, so the card still loads.
    const long = `https://example.test/${'c'.repeat(2000)}`;
    expect(PCCard.parse(migrate('pc', { ...v1, dndBeyondUrl: long }))).not.toHaveProperty(
      'sheetUrl',
    );
    expect(PCCard.parse(migrate('pc', v1)).schemaVersion).toBe(PC_SCHEMA_VERSION);
    expect(() =>
      PCCard.parse({ ...v1, schemaVersion: PC_SCHEMA_VERSION, sheetUrl: 'file:///C:/x' }),
    ).toThrow();
  });

  it('saves a sheet link only if a web tab will open it, and still loads older odd ones', () => {
    const odd = [
      'https://user:pw@example.test/sheet',
      'https://example.test:port/sheet',
      'http://:8080/',
      ' https://example.test/sheet',
    ];
    const fine = ['https://example.test/c/1', 'http://example.test:8080/x?y=1#z', 'HTTPS://A.TEST'];
    for (const url of [...odd, ...fine]) {
      expect(SheetUrl.safeParse(url).success, url).toBe(isWebUrl(url) && url === url.trim());
    }
    for (const url of fine) expect(SheetUrl.safeParse(url).success, url).toBe(true);
    // A file written before the rule matched still loads; the link that would not open is dropped.
    const pc = {
      schemaVersion: PC_SCHEMA_VERSION,
      id: 'p',
      name: 'Thora',
      createdAt: now,
      updatedAt: now,
    };
    const card = PCCard.parse({ ...pc, sheetUrl: odd[0] });
    expect(card.sheetUrl).toBeUndefined();
    expect(PCCard.parse({ ...pc, sheetUrl: fine[0] }).sheetUrl).toBe(fine[0]);
    const character = {
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      id: 'C1',
      name: 'Lamplighter',
      kind: 'external',
      createdAt: now,
      updatedAt: now,
    };
    const read = Character.safeParse({ ...character, sheetUrl: odd[0] });
    expect(read.success).toBe(true);
    expect(read.data?.sheetUrl).toBeUndefined();
    expect(Character.parse({ ...character, sheetUrl: fine[1] }).sheetUrl).toBe(fine[1]);
  });

  it('keeps an NPC’s HP block only once it has fought', () => {
    const base = {
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: 'n',
      name: 'Grak',
      createdAt: now,
      updatedAt: now,
    };
    expect(NPC.parse(base).hp).toBeUndefined();
    expect(NPC.parse({ ...base, hp: { current: 3, max: 7 } }).hp).toEqual({
      current: 3,
      max: 7,
      temp: 0,
    });
  });
});

describe('clampQuantity', () => {
  it('holds a How many box to a whole number the schema takes', () => {
    expect([500, '2.5', 0, -3, '', 'x', 50, '7'].map(clampQuantity)).toEqual([
      MAX_QUANTITY,
      2,
      1,
      1,
      1,
      1,
      50,
      7,
    ]);
  });
});

describe('Character (DATA-FORMATS §5.7)', () => {
  const now = '2026-11-23T00:00:00.000Z';

  it('reads a minimal External character, filling the table numbers and leaving no sheet', () => {
    const c = Character.parse({
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      id: '01JLAMPLIGHTER',
      name: 'Lamplighter',
      kind: 'external',
      createdAt: now,
      updatedAt: now,
    });
    expect(c).toEqual({
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      id: '01JLAMPLIGHTER',
      name: 'Lamplighter',
      kind: 'external',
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
      notes: '',
      createdAt: now,
      updatedAt: now,
    });
    expect(c).not.toHaveProperty('sheet');
    expect(c).not.toHaveProperty('build');
  });

  it('refuses a character with no name, a bad id, an unknown kind or a non-web sheet link', () => {
    const base = {
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      id: 'C1',
      name: 'Lamplighter',
      kind: 'external',
      createdAt: now,
      updatedAt: now,
    };
    expect(Character.safeParse(base).success).toBe(true);
    expect(Character.safeParse({ ...base, name: '' }).success).toBe(false);
    expect(Character.safeParse({ ...base, id: '../escape' }).success).toBe(false);
    expect(Character.safeParse({ ...base, kind: 'npc' }).success).toBe(false);
    expect(Character.safeParse({ ...base, sheetUrl: 'file:///C:/x' }).success).toBe(false);
    expect(Character.safeParse({ ...base, schemaVersion: 1 }).success).toBe(false);
  });

  // The example in DATA-FORMATS §5.7, as a Trifold character was written before coins, the
  // hit point log, status, item uses and the build changes.
  const documented = {
    schemaVersion: CHARACTER_SCHEMA_VERSION,
    id: '01JARIA',
    name: 'Aria',
    kind: 'trifold',
    edition: '2024',
    sheetUrl: 'https://example.test/sheet/aria',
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
      species: '',
      background: '',
      classes: [{ name: 'Rogue', subclass: '', level: 3 }],
      abilities: { str: 10, dex: 16, con: 12, int: 13, wis: 10, cha: 14 },
      saves: ['dex', 'int'],
      skills: { stealth: 'expertise' },
      otherProficiencies: '',
      maxHp: 21,
      armor: { kind: 'light', base: 11, shield: false, bonus: 0 },
      speed: 30,
      spellcastingAbility: null,
      slots: [],
      attacks: [],
      features: [],
      spells: [],
      equipment: [],
      gp: 0,
      overrides: { ac: 15 },
    },
    notes: '',
    createdAt: now,
    updatedAt: now,
  };

  it('reads the documented older Trifold character as it was, adding nothing it lacked', () => {
    const c = Character.parse(documented);
    expect(c.sheet).toMatchObject(documented.sheet);
    expect(c.sheet!.overrides).toEqual({ ac: 15 });
    expect(c.sheet!.skills).toEqual({ stealth: 'expertise' });
    // Added later, all optional: absent on an older sheet, so max HP stays as typed and every
    // coin is the gold it kept.
    for (const later of ['hpLog', 'coins', 'status', 'slotsUsed', 'pactSlots', 'kept']) {
      expect(c.sheet).not.toHaveProperty(later);
    }
    for (const later of ['build', 'forms', 'portrait', 'campaign', 'dead', 'archived']) {
      expect(c).not.toHaveProperty(later);
    }
  });

  it('fills a sheet’s defaults from an empty one', () => {
    const c = Character.parse({ ...documented, sheet: {} });
    expect(c.sheet).toMatchObject({
      species: '',
      classes: [],
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      maxHp: 10,
      armor: { kind: 'none', base: 11, shield: false, bonus: 0 },
      speed: 30,
      spellcastingAbility: null,
      gp: 0,
      overrides: {},
    });
  });

  it('takes an override up to 999 and no further', () => {
    const withOverride = (maxHp: number) =>
      Character.safeParse({ ...documented, sheet: { ...documented.sheet, overrides: { maxHp } } });
    expect(withOverride(999).success).toBe(true);
    expect(withOverride(1000).success).toBe(false);
    expect(withOverride(-21).success).toBe(false);
  });
});

describe('CharacterBuild', () => {
  const fighter = { kind: 'class', key: 'fighter', name: 'Fighter' };

  it('reads a build with only the edition and the class, as Level up writes for an imported sheet', () => {
    expect(CharacterBuild.parse({ edition: '2024', class: fighter })).toEqual({
      edition: '2024',
      class: fighter,
      size: 'Medium',
      classSkills: [],
      hitPoints: [],
      improvements: [],
    });
    expect(CharacterBuild.parse({ edition: '2014', class: fighter }).edition).toBe('2014');
  });

  it('refuses a build without a class, or with a class ref missing its key', () => {
    expect(CharacterBuild.safeParse({ edition: '2024' }).success).toBe(false);
    expect(
      CharacterBuild.safeParse({ edition: '2024', class: { kind: 'class', name: 'Fighter' } })
        .success,
    ).toBe(false);
  });
});

describe('PlayerSheet (ADR 0078)', () => {
  const now = '2026-11-23T00:00:00.000Z';

  it('drops the private notes, the build and the picture, and keeps the sheet', () => {
    const shared = PlayerSheet.parse({
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      id: 'C1',
      name: 'Lamplighter',
      kind: 'trifold',
      sheet: { classes: [{ name: 'Rogue', subclass: '', level: 2 }] },
      notes: 'Owes the Copper Ward forty gold.',
      build: { edition: '2024', class: { kind: 'class', key: 'rogue', name: 'Rogue' } },
      portrait: 'characters/portraits/01JPICT.png',
      createdAt: now,
      updatedAt: now,
    });
    expect(shared).not.toHaveProperty('notes');
    expect(shared).not.toHaveProperty('build');
    expect(shared).not.toHaveProperty('portrait');
    expect(shared.sheet!.classes).toEqual([{ name: 'Rogue', subclass: '', level: 2 }]);
    expect(shared.name).toBe('Lamplighter');
  });
});

describe('what comes from another device stays in bounds (audit 2026-12-13)', () => {
  it('takes a message id only as a safe file and path part', () => {
    const message = { at: '2026-12-14T09:00:00.000Z', from: 'gm', text: 'Hi' };
    expect(Message.safeParse({ ...message, id: '01JF0000000000000000000000' }).success).toBe(true);
    expect(Message.safeParse({ ...message, id: '../../library' }).success).toBe(false);
  });

  it('cuts an over-long record link instead of refusing the sheet, and keeps each save once', () => {
    const ref = SheetRef.parse({ kind: 'spell', key: 'x'.repeat(900), name: 'Light' });
    expect(ref.key).toHaveLength(500);
    const sheet = SheetSchema.parse({ saves: ['wis', 'cha', 'wis', 'wis'] });
    expect(sheet.saves).toEqual(['wis', 'cha']);
  });
});

describe('messages (ADR 0103)', () => {
  const ULID = '01JF0000000000000000000000';
  it('keeps a message picture inside messages/pictures/, named by Trifold', () => {
    const ok = (path: string) => MessagePicture.safeParse({ kind: 'picture', path }).success;
    expect(ok(`messages/pictures/${ULID}.png`)).toBe(true);
    expect(ok(`messages/pictures/${ULID}.webp`)).toBe(true);
    expect(ok(`messages/pictures/../${ULID}.png`)).toBe(false);
    expect(ok(`images/${ULID}.png`)).toBe(false);
    expect(ok(`messages/pictures/${ULID}.gif`)).toBe(false);
    expect(ok(`messages/pictures/${ULID.toLowerCase()}.png`)).toBe(false);
  });

  it('takes a message with text, an attachment or both, never an empty one', () => {
    const base = { id: ULID, at: '2026-12-14T00:00:00.000Z', from: 'gm' };
    expect(Message.safeParse({ ...base, text: 'Hello' }).success).toBe(true);
    expect(Message.safeParse({ ...base, attachment: { kind: 'picture' } }).success).toBe(true);
    expect(Message.safeParse(base).success).toBe(false);
    expect(Message.safeParse({ ...base, text: '' }).success).toBe(false);
  });

  it('holds a conversation to 1 to 20 members', () => {
    const conversation = (members: string[]) =>
      Conversation.safeParse({
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
        id: ULID,
        kind: 'group',
        members,
        startedBy: 'gm',
        createdAt: '2026-12-14T00:00:00.000Z',
      }).success;
    const pcs = (n: number) => Array.from({ length: n }, (_, i) => `pc${i}`);
    expect(conversation(pcs(1))).toBe(true);
    expect(conversation(pcs(20))).toBe(true);
    expect(conversation([])).toBe(false);
    expect(conversation(pcs(21))).toBe(false);
  });
});

describe('reading a table’s conversations one message at a time (audit msg-player#5)', () => {
  const ULID = '01JF0000000000000000000000';
  const at = '2026-12-14T00:00:00.000Z';
  const good = { id: ULID, at, from: 'gm', text: 'Hello' };
  const newer = { id: 'newer', at, from: 'gm', attachment: { kind: 'map' } };
  const conversation = (id: string, messages: unknown[]) => ({
    id,
    kind: 'direct',
    members: ['brannoc'],
    startedBy: 'gm',
    createdAt: at,
    messages,
  });

  it('reads a party sent alone, and refuses one that is not a list', () => {
    expect(
      readTalkUpdate({ type: 'talkParty', party: [{ id: 'brannoc', name: 'Brannoc' }] }).update,
    ).toEqual({ type: 'talkParty', party: [{ id: 'brannoc', name: 'Brannoc' }] });
    expect(readTalkUpdate({ type: 'talkParty', party: 'everyone' }).update).toBeNull();
  });

  it('keeps the rest of a list when one message is a shape this build does not know', () => {
    const { update, dropped } = readTalkUpdate({
      type: 'conversations',
      party: [{ id: 'brannoc', name: 'Brannoc' }],
      list: [conversation('a', [good, newer]), conversation('b', [good])],
    });
    expect(update?.type).toBe('conversations');
    if (update?.type !== 'conversations') return;
    expect(update.list.map((c) => c.messages.map((m) => m.text))).toEqual([
      ['Hello', NEWER_MESSAGE_TEXT],
      ['Hello'],
    ]);
    expect(update.list[0]!.messages[1]!.id).toBe('newer');
    expect(dropped).toHaveLength(1);
  });

  it('leaves out a conversation that does not read, but refuses a list longer than a table sends', () => {
    const list = [
      { ...conversation('bad', [good]), members: [] },
      ...Array.from({ length: TALK_UPDATE_CONVERSATIONS_MAX - 1 }, (_, i) =>
        conversation(`c${i}`, []),
      ),
    ];
    const { update, dropped } = readTalkUpdate({ type: 'conversations', party: [], list });
    expect(update?.type === 'conversations' && update.list.length).toBe(
      TALK_UPDATE_CONVERSATIONS_MAX - 1,
    );
    expect(dropped).toHaveLength(1);
    const over = [...list, conversation('one-more', [])];
    expect(readTalkUpdate({ type: 'conversations', party: [], list: over }).update).toBeNull();
    expect(readTalkUpdate({ type: 'conversations', list: 'everything' }).update).toBeNull();
  });

  it('shows a new message it cannot read as a placeholder, and drops one with no id', () => {
    const one = readTalkUpdate({ type: 'messageNew', conversationId: 'a', message: newer });
    expect(one.update).toMatchObject({ message: { id: 'newer', text: NEWER_MESSAGE_TEXT } });
    const none = readTalkUpdate({ type: 'messageNew', conversationId: 'a', message: { at } });
    expect(none.update).toBeNull();
    const history = readTalkUpdate({
      type: 'messageHistory',
      conversationId: 'a',
      messages: [newer, good],
      more: false,
    });
    expect(history.update?.type === 'messageHistory' && history.update.messages).toHaveLength(2);
  });

  it('still refuses what is not an update at all', () => {
    expect(readTalkUpdate({ type: 'conversation' }).update).toBeNull();
    expect(readTalkUpdate({ type: 'conversations' }).update).toBeNull();
    expect(
      readTalkUpdate({ type: 'messageHistory', conversationId: 'a', messages: null, more: false })
        .update,
    ).toBeNull();
    expect(readTalkUpdate(null).update).toBeNull();
  });
});
