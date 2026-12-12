import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { ChoiceFeature, ChoiceSwap } from '@trifold/rules';
import type { Sheet } from '@trifold/schema';
import {
  ClassChoices,
  choiceContext,
  levelSwaps,
  picksOf,
  type PicksByFeature,
} from './ClassChoices';

const expertise: ChoiceFeature = {
  feature: 'Expertise',
  options: [
    { name: 'Perception', text: '' },
    { name: 'Stealth', text: '' },
    { name: 'Survival', text: '' },
  ],
  choose: 2,
  of: 'expertise',
};

function Harness({ onPicks }: { onPicks(p: PicksByFeature): void }) {
  const [picks, setPicks] = useState<PicksByFeature>({});
  return (
    <ClassChoices
      choices={[expertise]}
      picks={picks}
      onChange={(p) => {
        setPicks(p);
        onPicks(p);
      }}
    />
  );
}

describe('a class’s choice features (ADR 0085)', () => {
  it('asks once for each pick, and offers an option once', async () => {
    const user = userEvent.setup();
    let picks: PicksByFeature = {};
    render(<Harness onPicks={(p) => (picks = p)} />);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Expertise 1' }), 'Stealth');
    const second = screen.getByRole('combobox', { name: 'Expertise 2' });
    expect([...second.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Choose a skill…',
      'Perception',
      'Survival',
    ]);
    expect(picksOf([expertise], picks)).toBeNull();
    await user.selectOptions(second, 'Survival');
    expect(picksOf([expertise], picks)).toEqual([
      { feature: 'Expertise', option: { name: 'Stealth', text: '' }, of: 'expertise' },
      { feature: 'Expertise', option: { name: 'Survival', text: '' }, of: 'expertise' },
    ]);
  });

  it('reads the skills a character has without Expertise, and the picks already made', () => {
    const ctx = choiceContext(
      [],
      new Map(),
      { stealth: 'proficient', perception: 'expertise' },
      { picks: [{ level: 1, feature: 'Expertise', option: 'Perception' }] },
    );
    expect(ctx.skills).toEqual(['Stealth']);
    expect(ctx.taken).toEqual([{ level: 1, feature: 'Expertise', option: 'Perception' }]);
  });
});

describe('replacing an invocation at Level up (ADR 0085)', () => {
  const swap: ChoiceSwap = {
    feature: 'Eldritch Invocations',
    when: 'level',
    options: [
      { name: 'Agonizing Blast', text: '', repeatable: true, prerequisite: { level: 2 } },
      { name: 'Armor of Shadows', text: '' },
      { name: 'Ascendant Step', text: '', prerequisite: { level: 5 } },
      { name: 'Pact of the Blade', text: '' },
      {
        name: 'Thirsting Blade',
        text: '',
        prerequisite: { level: 5, options: ['Pact of the Blade'] },
      },
    ],
  };
  const row = (option: string) => ({
    id: option,
    name: `Eldritch Invocations: ${option}`,
    from: 'Warlock 1',
    text: '',
  });
  const swaps = (features: Sheet['features'], level: number) =>
    levelSwaps({ swaps: () => [swap] }, {}, features, level).map((s) => [
      s.from,
      s.options.map((o) => o.name),
    ]);

  it('offers the options the new level qualifies for, a Repeatable one even when held', () => {
    expect(swaps([row('Armor of Shadows'), row('Agonizing Blast')], 4)).toEqual([
      ['Armor of Shadows', ['Agonizing Blast', 'Pact of the Blade']],
      ['Agonizing Blast', ['Agonizing Blast', 'Pact of the Blade']],
    ]);
    expect(swaps([row('Armor of Shadows')], 5)[0]![1]).toEqual([
      'Agonizing Blast',
      'Ascendant Step',
      'Pact of the Blade',
    ]);
  });

  it('keeps an invocation another one needs, and offers what a held Pact opens', () => {
    expect(
      swaps([row('Pact of the Blade'), row('Thirsting Blade'), row('Armor of Shadows')], 6),
    ).toEqual([
      ['Thirsting Blade', ['Agonizing Blast', 'Ascendant Step']],
      ['Armor of Shadows', ['Agonizing Blast', 'Ascendant Step']],
    ]);
    // Without Thirsting Blade, Pact of the Blade can go, and Thirsting Blade needs it.
    expect(swaps([row('Pact of the Blade'), row('Armor of Shadows')], 6)).toEqual([
      ['Pact of the Blade', ['Agonizing Blast', 'Ascendant Step']],
      ['Armor of Shadows', ['Agonizing Blast', 'Ascendant Step', 'Thirsting Blade']],
    ]);
  });
});
