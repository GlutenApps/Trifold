import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureView } from '@trifold/api';
import { InitiativeCard } from './InitiativeCard';
import { OnlineContext } from './online';
import { CompanionsTool, ConditionsTool, HealthTool, MoveTool } from './tools';

/** The phone page while its link to the table is down: nothing it would send is offered. */
describe('the phone page’s tools while not connected', () => {
  const brannoc = {
    kind: 'pc',
    id: 'p1',
    name: 'Brannoc',
    hp: { current: 20, max: 30, temp: 0 },
    ac: 15,
    conditions: [],
    editable: { hp: true, maxHp: true, ac: true, conditions: true },
    inFight: false,
    movementLocked: false,
    tokenId: 't1',
  } as unknown as CreatureView;
  const offline = (ui: React.ReactNode) =>
    render(<OnlineContext.Provider value={false}>{ui}</OnlineContext.Provider>);
  const hint = /Not connected to your GM’s table/;

  it('turns off Damage, Heal, Temp and the saves, and says why', async () => {
    const send = vi.fn();
    offline(<HealthTool creature={brannoc} send={send} />);
    expect(screen.getByText(hint)).toBeVisible();
    for (const name of ['Damage', 'Heal', 'Set temp HP'])
      expect(screen.getByRole('button', { name })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'AC' }));
    expect(screen.getByRole('button', { name: 'Save AC' })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
  });

  it('turns off the conditions and Exhaustion', () => {
    offline(<ConditionsTool creature={brannoc} send={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Prone' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Raise exhaustion' })).toBeDisabled();
    expect(screen.getByText(hint)).toBeVisible();
  });

  it('turns off Remove, Done on a move, and initiative', () => {
    offline(
      <>
        <CompanionsTool
          companions={[{ ...brannoc, id: 'wolf', name: 'Wolf' }]}
          onRemove={vi.fn()}
        />
        <MoveTool
          creature={brannoc}
          planSquares={3}
          sending={false}
          onCancel={vi.fn()}
          onDone={vi.fn()}
        />
        <InitiativeCard creature={brannoc} onSubmit={vi.fn()} />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Remove Wolf from play' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
  });

  it('leaves everything on when connected, the default', () => {
    render(<HealthTool creature={brannoc} send={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Damage' })).toBeEnabled();
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
  });
});
