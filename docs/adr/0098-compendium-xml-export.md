# ADR 0098 · Compendium XML export

**Status:** accepted, 2026-12-12 (Ian, DESIGN §10 item 6). In force.

- **Amends:** `DATA-FORMATS.md` §2.15 (the export plan, now built) and `DESIGN.md` §6.2 (XML export) and §8 (exports warn).

## Context

DESIGN §6.2 planned an XML export of homebrew or any source, in the Lion's Den format so the files work in the other apps, with a warning before writing a record whose `basedOn` source is flagged `nonSrd`. DATA-FORMATS §2.15 sketched the file. The plan did not say where the export lives, what happens to kinds the format has no element for, how an edition the name does not show is written, or what an SRD's licence asks of a file that carries its text.

## Decision

- **Where:** an Export icon on each row of Library › Compendium › Sources › Files: the homebrew, each imported file and each SRD. One file per source. A campaign's own creatures and what a GM shared are not on that tab and are not exported.
- **A round trip:** the file is written so Trifold's importer reads it back as the same records. Fields go in the order §2 lists them; what an import kept as unknown elements goes back as it came; uses, recharge, bonus actions and legendary costs the name does not say go in the name or a `<recharge>` code.
- **Editions in the name:** a 2024 record whose name lacks `[5.5e]` gets it, as the other apps mark 2024 records.
- **Left out, counted:** conditions and rules have no element in the format. The line after an export names how many were left out, and how many records were numbered because another of their kind had the same name.
- **The warning:** before the save dialog, the row asks "Export user content?" when any record is from a source flagged `nonSrd`, or a copy of one. That includes every record of an imported file, not only copies, and a copy whose original's source has been removed. The line names the sources and says to share the file only where its licence allows.
- **SRD attribution:** a file holding SRD text, the SRD's own records or homebrew copies of them, starts with that SRD's attribution statement, word for word, as an XML comment.

## Consequences

- An exported file can be imported into another Library or the other apps; editing it outside Trifold and importing it again makes a new imported file, not changes to the homebrew.
- Text paragraphs are split into `<text>` elements only where a blank line has no whitespace beside it, so an indented paragraph keeps its indent through the round trip.
