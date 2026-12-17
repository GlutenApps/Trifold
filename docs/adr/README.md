# Architecture decision records

An architecture decision record (ADR) is a short file about one choice that refines or departs from [DESIGN.md](../DESIGN.md): the context, the decision and its consequences. ADRs are numbered in the order they were made, and the body of each stays as the record of what was decided and why. `DESIGN.md` describes the result, and its §10 is the one list of work not built yet.

The first lines of every ADR say what holds now (ADR 0096):

- **Status** says whether the ADR is in force, in force with amendments (and by which ADRs), partly superseded or superseded, and names the DESIGN §10 item for any part not built.
- **Since then**, where present, lists what changed in the code with no ADR to record it, with the date it was checked.

**Adding one.** Take the next number, write the Status line, add a row to its area below, and bring `DESIGN.md` in line when the decision changes a product-level choice. When it changes an earlier ADR, update that ADR's Status line and its row here in the same change.

## Foundations

Product-level choices that come from `DESIGN.md` itself.

| Topic | Decision |
|---|---|
| Platform | A desktop app for Windows and macOS from one codebase (Electron, React, TypeScript); see Platform and releases. |
| Backend | None. Fully local, no accounts; the network uses are the ones `CLAUDE.md` ground rule 1 lists, each started by the person at the computer. |
| Storage | A files-first Library folder (JSON and media); SQLite is a rebuildable index only. |
| Rules edition | 2024 rules are native. 2014 content is "legacy", allowed per campaign, with light automatic conversion. |
| Bundled content | SRD 5.2.1 (2024) and SRD 5.1 (2014), both CC BY 4.0, from a snapshot taken at build time, with their attribution shown in the app. Open third-party documents later (DESIGN §10 item 52). |
| User content | Compendium XML import (neutral importer, lenient parser), Game Master campaign XML and GM export import, homebrew. Nothing is hosted; what a GM shares with players stays on the local network or in a file the GM hands over (ADR 0060, ADR 0064). |
| Players | The GM's PC cards hold the numbers the table needs; a player's own character sheet lives in their own Trifold (ADR 0068, ADR 0093). |
| Name | Trifold. No trademarks of the game's publisher in the name, the UI or the marketing; described as "5e-compatible". |
| Copyright posture | Ship the SRD only; import anything the user supplies; exports flag records derived from non-SRD content. |

## Platform and releases

| ADR | State | Decision as it stands |
|---|---|---|
| [0001](0001-electron-and-native-module-pins.md) | In force | Electron 42 and better-sqlite3 12.11.1 pinned together to versions with prebuilds; `rebuild-native.mjs` fetches them, no compiler; SQLite tests run under Electron's Node. |
| [0002](0002-hash-routes-for-windows.md) | Amended | One bundle, two windows picked by the URL hash (`#/console`, `#/player`); no router, and deep links are store navigation (ADR 0017). |
| [0006](0006-macos-and-windows.md) | Amended | One codebase for Windows and macOS; the platform shows only in build, menu, window chrome, keys, phone audio and Windows-only updates; macOS builds ad-hoc signed. |
| [0034](0034-update-check.md) | Amended | Opt-in update check: the Library asks once, Settings › Updates has the switch and Check now; reads the public releases list after launch and daily, sending only the version (ADR 0045). |
| [0045](0045-windows-in-app-updates.md) | Amended | The installed Windows build downloads updates through a signed `latest.yml` and installs only on Restart now, showing the installer's progress (ADR 0053); other builds open the release page. |
| [0053](0053-visible-fast-updates.md) | In force | Restart now runs the installer showing only its "Updating Trifold" progress page (`--updated --force-run`); the game-icons ship as one `glyphs.json`, so an update takes about 30 seconds. |
| [0056](0056-gpl-relicense.md) | In force | The code is GPL-3.0-or-later from 0.4.6 (earlier releases stay MIT); the installer and About show the notice; contributors sign a CLA (bot not set up, item 3); TRADEMARK.md reserves the name and logo. |
| [0079](0079-start-on-the-library.md) | In force | Every launch starts on Library › Campaigns; a console page that crashes, fails to load or never paints is logged and explained; a window error boundary catches drawing errors; Trifold can always quit. |

