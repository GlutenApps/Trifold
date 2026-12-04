import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { ChoiceFeature } from '@trifold/rules';
import { ClassChoices, choiceContext, picksOf, type PicksByFeature } from './ClassChoices';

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
