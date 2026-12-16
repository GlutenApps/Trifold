# ADR 0102 · A character's name and picture from the phone page

**Status:** accepted, 2026-12-13 (Ian, DESIGN §10 item 26). In force. Amended 2026-12-16: a Save is named, and only its own refusal counts.

- **Amends:** ADR 0101 (the phone page sends pictures too); `PLAYER-CONNECTOR.md` (the `rename` intent, and the phone page's Health tool).

## Context

A player with their own Trifold changes their character's name on their sheet (ADR 0093), and since ADR 0101 its picture goes to the table as the PC card's portrait. A player at the table on a phone has no sheet and no Library. Their character's name and picture were whatever the GM gave the card. DESIGN §10 item 26 asked for both from the phone page. ADR 0101 built the picture's path to the GM's Trifold, so this needed only the phone's controls and a way for a name to travel.

## Decision

- **Where.** The Health tool, for the PC the phone holds, starts with a row showing the character's picture, its name and **Edit**. Edit opens a small form: **Name**, the picture with **Add a picture** or **Change picture**, then **Cancel** and **Save**. Nothing changes until Save, so a stray tap in play does no harm. Companions have no Edit, because their names and pictures are the GM's.
- **The picture.** A picture the player chooses (on a phone, from the camera or the photo library) is fitted on the phone by `fitTablePicture`. It is shown in the form before it goes, and is sent with Save as the `picture` message. The GM's table checks it, keeps it and tells the GM exactly as ADR 0101 says. A picture the phone cannot read is refused in the form ("That picture can't be used. Try another.").
- **Saving shows.** A message sent while the link is down is lost, so **Save** waits for a live link ("Not connected to your GM's table. Save when it's back."). After Save, the row shows the new name and picture as saving, the name in italics with "Saving… your GM's table shows it in a moment.", until the table's view shows them back. Then it says "Saved." for a few seconds. If the table refuses the change, or nothing comes back within 15 seconds, the row shows the old name and picture again and says "Not saved", with the table's reason or "your GM's table didn't take it. Try again." Edit waits while a change is saving. The Save's rename and picture carry a `clientId`, which a table that says `confirmsEdits` names in its refusal, so a refusal of something else in those 15 seconds (a roll tapped meanwhile) is not taken for the Save's; a picture the table could not write is refused too, rather than left to time out (amended 2026-12-16, audit player-ui-web#8).
- **The name** goes as a new intent, `rename {name}`, checked like the others. It is only for a PC the device holds, and the name is trimmed and 1 to 80 letters, as a sheet's name may be. The GM's settings for what players may change (HP, max HP, AC, conditions) do not cover it: a character's name is the player's, as ADR 0093 holds. The same name again changes nothing. A device may rename 3 times in any 10 seconds; more is refused (amended 2026-12-14).
- **What the GM's Trifold does.** The console writes the new name on the PC card. A combatant in the loaded fight keeps the name it came in with, as after a sheet's new name (ADR 0093); the next fight uses the card's. The GM is told in Player devices with the same line a sheet's new name gives ("Name Brannoc Hale → Brannoc the Bold"), read with Got it. A picture and a name saved together land in one notice.
- **No version flag.** Every phone page is served by the GM's own Trifold, so the page and the table are always the same version. A player's Trifold never sends `rename`: it renames from the sheet.

## Consequences

- A phone player's character can carry the name and look they chose, without the GM typing or copying anything.
- The GM still has the last word on the card. They can rename it or change its portrait at any time, and a phone's later Save replaces only what that Save changed.
