import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { roll } from '@trifold/rules';
import type * as Rules from '@trifold/rules';
import { useRollLogStore } from '../../../stores/rollLogStore';
import { useAbilityScores } from './builderParts';

/** The builder's rolled ability scores: the rules package's dice, and nothing in the roll log. */

vi.mock('@trifold/rules', async (importOriginal) => {
  const actual = await importOriginal<typeof Rules>();
  return { ...actual, roll: vi.fn(actual.roll) };
});

beforeEach(() => {
  vi.mocked(roll).mockClear();
  useRollLogStore.setState({ entries: [] });
});

describe('rolling ability scores in the builder', () => {
  it('rolls four d6 a score with the app’s dice, and logs none of them', () => {
    const { result } = renderHook(() => useAbilityScores());
    act(() => result.current.roll());
    const calls = vi.mocked(roll).mock;
    expect(calls.calls.map((c) => c[0])).toEqual(Array.from({ length: 24 }, () => '1d6'));
    const faces = calls.results.map((r) => (r.value as Rules.RollResult).total);
    expect(result.current.rolled?.flatMap((r) => r.dice)).toEqual(faces);
    for (const face of faces) {
      expect(face).toBeGreaterThanOrEqual(1);
      expect(face).toBeLessThanOrEqual(6);
    }
    // There is no character yet to log them for.
    expect(useRollLogStore.getState().entries).toEqual([]);
  });
});
