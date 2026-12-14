import { createContext, useContext } from 'react';

/**
 * Whether the phone page is connected to the GM's table now. A page whose link is down keeps
 * showing the last state, and what it sends is dropped, so the tools that send turn off and say
 * why. Only the phone page provides it; elsewhere (the player console, which checks its own link)
 * it is always true.
 */
export const OnlineContext = createContext(true);

export const useOnline = (): boolean => useContext(OnlineContext);

/** The line a tool shows while its buttons are off for want of the table. */
export function OfflineHint() {
  if (useOnline()) return null;
  return (
    <p className="pc-hint small" role="status">
      Not connected to your GM’s table. Changes can’t be sent until it’s back.
    </p>
  );
}
