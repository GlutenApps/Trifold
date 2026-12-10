# ADR 0002 — Window routes use the URL hash

**Status:** accepted, 2026-09-27. In force, amended by ADR 0017 (deep links are typed navigation inside the console, not a hash router; the hash still only picks the window).

## Since then

Checked against the code on 2026-12-10 (DESIGN §10 item 62):

- The renderer reads the hash once at startup → it also follows `hashchange`, so a changed hash swaps the route (`apps/desktop/src/renderer/App.tsx`).

## Context

`CLAUDE.md` describes two renderer routes, `/console` and `/player`, served from one bundle. The packaged app loads `index.html` from disk, where a path-based route has no server to fall back to.

## Decision

The route is carried in the hash: `index.html#/console` and `index.html#/player`. The main process picks the hash when it creates each window; the renderer reads it once at startup. No router library is added.

## Consequences

- Both windows share one HTML entry and one bundle, as designed.
- In-app navigation inside the console is store state, not URL state. If deep links are ever needed, a hash router can be added without changing the window setup.
