# ADR 0086 — Player Character Content: what a campaign's characters are built from

**Status:** accepted, 2026-12-03 (Ian). In force, amended by ADR 0091 (`builtFor` became the character's `campaign`, which can be changed by hand or at a table; "no longer available" names the book, not the campaign). Built, all three steps of the order of work at the end, as Built so far describes, which differs from the plan in places (the GM's answers are kept on the PC card, not in the setting).

- **Builds on:** ADR 0060 and ADR 0067 (shared content, by book).
- **Uses:** ADR 0085's content sets and rules check.
- **Amends:** `docs/BUILDER.md` (Legacy options: "the campaign's `allowLegacy` default waits for later") and `docs/PLAYER-MODE.md` (Editions, and A character that leaves the campaign).

## Context

A GM shares books, collections and homebrew with a campaign's players (ADR 0060, ADR 0067), but the builder never reads them (ADR 0085).

Tables differ in what players may build with:
- most allow what the GM shares plus books the players own, and expect to be asked about anything else;
- some build only from named books, such as a setting book that reworks SRD options;
- some let players bring their own homebrew.

The DM decided (Ian, 2026-12-03):

1. The GM is asked every time a campaign is started, whether blank or imported. The default is shared content plus the players' own books. The setting, and what is shared, can be changed later in the campaign's details.
2. A player can ask for one option at a time, and the GM approves or declines it.
3. The setting is named **Player Character Content**.
4. A GM can name the only books players may build from: a list of allowed books, not a list of banned ones. It is part of this work.
5. Something a sheet has that its class rules do not give gets a red label, like the gold one for set by hand: **Outside of class rules**, with "GM must approve" on hover.

## Decision

### Building for a campaign

**New character asks For which campaign?** (Library › Characters). The choices:
- the player's joined campaigns;
- the GM's own campaigns, for a pre-generated character;
- **No campaign**.

Starting from a joined campaign's Sheets tab, or from Your sheet for <PC> (ADR 0078), picks that campaign without asking.

**The character remembers it**, in `builtFor: { campaignId, name }`. Level up and the rules check use the same content later.

**With No campaign,** the builder reads the player's whole Library, with their choice of edition, as today.

**A character linked to another campaign** (built for no campaign, or for a different one) is checked against the linked campaign's setting. It is never refused.

### The setting

**Where it lives.** `CampaignSettings.characterContent`. It travels with the campaign's edition settings, in the table connection and in the player pack.

**Where it is changed.** A new **Edit details** on the campaign's header. The campaign has no editor for its details today: its rules show only as a badge, and `allowLegacy` has no control. Edit details holds:
- the name;
- the rules: `preferredEdition`, and `allowLegacy` (Include legacy options);
- **Player Character Content**: the setting, its book list, and Approve automatically (below);
- a line for what is shared ("3 books and 12 homebrew records shared"), with **Change sharing**, which opens Shared sources.

Sharing itself keeps its one home on Shared sources and the Books tab (ADR 0067), following the rule that a control lives in one place.

**What "the SRD" means below:** the campaign's `preferredEdition`, plus the SRD 5.1 options when `allowLegacy` is on.

| Setting | What the builder offers |
| --- | --- |
| **Shared content and players' own content** (the default) | The SRD, what the GM shares (books, collections, homebrew) and the player's own imported books. |
| **Shared content only** | The SRD and what the GM shares. |
| **Shared content, players' own content and homebrew** | All of the default, plus the player's own homebrew. |
| **Only these books** | Only the books the GM lists. |

**Only these books, in detail:**

