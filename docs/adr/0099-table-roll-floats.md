# ADR 0099 · Table rolls float from the Dice button

**Status:** accepted, 2026-12-12 (Ian, DESIGN §10 item 7). In force. Amended 2026-12-16: floats keyed by the roller's id.

- **Amends:** ADR 0059 (table rolls gain a tab and floats in both consoles, and a GM setting that can keep each player's rolls to them), and `DESIGN.md` §9's "no toasts" for this one case (§6.7 now names the floats).

## Context

ADR 0059 made table rolls: a player's Table roll is made on the GM's machine and lands in every roll log at the table. That is the only place a roll shows. The roll log lives in the Dice pop-up, which is shut most of the time, so a GM learns that a player rolled only by opening Dice and finding the roll among their own. A player does not see the others' rolls unless they look either. DESIGN §10 item 7 asked for a place of their own in both consoles and a GM-only setting.

Ian looked at mock-ups of four places: a dock tool, a strip readout, a tab in the Dice pop-up, and rolls rising from the Dice button. He chose the last two together (2026-12-12). The tab is where rolls are kept. The floats are how a roll is noticed as it happens, in the space that usually sits empty above the Dice button at the strip's right end.

Floats break the rule that Trifold has no toasts. The rule is there so that a failure is never shown and then lost: failures show as banners in the panel that asked. A table roll is not a failure, and nothing is lost when its float fades, because the Table tab keeps it. Floats are not modal and never take the focus, so they meet "no modal dialogs during combat" too.

## Decision

- **A Table tab in the roll log.** The Dice pop-up's roll log has two tabs. **Mine** holds the rolls made on this computer. **Table** holds the rolls made at the table that this console hears. A player's own table rolls are in both. Each tab is cleared separately. The tab lasts the session. A roll made from the pop-up while Table shows switches it to Mine, so the roll's reveal is seen. Table rolls that arrive while the pop-up shows Mine are counted on the Table tab.
- **Floats.** A table roll also rises from the strip's Dice button as a float: the total, the character's name and what the roll was. It stays 8 seconds, then fades. A device may roll at the table 10 times in any 5 seconds; more is refused, so floats cannot cover the GM's screen (amended 2026-12-14). The time is the same on both consoles, and Ian may change it after play.
  - **One float per roller,** keyed by who the table says rolled (`TableRoll.byId`, `pc:<id>` or `npc:<id>`), so two characters of one name get a float each and a rename mid-session keeps its float (amended 2026-12-16, message audit). From an older table, which sends no `byId`, by the character's name. A new roll from the same character replaces its float where it stands, restarts its time, and shows **+1** (or +2, and so on) for the rolls it covered. Floats keep their places. A new roller's float joins at the bottom, next to the button. At most six show; past that, the one closest to going goes without a fade.
  - **Holding a float.** The pointer on a float holds it. On the GM's console the time runs only while Trifold is the window in front, since a GM may be reading something else. A player's floats always run.
  - **Opening the rolls.** A click on a float opens the Dice pop-up on the Table tab with that roll picked out. Opening the pop-up any way clears the floats, because its Table tab has them all. While the pop-up is open, nothing floats.
  - **Which rolls float.** On the GM's console, every player's table roll; the GM's own rolls never go through the table. On a player's console, the other players' rolls, and the player's own rolls made somewhere other than an open Dice pop-up (from the sheet, say, or the strip's pool).
  - **Access.** Floats take no focus. Each roll is announced once through a polite live region ("Wren Ashby rolled 17: Stealth check: 1d20+7"). `Ctrl+D` opens the same rolls from the keyboard. With reduced motion, floats appear and go without rising or fading.
- **Players see each other's rolls.** A setting in the VTT tab's Player devices pop-up, on by default, saved as `rollsShared` in the campaign's `players.json` beside movement locks and summoning. Off, the table server sends `rolled` only to the device that made the roll. The server enforces it, so a player's Trifold cannot ask for the other rolls. The GM sees every roll either way. A device's view carries `rollsPrivate` while the setting is off, so a player's empty Table tab can say why.
- **`rolled` says whose it is.** The table marks `rolled` with `mine` for the device that made the roll, so a player's Trifold knows which rolls are its own. A table older than this leaves it out. A player's Trifold then treats every roll as someone else's: its own rolls float even from the open pop-up, and its Mine tab shows only rolls made on that computer.
- **No schema version bump.** `rollsShared` is added to `players.json` at its current version (2). An older Trifold that saves the file drops the field, which brings back the default, on. That older Trifold has no setting and sends every roll to everyone anyway. The next bump of the campaign files' version covers this field too.

## Consequences

- The GM notices players' rolls without opening Dice, and players notice each other's, in a place that is free on every layout. The roll log stays the record.
- A one-shot that wants hidden rolls (a traitor in the party, a secret check) can keep each player's rolls between that player and the GM.
- "No toasts" now has one exception, and this ADR is it. Anything else that wants to float needs its own decision.
- Messages (DESIGN §10 item 8) can show a table roll as a card built from the same pieces.
