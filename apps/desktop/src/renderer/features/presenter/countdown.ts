import { useEffect, useState } from 'react';
import { COUNTDOWN_DONE, formatCountdown, secondsLeft } from '@trifold/rules';

// The arithmetic is shared with the phone page's break screen, so it lives in the rules package.
export { COUNTDOWN_DONE, formatCountdown, secondsLeft };

/** The break timer's seconds left, ticking twice a second; null without an end time. */
export function useCountdown(endsAt: number | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (endsAt === undefined) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [endsAt]);
  return endsAt === undefined ? null : secondsLeft(endsAt, now);
}
