import { describe, expect, it } from 'vitest';
import { castingTime } from './spellFacts';

describe('castingTime', () => {
  it('reads both SRDs the same way', () => {
    expect(castingTime('1 action')).toEqual({ time: 'Action' });
    expect(castingTime('Action')).toEqual({ time: 'Action' });
    expect(castingTime('1 bonus action')).toEqual({ time: 'Bonus action' });
    expect(castingTime('Bonus-action')).toEqual({ time: 'Bonus action' });
    expect(castingTime('Bonus Action')).toEqual({ time: 'Bonus action' });
  });

  it("moves a reaction's trigger out of the row", () => {
    expect(castingTime('1 reaction, which you take when you are hit by an attack roll')).toEqual({
      time: 'Reaction',
      when: 'which you take when you are hit by an attack roll',
    });
  });

  it('keeps other times as written', () => {
    expect(castingTime('1 minute')).toEqual({ time: '1 minute' });
    expect(castingTime(' 10 minutes ')).toEqual({ time: '10 minutes' });
  });
});
