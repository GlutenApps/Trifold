# ADR 0088 · Everything not built is in the one list

**Status:** accepted, 2026-12-04 (Ian); its groups amended by ADR 0095 (2026-12-09). Amends ADR 0087 and `DESIGN.md` §10 and §11.

## Context

ADR 0087 made `DESIGN.md` §10 the one ordered list, but only for the work that was already queued. Ideas not yet queued stayed where they were first written:

- about twenty ADRs ended with "Not done" lines;
- `CHARACTER-SHEET.md` kept its own audit list, and `BUILDER.md`, `PLAYER-CONNECTOR.md` and `brand/BRAND.md` kept short lists of their own;
- `DESIGN.md` §11 kept open questions;
- the steps before 1.0 were spread across the release plan, `RELEASING.md` and ADR 0016.

Some of those lines were stale: per-tab zoom, upcasting and conditions in the compendium were built after they were written.

## Decision

- **Everything planned or wanted and not built is a numbered item in `DESIGN.md` §10**, and nowhere else. Seven groups:
  1. before the public beta;
  2. features;
  3. the character sheet;
  4. the console and the table, smaller ideas;
  5. when what they need arrives;
  6. before 1.0;
  7. large, and later.
- Groups 3 and 4 hold what came from the other documents. They are not ordered until Ian orders them.
- **Other documents point to the list by item number.** That covers an ADR's "Not done" line, a design document's "not built" note and DESIGN's **(not built)** markers. They keep their designs and reasons; `CHARACTER-SHEET.md` keeps its audit.
- **§11's open questions are items in group 5.**
- New ideas join the end of group 2, or group 7 when large, until Ian orders them (ADR 0087's rule, with the new group numbers).

## Consequences

- One place to read everything still to do, and one place to change it. Item numbers change when the list is reordered, so a pointer is updated along with it; only `PLAYER-MODE.md` and the ADRs named in the list carry them today.
- An ADR written from now on that leaves something out adds an item to §10 and names it.