- **What can be listed:** SRD 5.2.1, SRD 5.1, the campaign's books and the GM's shared homebrew.
- **Nothing outside the list is offered,** not even the SRD unless it is listed. A setting book that replaces SRD classes or species therefore stands alone.
- **The panel shows what the list gives** (so many classes, species, backgrounds, feats and spells). It warns when the list holds no class, species or background, because a character cannot be finished without one.
- **A listed book the campaign does not share** has **Share it too**.
- **A player with no copy of a listed book** (neither the shared copy nor their own, matched as ADR 0060 matches a player's own copy) is told: "This campaign builds from <book>. Ask your GM to share it, or import your copy."
- **Let players ask for anything else** is a checkbox here, off by default.

### Asked every time a campaign is started

**When the GM is asked.** Starting a campaign asks for the setting, with the default selected in advance:
- **New campaign** (blank): a step after the name.
- **Import a Trifold campaign** (`.trifold-campaign`, ADR 0015): a step in the import that shows the setting the file carries, selected in advance, to keep or change.
- **A Game Master campaign XML** that makes a new campaign: the same step as a blank start.

**Older campaigns.** A campaign with no setting reads as the default until the GM changes it in Edit details. The GM is not asked again.

**Books the GM doesn't have, on import.** Book keys come from book names (`bookKey`), so they carry between Libraries. The import step names any book the file's setting relies on that this Library does not have:
- a book on its Only these books list: "Players can't build from Book B until it is in your Library."
- a book it shares: "Shared with players, but not in your Library: Book B. It is shared once you import it."

The import's existing count of references that do not resolve (ADR 0015) stays as it is.

**Changing it later.** In Edit details, at any time. A change applies to each character's next build or level up, and the check runs again on what characters already have.

**The rules engine** (2024 or 2014) follows the campaign's `preferredEdition`.

### What the GM approves

Two things wait for the GM. Both show on the PC card with **Approve** and **Decline**, and the answer reaches the player through the table connection:

- **An option from outside the setting.** Where asking is allowed, the builder and Level up show the other options after the allowed ones, marked **Ask your GM**. Picking one does not stop the build: the character is finished and usable, and the option is marked **Waiting for your GM**.
- **Something outside the class rules**: a finding of the rules check (ADR 0085), such as hit points above what the class can give, or a save the class does not grant.

**How it travels.** Requests go with the sheet share (ADR 0078), so a character built at home from a player pack asks at the next session. Approvals are kept in the campaign, by PC and by what they approve (`characterContent.approvals`).

**A declined option or finding stays on the sheet,** because nothing of the player's is deleted. It shows as "Declined by your GM" until the player changes it.

**The label.** Something outside the class rules shows in red (`--danger`), the way a number set by hand shows in gold (`--warn`, ADR 0084):
- **The text.** "Outside of class rules" for screen readers, and in a `title` with "GM must approve" on hover.
- **No campaign.** For a character built for no campaign, the hover says only "Outside of class rules", and the player can keep it as it is.
- **Both at once.** A number that is both set by hand and outside the class rules shows red.
- **Approved.** It goes back to the normal colour and is listed under Approved in the check's panel.

**Approve automatically.** A switch in Player Character Content, off by default, like Accept sheet updates automatically (ADR 0071).
- It approves findings that are outside the class rules as they arrive.
- Each is marked "Approved automatically" in the check's panel and on the PC card, where the GM can still decline it.
- It does not approve options from outside the setting. What players build from is the setting's job.

### Players' homebrew: Send to your GM

On a homebrew record, in a joined campaign, **Send to your GM** sends the record to the GM's Trifold, which lists it on Shared sources to read, with Accept and Decline.

- **Accepted,** it becomes the GM's homebrew, shared with the campaign. Every player then sees the same version, and the GM can edit it.
- **The player's own copy** is untouched either way.
- **A record copied from an imported book** shows the user-content warning first (ADR 0060).
- **It works under every setting,** Only these books included.

### Where each option came from

`SheetRef` gains `from`: the origin (`srd`, `shared`, `own` or `homebrew`) and the book's name.

- **The rules check** reads it to find options from outside the campaign's content.
- **The GM's side** reads it for options from books the GM does not have: "From <player>'s own copy of <book>: not checked."
- **PLAYER-MODE's A character that leaves the campaign** uses it too: a shared option that is gone shows its name and "from <campaign>, no longer available".

### Not enforcement

Like ADR 0060, this is a product boundary. The files are plain JSON and the app is open source. What the GM can rely on is the check: it runs on the GM's side on every shared sheet, so an option outside the setting shows on the PC card however the sheet was made.

### Table messages

**New fields and messages:**
- the setting and the approvals, in the campaign information the table sends;
- a content request, carried in the sheet share;
- `homebrewOffer`, from player to GM.

**Protocol version.** A table from before them should reject them as bad messages without harm, as ADR 0078 found for `sheetShare`. If that holds when this is built, `TABLE_PROTOCOL` stays at 1.

## Consequences

- **The builder reaches more content.** It offers a campaign's shared books and, by default, the player's own books. A setting book can stand in for the SRD in one campaign.
- **GMs answer requests on the PC card.** A table that does not want to can pick a wider setting.
- **A homebrew record a player sends becomes the GM's.**
- **The files change slightly.** Campaign files gain `settings.characterContent`, an optional field, so campaigns stay at their schema version. The player pack carries it.
- **No block list.** Banning single options is not part of this; Only these books covers the case that prompted it.

## Built so far

- **The setting** (item 1, its first half). `CampaignSettings.characterContent` (`mode`, the `books` list, `letPlayersAsk`), optional: absent reads as the default (`characterContentOf` in `packages/rules/src/characterContent.ts`).
  - **Asked at every start.** A blank campaign asks after its name (**Next**, then **Create**). A Game Master XML import asks before its file is chosen. A Trifold import shows the file's setting, picked in advance. Each start writes the setting it ends with: `campaigns.create`, `importXml` and `importPackage` take `{ characterContent }`.
  - **Books a Library lacks, on import.** A `.trifold-campaign` manifest now carries the campaign's setting and its shared books' keys and names. The import names the books on an Only these books list, and the shared books, that this Library does not have (`booksMissing`).
  - **Edit details**, on the campaign header: the name, the rules (`preferredEdition`, and `allowLegacy` as **Include legacy options**), Player Character Content, and a line counting what is shared, with **Change sharing**.
  - **Only these books** lists SRD 5.2.1, SRD 5.1, the Library's books that are on, and Shared homebrew, as `{ kind, key, name }`. It counts what the list gives from each book's counts and the SRDs' search totals (the homebrew is not counted), and warns when the list has no class, species or background. In Edit details, a listed book the campaign does not share has **Share it too**.
  - **Each choice is described in full**, with a help button for what the setting is for, as the DM asked for big questions.
- **The content set** (item 1, its second half). `contentScope` in `packages/rules/src/characterContent.ts` turns a campaign's setting into clauses (sources, source kinds, books, records); a record is in the set when every part of one clause matches.
  - **Where it is read.** A compendium search with `contentFor` (a campaign id, or null for the whole Library) is limited by main to that campaign's set (`contentFilter` in `main/index/query.ts`), scoped to that campaign whether or not it is open. For the GM's own campaign, "shared" is its shared books (collections' books included), sources and homebrew, and "own" is the GM's books the campaign uses; for a joined campaign, "shared" is its shared source and "own" the player's imported books and homebrew. "The SRD" is the campaign's rules' SRD, with SRD 5.1 too when `allowLegacy` is on.
  - **Who reads it.** The builder (every kind: classes, subclasses, species, backgrounds, feats, spells and items), Level up and the rules check, for the campaign a character follows: the joined campaign it is linked to, else its `builtFor`, else none. A player's sheet on the GM's PC card is checked against the GM's campaign.
  - **For which campaign?** in New character, for a Trifold character: the campaigns the player plays in, the GM's own (for a pre-generated character), or No campaign. It starts on the open campaign, sets the builder's rules to the campaign's, and is kept as `builtFor`. From a joined campaign it is that campaign, without asking.
  - **The setting reaches players** in the table's `campaign` message (`rules`: the edition settings and the setting) and in the player pack's manifest, and is kept in `joined.json`.
  - **A player without a listed book** is told in the builder: "This campaign builds from Book B. Ask your GM to share it, or import your copy." (`joined.booksMissing`: the listed books neither in the shared content nor among the player's own).
  - **Books' backgrounds and species** are read in their XML shapes, verified on a real compendium (81 of its 83 2024 backgrounds read; it stays outside the repo).
- **Moved to item 2:** `SheetRef.from` and the check's "outside this campaign" finding, which approvals use. **Approve automatically** waits for approvals too.
- **Approving findings** (item 2, its first half). The GM answers the rules check's findings on a player's shared sheet.
  - **Kept on the PC card, not in the setting.** The answers are `PCCard.approvals` (`{ id, answer, auto?, at }` by finding id), not `characterContent.approvals` as planned. They belong to one PC, travel with it when the card is copied, and go when it is removed. `withAnswer` and `autoApprove` in `packages/rules/src/character/check.ts` write them; `reviewFindings` sorts findings into waiting, declined, approved, kept and not checked.
  - **In a campaign, the GM decides.** For a character that follows a campaign, Keep as is is not offered, and a kept finding counts again: the hover says "Outside of class rules: your GM must approve". With no campaign, Keep as is works as before and answers are ignored.
  - **The GM's side.** The PC card's row shows **N to approve**, which opens the shared sheet. The check's panel there has **Approve** (a tick) and **Decline** on each finding waiting, Approve on each declined one and Decline on each approved one.
  - **The player's side.** The answers reach the device holding the PC as `CreatureView.approvals` (`ClientView.mine` only). The panel lists "Declined by your GM", which stays red, and "Approved by your GM", which does not.
  - **Approve automatically** (`characterContent.approveAutomatically`, off by default) approves a shared sheet's new findings as the share arrives, each listed as "approved automatically". The GM's earlier answers stay as they were.
- **Options outside the setting** (item 2, its second half).
  - **`SheetRef.from`**: `{ origin, book? }`, set by the builder and Level up on every option they put on a sheet (`refOrigin` in `characterContent.ts`): `srd` for the bundled SRDs, `shared` for a joined campaign's shared source, `homebrew`, and `own` for the player's imported books, with the book's name. A sheet's class row gains `subclassRef`, set where the subclass is picked, because a shared sheet carries no `build`.
  - **The check's second half** (`contentCheck.ts`): the classes, subclass, species, background, feats and spells a sheet names by record, looked up in the campaign's content set (classes and subclasses from the check's class definitions, the rest by key from one search per kind, cached per campaign). One the set does not give is a finding the GM approves or declines like any other; on the player's side the panel says it is waiting for your GM. Approve automatically leaves these to the GM. A class outside the set is said once (its "not checked" note goes).
  - **On the GM's side**, where the setting allows a player's own books (or, with homebrew, their homebrew), an option from one the GM's Library does not give is a note: "From Sam's own copy of Book B: not checked." Under Only these books, a player's own copy of a listed book counts as allowed. An option with no `from` (a sheet made before it) is read as the player's own.
  - **Ask your GM.** Where a joined campaign's setting is Only these books with Let players ask for anything else, the builder and Level up offer the whole Library's classes, subclasses, backgrounds and species after the setting's own, each marked **Ask your GM**. Picking one does not stop the build. Feats, spells and items are offered from the setting only. A GM building for their own campaign is not offered them.
  - **A setting changed mid-session** clears the cached class definitions and content keys, so the next build and check read it.
- **Send to your GM** (item 3). On a homebrew record's page, in a player's Trifold at a joined campaign's table, **Send to your GM** (the send icon) sends it as `homebrewOffer`. One copied from a book marked as user content asks first, as sharing it does. Creatures are not sent.
  - **The GM's side.** The table server holds offers in memory (at most 20, until answered or the table stops) and lists them in its status. Shared sources shows them under **Sent by players**, each to read, with **Accept** and **Decline**.
  - **Accept** saves a copy as the GM's homebrew (a new id, nothing pointing into the player's Library) and adds it to the campaign's shared homebrew, so every player has the same version and the GM can edit it. The player's own copy is untouched either way.
  - **Not told back.** The player sees "Sent to your GM"; an accepted record then arrives as shared content. No answer message is sent.
- **"From <campaign>, no longer available"** for a character that leaves the campaign (PLAYER-MODE), which also reads `from`: a linked row whose shared record is gone says so in place of its text, naming the character's `builtFor` campaign (or the book), and how to bring it back.

## Order of work (after ADR 0085's first three PRs)

1. **The setting and the content sets:**
   - Edit details on the campaign, holding the setting with Only these books, the rules and the name;
   - the setting asked on a new campaign and on both imports, with the missing books named;
   - the content set it gives;
   - For which campaign? in New character, and `builtFor`.
2. **Approvals** (built): `SheetRef.from` and the check's "outside this campaign" finding, Ask your GM, Outside of class rules in red, and Approve automatically.
3. **Send to your GM** (built).
