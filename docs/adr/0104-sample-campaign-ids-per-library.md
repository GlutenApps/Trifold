# ADR 0104 · Each Library's sample campaign has ids of its own

**Status:** accepted, 2026-12-13 (Ian, DESIGN §10 item 77). In force.

- **Amends:** ADR 0016 (the sample is no longer added keeping the ids it ships with, and the app knows it by its id's time, not by the id).

## Context

The sample campaign is built with fixed ids (`sampleId` in `buildSample.ts`, ADR 0016), so each build is identical, and it was added keeping them. Every game master's Library therefore held *The Lantern at Greyford* under one campaign id. Two GMs on one network both running it served the same campaign: a player's Trifold that joined one found either table, since joining a table looks for the campaign by its id (ADR 0058). It was found on 2026-12-12, when an installed Trifold joined the smoke test's table.

## Decision

- **The sample is added with ids of the Library's own.** Its campaign id is the shipped id's first 10 characters (a ULID's time, fixed in the build) and a random tail. Every other object's id is the shipped one's time and a tail drawn from the campaign id and the shipped id (`sampleIds` in `sampleCampaign.ts`), replaced wherever the campaign names it, as Import as a copy does (`withNewIds`, which now passes the old id).
- **The app knows its copy by its id, then by the time.** Adding the sample, or finding one already there, saves its campaign id in `library.json` (`sampleCampaign.campaignId`), and Settings › Sample campaign puts back that campaign and no other. Another Library's copy imported here has the shipped id's time too, so the time alone is not enough. When `library.json` names none (a copy added before it did, or the field dropped by an older Trifold), a campaign whose id starts with the shipped id's time is the Library's sample, and when more than one does, putting it back is refused, naming them, rather than replacing the wrong one. No real campaign is made in that millisecond, and Import as a copy gives new ids, so a copy of the sample is not taken for it. The field is optional and its loss only brings back the guess by time, so `library.json` keeps its schema version.
- **Settings › Sample campaign's reset keeps the ids.** Putting the sample back as shipped gives its campaign and every object the same ids again, so players' claims, joined campaigns and pairings still name it, and the table's devices file, the conversations and the sheet notices are kept as a Replace keeps them (ADR 0015, ADR 0103).
- **A copy added before keeps the shipped ids until it is reset.** Reset moves it to ids of its own, in the same folder. Players who had joined it join again, and the GM's devices file names PCs that are gone, which the table ignores.

## Consequences

- Two GMs can run the sample on one network.
- A Library that already had the sample, before this, still serves the shipped ids until its GM resets it.
- A GM who exports their sample copy and imports it into another Library (mode New) gives that Library the same ids, as with any campaign moved that way.
