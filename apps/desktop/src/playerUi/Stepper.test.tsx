import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Stepper } from './Stepper';

describe('Stepper', () => {
  it('steps by one inside its bounds, with buttons named from the label', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Stepper label="AC" value={5} onChange={onChange} min={5} max={6} />,
    );
    expect(screen.getByText('5')).toHaveClass('pc-step-value');
    fireEvent.click(screen.getByRole('button', { name: 'Lower AC' }));
    expect(onChange).toHaveBeenLastCalledWith(5);
    fireEvent.click(screen.getByRole('button', { name: 'Raise AC' }));
    expect(onChange).toHaveBeenLastCalledWith(6);
    rerender(<Stepper label="AC" value={6} onChange={onChange} min={5} max={6} />);
    fireEvent.click(screen.getByRole('button', { name: 'Raise AC' }));
    expect(onChange).toHaveBeenLastCalledWith(6);
  });

  it('takes its own button names, a small size and a value of its own', () => {
    const { container } = render(
      <Stepper
        label="rounds"
        value={0}
        onChange={() => {}}
        min={0}
        max={100}
        small
        lowerLabel="Fewer rounds"
        raiseLabel="More rounds"
      >
        <span>Until dismissed</span>
      </Stepper>,
    );
    expect(container.firstElementChild).toHaveClass('pc-stepper', 'small');
    expect(screen.getByRole('button', { name: 'Fewer rounds' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More rounds' })).toBeInTheDocument();
    expect(screen.getByText('Until dismissed')).toBeInTheDocument();
  });
});
