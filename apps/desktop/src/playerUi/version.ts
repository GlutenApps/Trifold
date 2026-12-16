declare const __TRIFOLD_VERSION__: string | undefined;

/**
 * The Trifold version the phone page was built with (`vite.web.config.ts` sets it), which the
 * page says in its `hello` and compares with the table's (audit msg-gm#3). Absent elsewhere: in
 * the console, which is the app itself, and in tests.
 */
export const PAGE_VERSION: string | undefined =
  typeof __TRIFOLD_VERSION__ === 'string' ? __TRIFOLD_VERSION__ : undefined;
