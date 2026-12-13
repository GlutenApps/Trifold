# ADR 0104 · Each Library's sample campaign has ids of its own

**Status:** accepted, 2026-12-13 (Ian, DESIGN §10 item 77). In force.

- **Amends:** ADR 0016 (the sample is no longer added keeping the ids it ships with, and the app knows it by its id's time, not by the id).

## Context

The sample campaign is built with fixed ids (`sampleId` in `buildSample.ts`, ADR 0016), so each build is identical, and it was added keeping them. Every game master's Library therefore held *The Lantern at Greyford* under one campaign id. Two GMs on one network both running it served the same campaign: a player's Trifold that joined one found either table, since joining a table looks for the campaign by its id (ADR 0058). It was found on 2026-12-12, when an installed Trifold joined the smoke test's table.

## Decision

- **The sample is added with ids of the Library's own.** Its campaign id is the shipped id's first 10 characters (a ULID's time, fixed in the build) and a random tail. Every other object's id is the shipped one's time and a tail drawn from the campaign id and the shipped id (`sampleIds` in `sampleCampaign.ts`), replaced wherever the campaign names it, as Import as a copy does (`withNewIds`, which now passes the old id).
- **The app knows its copy by the time.** A campaign whose id starts with the shipped id's time is the Library's sample: one with ids of its own before one with the shipped ids. No real campaign is made in that millisecond, and Import as a copy gives new ids, so a copy of the sample is not taken for it. Nothing new is saved in `library.json`.
- **Settings › Sample campaign's reset keeps the ids.** Putting the sample back as shipped gives its campaign and every object the same ids again, so players' claims, joined campaigns and pairings still name it, and the table's devices file, the conversations and the sheet notices are kept as a Replace keeps them (ADR 0015, ADR 0103).
- **A copy added before keeps the shipped ids until it is reset.** Reset moves it to ids of its own, in the same folder. Players who had joined it join again, and the GM's devices file names PCs that are gone, which the table ignores.

## Consequences

- Two GMs can run the sample on one network.
- A Library that already had the sample, before this, still serves the shipped ids until its GM resets it.
- A GM who exports their sample copy and imports it into another Library (mode New) gives that Library the same ids, as with any campaign moved that way.
