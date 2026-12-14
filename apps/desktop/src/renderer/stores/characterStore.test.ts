import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankSheet } from '@trifold/rules';
import { CHARACTER_SCHEMA_VERSION, type Character } from '@trifold/schema';
import { useCharacterStore } from './characterStore';
import { characterSlot, flushPendingSaves, hasPendingSave } from './pendingSaves';

const now = '2026-11-23T00:00:00.000Z';
const aria = (): Character => ({
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'C1',
  name: 'Aria',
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
  sheet: blankSheet(),
  notes: '',
  createdAt: now,
  updatedAt: now,
});

const save = () => vi.mocked(window.trifold.characters.save);
const store = () => useCharacterStore.getState();

beforeEach(() => {
  useCharacterStore.setState({
    characters: [aria()],
    loaded: true,
    openId: 'C1',
    error: null,
    building: null,
  });
});

describe('characterStore saves (ADR 0015)', () => {
  it('waits in the shared registry, so closing or a backup writes the last change', async () => {
    store().change('C1', { notes: 'A scar over one eye.' });
    expect(save()).not.toHaveBeenCalled();
    expect(hasPendingSave(characterSlot('C1'))).toBe(true);
    // What main asks for before it closes the window or zips the Library.
    await flushPendingSaves();
    expect(save()).toHaveBeenCalledTimes(1);
    expect(save().mock.calls[0]![0].notes).toBe('A scar over one eye.');
    expect(hasPendingSave(characterSlot('C1'))).toBe(false);
  });

  it('says which character was not saved, and writes it again on the next flush', async () => {
    save().mockRejectedValueOnce(new Error('disk full'));
    store().change('C1', { notes: 'First' });
    await store().flush('C1');
    expect(store().error).toBe('Aria was not saved: disk full');
    // The change is still only in memory: it is held, with no timer, for the next flush.
    expect(hasPendingSave(characterSlot('C1'))).toBe(true);
    await store().flush('C1');
    expect(save()).toHaveBeenCalledTimes(2);
    expect(save().mock.calls[1]![0].notes).toBe('First');
    // It landed, so the banner goes; a third flush has nothing to write.
    expect(store().error).toBeNull();
    await store().flush('C1');
    expect(save()).toHaveBeenCalledTimes(2);
  });

  it('writes a failed save again on the flush before quit or a backup (stores-styles#4)', async () => {
    save().mockRejectedValueOnce(new Error('disk full'));
    store().change('C1', { notes: 'First' });
    await flushPendingSaves();
    expect(store().error).toBe('Aria was not saved: disk full');
    // No further edit: what main asks for before it closes the window or zips the Library.
    await flushPendingSaves();
    expect(save()).toHaveBeenCalledTimes(2);
    expect(save().mock.calls[1]![0].notes).toBe('First');
    expect(store().error).toBeNull();
    expect(hasPendingSave(characterSlot('C1'))).toBe(false);
  });

  it('forgets a waiting save and a failed one when the character is deleted', async () => {
    save().mockRejectedValueOnce(new Error('disk full'));
    store().change('C1', { notes: 'First' });
    await store().flush('C1');
    store().change('C1', { notes: 'Second' });
    await store().remove('C1');
    await flushPendingSaves();
    await store().flush('C1');
    expect(save()).toHaveBeenCalledTimes(1);
  });

  it('writes a built character once, whole', async () => {
    useCharacterStore.setState({ characters: [], openId: null });
    store().startBuilding('Bryn', null);
    const sheet = { ...blankSheet(), species: 'Dwarf' };
    const made = await store().createBuilt('Bryn', sheet, { edition: '2024' } as never);
    expect(save()).toHaveBeenCalledTimes(1);
    expect(save().mock.calls[0]![0]).toMatchObject({ name: 'Bryn', sheet: { species: 'Dwarf' } });
    expect(made?.name).toBe('Bryn');
    expect(store()).toMatchObject({ building: null, openId: made!.id });
    expect(store().characters.map((c) => c.name)).toEqual(['Bryn']);
  });

  it('keeps the builder open, with the reason, when a built character cannot be saved', async () => {
    useCharacterStore.setState({ characters: [], openId: null });
    save().mockRejectedValueOnce(new Error('disk full'));
    store().startBuilding('Bryn', null);
    const made = await store().createBuilt('Bryn', blankSheet(), { edition: '2024' } as never);
    expect(made).toBeNull();
    expect(store().building?.name).toBe('Bryn');
    expect(store().error).toBe('disk full');
    // No blank character is left behind, in the list or on disk.
    expect(store().characters).toEqual([]);
    expect(save()).toHaveBeenCalledTimes(1);
  });
});

