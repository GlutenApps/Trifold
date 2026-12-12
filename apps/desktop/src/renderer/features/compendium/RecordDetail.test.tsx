import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CompendiumRecord } from '@trifold/schema';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleRecords } from '../../test/fixtures';
import { useRollLogStore } from '../../stores/rollLogStore';
import { RecordDetail } from './RecordDetail';

const records = sampleRecords('src', '2014');

function record(name: string): CompendiumRecord {
  const r = records.find((x) => x.name === name);
  if (!r) throw new Error(name);
  return r;
}

function renderDetail(current: CompendiumRecord, editions: CompendiumRecord[] = [current]) {
  const onSwitchEdition = vi.fn();
  const view = render(
    <RecordDetail
      record={current}
      editions={editions}
      canGoBack={false}
      onBack={() => undefined}
      onSwitchEdition={onSwitchEdition}
      onOpenSpell={() => undefined}
    />,
  );
  return { onSwitchEdition, unmount: view.unmount };
}

describe('RecordDetail', () => {
  beforeEach(() => {
    useRollLogStore.getState().clear();
    // Reduced motion settles the roll reveal at once, so the result line shows the total now.
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({ matches: true })),
    });
  });

  it('shows a condition’s text with its bullets as a list', () => {
    const blinded: CompendiumRecord = {
      schemaVersion: 1,
      id: 'srd-2024:condition:blinded',
      kind: 'condition',
      key: 'blinded',
      name: 'Blinded',
      displayName: 'Blinded',
      sourceId: 'srd-2024',
      edition: '2024',
      tags: [],
      data: {
        text: 'While you have the condition, these apply.\n * First. One thing.\n * Second. Another.',
        extra: {},
      },
    };
    renderDetail(blinded);
    expect(screen.getByRole('heading', { name: 'Blinded' })).toBeInTheDocument();
    expect(screen.getByText('While you have the condition, these apply.')).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual(['First. One thing.', 'Second. Another.']);
  });

  it('shows every field the homebrew editors edit (species, feat, class)', () => {
    const base = { schemaVersion: 1, sourceId: 'homebrew', edition: '2024', tags: [] };
    const row = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;

    const species = CompendiumRecord.parse({
      ...base,
      id: 'homebrew:species:marshfolk',
      kind: 'species',
      key: 'marshfolk',
      name: 'Marshfolk',
      displayName: 'Marshfolk',
      data: {
        size: 'M',
        speed: '30',
        ability: 'Con 2, Wis 1',
        languages: 'Common',
        proficiency: 'Stealth',
        weapons: 'Spear',
        armor: 'Light armor',
        tools: 'Herbalism kit',
        resist: 'poison',
        conditionImmune: 'poisoned',
        spellAbility: 'Wisdom',
        spells: [],
        traits: [],
        extra: {},
      },
    });
    const first = renderDetail(species);
    expect(row('Ability scores')).toHaveTextContent('Con 2, Wis 1');
    expect(row('Skills')).toHaveTextContent('Stealth');
    expect(row('Weapons')).toHaveTextContent('Spear');
    expect(row('Armor')).toHaveTextContent('Light armor');
    expect(row('Tools')).toHaveTextContent('Herbalism kit');
    expect(row('Damage resistances')).toHaveTextContent('poison');
    expect(row('Condition immunities')).toHaveTextContent('poisoned');
    expect(row('Spellcasting')).toHaveTextContent('Wisdom');
    // A field left empty has no row.
    expect(screen.queryByText('Damage vulnerabilities')).not.toBeInTheDocument();
    first.unmount();

    const feat = CompendiumRecord.parse({
      ...base,
      id: 'homebrew:feat:reed-walker',
      kind: 'feat',
      key: 'reed walker',
      name: 'Reed Walker',
      displayName: 'Reed Walker',
      data: { text: 'You move through reeds.', proficiency: 'Survival', rolls: [], extra: {} },
    });
    const second = renderDetail(feat);
    expect(row('Proficiencies')).toHaveTextContent('Survival');
    second.unmount();

    const cls = CompendiumRecord.parse({
      ...base,
      id: 'homebrew:class:warden',
      kind: 'class',
      key: 'warden',
      name: 'Warden',
      displayName: 'Warden',
      data: { hd: 8, proficiency: 'Wisdom, Nature', wealth: '4d4 x 10', levels: [], extra: {} },
    });
    renderDetail(cls);
    expect(row('Saving throws and skills')).toHaveTextContent('Wisdom, Nature');
    expect(row('Starting wealth')).toHaveTextContent('4d4 x 10');
  });

  it('shows a class’s option lists after its levels, one entry per option', () => {
    const base = { schemaVersion: 1, sourceId: 'srd-2024', edition: '2024', tags: [] };
    const cls = CompendiumRecord.parse({
      ...base,
      id: 'srd-2024:class:sorcerer',
      kind: 'class',
      key: 'sorcerer',
      name: 'Sorcerer',
      displayName: 'Sorcerer',
      data: {
        hd: 6,
        levels: [],
        extra: {
          'options:Metamagic Options': [
            'The following options are available.\n\n### Careful Spell\n\n*Cost: 1 Sorcery Point*\n\nProtect some creatures.\n\n### Twinned Spell\n\nOne more target.',
          ],
        },
      },
    });
    renderDetail(cls);
    const list = screen.getByRole('heading', { name: 'Metamagic Options' }).parentElement!;
    expect(within(list).getByText('The following options are available.')).toBeInTheDocument();
    expect(within(list).getByText('Careful Spell')).toHaveProperty('tagName', 'STRONG');
    expect(within(list).getByText('Twinned Spell')).toHaveProperty('tagName', 'STRONG');
    expect(within(list).getByText('Protect some creatures.')).toBeInTheDocument();
    expect(within(list).queryByText(/###/)).toBeNull();
  });

  it('shows a rule as formatted text under its section, with no Edit (ADR 0041)', async () => {
    const cover: CompendiumRecord = {
      schemaVersion: 1,
      id: 'srd-2014:rule:srd_cover',
      kind: 'rule',
      key: 'cover',
      name: 'Cover',
      displayName: 'Cover',
      sourceId: 'srd-2014',
      edition: '2014',
      tags: [],
      data: {
        text: [
          'Walls, trees, creatures, and other obstacles can provide cover.',
          '',
          'A target with **half cover** has a +2 bonus to AC.',
          '',
          '| Cover | AC bonus |',
          '| --- | --- |',
          '| Half | +2 |',
        ].join('\n'),
        section: 'Combat',
        order: 3,
        extra: {},
      },
    };
    render(
      <RecordDetail
        record={cover}
        editions={[cover]}
        canGoBack={false}
        onBack={() => undefined}
        onSwitchEdition={() => undefined}
        onOpenSpell={() => undefined}
        homebrew={{ onEdit: vi.fn() } as never}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Cover' })).toBeInTheDocument();
    expect(screen.getByText('Combat')).toBeInTheDocument();
    const view = await screen.findByTestId('markdown-view');
    expect(await within(view).findByText('half cover')).toHaveProperty('tagName', 'STRONG');
    expect(within(view).getByRole('table')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('offers both rulesets of a record and switches between them', async () => {
    const legacy = record('Aboleth');
    const modern = record('Aboleth [5.5e]');
    const { onSwitchEdition } = renderDetail(modern, [modern, legacy]);
    const select = screen.getByRole('combobox', { name: 'Switch edition' });
    expect(select).toHaveValue(modern.id);
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([expect.stringMatching(/^2024 · /), expect.stringMatching(/^Legacy · /)]);
    await userEvent.selectOptions(select, legacy.id);
    expect(onSwitchEdition).toHaveBeenCalledWith(legacy);
    // No source-text view any more (ADR 0026).
    expect(screen.queryByRole('button', { name: 'Source text' })).toBeNull();
  });

  it('rolls an attack pill into the shared log and shows the result above the block', async () => {
    renderDetail(record('Goblin Warrior [5.5e]'));
    expect(screen.queryByTestId('detail-last-roll')).not.toBeInTheDocument();
    const pill = screen.getAllByRole('button', { name: /slashing/i })[0]!;
    await userEvent.click(pill);
    const entries = useRollLogStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ source: 'compendium', actor: 'Goblin Warrior' });
    expect(screen.getByTestId('detail-last-roll')).toHaveTextContent(String(entries[0]!.total));
  });

  it('puts Back to results ahead of the history back when the list is hidden', async () => {
    const onBack = vi.fn();
    const onBackToResults = vi.fn();
    render(
      <RecordDetail
        record={record('Fireball')}
        editions={[record('Fireball')]}
        canGoBack
        backTo="Mage"
        onBack={onBack}
        onBackToResults={onBackToResults}
        onSwitchEdition={() => undefined}
        onOpenSpell={() => undefined}
      />,
    );
    const [results, history] = screen.getAllByRole('button', { name: /^Back to/ });
    expect(results).toHaveAccessibleName('Back to results');
    expect(history).toHaveAccessibleName('Back to Mage');
    await userEvent.click(results!);
    expect(onBackToResults).toHaveBeenCalledOnce();
    expect(onBack).not.toHaveBeenCalled();
  });

  it('rolls a spell’s dice from a pill', async () => {
    const fireball = record('Fireball');
    if (fireball.kind !== 'spell' || fireball.data.rolls.length === 0) throw new Error('fixture');
    renderDetail(fireball);
    const pill = screen.getAllByRole('button', { name: /d6/ })[0]!;
    await userEvent.click(pill);
    const [entry] = useRollLogStore.getState().entries;
    expect(entry).toMatchObject({ kind: 'dice', source: 'compendium', actor: 'Fireball' });
    expect(screen.getByTestId('detail-last-roll')).toHaveTextContent(String(entry!.total));
  });

  it('says a book’s SPELL in words and rolls the dice alone, with no caster here', async () => {
    const fireball = record('Fireball');
    if (fireball.kind !== 'spell') throw new Error('fixture');
    renderDetail({
      ...fireball,
      name: 'Cure Wounds',
      displayName: 'Cure Wounds',
      data: { ...fireball.data, rolls: [{ dice: '2d8+SPELL', description: 'Healing', level: 1 }] },
    });
    const pill = screen.getByRole('button', {
      name: 'Healing (level 1): 2d8 + spellcasting modifier',
    });
    await userEvent.click(pill);
    expect(useRollLogStore.getState().entries[0]).toMatchObject({ expression: '2d8' });
  });

  it('offers Edit on a stock spell, and no homebrew bar on an original (ADR 0035)', async () => {
    const onEdit = vi.fn();
    render(
      <RecordDetail
        record={record('Fireball')}
        editions={[record('Fireball')]}
        canGoBack={false}
        onBack={() => undefined}
        onSwitchEdition={() => undefined}
        onOpenSpell={() => undefined}
        homebrew={{
          onEdit,
          onRemove: () => undefined,
          onAddToLibrary: () => undefined,
        }}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Duplicate to homebrew' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('homebrew-bar')).toBeNull();
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
  });

  it('treats a campaign creature as the DM’s own, with Use in all campaigns (ADR 0035, 0037)', async () => {
    const onAddToLibrary = vi.fn();
    const onEdit = vi.fn();
    const creature = {
      ...record('Fireball'),
      displayName: 'Grik',
      sourceId: 'campaign:greyford',
    } as CompendiumRecord;
    render(
      <RecordDetail
        record={creature}
        editions={[creature]}
        canGoBack={false}
        onBack={() => undefined}
        onSwitchEdition={() => undefined}
        onOpenSpell={() => undefined}
        homebrew={{
          onEdit,
          onRemove: () => undefined,
          onAddToLibrary,
        }}
      />,
    );
    expect(screen.getByTestId('homebrew-bar')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Use in all campaigns' }));
    expect(onAddToLibrary).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Delete Grik' })).toHaveAttribute(
      'title',
      'Delete this campaign creature',
    );
  });
});

describe('RecordDetail: Changes from original', () => {
  it('says so when the original could not be read, and not that it is gone', async () => {
    const own = {
      ...record('Fireball'),
      id: 'homebrew:spell:x',
      sourceId: 'homebrew',
      basedOn: { recordId: record('Fireball').id, sourceId: 'src' },
    } as CompendiumRecord;
    vi.mocked(window.trifold.compendium.get).mockRejectedValue(new Error('index closed'));
    render(
      <RecordDetail
        record={own}
        editions={[own]}
        canGoBack={false}
        onBack={() => undefined}
        onSwitchEdition={() => undefined}
        onOpenSpell={() => undefined}
        homebrew={{
          onEdit: () => undefined,
          onRemove: () => undefined,
          onAddToLibrary: () => undefined,
        }}
      />,
    );
    const bar = within(screen.getByTestId('homebrew-bar'));
    await userEvent.click(bar.getByRole('button', { name: 'Changes from original' }));
    expect(await bar.findByRole('alert')).toHaveTextContent(
      'Could not read the original: index closed',
    );
    expect(screen.queryByTestId('record-diff')).toBeNull();
    vi.mocked(window.trifold.compendium.get).mockReset();
  });
});
