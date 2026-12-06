import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ScreenView } from './ScreenView';

describe('ScreenView break screen', () => {
  it('counts down to the end time', () => {
    render(
      <ScreenView screen={{ kind: 'break', title: 'Back in', endsAt: Date.now() + 65_000 }} />,
    );
    expect(screen.getByTestId('pc-break')).toHaveTextContent(/1:0\d/);
  });

  it('says what the TV says once the time is up', () => {
    render(<ScreenView screen={{ kind: 'break', title: 'Back in', endsAt: Date.now() - 1_000 }} />);
    expect(screen.getByTestId('pc-break')).toHaveTextContent('Time to play');
    expect(screen.getByTestId('pc-break')).not.toHaveTextContent('Back now');
  });
});
