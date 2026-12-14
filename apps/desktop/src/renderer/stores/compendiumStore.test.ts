import { beforeEach, describe, expect, it, vi } from 'vitest';
import { identityOf } from '../features/compendium/creatureSave';
import { blankRecord } from '../features/compendium/homebrew';
import { useCompendiumStore } from './compendiumStore';

describe('compendiumStore removeHomebrew', () => {
  beforeEach(() => {
    useCompendiumStore.setState({
      selected: null,
      editing: null,
      editingOwn: false,
      editingFrom: null,
      error: null,
    });
  });

  it('puts the whole edit away with the record, as Cancel does', async () => {
    const record = { ...blankRecord('spell'), id: 'homebrew:spell:1', displayName: 'Ember' };
    useCompendiumStore.setState({
      selected: record,
      editing: record,
      editingOwn: true,
      editingFrom: { identity: identityOf(record), name: record.displayName },
    });

    await useCompendiumStore.getState().removeHomebrew(record.id);

    expect(window.trifold.homebrew.remove).toHaveBeenCalledWith(record.id);
    const after = useCompendiumStore.getState();
    expect(after.error).toBeNull();
    expect(after).toMatchObject({
      selected: null,
      editing: null,
      editingOwn: false,
      editingFrom: null,
    });
  });
});

describe('compendiumStore opening a record', () => {
  it('keeps the row clicked last when the one clicked before answers later', async () => {
    const slow = { ...blankRecord('spell'), id: 'srd:spell:slow', displayName: 'Slow' };
    const quick = { ...blankRecord('spell'), id: 'srd:spell:quick', displayName: 'Quick' };
    let answerSlow: (r: typeof slow) => void = () => undefined;
    vi.mocked(window.trifold.compendium.get).mockImplementation((id: string) =>
      id === slow.id ? new Promise((done) => (answerSlow = done as never)) : Promise.resolve(quick),
    );
    vi.mocked(window.trifold.compendium.findByKey).mockResolvedValue([]);
    const first = useCompendiumStore.getState().select(slow.id);
    await useCompendiumStore.getState().select(quick.id);
    answerSlow(slow);
    await first;
    expect(useCompendiumStore.getState().selected?.id).toBe(quick.id);
    vi.mocked(window.trifold.compendium.get).mockReset();
  });
});
