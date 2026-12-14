import { errorMessage } from '@trifold/schema';

/** What an action said when it finished: done, or failed (UI-GUIDELINES §9). */
export interface Result {
  text: string;
  failed: boolean;
}

export const done = (text: string): Result => ({ text, failed: false });
export const failed = (err: unknown, prefix = ''): Result => ({
  text: `${prefix}${errorMessage(err)}`,
  failed: true,
});

/**
 * A finished action's line: a failure is an error banner with Dismiss, never muted text that
 * reads like a success; anything else is a quiet status line.
 */
export function ResultMessage({
  result,
  onDismiss,
  className = 'muted small',
  testId,
}: {
  result: Result | null;
  onDismiss(): void;
  className?: string;
  testId?: string;
}) {
  if (!result) return null;
  if (result.failed)
    return (
      <div className="banner error wraps" role="alert" data-testid={testId}>
        <span>{result.text}</span>
        <button type="button" className="btn small" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    );
  return (
    <p className={className} role="status" data-testid={testId}>
      {result.text}
    </p>
  );
}
