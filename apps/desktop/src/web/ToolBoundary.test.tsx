import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToolBoundary } from './ToolBoundary';

let broken = true;
function Card() {
  if (broken) throw new Error('a record that cannot be drawn');
  return <p>The card</p>;
}

describe('ToolBoundary', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps a tool that fails to draw inside its panel, and tries again on request', () => {
    // React reports the caught error to the console; the test only needs what the page shows.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    broken = true;
    render(
      <main>
        <p>The map</p>
        <ToolBoundary name="Messages">
          <Card />
        </ToolBoundary>
      </main>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Messages can’t be shown.');
    expect(screen.getByText('The map')).toBeInTheDocument();
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('The card')).toBeInTheDocument();
  });
});
