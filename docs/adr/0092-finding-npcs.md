# ADR 0092 — Finding NPCs in a campaign

**Status:** accepted, 2026-12-06 (Ian). In force.

- **Amends:** `DESIGN.md` §6 (the campaign's NPCs tab).
- **Comes from:** the discussion that led to ADR 0091, which kept NPCs on their campaign's NPCs tab instead of on Library › Characters.

## Context

A long campaign gathers NPCs: a hundred is not unusual. The NPCs tab lists them in the order they were added, with no search. Each row already shows what a GM looks for: the name, the role, the location, a **dead** label, carried HP (Restore appears when hurt) and where the stat block lives.

A GM looks for NPCs in two ways:

- **One NPC:** "the harbourmaster".
- **A group to work on:** everyone at the docks, the cult's members, who is still alive after the raid.

Role and location are free text the GM already fills in, and they hold most of those groups. Tags (a new field for factions and the like) were considered and not taken: role and location come first, and tags can follow if they prove too loose.

## Decision

**A filter row above the list**, in the pattern of Library › Images: a search box and lists in one row, which wraps at the 480 px minimum panel width. It appears once the campaign has more than `FILTER_FROM` (8) NPCs, as the Campaigns page's filter does, so a small campaign stays as it is.

- **Find by name:** matches the name, role and location, ignoring case.
- **Location:** the locations the campaign's NPCs use, each with its count ("Dockside (5)"), plus **No location**.
  - Values that differ only in case or surrounding spaces count as one, shown with the spelling used most.
  - Nothing new is stored: the lists come from the NPCs themselves.
- **Role:** the same, from roles, plus **No role**.
- **Status:** Any, **Alive**, **Dead**, **Hurt** (carried HP below max), **Companions** (Companion of a PC) and **Players can claim**.
- **Group by:** None, Location or Role. Each group gets a heading with its count, and the group with no value comes last. Within a group, the order is the list's own.

**While any filter is on,** the row shows "12 of 84" and **Clear filters**. A filter that matches nothing says "No NPCs match"; Clear filters is in the row above it.

**The choices are kept for each campaign while Trifold is running** and are not saved. They are a way of looking, not campaign data.

**Nothing is hidden from a deep link.** A link to an NPC the filters hide (ADR 0017), or an NPC just added or saved that they would hide, clears the filters so the row can be landed on.

## Consequences

- A GM can find one NPC by typing, and a group by its location, role or state, without new fields or a schema change.
- How useful it is depends on the GM filling in role and location. The NPC form already asks for both.
- Tags stay out until role and location prove too loose.

## Order of work

One PR: the filter row and its matching in `packages/rules` (pure and tested: the grouping of values that differ in case, the status tests and the search), the group headings, and the deep-link rule.
