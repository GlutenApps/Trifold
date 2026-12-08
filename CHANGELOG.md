# Changelog

All notable changes to Trifold. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/). Dates are ISO.

## [Unreleased]

## [0.5.0] - 2026-12-08

The first full release since 0.4.6, with everything from the six 0.5.0 betas. New since beta.6: token icons that fit far more creatures, one colour palette with a single red, a banner when a restore stops part-way, and the rest of the fixes from the code review.

### Added

- **Settings › Backups says when a restore stopped part-way.** Where only the log did, a red banner now stays at the top of Backups until it is dealt with: the Library may be part old, part backup, and **Restore the pre-restore backup** brings it back as it was. **Delete leftover folders**, after a confirm, removes the two folders the restore left in the Library folder.
- **Library › Images shows the token a creature gets when it has no art**: its icon on a disc, as the map draws it, for creatures and for NPCs whose stat block has no art either. **Generic icon** beside the name means nothing in the name was recognised, so the token shows its creature type's icon; tick **Generic icon** to list only those.

### Changed

- **Tokens pick a fitting icon for many more creatures.** Dinosaurs, whales, the rhinoceros, mushrooms and trees, the cockatrice, manticore, rust monster, doppelganger and lycanthropes, the aboleth, cloaker and roper, the shield guardian, the invisible stalker and others had their creature type's icon (a paw, a monstrosity's tentacle); a Worg is a wolf, Merfolk a mermaid and a Will-o'-Wisp a wisp of light.
- **Token icons were reviewed creature by creature against a full compendium**, so about a third of the creatures that had only their type's icon now get one that fits. Farm and wild animals, birds, fish, insects and dinosaurs have their own icons; a Wight is a dread skull, a Wraith a reaper, a Specter a spectre, a Shadow a shadow, a Gelatinous Cube a clear cube and a Polar Bear a polar bear. Statues, robots, books, brooms, boats and ships get the thing they are; class tags such as `(wizard)` or `(cleric)` and words such as captain, sage, shaman, professor or apprentice pick a role's icon; and fire, frost, storm, mist and other element words pick theirs when nothing else does. A beast's generic icon is now a paw and an elemental's a swirl of energy, spirits get a soul and vehicles a ship's wheel, and knights a visored helm.
- **A creature's name now beats its role when a token's icon is picked**: a Goblin Warrior is a goblin rather than a swordsman, a Hunter Shark a shark rather than a bow, a Swarm of Bats a bat and a Warhorse Skeleton a skeleton.
- **A type's tag picks the icon when the name doesn't**: an imported creature typed `humanoid (goblinoid)`, `fiend (demon)` or `(shapechanger)` gets that icon rather than its type's. The compendium's search index rebuilds once, the first time Trifold opens after the update, to read them.
- **A sheet's Skills and passives no longer shift when you press Edit.** The editor now uses the sheet's own columns and its smaller proficiency diamond, so names, abilities and numbers stay where they were.
- **Companions' compendium results add with a quiet + button at the end of the row**, like the other row actions, where they had an **Add** text button. A creature already on the list shows a tick that says **On the list**.
- **The Music panel's Tracks and Playlists tabs** are the same sub-tabs as the rest of the app, and fold into **More** when the panel is narrow.
- **Your turn and You're next in the player console** show as the same badge everywhere: the player strip, the Initiative tool and the character rows.
- **A screen reader names whose request Accept and Deny answer** in the Players tool ("Accept Wren’s request for Brannoc"); the buttons still read Accept and Deny.
- **Allies are blue and neutrals grey in the combat tracker**, on the encounter's rows and in the damage targets, where allies were green and neutrals amber, the colours of health. An ally's token edge on the map is blue too. Green and amber now mean only how a creature is doing.
- **The on-air button is the logo's rust**, not a second red, so it no longer looks like an error. The TV-live pips and End break match it.
- **An encounter's fight-in-progress pill is a soft red** with red text, and warning badges (conditions, dead, held) are soft amber with amber text, so both read in the light theme.
- **One red throughout.** Errors, delete, enemies, damage and bloodied share a single red and its tints, where there were seven slightly different reds.

### Fixed

- **The next-turn and previous-turn keys do nothing in the Library**, where they moved the fight on with no tracker on screen.
- **A counter or timer edit that can't be saved goes back to what was saved**, with the error banner, where the panel kept showing the change: a counter's name, start and step, a timer's name and length, its chime, and which timer shows on the TV.
- **A sheet link that Trifold can't open is no longer accepted.** An address such as one with a user name and password in it saved and then opened an empty tab; now the form shows its web address banner and keeps it out. A link like that saved before reads as no link, and the character or PC card still opens.
- **Two quick clicks on the sheet's pips both count.** Marking a hit die and then Heroic Inspiration, two uses of a feature, a spell slot, an item's charges or a death save in quick succession could put the first one back. A rest or a spent hit die straight after a pip keeps the pip too.
- **Backspace removes the selected map token as well as Delete**, so the key labelled delete on a Mac works; the inspector's tooltip shows ⌦ or ⌫ there. It leaves the token alone while you type in a box, and in the fog tools, where it undoes a polygon's last corner.
- **A marker's right-click menu no longer offers Mark dead.** A marker is scenery; the inspector already left it out.
- **Buttons that hand off to your computer say when it fails**, where they did nothing: **Identify** in Settings › Table display, **Open backups folder**, and **Open in system browser** in a web tab.
- **The player console says when it can't open a campaign's connection** ("Couldn’t open this campaign’s connection."), where it kept saying it was looking for your GM's table. A request that doesn't reach the table says so too.
- **A backup made while a file is being removed** tries again rather than stopping Trifold with an error box. It could happen when a save took a file away at just the wrong moment.
- **Finishing a fight where a PC or NPC ended below 0 hit points** saves them at 0. Before, a PC below 0 stopped the fight from finishing.
- **A character sheet PDF keeps numbers above 99 as written**, up to 999, for the page's AC, saves, skills and the rest; they were cut to 99.
- **The rules check no longer calls a 2014 class's subclass heading a feature from a later level** (the class's archetype, domain or origin heading) on a sheet that lists it early, as it already didn't for the 2024 heading.
- **A token added or moved while the map is busy stays put.** Placing an encounter, starting combat from the map, adding or replacing a background and setting a token's art each wait on a save or a file dialog; a token you or a player placed or moved meanwhile could vanish or jump back when they finished.
- **The web tab's address bar uses the monospace font**, as it was meant to.
- **A restore that fails partway leaves your Library as it was**, where it could leave part of the backup in place. The backup is unpacked beside the Library first and swapped in only once all of it is there; if the swap itself fails, everything already moved goes back.

## [0.5.0-beta.6] - 2026-12-06

Errors that show where they happen, older copies of Trifold that refuse newer files rather than drop what they don’t know, Pact Magic short rests on multiclass sheets, and the tidying from the code review: one way to write dates, key hints for your keyboard, and the console saying GM.

### Changed

