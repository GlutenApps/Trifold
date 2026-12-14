# ADR 0098 · Compendium XML export of the DM's own records

**Status:** accepted, 2026-12-12 (Ian, DESIGN §10 item 6). In force.

- **Amends:** `DATA-FORMATS.md` §2.15 (the export plan, now built), `DESIGN.md` §6.2 (XML export of "homebrew or any source" becomes homebrew and campaign creatures) and §8 (exports warn), and ADR 0067 (Files gains one action, on the homebrew row).

## Context

DESIGN §6.2 planned an XML export of homebrew or any source, in the Lion's Den format so the files work in the other apps, with a warning before writing a record whose `basedOn` source is flagged `nonSrd`. DATA-FORMATS §2.15 sketched the file.

A first version exported any source on Sources › Files, imported files and the SRD included. Ian pointed out that the imported files have known gaps. An export of one is written from what the import read, not from the file. What the importer skipped is missing from it: an attack it could not read, a modifier with no number, a level outside 1–20, unreadable slots. What it filled in is written as if the file said it: a missing size or CR, a default ability score of 10. Choices made in Trifold are baked into it too: 2024 marks on books, deleted books. The result looks authoritative and is not, and the DM already has the original. The SRD comes from Open5e and ships with the other apps already.

## Decision

- **Only the DM's own records export:** the Library's homebrew, from the Export icon on its row on Sources › Files, and a campaign's own creatures (ADR 0035), from **Export creatures as XML…** in the campaign card's Export panel, shown when it has some. Imported files, the SRD and what a GM shared never export, and main refuses them.
- **A round trip:** the file is written so Trifold's importer reads it back as the same records, but for what the format has no place for (`DATA-FORMATS.md` §2.15, Not carried back). Fields go in the order §2 lists them. What an import kept as unknown elements goes back as it came. The name or a `<recharge>` code says what the name did not: uses, recharge, bonus actions and legendary costs.
- **Editions in the name:** a 2024 record whose name lacks `[5.5e]` gets it, as the other apps mark 2024 records.
- **Left out, counted:** conditions and rules have no element in the format. The line after an export says how many were left out. It also says how many records were numbered because another of their kind had the same name.
- **The warning:** before the save dialog, the export asks "Export copies of user content?" when any record is a copy (`basedOn`) of a record from a source flagged `nonSrd`. A copy whose original's source has been removed counts too. A copy of a homebrew or campaign record is followed back through those copies to the record its text came from; a link that is gone counts as user content. The line names the sources and says to share the file only where their licence allows.
- **SRD attribution:** a file holding copies of SRD records starts with that SRD's attribution statement, word for word, as an XML comment.

## Consequences

- A DM's homebrew and campaign creatures can go into the other apps or another Library. Editing the file outside Trifold and importing it again makes a new imported file, not changes to the homebrew.
- A copy of an imported record still carries whatever gaps the import had in that record. The warning names the book it came from.
- Text paragraphs are split into `<text>` elements only where a blank line has no whitespace beside it, so an indented paragraph keeps its indent through the round trip.
