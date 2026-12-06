import { beforeEach, describe, expect, it } from 'vitest';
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