describe('characterStore: an edit made while a save is in flight', () => {
  it('keeps what was typed since, and takes only the file’s updatedAt', async () => {
    let land!: (c: Character) => void;
    save().mockImplementationOnce(
      (c) =>
        new Promise<Character>((resolve) => {
          land = () => resolve({ ...c, updatedAt: '2026-11-23T00:00:05.000Z' });
        }),
    );
    store().change('C1', { notes: 'First' });
    const writing = store().flush('C1');
    await vi.waitFor(() => expect(save()).toHaveBeenCalledTimes(1));
    expect(save().mock.calls[0]![0].notes).toBe('First');
    // The save is on its way; the player keeps typing.
    store().change('C1', { notes: 'First, then more', name: 'Aria Lamplighter' });
    land(aria());
    await writing;
    const now = store().characters[0]!;
    expect(now.notes).toBe('First, then more');
    expect(now.name).toBe('Aria Lamplighter');
    expect(now.updatedAt).toBe('2026-11-23T00:00:05.000Z');
    // The later edit is still waiting, and is what the next write sends.
    expect(hasPendingSave(characterSlot('C1'))).toBe(true);
    await flushPendingSaves();
    expect(save()).toHaveBeenCalledTimes(2);
    expect(save().mock.calls[1]![0]).toMatchObject({
      notes: 'First, then more',
      name: 'Aria Lamplighter',
      updatedAt: '2026-11-23T00:00:05.000Z',
    });
  });
});

