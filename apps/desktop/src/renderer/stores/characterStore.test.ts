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
    // Nothing is waiting, but the change is still only in memory: leaving the editor tries again.
    expect(hasPendingSave(characterSlot('C1'))).toBe(false);
    await store().flush('C1');
    expect(save()).toHaveBeenCalledTimes(2);
    expect(save().mock.calls[1]![0].notes).toBe('First');
    // It landed, so the banner goes; a third flush has nothing to write.
    expect(store().error).toBeNull();
    await store().flush('C1');
    expect(save()).toHaveBeenCalledTimes(2);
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
    store().startBuilding('Bryn', false);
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
    store().startBuilding('Bryn', false);
    const made = await store().createBuilt('Bryn', blankSheet(), { edition: '2024' } as never);
    expect(made).toBeNull();
    expect(store().building?.name).toBe('Bryn');
    expect(store().error).toBe('disk full');
    // No blank character is left behind, in the list or on disk.
    expect(store().characters).toEqual([]);
    expect(save()).toHaveBeenCalledTimes(1);
  });
});
