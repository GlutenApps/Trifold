# ADR 0096 · ADRs say what is in force, and the index is arranged by area

**Status:** accepted, 2026-12-10 (Ian, DESIGN §10 item 62). In force.

- **Amends:** the ADR index and decision log (`docs/adr/README.md`), which become one index arranged by area; `CLAUDE.md` (how an ADR is added); `DESIGN.md` §1 (what the index holds).

## Context

Trifold had 95 ADRs. Most decisions were later changed by newer ADRs that amended earlier ones, and only three said so at the top. To find the rule in force, a reader had to follow a chain: ADR 0004's shell has been changed by about twenty later ADRs, and ADR 0043's table server by six. The README held two lists that had drifted apart. A flat index gave each ADR's first decision. A separate decision log gave product decisions by area, and some of its rows were out of date: the "Slate and bone" palette, Take off TV, and "no sheets" for players.

Ian asked for every ADR to be checked against the code and for the set to be organised better (ADR 0095, group 2).

## Decision

- **The numbered files stay.** Code comments and docs cite ADRs by number about 2,300 times, so no ADR is renumbered, merged or deleted. An ADR's body (context, decision, consequences) stays as the record of what was decided and why.
- **Every Status line says what is in force.** After the date and who decided, it says one of these:
  - In force.
  - In force, amended by ADR N (what changed).
  - Partly superseded: what, by ADR N; the rest is in force.
  - Superseded by ADR N.

  It then adds "Not built: …", with the DESIGN §10 item, when part of the ADR is still to come.
- **"Since then".** Where the code moved on and no ADR records it, a short section under the status says what is true now and which file shows it, with the date it was checked.
- **One index, by area.** `docs/adr/README.md` has one table per area, with each ADR's state and its decision as it stands now. These tables replace the flat index and the decision log. The areas are:
  - Platform and releases
  - Library and files
  - Compendium and sources
  - Console and UI
  - Campaign tools
  - Encounters and combat
  - TV, scenes and maps
  - Music and phone audio
  - Players at the table
  - Characters
  - Planning

  A short Foundations table keeps the product-level choices that come from `DESIGN.md` itself rather than from an ADR.
- **Kept up to date in the same change.** A new ADR that changes an earlier one also updates that ADR's Status line and its row in the index, in the same pull request.
- **References to built items.** An item leaves DESIGN §10 once it is built (ADR 0088). Code and docs then cite the ADR or the doc section that describes what was built, not the old item number.

## The audit (2026-12-10)

Every ADR was read against the code: labels, hotkeys, file names, schemas and behaviour.

- **Status.** 28 ADRs are in force as written, 53 are in force with amendments, and 14 are partly superseded. None is wholly superseded: ADR 0003's panel rules still stand under ADR 0004.
- **Since then.** 27 ADRs gained a "Since then" section.
- **Bugs.** Four, where the code contradicts an ADR still in force, join DESIGN §10 group 1 as items 68 to 71.
- **Promises with no item.** Things an ADR promised that were never built, and that no item covered, joined the list as items 72 to 76, and item 30 now includes session recaps.
- **Stale references.** About 45 were corrected in code comments and docs: items renumbered or removed, the old Beta list's labels, and names the UI no longer uses.
- **Names.** The docs lost a site name, an online character service's name and non-SRD book titles, under ground rules 1, 3 and 4.

## Consequences

- A reader opens one ADR and its first lines say whether it still holds and where to look if not.
- The index's rows are current, so it can drift as the old decision log did. The same-PR rule above is what keeps it current. A later audit (DESIGN §10 item 4, the code audit) can check the rows again.
- "Since then" notes are dated. They describe the code as it was on that date.
