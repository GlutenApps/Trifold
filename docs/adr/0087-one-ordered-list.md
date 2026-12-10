# ADR 0087 · One ordered list replaces Beta and Later

**Status:** accepted, 2026-12-04 (Ian). Amends ADR 0029 and `DESIGN.md` §10. Partly superseded: its five groups and the rule for new ideas by ADR 0088 (everything not built joins the list, in seven groups) and then ADR 0095 (two parts, before and after the beta, in ten groups); numbering in the order of building by ADR 0095 (an item keeps its number when it moves); the release phases it kept from ADR 0029 by ADR 0095 (the beta on GitHub Releases, then store releases). The rest is in force: `DESIGN.md` §10 is the one ordered list, and other documents point to it for order.

## Context

ADR 0029 split what comes next into an ordered Beta table and an unordered Later list. Most of the beta table is now built, and work still to do had spread elsewhere: the schedule in `PLAYER-MODE.md` (items 14 and 15, table rolls, remote play), the unfinished parts of ADR 0085 and ADR 0086, the open questions in `DESIGN.md` §11, and the follow-ups of the Library UI pass. No single place said what to build next.

## Decision

- **`DESIGN.md` §10 "What comes next" is the one list**, numbered in the order it is built, in five groups:
  1. finish what is half done;
  2. before the public beta (mostly decisions);
  3. features;
  4. when what they need arrives (a file, a report or a machine);
  5. large, and later.
- The beta table's built rows become one line; its open rows (code signing, the encounter assistant, XML export, the Rules Glossary, creature art in campaign export) and every Later item join the list.
- `PLAYER-MODE.md`, ADR 0085 and ADR 0086 keep their designs and point to the list for order.
- New ideas join the end of group 3, or group 5 when large, until Ian orders them.
- The release phases (alpha, a Windows beta on an indie games store, Mac notarization at 1.0) and the out-of-scope list of ADR 0029 are unchanged.

## Consequences

- One place to read what is next. Reordering is an edit to §10, with a line in this ADR's successor only when the grouping itself changes.
