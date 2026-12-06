import { render, screen } from '@testing-library/react';
import { SRD_BOOKS } from '@trifold/rules';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CharacterContentPicker } from './CharacterContentPicker';

vi.mock('../character/classDefinitions', () => ({
  classDefinitions: vi.fn(async () => {
    throw new Error('index closed');
  }),
}));

describe('CharacterContentPicker', () => {
  afterEach(() => {
    vi.mocked(window.trifold.compendium.search).mockReset();
  });

  it('still counts what it could read when the classes could not be', async () => {
    vi.mocked(window.trifold.compendium.search).mockImplementation(
      async (q) => ({ rows: [], total: q.kind === 'spell' ? 300 : 10, tookMs: 0 }) as never,
    );
    render(
      <CharacterContentPicker
        value={{ mode: 'onlyBooks', books: [SRD_BOOKS[0]!], letPlayersAsk: false }}
        onChange={() => undefined}
      />,
    );
    expect(await screen.findByText(/300 spells/)).toBeInTheDocument();
  });
});
