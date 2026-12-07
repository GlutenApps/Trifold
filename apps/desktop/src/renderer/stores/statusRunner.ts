import { errorMessage } from '@trifold/schema';

/**
 * For a store that mirrors a status main owns: runs a call that answers with the new status and
 * keeps it, clearing the error, or keeps the error and the old status when the call fails.
 */
export function statusRunner<S>(
  set: (patch: { status: S; error: null } | { error: string }) => void,
): (task: () => Promise<S>) => Promise<void> {
  return async (task) => {
    try {
      set({ status: await task(), error: null });
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  };
}
