import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BookSummary, CampaignSummary } from '@trifold/api';
import { ShareBooksPanel } from './ShareBooksPanel';

const book = { key: 'srd', name: 'Open rules', files: [] } as unknown as BookSummary;
const campaign = { id: 'C1', name: 'Greyford' } as CampaignSummary;

describe('ShareBooksPanel', () => {
  it('shows a share that fails as an error banner until it is dismissed', async () => {
    vi.mocked(window.trifold.books.share).mockRejectedValue(new Error('disk full'));
    render(
      <ShareBooksPanel
        books={[book]}
        campaigns={[campaign]}
        sources={[]}
        sharing={null}
        onShared={() => undefined}
        onClose={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole('checkbox', { name: 'Greyford' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('disk full');
    expect(alert).toHaveClass('banner', 'error');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
