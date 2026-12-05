import type { CombatantTemplate } from '@trifold/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { editEncounterRows, registerBuilderDraft } from './builderDraft';

const ways = () => ({
  fight: vi.fn(),
  rows: vi.fn((templates: CombatantTemplate[]) => templates),
  saved: vi.fn(async () => undefined),
});

describe('editEncounterRows', () => {
  afterEach(() => registerBuilderDraft(null));

  it('edits the loaded fight before anything else', async () => {
    const editTemplates = vi.fn();
    registerBuilderDraft({ encounterId: 'e1', editTemplates });
    const w = ways();
    await editEncounterRows('e1', { encounterId: 'e1', state: {} }, w);
    expect(w.fight).toHaveBeenCalledTimes(1);
    expect(editTemplates).not.toHaveBeenCalled();
    expect(w.saved).not.toHaveBeenCalled();
  });

  it('edits the builder’s open copy when no fight of that encounter is loaded', async () => {
    const editTemplates = vi.fn();
    registerBuilderDraft({ encounterId: 'e1', editTemplates });
    const w = ways();
    // A fight id with no state is not a loaded fight; nor is another encounter's fight.
    await editEncounterRows('e1', { encounterId: 'e1', state: null }, w);
    await editEncounterRows('e1', { encounterId: 'e2', state: {} }, w);
    expect(editTemplates).toHaveBeenCalledTimes(2);
    expect(editTemplates).toHaveBeenCalledWith(w.rows);
    expect(w.fight).not.toHaveBeenCalled();
    expect(w.saved).not.toHaveBeenCalled();
  });

  it('saves the stored encounter otherwise, and uses the builder it is handed', async () => {
    const w = ways();
    await editEncounterRows('e1', { encounterId: null, state: null }, w);
    expect(w.saved).toHaveBeenCalledTimes(1);

    const editTemplates = vi.fn();
    await editEncounterRows('e1', { encounterId: null, state: null }, w, {
      encounterId: 'e1',
      editTemplates,
    });
    expect(editTemplates).toHaveBeenCalledTimes(1);
    expect(w.saved).toHaveBeenCalledTimes(1);
  });
});