## Library and files

| ADR | State | Decision as it stands |
|---|---|---|
| [0015](0015-backups-off-the-computer-and-campaign-export.md) | Amended | Backups with a manifest, an optional second copy folder and an on-close zip; restore from any zip replaces the Library; campaigns export and import as `.trifold-campaign`. |
| [0016](0016-bundled-sample-campaign.md) | Amended | A sample campaign built from `samples/greyford/` ships in the package and is added once to a game master's Library; Settings adds it back or resets it. Each Library's copy has ids of its own (ADR 0104). |
| [0024](0024-library-search-tray-and-create.md) | Amended | The Library searches every campaign, keeps a fixed VTT, Music and Dice tray, and one Create campaign holds blank, Trifold file and Game Master XML starts. |
| [0077](0077-first-run-choice.md) | In force | A new Library asks Game master or Player (`role` in `library.json`): a game master's gets the sample campaign, a player's opens on Join a campaign; Settings › Appearance changes it. |
| [0100](0100-unused-pictures-removed.md) | In force | When a campaign opens, files in its `images/`, `tokens/` and `messages/pictures/` that nothing in it names are removed: Trifold-named only, a day old at least, any mention in any campaign file counting as a use. |
| [0104](0104-sample-campaign-ids-per-library.md) | In force | Each Library adds the sample campaign with ids of its own: its campaign id has the shipped id's time and a random tail, every other id follows from both; the app knows its copy by that time, and Settings' reset keeps the ids (a copy added before moves to its own then). |

## Compendium and sources

