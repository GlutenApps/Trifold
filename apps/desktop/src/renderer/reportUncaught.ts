/**
 * Writes errors nothing caught (a throw in an event handler, a rejected promise nobody awaited)
 * to the app's log through `app.reportError` (ADR 0079). Errors while drawing are the boundaries'
 * (`PanelBoundary`, `WindowBoundary`); these are the rest, which otherwise vanish in a packaged
 * build. At most `max` per page load, so a fault that repeats cannot flood the log.
 */
const UNCAUGHT_MAX = 10;

type Report = (where: string, detail: string) => Promise<void>;

/** How much of an error goes to the log. */
const DETAIL_MAX = 4000;

function describe(reason: unknown): string {
  if (reason instanceof Error) return reason.stack ?? reason.message;
  return String(reason);
}

/** Sends one trimmed report. Logging must never be what throws next. */
function send(report: Report, where: string, detail: string): void {
  void Promise.resolve()
    .then(() => report(where, detail.slice(0, DETAIL_MAX)))
    .catch(() => undefined);
}

/** What an error boundary keeps of whatever was thrown. */
export function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * What both error boundaries write to the log: the error and where in the tree it was thrown,
 * under the boundary's name.
 */
export function reportBoundaryError(
  name: string,
  error: unknown,
  info: { componentStack?: string | null },
): void {
  send(
    (where, detail) => window.trifold.app.reportError(where, detail),
    name,
    `${describe(error)}\n${info.componentStack ?? ''}`,
  );
}

export function reportUncaught(
  target: Pick<Window, 'addEventListener'>,
  report: Report,
  max = UNCAUGHT_MAX,
): void {
  let sent = 0;
  const sendOne = (where: string, detail: string) => {
    if (sent >= max) return;
    sent += 1;
    send(report, where, detail);
  };
  target.addEventListener('error', (event) => {
    const e = event as ErrorEvent;
    sendOne('uncaught error', e.error !== undefined ? describe(e.error) : e.message);
  });
  target.addEventListener('unhandledrejection', (event) => {
    sendOne('unhandled rejection', describe((event as PromiseRejectionEvent).reason));
  });
}
