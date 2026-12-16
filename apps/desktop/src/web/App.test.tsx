import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { UpdatedBanner } from './App';

describe('UpdatedBanner (audit msg-gm#3)', () => {
  it('asks for a reload when the GM’s Trifold is another version than the page', () => {
    render(<UpdatedBanner tableVersion="0.6.0" pageVersion="0.5.0" />);
    expect(screen.getByRole('status')).toHaveTextContent('Your GM’s Trifold was updated');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('says nothing on the same version, or when either side does not say', () => {
    const { container, rerender } = render(
      <UpdatedBanner tableVersion="0.5.0" pageVersion="0.5.0" />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(<UpdatedBanner tableVersion={null} pageVersion="0.5.0" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<UpdatedBanner tableVersion="0.6.0" />);
    expect(container).toBeEmptyDOMElement();
  });
});