describe('characterStore: max HP worked out from the hit point log (ADR 0085)', () => {
  // A 3rd-level fighter with Con 14 (+2): 10 at 1st level, then 6 and 4 = 20 + 6 = 26.
  const logged = () => ({
    ...blankSheet(),
    classes: [{ name: 'Fighter', subclass: '', level: 3 }],
    abilities: { str: 16, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
    maxHp: 26,
    hpLog: { rolls: [10, 6, 4] },
  });

  it('follows a Constitution change when the sheet keeps a log', () => {
    useCharacterStore.setState({ characters: [{ ...aria(), sheet: logged() as never }] });
    const sheet = store().characters[0]!.sheet!;
    store().change('C1', { sheet: { ...sheet, abilities: { ...sheet.abilities, con: 16 } } });
    expect(store().characters[0]!.sheet!.maxHp).toBe(29);
  });

  it('re-derives on any change, even one that is not to the sheet', () => {
    useCharacterStore.setState({
      characters: [{ ...aria(), sheet: { ...logged(), maxHp: 1 } as never }],
    });
    store().change('C1', { notes: 'Rested' });
    expect(store().characters[0]!.sheet!.maxHp).toBe(26);
  });

  it('leaves a typed max HP alone when there is no log', () => {
    const { hpLog: _none, ...typed } = logged();
    useCharacterStore.setState({
      characters: [{ ...aria(), sheet: { ...typed, maxHp: 31 } as never }],
    });
    const sheet = store().characters[0]!.sheet!;
    store().change('C1', { sheet: { ...sheet, abilities: { ...sheet.abilities, con: 18 } } });
    expect(store().characters[0]!.sheet!.maxHp).toBe(31);
  });
});

describe('characterStore.setPortrait', () => {
  it('sets the picture chosen, and saves it', async () => {
    await store().setPortrait('C1');
    expect(window.trifold.characters.choosePortrait).toHaveBeenCalled();
    expect(store().characters[0]!.portrait).toBe(
      'characters/portraits/01J0000000000000000000PICT.png',
    );
    await flushPendingSaves();
    expect(save().mock.calls[0]![0].portrait).toBe(
      'characters/portraits/01J0000000000000000000PICT.png',
    );
  });

  it('changes nothing when the picker is cancelled', async () => {
    vi.mocked(window.trifold.characters.choosePortrait).mockResolvedValueOnce(null);
    await store().setPortrait('C1');
    expect(hasPendingSave(characterSlot('C1'))).toBe(false);
    expect(store().characters[0]).not.toHaveProperty('portrait');
  });

  it('takes the picture off by deleting the key, not setting it to undefined', async () => {
    useCharacterStore.setState({
      characters: [{ ...aria(), portrait: 'characters/portraits/old.png' }],
    });
    await store().setPortrait('C1', true);
    expect(window.trifold.characters.choosePortrait).not.toHaveBeenCalled();
    expect(Object.keys(store().characters[0]!)).not.toContain('portrait');
    await flushPendingSaves();
    expect(Object.keys(save().mock.calls[0]![0])).not.toContain('portrait');
  });

  it('shows a picker failure as the error', async () => {
    vi.mocked(window.trifold.characters.choosePortrait).mockRejectedValueOnce(
      new Error('not an image'),
    );
    await store().setPortrait('C1');
    expect(store().error).toBe('not an image');
    expect(hasPendingSave(characterSlot('C1'))).toBe(false);
  });
});

describe('characterStore.load: a change not yet in the file (renderer-character#7)', () => {
  const list = () => vi.mocked(window.trifold.characters.list);

  it('keeps a character whose save is waiting, and takes the file for the rest', async () => {
    const bryn = { ...aria(), id: 'C2', name: 'Bryn' };
    useCharacterStore.setState({ characters: [aria(), bryn] });
    store().change('C1', { notes: 'Typed just now' });
    list().mockResolvedValueOnce([aria(), { ...bryn, notes: 'Changed on disk' }]);
    await store().load();
    expect(store().characters.map((c) => c.notes)).toEqual(['Typed just now', 'Changed on disk']);
    await flushPendingSaves();
    expect(save().mock.calls[0]![0].notes).toBe('Typed just now');
  });

  it('keeps a character whose write is on its way when the list reads the file before it lands', async () => {
    let land!: () => void;
    save().mockImplementationOnce(
      (c) => new Promise<Character>((resolve) => (land = () => resolve(c))),
    );
    store().change('C1', { notes: 'Typed just now' });
    const writing = store().flush('C1');
    await vi.waitFor(() => expect(save()).toHaveBeenCalledTimes(1));
    list().mockResolvedValueOnce([aria()]);
    await store().load();
    land();
    await writing;
    expect(store().characters[0]!.notes).toBe('Typed just now');
  });

  it('keeps a character whose save failed, and still writes it on the next flush', async () => {
    save().mockRejectedValueOnce(new Error('disk full'));
    store().change('C1', { notes: 'Typed just now' });
    await flushPendingSaves();
    list().mockResolvedValueOnce([aria()]);
    await store().load();
    expect(store().characters[0]!.notes).toBe('Typed just now');
    await flushPendingSaves();
    expect(save().mock.calls[1]![0].notes).toBe('Typed just now');
  });

  it('drops a failed save of a character the list does not have, as after a Library switch', async () => {
    save().mockRejectedValueOnce(new Error('disk full'));
    store().change('C1', { notes: 'Typed just now' });
    await flushPendingSaves();
    list().mockResolvedValueOnce([{ ...aria(), id: 'C9', name: 'Cass' }]);
    await store().load();
    expect(store().characters.map((c) => c.name)).toEqual(['Cass']);
    expect(hasPendingSave(characterSlot('C1'))).toBe(false);
    await flushPendingSaves();
    expect(save()).toHaveBeenCalledTimes(1);
  });
});