- **Errors show as red banners where they happen**, under the field or button they are about, where many were small amber or red text that was easy to miss: reading a character file or PDF, sharing books, saving campaign details, joining by address or from a player pack, sheet links, counter and timer fields, dice that can't be read, a creature name already taken, phone audio, backups, the sample campaign, the logs folder, rebuilding the index, update checks and search. A banner for a failure that stays until something clears it has **Dismiss**.
- **Notices that are not errors are amber**, not red: a player pack older than what you have, and a table that needs an update.
- **Make it a Trifold character** asks with the same inline confirm as everywhere else: Escape cancels, and **Keep it External** has the focus.
- **The sheet editor's Forms tab** looks like its other tabs, and a pinned form is a chip taken off with the quiet close button; it was a red trash button.
- **Dates in the player console** are written the app's usual way ("Nov 20, 2026"): the Playing list, the join-from-a-file step, and the line saying when you last saw the table, which now has the year on another day.
- **Smaller things brought to the guidelines**: **New character** beside the Link a character list is the list's height, the tool tab labels on the phone page's landscape rail are 12 px, and when Level up cannot read the class rules it says so in a banner with **Close**.
- **A token with a one-word name shows its first letter**: "W" for Wolf, where it showed "WO". A name of several words still gives the first and last words' letters, and a portrait without a picture now follows the same rule as a token.
- **A timer that runs out pulses on the phone page and in the player console**, as it does on the TV.
- **A spent hit die and a level's hit point roll are in the roll log**, under the character's name, rolled with the app's dice. They are always rolled on your own Trifold, even with Table rolls on, because the sheet needs the number at once.
- **The sheet and its editor name proficiency groups the same way**, and the armor group reads **Armor** in both; the editor said Armour.
- **Level up and the builder for 2014 characters no longer add the feature that only says to pick a subclass** (the class's archetype, domain or origin heading), as the 2024 ones never did. The class row names the subclass picked. Sheets keep the rows they have.
- **A Pact Magic class with no Slot Level column** gets the usual steps under the 2024 rules too: slots at half its level rounded up, to 5th. Before, the builder and Level up gave it no slots.
- **The console says GM where it said DM**, as the player's side already does: **GM notes** on an encounter and a scene, **GM info** on a stat block, and the search result label "Encounter GM notes". The user guide follows.
- **The Books list at the larger text sizes** drops a book's file and rules columns when the list itself is narrow, so the name keeps its room; before, it waited on the window's width, which the minimum window size rarely let it reach.
- **Row buttons in the Players tool, the Companions tab and Shared sources** brighten when their row is under the pointer or holds focus, like every other list; before, some lit up only when the button itself was pointed at. A creature's movement lock stays bright while it is on.
- **Dates and times are written one way.** A date reads like "Dec 5, 2026" in your computer's own format, where the campaign cards, pinned rolls and the note saying when a sheet was shared showed all-number dates. Times show hours and minutes: the roll log and a source's Imported line no longer show seconds.
- **The Campaign tab's sub-tabs** (Party, NPCs, Companions, Shared sources, Notes, Sessions) fold into **More** in a narrow panel, as the compendium's do; before, the row ran past the panel's edge. The tabs of Library › Compendium › Sources sit on the same bar line as every other row of sub-tabs.
- **Key hints in tooltips and help lines** are written for the keyboard in front of you: on a Mac they show ⌘, ⌥, ⇧, ↩ and Esc (the roll hint said Ctrl-click where the key is ⌘), and on Windows the search box's footer and three Close tooltips say Escape in full, as the hotkey list does.
- **Deleting a folder with its contents** asks the way every other delete does: "Delete 2 notes for good?" with **Delete** and **Keep**, Keep focused and Escape cancelling. The folder's buttons are the regular size.
- **A Delete button under the pointer** in the dark theme has dark text on its red, which is easier to read than the white it had.
- **The AC label on the phone page and the player console, and the name under a token a player is moving**, are 12 px text, up from 10 and 11.

### Fixed

- **An older Trifold no longer drops what it doesn't know from your characters and Library settings.** Many things added to character files (the hit point log, coins, conditions, death saves, item uses, the build log, Pact Magic slots) and to the Library's settings (source priority, books, collections, settled duplicates, the player's layouts) were saved without raising the file's version, so an older Trifold that opened them took them out on its next save. Those files are now marked as newer, so an older Trifold refuses them and asks to be updated instead; campaign exports and backups made from this version also need this version or later. From now on, a Library saved by a newer Trifold says so when it can't open.
- **The Characters page says when characters are left out**: one saved by a newer version of Trifold, with a line to update, or a file that couldn't be read, which stays in the Library folder. Before, they were missing without a word. Importing a character file from a newer Trifold says to update rather than that the file isn't a character.
- **A GM's Trifold shows a sheet shared from an older Trifold**, brought up to date; a sheet from a newer Trifold is refused with a message to the player that their GM should update.
- **A short rest on a character with Pact Magic and another spellcasting class gives back only the Pact Magic slots**, whichever class came first. Level up notes which slots are Pact Magic's, and the editor says how many come back in place of its short rest switch. Before, a character that started in the pact class got every slot back, and one that added it later got none. A spent slot of that level counts as a Pact Magic one until the sheet shows the two pools apart.
- **On a character with several casting classes, where one casts from its subclass's own slot table or from a book's table that is not the SRD's**, Level up leaves the spell slots as they are and says why, and the class rules list notes that the slots are not checked: the multiclass rules don't say how such a class counts, so you set them from your book. Before, Level up set too few slots and the check flagged correct ones.
- **Picking up a second token on the phone page before putting the first down** lets go of the first at once; it stayed held on the GM's map until the hold ran out.
- **An open sheet picks up edits to a homebrew class** straight away, and a failed read of the books' classes is tried again.
- **The builder's review runs the rules check with the build log** the character is saved with.
- **A sheet picks up a spell's or an item's details as soon as its book is imported or its record is edited**: casting time, concentration, armour AC and attunement. Before, a sheet that had looked first kept showing none until Trifold was restarted.
- **Renaming a linked item on the sheet says the link is gone**, in the item's panel and in the readout, where **Undo** puts the name and the link back. Before, its AC and attunement went without a word; the editor already said so.
- **A companion search that fails** no longer leaves the last results there to add, and its message goes once a search works.
- **Level up starts in the right class** for a character with several classes whose first class is not in its books.
- **The builder's review and the PDF import preview check the sheet against the campaign it is made for**, as the saved character's check does; they read the whole Library.
- **In the player console, Done on an External character saves at once**, and its rules (2024 or Legacy) can be changed there as in Library › Characters.
- **Words such as "constructor" in imported text** are no longer taken for an ability's name.
- **A subclass from an imported book has the same book name as that book's other records** when its Source line writes the page as "pg." or "page", or has a tag after it. In a campaign held to chosen books, such a subclass could be flagged as outside them.
- **In the 2014 builder, a race whose Size trait names no size** takes its size from the book's size field, so a Small race is no longer read as Medium.
- **The 2014 builder's "nothing to build from" message** points to Library › Compendium › Sources › Files, where the bundled SRD is switched on, as the 2024 builder's does.
- **What connected players are shared keeps up with your sources.** The table looks again at what it shares after a source is removed, switched on or off, imported, re-parsed or limited to some campaigns, and after a book is starred, switched off or has its rules changed. Before, it looked only after a homebrew change, sharing a book or deleting one, so players could keep content that had gone until the table was restarted.
- **Pick your character in the player console** is a section of its panel for screen readers, with a second-level heading; before, it announced a second main area and a page title inside the console.
- **New campaign… and Import Game Master XML… in the top bar's campaign menu** open Create campaign in the Library on that choice, so an imported campaign is asked for its Player Character Content like one made there; before, the import started at once without asking.
- **An error in the combat tracker** has a Dismiss button and is announced to screen readers, like the other error banners.
- **A resize drag the system cancels** (a touch taken over, the window losing the pointer) ends like any other; before, text in the window could stay unselectable until the next resize.
- **Deleting a homebrew record while editing it** puts the whole edit away, not only part of it.
- **A character sheet link over 2,000 characters** is marked in the PC card's form and holds Save; before, the form took it and the save failed.
- **The break countdown ends on Time to play everywhere**; the phone page and the player console said Back now while the TV said Time to play.
- **The campaign menu in the top bar** is at least 300 px wide whatever the length of the campaign's name; before, a short name gave a menu 220 px wide.
- **The phone page and the player console say GM throughout**; messages from the table, the character picker, companions and the movement lock said DM beside screens that said GM.
- **Deleting a character, a source, a homebrew record, a playlist or a note template** now counts as a change for the backup made on closing, as does leaving a joined campaign; before, a session that only deleted something closed without one.
- **Undo while editing a character** now knows forms: a form added or removed is its own step, and undoing another change no longer takes a form with it.
- **The line after a compendium import** counts in plain words: "14 monsters, 2 classes, 1 spell" and "1 warning", where it said "14 monster, 2 class" and "1 warnings". A kind the file has none of is left out.
- **Restoring a backup while players are connected** keeps the backup's record of players. The table now stops before the restore begins; before, it stopped afterwards and wrote the players and claims it had in memory over the ones just restored. Switching to another Library also stops the table and closes a joined campaign's connection from the app's own side, not only from the window's.
- **Entering initiative on a phone or in the player console** takes only what the table accepts, -20 to 60; before, a number such as 75 could be sent and came back as an error.
- **A species, feat or class page shows everything its editor edits.** A species lists its skills, weapons, armor, tools, damage resistances, condition immunities and spellcasting ability, a feat its proficiencies and a class its starting wealth; before, you could fill these in on a homebrew record and not see them on its page, and an imported record hid them too. A species from a file also shows its other speeds, damage vulnerabilities and condition resistances. Two rows take their editor's name: a species' **Ability scores** (was Ability) and a class's **Saving throws and skills** (was Proficiencies).
- **A note, a note template or a session deleted a moment after an edit** stays deleted; before, the edit still waiting to save could write it back. An edit still waiting when another campaign opens is no longer written into that campaign.
- **The creature search for adding to an encounter or a fight** shows the results for what is typed now; before, a slower answer to an earlier search could replace them, or appear under an emptied field.
- **Join a campaign** shows a problem with the address under the address, and a problem with a file under From a file, each once.
- **An open sheet follows a change to Player Character Content** or to what a GM shares, without being closed and opened again.
- **Changes from original** lists changed, added and removed traits on a homebrew species or background, and says so when the original is no longer in the compendium.
- **A link or a sheet lookup** no longer finds a record another joined campaign's GM shared, and the compendium's type, size and environment filters offer only what the open campaign can list.
- **A player's move ghost and ruler** leave the GM's map when the GM releases the creature, another device takes it over, or the player releases a companion mid-move.
- **Stopping the table straight after starting it** no longer leaves its local name behind for the next start.
- **Imported species and backgrounds** no longer show the Source line inside a trait; it is on the record's header, as for other kinds. Imported sources read again once to pick this up.
- **A campaign import** says what a repeated stat block lacks once, not once for every combatant.
- **What a GM unshares** leaves a player's Library even when the GM unshares several things in quick succession; before, an empty Shared source could stay behind.
- **The VTT, Music and scene-stepping keys** do nothing while the Library is showing; before, they changed the console's tabs and dock behind it, or opened Music over the Library.
- **A failure that said nothing now says so in its panel**: a stat block left behind when its NPC is deleted or its add is cancelled, a companion or map creature search that fails, Start combat and Place encounter on a map when a creature cannot be read, Changes from original when the original cannot be read, and the name check when saving a creature.
- **Shared sources** says when your books could not be read; before, it said no other book had anything for players.
- **Problems in Player devices and Export for players** are shown as the red error banner the other panels use.
- **Adding a creature to an encounter** still adds it when its record cannot be read, with the numbers the search showed, as Add to the fight does.
- **Only these books** still counts the SRD's species, backgrounds, feats and spells when its classes could not be read.
- **A save that answers after another campaign was opened** is no longer put into the campaign now on screen.
- **A playlist or note template with an id that is not a plain name** is refused before any file is touched.

### Security

- **Trifold's own windows stay on Trifold's page.** The console and the TV window refuse to load any other page, the console hands only web addresses to the system browser, and the TV window opens nothing. No way to reach either was found; this closes the door before one exists.

## [0.5.0-beta.5] - 2026-12-05

Upcasting and concentration on the sheet, editing a character on the sheet itself, and the fixes from a full review of the code: saves that could be lost, switching Library and restoring backups, Level up, music, and many smaller bugs.

### Added

- **Upcasting** (ADR 0083): the arrow beside a spell's Cast casts it with a higher slot. Cast itself uses the next level up when the spell's own slots are spent.
- **Concentration** (ADR 0083): casting a concentration spell shows what you're concentrating on in the sheet's top bar, with the Constitution save to roll and End. Casting another ends the first; a long rest ends it.
- **Spell details on the row**: casting time, range, and C or R for concentration and ritual, for spells from the compendium.

### Changed

- **Editing a character is the sheet** (ADR 0084): Edit turns the sheet into its editing state, in Library › Characters and on the Sheets tab, instead of a long page of boxes. Each change saves at once and is named in the bar at the top, with **Undo** and a **Not set yet** list. Scores have − and +, proficiencies are diamonds to press, defences and languages are chips, and worked-out numbers are set by hand only when you ask, with **Set by hand** on each section. Library › Characters now opens a character's sheet, with Edit.
- **Easier to scan**: skills, passives, attacks and items line up in columns on the sheet and while editing, and a number set by hand shows in gold instead of with a pencil.
- **Cantrips** no longer show Prepare or the upcast arrow: cantrips are never prepared and use no slot.
- **Only SRD names are built in.** Trifold no longer recognises a few classes, feats and creatures from outside the SRD by name. A feature that adds hit points or a saving throw is read from its text; where a sheet lists one with no text, set max HP by hand or let the GM approve the finding. A few imported creatures that had their own icon now get their creature type's icon; your own art is not affected.

### Fixed

- **Removing an NPC from a fight still at Set initiative no longer starts it.** Deleting an NPC, or changing its stat block, put the fight on its first turn with nobody having rolled. A fight that loses its last fighter this way now has no turn, as when they are removed in the tracker.
- **Encounter rows follow an NPC's stat block.** Picking another stat block for an NPC, or unlinking it, left its encounter rows and the difficulty bar on the old CR, XP and AC until the row was removed and added again.
- **A sheet with no items shows Add an item.** The Equipment tab was offered but empty when the sheet had no items and no coins.
- **The sheet's Undo only undoes what it names.** After a rest, a cast or an add, marking slots or equipping something and then pressing Undo took those later changes back too. Undo now goes away once anything else on the sheet changes.
- **An NPC's tokens follow its portrait.** A token placed from the map's Add creature kept the portrait the NPC had that day; new ones show the NPC's portrait as it is now. A token placed before this keeps its picture until you use Remove art on it.
- **Pick your character no longer locks up after a dropped connection.** A pick made as the link dropped left every character greyed out until the page was reloaded.
- **Homebrew a player sent is saved once.** A second click on Accept, or Accept again after the table failed to answer, saved another copy. A Decline that fails now says so, and the message can be dismissed.
- **Library › Images lists every creature.** A Library with more than 2,000 creatures showed only the first 2,000, undercounted those needing art and could not match files to the rest. The character builders read their options the same way.
- **Level up adds a feature a class gives again at a later level.** Where a class repeats a name with new text (the Fighter's Indomitable and Extra Attack, the Barbarian's Brutal Critical), the sheet kept the first level's text and got nothing later. The later one now gets its own row, marked with its level. A feature the sheet already lists is still not added twice.
- **Backup names are in UTC throughout, and a backup is never written over another.** A manual backup's name had the UTC date with the local time, so an evening backup could carry tomorrow's date with tonight's time, and a clock change could repeat a name. Settings › Backups says the names are UTC and why; hover a name for your local time.
- **A campaign import cut short leaves no half campaign.** If Trifold closed while a campaign file or the sample campaign was being added, the campaign appeared with its notes and scenes but none of its pictures, and its maps never reached players' devices. The campaign now appears only once everything is written; adding it again gives the whole thing.
- **A player asking twice for the same summon makes one request**, a device can have five summons waiting for your answer, and picking a character no longer drops a summon the same device asked for.
- **A PDF sheet with no proficiency bonus written on it is read with its level's bonus**, so plain proficiency at higher levels is no longer marked as expertise.
- **Re-parse reports the right record counts** when books from that file were deleted.
- **The phone's concentration prompt names the character the summon belongs to**, not the first one the device holds.
- **Opening an encounter in the builder no longer saves it unchanged.**
- **Replacing a campaign from a file keeps your players' devices.** Replace used to forget which device held which character, their PINs and the Player devices settings, so everyone had to pick again. It now keeps them, dropping only a claim on a character the file does not have.
- **Exhaustion stays at 6 in the tracker.** Adding it again at level 6 used to drop the level.
- **The Shared sources tab counts books and collections**, not only whole files and homebrew.
- **A roll pinned in one campaign can be pinned in another** without restarting Trifold.
- **Changing the Library's role says when it fails**, instead of the box snapping back with no message.
- **A class line with a bracketed subclass name is read back whole.** `Cleric (Hearth Domain (HB)) 3` no longer loses its subclass.
- **The map's creature search no longer shows results for text you already cleared.**
- **Editing a PC opens Basics when player control is turned off**, not when it is left on.
- **Music: skipping quickly no longer brings the skipped track back.** Pressing Next twice in a moment could fade the first track back in over the new one and then cut it off. A track that fails to start is also forgotten properly.
- **Music: Play pressed again while a pause is fading keeps playing.** The pause used to land anyway, leaving the transport showing Playing in silence.
- **Music: the saved output device is used from the first sound after a restart.** The picker showed it while audio went to the system's default until it was picked again. A device that is unplugged no longer stops the music: it says so and plays through the one it had.
- **Music folders:** removing a folder no longer removes the tracks of another folder whose name starts the same (`Music` and `Music2`), and a folder added beside one that contains it no longer lists its files twice. Playlists drop tracks that a removed folder took with it.
- **2014 Clerics and Warlocks get every ability score improvement.** Level up offered none at Cleric 12 and Warlock 16, because the bundled 2014 rules data lacked those two levels.
- **Hit dice follow the class's own definition.** A class from an imported book or your homebrew got d8 hit dice whatever its record said; the sheet's hit dice, Spend and the long rest now use the class's die. Dice already marked spent under d8 stay under d8.
- **A new character from a book's casting class gets its spellcasting ability.** The builders read the ability the class's record names, so the sheet shows a spell save DC and spell attack without setting the ability by hand.
- **Level up keeps spell slots it does not work out.** When the class has no slot table of its own, slots typed by hand or read from a PDF (a subclass that casts, for example) were emptied. They now stay; a casting subclass from an imported book gets its own table; and a character with a class no book defines keeps the slots on the sheet.
- **Level up asks for a new hit point roll when you change the class**, instead of applying one class's roll to another's die.
- **Opening another Library shows that Library.** The campaigns, characters, music and layouts on screen stayed the last Library's until Trifold was restarted, and changes made there were lost behind error messages. Trifold now writes what was waiting, closes the open campaign and reads everything again.
- **Restoring a backup keeps the layouts and web tabs it holds.** They were written over a moment later with the ones from before the restore.
- **A restore that stops part-way says so and names the copy of the Library as it was**, and Trifold opens the Library again instead of carrying on over half-restored files. A file a sync program or antivirus holds for a moment no longer stops a restore.
- **A restore empties the folders the backup had nothing in.** Characters, joined campaigns or note templates first added after the backup used to survive it.
- **A damaged search index is rebuilt when the Library opens.** It used to leave the compendium and the campaign list unavailable until `index.sqlite` was deleted by hand.
- **Phones get the map even when its picture is slow to load.** The console tried a map picture that failed to load three more times and then stopped, leaving phones on the plain backdrop until something on the table changed. It now keeps trying, every few seconds, while the scene is shown.
- **SRD attribution.** Settings › About now shows each System Reference Document's attribution statement word for word as the document gives it. The statements had been put together from the snapshot's metadata, which named the 2024 document 5.2 and the 2014 one as under two licences at once.
- **A campaign's own settings are no longer undone by a save beside them.** Renaming a campaign, sharing a book or changing its cover while a fight or a note was saving could be written back over. Changes to a campaign's file, and to the Library's settings, now run one at a time, each from the last.
- **A file Trifold cannot read is kept, not written over.** A damaged players file, music library or joined campaign was treated as empty and then replaced. It is now renamed beside the new one (`.unreadable-` and the time) and the log says so.
- **Closing Trifold writes who was at the table and a joined campaign's last changes** before it quits, instead of leaving them to chance.
- **Campaign saves that fail say so where you are.** A failed encounter save, Start combat or quick note showed its reason only in the Campaign panel, and opening that panel wiped it. The reason now shows in Encounters, the tracker and Quick notes too, and stays until you dismiss it.
- **Editing a PC or NPC no longer takes back what changed meanwhile.** Saving the form writes only the fields you changed, so HP, conditions and approvals a fight or a player's phone wrote while the form was open stay.
- **Encounter builder:** How many holds to a whole number from 1 to 50 (a larger or fractional number stopped the encounter saving, without a word), an emptied name box no longer stops the autosave, and a row added while another add was still loading is kept.
- **Character saves.** A character's last change is written before the app closes or a backup is taken. A save that fails says so on the sheet you have open, not only on the characters list, and is tried again when you leave the sheet. If a new character cannot be saved when the builder or Import from PDF finishes, the builder stays open with the reason instead of leaving an empty character behind.
- **Importing a campaign file from someone else is safer.** An entry in the file could be written outside the campaign's own folder, over other files in the Library. Trifold now skips any entry whose id isn't a plain name. Files Trifold exported itself are unaffected.
- **The player table no longer hangs on a malformed address.** A phone or browser that asks the table for an address it can't read gets an error back.
- **Player packs and table downloads stop at their size limit** as they are read, instead of after the whole file is in memory.
- **Phones get the map while the console is covered or minimized.** The console kept phones up to date only while it was being drawn on screen; it now keeps sending when another window is in front. A map image that fails to draw is tried again instead of waiting for the next change, and the failure goes to the log. The console also reads the map picture in a way the browser's image cache can't block, which sometimes kept phones from ever getting the map.
- **Changes made in the same moment all count.** Two changes to one PC, NPC or scene inside a save's round trip (a player's phone and the DM, two creatures dropping at once, a fight ending) could lose the first. Each change now shows at once and builds on the last, and they are written in order.
- **A companion that stays keeps its HP and conditions when a fight ends.** They were never carried out of the fight onto its token.
- **Scenes:** an edit to one scene is no longer dropped by an edit to another straight after, and a scene deleted with an edit still waiting is not written back.

## [0.5.0-beta.4] - 2026-11-24

A redesigned character sheet with equipment you can wear, attune and stash, spells and gear you can change without leaving the sheet, and the player console's top bar brought in line with the GM's.

### Added

- **Equipment on the sheet** (ADR 0081): equip items, attune to up to three, keep them in a named place (on you, Backpack, Mount, Home or any name) and give wands and staffs charges that come back at dawn or on a rest. Equipped armour and shields set your AC. Coins are kept as platinum, gold, electrum, silver and copper.
- **Change spells and gear in their tabs** (ADR 0082): **Add a spell** and **Add an item** search the compendium right on the sheet. Prepare, cast or remove a spell from its row; change an item's name, quantity, place or charges under its row, or remove it, with **Undo**. Cantrips cast from their row too.
- **Defences and senses**: resistances, immunities, vulnerabilities, senses and other speeds, shown under the sheet's tiles.
- **Player layouts**: a player's own named layouts, shared by every campaign they play in and kept apart from the GM's.
- **Filter campaigns** by name once a Library has more than eight.

### Changed

- **The character sheet is redesigned** (ADR 0080): a bar that stays at the top with your HP, conditions, roll mode and last roll; AC, Max HP, Initiative and Speed; abilities and skills beside tabs for Actions, Spells, Features, Equipment and Notes. Spell slots sit on each spell level, resources are dots to press, and anything you can press looks pressable.
- **The player console's top bar** matches the GM's: the campaign switcher, Layouts and Settings. The switcher lists the campaigns you run and the ones you play in.
- **Campaigns are listed most recently opened first**, on the Campaigns page and in the switcher, which shows the five most recent of each kind.
- **PDF import keeps each coin as itself** instead of folding them into gold.

## [0.5.0-beta.3] - 2026-11-24

Trifold opens on your campaigns list every time, and no longer gets stuck on the loading screen.

### Changed

- **Trifold opens on Library › Campaigns** every time, rather than in the campaign open when it last closed. Opening the campaign brings its console back as you left it.

### Fixed

- **Trifold no longer gets stuck on the loading screen.** If the console's window cannot draw, it now shows the window anyway, or a page that says it stopped and where the log is, instead of leaving the loading screen up. Closing the loading screen quits Trifold rather than leaving it running in the background, and opening Trifold again while it runs brings its window forward. A console that stops is reloaded once, and what went wrong is written to the log.

## [0.5.0-beta.2] - 2026-11-24

Fixes from the first table test of player mode, and a way to set up a character when you sit down.

### Added

- **Your sheet for …** (ADR 0078): pick a PC with no sheet and the VTT tab asks for one above the map: use a character from your Library (one named like the PC first), **Build one**, **Import from PDF**, or **Not now**. Holding nothing, **Bringing a new character?** under the list does the same before you ask your GM to add it, and the Sheets tab offers the same choices.
- **Read a player's sheet** (ADR 0078): a linked player's sheet is shared with the GM's Trifold and kept on their PC card. **Read <name>'s sheet** on the Party tab opens it read-only, kept up to date as the player changes it. Private notes stay with the player.

### Fixed

- **Cancel and Move here** in the player console's Move banner can be clicked; they could not.

## [0.5.0-beta.1] - 2026-11-24

Player mode: players run Trifold on their own computer and join the GM's table on the local network, with their own characters. A pre-release for table testing.

### Added

- **First-run choice**: a new Library asks **Game master** or **Player**. A game master's gets the sample campaign; a player's opens on **Join a campaign**. Settings › Appearance › **How you use Trifold** changes it later. Libraries already in use are not asked.
- **Join a campaign** (Library › Campaigns): tables on this network are listed by campaign name, or type the address the GM's Trifold shows. Joined campaigns sit under **Playing**, beside your own under **Running**.
- **The player console**: the live map with your token, your characters and the initiative order, **Your turn** and **You're next**, quick notes, dice (table rolls go to the GM's roll log; private ones go nowhere) and the compendium. Opening a joined campaign while the table is down shows the last map until it comes back.
- **Characters** (Library › Characters): a sheet kept in another app, a sheet imported from a PDF (**Import from PDF**), or a Trifold sheet made with the guided builder, under the 2024 rules or the legacy 2014 rules. Trifold sheets work out their numbers, roll from the page, track resources with short and long rests, level up, and keep stat blocks for wild shapes and companions.
- **Sharing with players**: a campaign shares books and collections with its players, who get the spells and items but never the creatures. **Player packs** carry a campaign to players before the first session. A player's level-up reaches the GM as a sheet offer to accept or dismiss.
- **Version check**: a player's Trifold that can't talk to the GM's says which one needs an update.