| ADR | State | Decision as it stands |
|---|---|---|
| [0025](0025-compendium-sources-button.md) | Amended | Library › Compendium opens on the browser; one Sources button swaps in the Sources card (Books, Files, Duplicates), with Import Game Master XML… in the header. |
| [0026](0026-homebrew-every-kind.md) | Amended | Every kind but rules has a homebrew editor; New homebrew starts blank or from a copy; the edition switch is a dropdown; Rebuild index is in Settings. |
| [0027](0027-source-priority.md) | Partly superseded | A compendium row shows one source pill with a + for other versions; editors sit in titled sections. The DM's drag order of sources → ADR 0061, ADR 0063. |
| [0028](0028-2024-books-per-file.md) | Partly superseded | Each imported file keeps its own list of 2024 books and says when copies clash; books are marked on the Books tab (→ ADR 0061, ADR 0067). |
| [0035](0035-edit-in-place-and-campaign-creatures.md) | Amended | One Edit wherever a creature is (builder, tracker, record page); Save asks the name, This campaign only or All campaigns, and where to use it; campaigns keep their own creatures. |
| [0036](0036-per-campaign-sources.md) | Partly superseded | `Source.campaignIds` says which campaigns an imported file shows in; a campaign file's stat blocks start in their campaign only; other narrowing is by collections (ADR 0062, ADR 0067). |
| [0041](0041-rules-in-the-compendium.md) | In force | A read-only Rules kind from the SRD rules chapters (239 rules for 5.1, 58 for 5.2.1), collapsed across editions; the 2024 Rules Glossary is not carried yet. |
| [0061](0061-books-and-stars.md) | Amended | Books are the unit on Sources and files are housekeeping; starred and off books live in library.json; the GM's chosen copy answers first, then homebrew, then starred books, then the default order. |
| [0062](0062-collections.md) | Amended | Collections are named groups of books in library.json; a campaign that uses some sees only their imported books; a campaign can share a collection with its players. |
| [0063](0063-duplicates.md) | Amended | A record in more than one file or book is a duplicate (copies that say the same are reprints); a GM picks one copy per record (Always use this copy, or the Duplicates tab), kept in library.json, which answers first. |
| [0065](0065-deleting-books.md) | In force | Sources › Books deletes a book, or a selection, from every imported file holding it after a typed DELETE; `deletedBooks` keeps it out of Re-parse; importing the file again restores it; a 2024 mark names one printing. |
| [0066](0066-book-filter.md) | In force | The compendium's Book filter replaces Source: every book, the SRD, homebrew, campaign and shared content by name, collections, starred and other books; Browse picks a book there; a book covers only imported files. |
| [0067](0067-files-are-housekeeping.md) | Amended | Sharing with players is by book (`shared.bookKeys`), from the Books tab or the campaign's Shared sources; whole-file shares from before still work; Files keeps only housekeeping and the homebrew's Export as XML (ADR 0098); Edit source is gone. |
| [0098](0098-compendium-xml-export.md) | In force | Only the DM's own records export as compendium XML: the homebrew (its row on Sources › Files) and a campaign's creatures (the campaign's Export panel), never an imported file or the SRD; the file imports back unchanged; 2024 names get `[5.5e]`; conditions and rules are left out, counted; copies of user content warn first; copies of SRD text carry its attribution. |

## Console and UI

| ADR | State | Decision as it stands |
|---|---|---|
| [0003](0003-dm-screen-workspace.md) | Partly superseded | Panel rules (no page `h1`, one home per control), named layouts and three starters, and the bundled fonts stand; the panel workspace, rail and tray → ADR 0004. |
| [0004](0004-stage-dock-strip-shell.md) | Amended | Library space plus one open campaign's console: a stage of at most two tab groups, a right dock of tall tools, a live strip that mirrors table state; many later additions. |
| [0009](0009-popup-tools.md) | Amended | Dice, Hotkeys, Layouts (and later search, tray) are pop-ups anchored to their buttons, one at a time; the dock holds Scenes, Music, Quick notes, Counters, Timers. |
| [0011](0011-web-tabs.md) | Amended | The DM's web tabs sit on the stage as sandboxed webviews in one persistent session, saved Library-wide; one of several network uses ground rule 1 names. |
| [0013](0013-one-control-scale.md) | Amended | Three control heights (30, 26, 22 px), one 6 px radius, icon size from the button, a 12 px type floor, quiet row actions and colours from tokens, per `UI-GUIDELINES.md`. |
| [0014](0014-panel-floor-and-folding.md) | In force | Panels never under 480 px, dock tools 360 px; the dock gives way to icons, then two groups fold into one stack; 760 px window minimum; columns change at 640 or 960. |
| [0017](0017-global-search-and-deep-links.md) | Amended | One search field in the top bar (`Ctrl+F`) over names, titles and campaign text, opening every result through one deep-link contract, `navigate()`; in the Library it searches every campaign. |
| [0020](0020-quiet-row-actions.md) | In force | Row actions are always on screen at the quiet opacity, full when their row is in use; disabled reads greyer than quiet; actions keep their slots. |
| [0023](0023-choosable-tray.md) | Amended | The console's tray shows up to four chosen sections (VTT, Music, Encounters, single counters and timers) plus Dice, saved with the layout. |
| [0042](0042-sub-tabs-fold-into-more.md) | In force | Sub-tab rows never scroll: tabs that do not fit fold into More from the end; Compendium kinds run in table-time order (Monsters, Spells, Conditions, Rules, Items, then character kinds). |
| [0054](0054-settings-page.md) | Amended | Settings is one column of cards in order of use (Table display, Appearance with How you use Trifold, Backups, Updates, Library, Troubleshooting, About with the GPL notice), with Text size, Recent Libraries, Open logs folder and Identify. |
| [0094](0094-one-palette.md) | In force | Sixteen hand-picked colours; every other colour is a hue's step; styles name colours by meaning; side is red, blue or grey; map surfaces keep the dark hues; copies tested. |
| [0106](0106-core-hotkeys.md) | In force | A core of 15 table-time hotkeys plus the usual app keys, the rest dropped to their buttons; combos matched by key position (`KeyboardEvent.code`) and shown with the local keycap's label (DESIGN §10 item 78, built) |

## Campaign tools

| ADR | State | Decision as it stands |
|---|---|---|
| [0010](0010-notes-tree.md) | Amended | Notes are a tree of folders beside a Tiptap editor that saves as markdown on its own; phrase search, note templates; folders replace Adventures in the UI. |
| [0018](0018-quick-notes.md) | Amended | Quick notes: a dock tool and `Ctrl+N` that file titled notes in a Quick Notes folder found by its role; moving a note out makes it ordinary. |
| [0019](0019-counters.md) | Amended | Counters: a dock tool, one file per counter with bounds and two steps, keyboard but no wheel, up to three on the TV and phones. |
| [0021](0021-timers.md) | Amended | Timers: a dock tool of countdowns kept as timestamps, a chime at zero, one on the TV and phones above the counters. |
| [0031](0031-roll-log-order-and-pinned-rolls.md) | Amended | The roll log reads oldest first with the newest roll and its one-time reveal at the bottom; a roll can be pinned to the campaign under a name. |
| [0037](0037-add-npc-and-where-things-live.md) | Amended | One Add NPC and Add PC menu (Start blank, Import from another campaign…, Copy from the compendium…); This campaign and All campaigns name where things live; deleting an NPC removes it everywhere. |
| [0039](0039-npc-form-holds-its-stat-block.md) | In force | The NPC pencil opens one form with its stat block below; one Save updates a stat block only this NPC uses or copies it into the campaign; carried HP and encounter rows follow. |
| [0040](0040-session-log.md) | In force | A session log per campaign fills itself with fights, scenes shown and NPC deaths, takes events until six quiet hours pass, and holds the DM's title and recap. |
| [0055](0055-status-between-fights.md) | In force | PC rows, and NPC rows with a stat block or carried HP, show a status line: HP is a button opening an inline Damage / Heal / Temp HP / Set editor; conditions add from a + menu. |
| [0092](0092-finding-npcs.md) | In force | Past eight NPCs, the NPCs tab gets a filter row (name, location, role, status), grouping by location or role, kept per campaign in memory; deep links clear it. |

## Encounters and combat

| ADR | State | Decision as it stands |
|---|---|---|
| [0005](0005-encounters-hosts-combat.md) | Amended | Encounters shows the list and builder, or the tracker while a fight is loaded; Place encounter… drops a built encounter's creatures hidden on a map, linked per token. |
| [0012](0012-fights-carry-over.md) | Amended | PC cards and named NPCs carry HP and conditions between fights; during a fight the combatant's hidden and dead drive its token; links by identity; no hold button. |
| [0022](0022-paused-fights.md) | In force | Back pauses the loaded fight onto its encounter; any number of fights wait in progress, and starting or resuming another pauses the loaded one first. |
| [0038](0038-cr-scaler.md) | Partly superseded | The CR scaler shifts each number by the typical value's change, keeps dice sizes, adds a Scaled tag; quick scale in the builder; attacks, legendary actions and CR rules now per ADR 0048 and 0051. |
| [0044](0044-who-from-the-party-fights.md) | In force | The fight is whoever is here: from a map, PCs with a token there join; from the Encounters tab, the PCs named; if that leaves nobody, the whole party. |
| [0047](0047-hordes.md) | Partly superseded | Creatures fight as individuals by default; a horde row fights as one combatant with pooled HP and one big token; its attacks and CR now follow ADR 0052. |
| [0048](0048-cr-follows-the-parts.md) | Partly superseded | Every scaler part starts ticked and the CR the monster ends at follows the ticked parts, blended by weight (HP and damage 35% each); attack counts per ADR 0051. |
| [0049](0049-conditions-between-fights.md) | Amended | PC cards, NPCs and companions carry conditions between fights; phones change them any time and the DM from each row's status line (ADR 0055); durations drop outside a fight; Long rest lowers Exhaustion a level. |
| [0051](0051-cr-scaler-tune-and-audit.md) | In force | CR scaler after the fight-sim audit: SRD values below CR 1, flat damage scales, attacks follow the CR, legendary actions drop below CR 10 and are added past it with an area attack; Tune mode with Balance. |
| [0052](0052-horde-scaling.md) | In force | Horde CR from XP 1.75 × member XP^0.775 × members^1.5 (budget and XP earned use it); one roll per three members standing, swarm bites 1d4, one hit fells at most three, area damage per member, an Impossible band. |

## TV, scenes and maps

| ADR | State | Decision as it stands |
|---|---|---|
| [0008](0008-tv-tab.md) | Amended | Scenes in the dock is the list; the VTT tab shows the selected scene and holds every screen control (Go live, Set active scene); the strip only mirrors. |
| [0030](0030-take-a-scene-off-the-tv.md) | Amended | Clear active scene ends the scene, lifts a blackout and leaves the overlays up; Blackout stays the curtain; undoable. |
| [0033](0033-creature-art.md) | In force | Creature art: Set art… asks This token or Every <name>; Library › Images lists everything that can be a token; art is fitted to 512 px PNG and the original not kept. |
| [0046](0046-go-live.md) | Amended | Go live is one switch for the TV and phones; Set active scene and Clear active scene replace Send to TV and Take off TV; phones show only what the TV shows. |
| [0050](0050-area-shapes.md) | Amended | Area shapes: the DM's cone, sphere, cube or line, squares at least half inside shaded, visual only; from a token the shape follows the creature (a sphere becomes an Emanation); TV and phones show it under the fog. |
| [0097](0097-player-camera-zoom-and-mirror.md) | In force | The player camera: Zoom − 100% + for Fit tokens and Follow active (50–300%, one per scene); Mirror my view replaces Use my view, the TV following the GM's pans and zooms. |

## Music and phone audio

| ADR | State | Decision as it stands |
|---|---|---|
| [0007](0007-phone-remote.md) | Amended | Audio source toggle: on Windows Trifold is the phone's Bluetooth receiver through a PowerShell helper; on macOS a guide to AirPlay Receiver. Not in Trifold's mixer. |

## Players at the table

| ADR | State | Decision as it stands |
|---|---|---|
| [0032](0032-player-connector-in-the-beta.md) | Amended | The player connector, built in four phases, lets phones on the LAN claim and run PCs and friendly NPCs from the VTT tab's Player devices pop-up. |
| [0043](0043-local-table-server.md) | Amended | The DM starts a LAN-only table server from Player devices; claims and devices live in `players.json`; the console owns game state; phones and players' Trifolds join as devices (ADR 0058). |
| [0057](0057-your-turn-on-phones.md) | In force | A device's own creatures carry `turn` (`now` or `next`, by the tracker's rule), sent whether or not the TV shows the initiative strip; phones and the player console show Your turn or You're next. |
| [0058](0058-player-mode-joins-a-table.md) | Amended | Player mode is on in every install; a joined campaign is a local shell (`joined.json`, version 3, pairing PCs with characters) filled from the per-device view; tables are found by mDNS on the private LAN, with a version check. |
| [0059](0059-table-rolls.md) | Amended | A player's Dice pop-up and Sheets tab roll Table or Private; a Table roll is made by the GM's Trifold, shown in every roll log and named for the held creature; a Private roll is never sent unless shared into a message (ADR 0103); nothing is kept. |
| [0099](0099-table-roll-floats.md) | In force | Table rolls have a Table tab in the roll log and rise from the Dice button as floats, one per roller (by id), 8 seconds, held by the pointer and on the GM's console by window focus, a click opening the tab; the one exception to no toasts; Players see each other's rolls (on) is the GM's, enforced by the table server. |
| [0060](0060-shared-content.md) | Amended | A campaign shares books, collections and homebrew records (player-facing kinds only) plus companions' and held NPCs' stat blocks; the table serves them by hash; a player's Trifold keeps one read-only source per joined campaign; a record can be sent in a message, sharing its book first (ADR 0103). |
| [0064](0064-player-packs.md) | Amended | Export for players writes a `.trifold-players` pack of a campaign's shared content and Player Character Content (imported books and collections only when ticked); a player opens it to join offline; older packs are refused. |
| [0071](0071-sheet-updates.md) | Partly superseded | A player's Trifold sends `sheetOffer`, its paired character's card values, for each held PC, checked like an intent; Accept, Dismiss and accepting automatically → ADR 0093 (changes apply, both sides told). |
| [0072](0072-new-pc-from-sheet.md) | Partly superseded | A character a player brings without a card goes as `sheetOffer` with no PC; the console makes the card and the hub hands it to that device; the GM's Add PC and Dismiss → ADR 0093 (added at once). |
| [0076](0076-table-version-check.md) | In force | `TABLE_PROTOCOL` and the app version travel in the `campaign` message and the mDNS advert; another protocol does not join and says who must update; the same protocol on another version plays, with a note; a device's `hello` says its version and the attachment kinds it shows, other kinds go as text, and a phone page left open across an update asks to be reloaded. |
| [0078](0078-character-setup-at-the-table.md) | Amended | Holding a PC with no sheet, the player is asked for one above the map (or brings one when holding nothing); the paired sheet goes to the GM as `sheetShare`, up to 256 KiB, kept on the PC card to read. |
| [0093](0093-the-player-owns-the-character.md) | Amended | The player owns the character: changes apply both ways with notices until Got it; the GM picks only values both changed; players add and remove their characters themselves; a character's picture becomes its card's portrait (ADR 0101). |
| [0101](0101-a-players-own-token-art.md) | Amended | A player's Trifold sends each paired character's picture once per change as `picture` (fitted to 512 px, at most 180 KiB, PNG, JPEG or WebP by its first bytes, only from the holding device, one per PC every 5 s with the newest waiting); it becomes the PC card's portrait with a New picture notice; one way, the GM's later portrait stays until the player's picture changes; only at a table that says `takesPictures`. The phone page sends one too (ADR 0102). |
| [0102](0102-name-and-picture-from-the-phone.md) | In force | The phone page's Health tool has Edit for the held PC: a name (the `rename` intent, 1 to 80 letters, outside the GM's edit settings) and a picture (fitted on the phone, sent as `picture`, ADR 0101), both on Save, which waits for a live link and shows Saving… until the table shows them back, then Saved or Not saved; the card changes, the combatant keeps its name, and the GM is told. |
| [0103](0103-messages.md) | Amended | Messages (DESIGN §10 item 8, built): conversations of the GM and PCs (each PC's own with the GM; groups started by the GM or a player), kept in `messages/<id>.json` and out of campaign export; a dock tool in both consoles and a fifth tool on the phone, badges only; pictures kept in `messages/pictures/`; text plus one attachment: a picture, a shared record, a note as a handout copied at send (its pictures copied too), an item (taken by anyone else in it, phones included; leaves the giver's sheet when taken) or a roll (made at the table, from phones too; a shared roll says where it was made). |
| [0105](0105-message-attachments-apart.md) | In force | A message’s record, handout text and item record copy are written once to `messages/attachments/<conversation>/<message>.json`, the conversation file keeping what changes (conversation files at version 6, moved when opened); the table and consoles still get whole messages, so nothing on the wire changes; a campaign's message attachments and pictures are kept within 256 MB, the oldest removed first (DESIGN §10 item 79). |

