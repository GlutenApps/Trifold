import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useCompendiumStore } from '../../stores/compendiumStore';
import { NewHomebrewPanel } from './NewHomebrewPanel';

describe('NewHomebrewPanel', () => {
  it('shows a search that fails as an error banner under the field', async () => {
    useCompendiumStore.setState({ kind: 'spell' });
    vi.mocked(window.trifold.compendium.search).mockRejectedValue(new Error('index closed'));
    render(<NewHomebrewPanel onClose={() => undefined} />);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Find a spell to copy' }), 'fire');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('index closed');
    expect(alert).toHaveClass('banner', 'error');
  });
});