### Changed

- **Sources** are organised by book: filter, star, delete and share books, and settle duplicate records one at a time.
- A panel that fails to draw shows an error in that panel instead of blanking the window.

## [0.4.6] - 2026-11-21

Table-testing fixes for 0.4.5, HP and conditions between fights, and a new licence: Trifold is now free software under the GNU GPL.

### Added

- **HP and conditions between fights** (ADR 0055): each PC, and each NPC with a stat block, shows its HP and conditions on a second line in the Campaign tab. Press the HP to change it without a fight: **Damage** (temp HP first), **Heal**, **Temp HP** or **Set**; Enter is Damage, Shift+Enter is Heal. A **+** opens the list of conditions. Story NPCs without a stat block show none, and the condition dropdown that sat on every row is gone.
- **Area shapes from a creature** (ADR 0050): start a shape on a token and it comes from that creature. A sphere becomes an **emanation** around the creature's space; a cone, cube or line starts at the edge of its space, facing where you drag. The ruler and fog tools work over tokens too.
- **Open-source libraries** in Settings › About lists the licence of every library Trifold includes, and installs carry the same file in their licenses folder.

### Changed

- **Licence** (ADR 0056): Trifold is now free software under the GNU General Public License, version 3 or later, copyright © 2026 Ian duPont. The installer and Settings › About show the notice and the full text. Versions 0.3.0 to 0.4.5 stay under the MIT License. The name and logo are reserved ([TRADEMARK.md](TRADEMARK.md)), and contributors sign a CLA ([CONTRIBUTING.md](CONTRIBUTING.md)).
- **Settings** (ADR 0054): each section is a card across the page with its icon and title in a header, every setting has one short line on what it does, and the jump links are gone.
- **Edit on an encounter creature** (ADR 0035): a creature you made (homebrew or this campaign's) opens as it is, so Save updates it; a pre-made one opens as a copy named after the creature ("Goblin"), never "Copy of Goblin".

### Fixed

- **A cube's or line's origin dot** sits in the middle of the face it grows from, not on a corner.

## [0.4.5] - 2026-11-21

Scaled creatures and hordes that fight like their CR, an attack button for every SRD creature, updates that take seconds and show their progress, and a reorganised Settings page.

### Added

- **Tune mode in the CR scaler** (ADR 0051): beside **Quick**, **Tune** lets you move hit points, damage, attack count, legendary actions and an area attack one step at a time. The challenge rating shown is what they add up to, and nothing else moves unless you press **Balance**, which brings the CR back to the one you picked.
- **Scaling up adds what big monsters have** (ADR 0051): scaled to CR 11 or higher, a creature gains legendary actions (and, from CR 16, Legendary Resistance) and an area attack, sharing its damage budget rather than adding to it.
- **Swarm bites** (ADR 0052): in a horde, a creature whose attack averages 2 damage or less (a Rat's 1) bites for 1d4 per member, so a horde of rats is a real threat at 20 or more.
- **An Impossible band** on the difficulty bar, from twice the High budget.
- **Text size** in Settings › Appearance zooms the console from Small to Extra large on this computer; the TV is never zoomed.
- **Identify** in Settings › Table display shows each screen's number on it, and screens are named by number (and the monitor's name) instead of an internal id.
- **Recent Libraries** in Settings › Library reopens a Library used before in one click.
- **Open logs folder** and **Copy version info**, for bug reports.

### Changed

- **The CR scaler fights true** (ADR 0051): tested by simulated fights against every SRD monster, scaled creatures now land within one CR step of real monsters three times in four (about half before). Creatures below CR 1 scale from SRD values, flat damage scales, quick scale changes the number of attacks, odd stats move toward typical on big jumps, and legendary actions are dropped below CR 10.
- **Hordes** (ADR 0052, replacing ADR 0047's CR rule):
  - A horde's CR now matches how it fights, up to 50 members, and the encounter budget counts that CR's XP. Ten bandits show CR 3, fifty show CR 11.
  - A horde attacks once for every three members standing, each roll going to the damage queue on its own, so ten or more no longer one-shot a PC.
  - One hit fells at most three members; an area effect such as a Fireball hurts each member caught, which you enter as **Members in the area** when you apply the damage.
  - A horde of CR 3 or stronger creatures warns that it hits very hard.
- **Settings, reorganised** (ADR 0054): one column of sections in the order you reach for them (Table display, Appearance, Backups, Updates, Library, Troubleshooting, About), each setting with a line on what it does, and links at the top to jump between them.

### Fixed

- **Every SRD 2024 creature with an attack has its attack button.** 33 creatures, the Rat, Bat, Cat, Mimic and Bugbear Warrior among them, had none, because their stat blocks leave out "Hit:" or add a note after the bonus. About 260 more now take their damage and damage types from the stat block itself, fixing wrong dice (the Adult Bronze Dragon's lightning, the Baboon's bite) and damage types that resistances need. Imported XML compendiums show **parser updated** in Compendium › Sources, so you can re-read them.
- **Restart now shows the update** (ADR 0053): a small "Updating Trifold" window shows the installer's progress until Trifold opens again, instead of nothing.
- **Updates take seconds, not minutes** (ADR 0053): the game-icons ship as one file instead of 4,176, so Windows has far fewer files to check. An update went from about 8 minutes to about 30 seconds on a test machine.
- **Settings saves finish before Trifold quits**: closing could cut off the save of the window position and leave a `config.json.*.tmp` file behind, and two settings changes at once could lose one of them. Old leftover temp files are removed at startup.

## [0.4.4] - 2026-11-20

The rest of the table-testing list: conditions that last between fights, a measuring tool on phones, and area shapes on the map.

### Added

- **Conditions between fights** (ADR 0049): PCs, NPCs and companions keep their conditions all the time. Players change them from their phones in or out of a fight, and each PC and NPC row in the Campaign tab shows them, with **+ Condition** and a remove button. They go into a fight and come back out like HP, without their durations.
- **Measure on the phone**: the phone's Move tool has **Move | Measure**. In Measure, a drag on the map shows the distance (*3 squares · 15 ft*) on that phone only; the TV and your map never see it.
- **Area shapes** (ADR 0050): **Area shapes** in the map toolbar (`S`) draws a cone, sphere, cube or line at the size you set in feet, from the nearest grid corner, aimed by dragging. The squares at least half inside are shaded. It's only a picture and selects nothing. The TV and phones show it too, under the fog.

### Changed

- **Long rest** also lowers Exhaustion by one level.
- **Companions that stay after a fight** keep their HP from it, as well as their conditions.

### Fixed

- **Two settings changes made at once no longer lose one of them.** This could undo a setting such as the TV's display when the console saved its layout at the same moment.

## [0.4.3] - 2026-11-20

Table-testing feedback: one switch for the TV and phones, phones that show everything the TV does, hordes, and fixes.

**What's different at the table.** **Open TV** is now **Go live** (`Ctrl+Shift+P`), and **Send to TV** is now **Set active scene** (Enter, double-click or ▶ in Scenes still do it). Nothing reaches the TV or the phones until you go live. You can set the opening scene first and go live when everyone is seated. Copies of a creature now roll their own initiative.

### Added

- **Go live** (ADR 0046): one switch for the TV and the phones. When you go live, the TV opens by itself on a second monitor; with only one monitor, no TV window opens and phones still see the table. Choose a display in Settings › Displays to always open the TV there, your own screen included. A monitor plugged in while you are live gets the TV. **End live** closes the TV and the phones wait.
- **Set active scene** and **Clear active scene** replace Send to TV and Take off TV. A scene set before going live is marked **active** and waits; its music starts when it goes on air. The strip says "Not live · Next: …" until you go live.
- **Phones show the TV's overlays**: the scene title, the round and the initiative strip along the top, and the timer and counters in the corner, each while its Overlays switch is on.
- **Hordes** (ADR 0047): **Horde** (the party icon) on an encounter row of two or more compendium creatures makes them one combatant with one token, one turn and their hit points pooled. The row shows the CR their XP adds up to (four CR 1/8 bandits make a CR 1/2 horde); the encounter's difficulty stays the same. The tracker shows how many still stand, and each attack rolls its damage once per member standing, so a hurt horde hits softer.
- **Scene music can be a single track**: Music on go-live lists playlists and tracks, with a **Loop** switch. A playlist starts with its own loop setting, and the scene's switch applies to that scene only.
- **Phones show "Loading map…"** while a new map is on its way, and try again if it fails to load.

### Changed

- **Every creature rolls its own initiative**: copies of a creature no longer share one roll, and the per-group setting is gone. Make them a horde to have them act as one.
- **The CR scaler's CR follows what's ticked** (ADR 0048): every part starts ticked, the extra attack too, and each attack is its own roll carrying its share of the damage. Untick anything and the CR the monster ends at drops to match; the Challenge line says which CR everything ticked would reach.
- **Global search is faster**: about a third quicker per keystroke on large campaigns.

### Fixed

- **Switching a scene's background now reaches phones**; they kept showing the old picture.
- **The Compendium's kind tabs fold into More** in a narrow panel again; inside a campaign they scrolled sideways instead.
- **Phones follow End live at once** instead of waiting for the next change on the table.

## [0.4.2] - 2026-11-19

The final brand, and updates that install themselves on Windows. This is the last version to install by hand: from here, an installed Windows copy with the update check on fetches each new version itself.

### Added

- **Loading splash**: when Trifold takes more than a moment to open, a small window shows the turning mark and what it is doing ("Opening your Library…") until the console is ready. Quick launches never show it.
- **Updates install themselves on Windows** (ADR 0045): with the update check on, the installed Windows build downloads a new version in the background, shows its progress in Settings › Updates, and offers **Restart to update**. Nothing installs until you press **Restart now**, which saves, makes the on-close backup, installs and reopens Trifold. Every update's manifest must carry the project's signature or it is refused. The portable exe and macOS still open the release page.

### Changed

- **Final brand**: a rust hexagon inside a three-part frame replaces the sword mark everywhere: app and installer icons, the DMG background, the top bar, the About card and the README banner. Small Windows icons sit on a dark tile so the mark stays visible on a light taskbar.
- **Softer accent**: the dark theme's bone accent (primary buttons, focus, the current turn) is now a darker version of the logo's cream instead of a yellow sand, so the app and the logo share one warm grey. Amber stays the warning colour.
- **The update check runs at every launch** (and daily while Trifold stays open) instead of at most once a day, and a check that fails while offline is tried again after a few minutes.

### Fixed

- **The update check finds a release published without its tag**: it reads the version from the release title when GitHub reports a placeholder tag, so 0.4.0 no longer said it was up to date when 0.4.1 was out.

## [0.4.1] - 2026-11-15

Fixes and polish from table testing.

### Added

- **Roll a creature's own rolls from its stat block**: the ability table's Mod and Save columns, each skill, initiative and the hit dice are roll buttons, in the compendium and in the tracker (where they go to the fight's log). Shift-click rolls with advantage, Ctrl-click with disadvantage.
- **Numbered creatures everywhere**: creatures of the same name are numbered across an encounter (Goblin 1, Goblin 2), on their tokens and in the tracker, and a second goblin added on the map is Goblin 2. Players see the same number behind a mask (Humanoid 2) on the TV's initiative strip, its tokens and their phones.
- **Break in the tray**: while a break is up, the tray's VTT section says **Break** with its countdown, in red, and **End break** is red.
- **Companion icon**: a figure with a spark marks companions on the compendium page and the phone; the paw now only means adding a creature to the map.

### Changed

- **Companions**: the DM side uses the phone's word. **Campaign › Summons** is now **Campaign › Companions**, with **New companion** and **Available as a companion** on a creature's compendium page. "Summon" stays the word for bringing one into play.
- **The TV's initiative strip stays on one row**: it starts at whoever's turn it is, shrinks its chips a little in a big fight and folds the rest into a **+N** chip. The map's name keeps its own corner beside it.
- The update-check question on the Campaigns page is a gold banner, with its buttons side by side.

### Fixed

- A phone move no longer fails with "The drag ran out" after the phone slept or briefly lost Wi-Fi.
- Phones show the break screen while a map is live.
- The break countdown on phones matches the TV, whatever the phone's clock says.
- A player's move from their phone shows its ruler on the DM's map.
- Dragging a panel divider or the dock's edge counts as a change to a layout, so **Overwrite** saves the new width.
- Bonus actions and reactions in a stat block can be clicked to roll, like actions.

## [0.4.0] - 2026-11-15

Everything since 0.3.0: the player connector, creature art, the rules compendium, fog of war, the movement ruler, the session log and the CR scaler, among others.

### Added

- **Players on their phones** (Beta 14, ADR 0032 and ADR 0043): **Player devices** (the phone icon in the VTT tab's TV tools) → **Let players join** starts a table server on your private network; it is off until you start it and nothing leaves the LAN. Players scan the join code in a browser (no install, no account) and pick a character: every party member by default, and an NPC once you tick **Players can claim this character** (or use the phone button in a selected token's actions). From then on their phone shows:
  - **What the TV shows**: the map with fog (only what is revealed, and only tokens they may see), title cards, images and the break screen.
  - **Their character** (Health, Conditions, Companions and Move tools, laid out for portrait, landscape and tablets): damage, healing, temp HP, max HP and AC; conditions during a fight; a box asking for initiative when the fight waits on them. The fight log names the device.
  - **Move**: any drag opens Move and waits for **Done**; a faded copy marks where the move began and a ruler measures it, on the phone and on the TV. Adjusting a planned move keeps measuring from the start. A drop under fog or off the map is refused, and your own grab always wins.
  - **Summons** from your list in **Campaign › Summons**: add from the compendium, make a new one or customise one. A player picks a summon, it appears next to their token, joins the fight on their side and goes when they dismiss it.
  - **Player devices** in the console: who is connected and as whom, release a claim, how a dropped phone gets back in (PIN or your approval), **Lock movement** for everyone or one device, and **Give to** a player for an NPC. An NPC can be a **Companion of** a PC.

- **Creature art** (ADR 0033): set a creature's art once and it shows on every token of it in every campaign and on its compendium page; PCs and NPCs get a portrait on their card and tokens. **Library › Images** shows what still needs art, with Add from folder matching files by name. Pictures are fitted to 512 px as they come in, so backups stay small.
- **Compendium tabs fold into More** (ADR 0042): the kinds never scroll out of sight; those that do not fit go into a **More** menu, and they are now in table-time order (Monsters, Spells, Conditions, Rules, Items first).
- **Rules in the compendium** (ADR 0041): a **Rules** sub-tab with the SRD rules chapters, one entry per rule with its section and formatted text (tables included): 239 rules from SRD 5.1 (Dash, Cover, Travel Pace, Spellcasting…) and 58 from SRD 5.2.1. The 2024 Rules Glossary is not in the source data yet.
- **Session log** (ADR 0040): **Campaign › Sessions** fills itself with each session's fights (XP and XP per PC), the scenes shown on the TV and the NPCs who died, takes your title and recap, and totals the campaign's XP. A session runs until play stops for six hours.
- **Movement ruler** (Beta 9): **Ruler** in the map toolbar (`R`) measures in squares and feet (5 ft a square, diagonals too), and dragging a token shows how far it has moved. The TV shows the same line and reading, except under fog or for a hidden token.
- **Fog of war** (ADR 0029, phase 1): reveal and hide parts of a map with rectangles (snapped to the grid) and polygons, Reveal all, Hide all and undo. The TV shows the fog opaque and never receives tokens under it; you see it as a light hatched mist that shows on dark and light maps.
- **CR scaler** (ADR 0038): **Scale to another CR**, at the top of the monster editor's Challenge section, moves hit points, armor class, attack bonuses, save DCs, damage, saving throws and skills by how much a typical monster changes between the two CRs, keeping dice sizes; offers an attack more or fewer at big jumps; shows every change before you apply it. The name stays; a **Scaled CR** tag marks it.
- **NPC stat blocks in the NPC form** (ADR 0039): the pencil edits the NPC and its stat block together, CR scaler included; a shared stat block becomes this NPC's own copy in the campaign, and carried HP and encounters follow.
- **Encounter difficulty and quick scale** (ADR 0038 §7): the difficulty band, XP and a budget meter sit in one row at the top of the encounter builder; **Scale** gives each creature a CR picker and the band follows your picks before you apply them.
- **Add PC** and **Add NPC** (ADR 0037): one plus on each tab with the same menu: start blank, import from another campaign, or (NPCs) turn a compendium creature into a named NPC with its own copy of the stat block in this campaign. Each NPC row shows where its stat block lives in a short pill. Deleting an NPC says where it is used, takes it out of those encounters, fights and maps, and deletes a stat block that was only this campaign's.
- **Per-campaign sources** (ADR 0036): an imported file can show in every campaign or only in the ones you tick, from its row in Library › Compendium › Sources. A Game Master campaign file's stat blocks start as that campaign only, and ones imported before this are linked to the campaign that uses them. Copying an NPC from another campaign brings its stat block along when this campaign can't see it.
- **Edit, then choose at Save** (ADR 0035): one **Edit** on every record, on a creature's row in the builder and on a fighter in the tracker, opening the editor right there. Save asks the name, where to keep it (this campaign or your compendium; for your own, update or save as new) and where to use it (just this one, this fight or encounter, the campaign), showing only what applies; Confirm writes it. **Duplicate to homebrew**, the book icon and the choice above the editor are gone.
- **Campaign creatures**: a campaign keeps its own creatures, shown in the compendium only while it is open; **Use in all campaigns** copies one into your homebrew. They travel with campaign export.
- **Replace references**: a homebrew copy's page offers **Replace <original> in this campaign…**, which shows what will change and then switches every encounter row, fight and map token that uses the original (labels and HP overrides stay), and **Put <original> back…** to undo it. Save to compendium can also use the copy everywhere in the campaign (DESIGN.md §6.2).
- **Save to compendium** on a creature row in the encounter builder and on a creature in the tracker: opens the homebrew monster editor on an unsaved copy named after the row's label and with its HP override; Save keeps it in homebrew and, with **Use it in …** ticked, puts it in that encounter's row, fight and tokens in place of the original (DESIGN.md §6.2).
- An opt-in update check (ADR 0034): the Campaigns page asks once, Settings › Updates has the switch and Check now, and with it on Trifold reads the project's public releases list at most once a day and shows an **Update available** button in the top bar. Download opens the release page; nothing is installed for you.
- Global search in the middle of the top bar (`Ctrl+F`): notes, folders, NPCs, party, encounters and their members, scenes, compendium records and web tabs by name, grouped and ranked, with keyboard navigation (ADR 0017).
- One deep-link contract, `navigate({ type, id, anchor? })`, that opens an item in its tab or tool, selects it and flashes it; a closed tab lands away from the VTT and a running fight. Documented in `docs/DEEP-LINKS.md` for note links and other features to reuse.
- Global search finds text too: a Mentioned in group lists notes, encounter DM notes and NPC, PC and scene notes that contain the phrase, with a snippet, and opens a note at that occurrence.
- Global search also searches compendium text (a Compendium text group with snippets, from the index), and any group can Show all to list only that type in full.
- `compendium.suggest`: a name-only lookup across every kind on the index, for search.
- Quick notes (ADR 0018): a dock tool and `Ctrl+N` to write a titled note mid-session without leaving the current tab; notes go into a Quick Notes folder that is made when missing, and the tool lists and edits every note in it.
- Conditions in the compendium: the SRD 5.1 and 5.2.1 condition texts are fetched at build time with the rest of the snapshot, listed under a Conditions tab, found by search, and opened from the combat tracker's condition lane.
- A sample campaign, *The Lantern at Greyford*: every Library gets it once, and Settings › Sample campaign adds it back or resets it (ADR 0016). Maps by 2-Minute Tabletop (CC BY-NC 4.0, for pre-1.0 testing), with night/day and flood variants; our own adventure text and SRD creatures.

### Changed

- Where something lives is now *This campaign* or *All campaigns* everywhere: the Save step, **Use in all campaigns** (was Add to my compendium), and campaign creatures' source pill.

### Fixed

- **The fight is whoever is here** (ADR 0044): starting a fight from a map brings in the PCs with a token on that map, linked encounter or not; from the Encounters tab, the PCs the encounter names; and the whole party when either would leave nobody. Before, a party standing on the map was left out of its linked encounter, and an unlinked map pulled in PCs from elsewhere.
- NPCs can be added and edited on the NPCs tab (**New NPC**, and Edit on every row); before, an NPC came only from an import or Track as NPC and could not be changed afterwards.
- The PC card form is in titled sections: Name, Max HP and AC are required and start empty (they used to default to 10 without saying so); Basics, Senses, Combat and Notes are optional and folded on a new card. **Save and add another** replaces the one-line Quick add box, which is removed.
- **From another campaign…** on the Party and NPCs tabs copies a PC or NPC from any other campaign in the Library, at full HP, independent of the original.
- A campaign NPC can be placed on a map directly: the map's Add creature or marker pop-up lists the campaign's NPCs, each sized and masked from its stat block, starting neutral, one token per map. Before, an NPC reached a map only inside a placed encounter.
- A monster's stat block ends with **Used by**: the campaign NPCs, in any campaign, that use it as their stat block, each a link to the NPC.
- The compendium's NPC badge and filter are now **Named** and **Named characters only**, so "NPC" means only a character in a campaign.
- A save made while a backup was running (the daily one at start, or the one at close) could stop the app with a "JavaScript error occurred in the main process" box. A file that changes during a backup is now read as it is when its turn comes, and a backup that hits a missing file tries again instead. Campaign export reads its media the same way.

## [0.3.0] - 2026-11-07

Everything since the 0.2.0 install pass; the first release built by the release workflow.

### Added

- MIT licence for the code (`LICENSE`, shown by the installer).

- Shell: Library space plus a per-campaign console with a tabbed stage, dock, live strip and saved layouts (ADR 0004); pop-up Dice, Hotkeys and Layouts (ADR 0009); one control scale and UI guidelines (ADR 0013); panel floors and folding (ADR 0014); layouts decide which tabs are open, with new starters.
- TV tab that shows the selected scene and holds every screen control (ADR 0008).
- Campaign notes as a tree of folders with autosave, templates and phrase search (ADR 0010).
- Web tabs hosted in a sandboxed webview (ADR 0011).
- Phone audio: Windows as Bluetooth receiver, macOS AirPlay guide, Audio source toggle (ADR 0007).
- macOS build and CI on both platforms (ADR 0006).
- Fights carry over: PC and named-NPC HP persist, the tracker drives the map, add to a running fight, token links by identity (ADR 0012); one add panel, encounter notes in the fight, heal and temp HP.
- Backups: second backup location, restore from any zip, on-close backup; campaign export and import as `.trifold-campaign` (ADR 0015).
- Smoke test coverage for all of the above on narrow CI runners.
- Release readiness: build guard (`pnpm check:content`) that refuses to package without the fetched SRD snapshot and icon set; app icon rendered from the logo (`pnpm make:icon`); release workflow that builds the Windows installer and portable exe and the macOS dmg and zip for Apple Silicon and Intel from a `v*` tag and drafts a GitHub release; font licences shipped beside the app's resources.
- Logs go to the app's `userData/logs/` until a Library is open, so a failure to open one still leaves a trace.
- User guide, releasing guide, docs index and this changelog.
- Tests for the audio engine's fades, the player-window scene derivation and the close-campaign flow.

### Changed

- Packaged Windows builds no longer carry Electron's stock menu (Alt no longer reveals it); packaged macOS builds drop the Reload and Developer Tools menu items.
- macOS builds are ad-hoc signed so a downloaded build shows Gatekeeper's ordinary prompt instead of "damaged".
- Artifact names no longer contain spaces: `Trifold-Setup-<version>-win-x64.exe`, `Trifold-Portable-<version>-win-x64.exe`, `Trifold-<version>-mac-<arch>.dmg`.
- The portable exe unpacks once into `%TEMP%\Trifold` and reuses it.
- Player-window colours are tokens in `global.css` (`--tv-*`, `--token-*`) instead of literals.
- `DESIGN.md` describes the app as built and marks what is still planned; `DATA-FORMATS.md`, `CLAUDE.md`, the README and ADR 0006 brought up to date.

### Removed

- Dead code left from earlier shapes: the hold toggle (ADR 0012), the adventures IPC namespace, unread shell state and unused exports, dead CSS selectors. A saved fight that still carries `held` has it cleared on resume.

## [0.2.0] - 2026-10-01

First clean-machine install pass: the session-ready cut (`DESIGN.md` §10 M1).

### Added

- Compendium: bundled SRD 2024 and 2014 from an Open5e snapshot, lenient Lion's Den XML import with every convention in `DATA-FORMATS.md` §2, search index with filters, 2024-layout stat block with edition switch, homebrew duplicate and edit for monsters.
- Campaign: campaigns with PC cards and quick add, campaign XML import with notes and NPCs, Fight Club GM export import, ordered notes.
- Encounters and combat: builder with the 2024 budget, initiative, turn loop with recharge and legendary pools, conditions, damage math with temp HP and concentration, death saves, attack, multiattack and save calls from stat blocks, spell slot tracker, roll log export.
- Presenter: player window on a chosen display, scene tree, title, image, map and blank-grid scenes, grid alignment, tokens with game-icons art, party placement, player camera, overlays, blackout, break screen.
- Music: local-file player with crossfades, playlists, loudness normalisation, output device selection, scene linking, tag editing, relinking rescans and loop modes.
- Dice roller with a shared pool and log.
- Daily rolling Library backups with restore.
- The stage, dock and live strip console shell.

## [0.1.0] - 2026-09-27

M0 scaffold: two windows, typed IPC, Library folder with atomic writes, CI.