## Characters

| ADR | State | Decision as it stands |
|---|---|---|
| [0068](0068-characters.md) | Amended | `characters/<id>.json` (version 3): an External character (table numbers, sheet link) or a Trifold one (a sheet whose numbers are worked out, each settable by hand); External → Trifold one way; Library › Characters in every install. |
| [0069](0069-sheets-tab.md) | Amended | The player console's Sheets tab shows each held PC's paired sheet with the table's live HP and conditions and Edit; a companion shows its stat block; My characters pairs characters with held PCs. |
| [0070](0070-pc-sheet-url.md) | Amended | The PC card's sheet link (`sheetUrl`, a web address only; PC files now at version 3) is set in the PC form, and the party row's button opens it as a web tab. |
| [0073](0073-pdf-sheet-import.md) | Amended | Import from PDF reads a sheet's widget fields with pdf.js (official 2014 and 2024 sheets, app exports) and previews before Create character; Update from PDF… replaces the sheet and rebuilds `build`; no OCR. |
| [0074](0074-sheet-resources.md) | Amended | The Trifold sheet tracks slots, feature uses, item charges, hit dice and Heroic Inspiration as pips, with Short and Long rest by edition; a hit die heals through the table, or the sheet away from one. |
| [0075](0075-sheet-rolls.md) | Amended | The sheet's numbers roll on click (saves, skills, initiative, attacks, damage, spell attack) with Roll with, following Table or Private; `roll` gains `for`, `initiative` and `as`; the Library sheet rolls privately. |
| [0080](0080-character-sheet-layout.md) | Amended | The sheet: a sticky turn bar (HP, conditions, Roll with, readout), four tiles, abilities pinned from 640 px beside sub-tabs; pips for resources, slots on their spell level; only pressable things look pressable. |
| [0081](0081-equipment-on-the-sheet.md) | In force | Items can be equipped, attuned (at most three), kept in named places and carry charges; five coins; equipped armour and shields set AC, the armour setting as fallback; defences and senses under the tiles. |
| [0082](0082-editing-in-the-sheet-tabs.md) | Amended | Spells and items are added from the compendium, changed and removed in their own tabs with quiet row actions and Undo; spell rows are Prepare, Cast, Remove (no Prepare on cantrips). |
| [0083](0083-spells-at-the-table.md) | Partly superseded | Linked spell rows show time, range and C/R marks; Cast uses the lowest free slot; concentration is held in the turn bar with its save and End. Upcast menu → ADR 0089. |
| [0084](0084-the-editor-is-the-sheet.md) | Amended | Edit turns the sheet into its editing state, with Undo, an edit bar, steppers, Set by hand per section and worked-out tiles; resources are tracked on the sheet only. |
| [0085](0085-character-rules-from-any-book.md) | Amended | Builder, Level up and the rules check read class definitions from every book a character may use; any character can level up and multiclass, with a new class's proficiencies, a casting ability per class and Pact Magic as its own pool. |
| [0086](0086-player-character-content.md) | Amended | Each campaign's Player Character Content says what characters are built from, asked at every start; the GM answers rule-check findings on the PC card; players can send homebrew. |
| [0089](0089-cast-at.md) | Amended | One row per spell; an opened spell's Cast at lists each slot level the sheet has with its dice (caster's modifier filled in), slots left and Cast. |
| [0090](0090-playing-from-the-library.md) | Partly superseded | The Library sheet is a play sheet: private rolls, Recent rolls, HP, conditions, death saves and concentration kept in `sheet.status`, following the table while held there. Offer/Accept → ADR 0093. |
| [0091](0091-a-characters-campaign-and-the-table.md) | Amended | A character has one `campaign`, shared by many; each held PC is paired with its own character; Dead and Archived are private marks; Library › Characters filters by campaign. |

## Planning

| ADR | State | Decision as it stands |
|---|---|---|
| [0029](0029-beta-and-later.md) | Partly superseded | Renamed Save to compendium and Encounter assistant, chose fog as a shape mask, and ruled ambience, note links and drag-drop art out; lists → ADR 0087/0088, phases → ADR 0095. |
| [0087](0087-one-ordered-list.md) | Partly superseded | DESIGN §10 is the one ordered list of what comes next; its groups and release phases → ADR 0088 and ADR 0095. |
| [0088](0088-everything-not-built-in-one-list.md) | Partly superseded | Everything planned and not built is a numbered item in DESIGN §10 and nowhere else, pointed to by number; its seven groups → ADR 0095. |
| [0095](0095-the-beta-to-do.md) | In force | The beta ships unsigned on GitHub when the app is ready; DESIGN §10 has Before and After the beta parts, items keep their numbers; store releases come after the beta. |
| [0096](0096-adrs-say-what-is-in-force.md) | In force | Each ADR's Status line says what is in force or what replaced it, with a dated Since then for changes no ADR records; this index is by area and updated in the same change. |
