# ADR 0101 · A player's own token art, from their character's picture

**Status:** accepted, 2026-12-12 (Ian, DESIGN §10 item 9). In force, amended by:

- **ADR 0102:** the phone page sends pictures too, chosen under Edit in its Health tool, and a new name as the `rename` intent.
- **ADR 0103:** a player's picture can also go in a message, fitted to 1024 px and at most 180 KiB.

- **Amends:** ADR 0093 (the card also takes the character's picture, one way: player to GM), ADR 0078 (the picture `PlayerSheet` leaves out travels on its own); `PLAYER-CONNECTOR.md` (the `picture` message and `takesPictures`); `DATA-FORMATS.md` (`joined.json`'s `pictureSent`, and what `tokens/` holds).

## Context

A character in a player's Library has a picture (`portrait`, ADR 0068). A PC card on the GM's side has one too, and it is the PC's token art unless a token has art of its own (`resolveTokenArt`). The two never met. The shared sheet leaves the picture out (ADR 0078), because it is a file in the player's Library, so a player who gave their character a picture still saw the GM's choice, or a glyph, on the map. PLAYER-MODE schedule item 15 and DESIGN §10 item 9 asked for the player's own token art.

Nothing could carry a picture from a player to the GM. Every message was JSON under 16 KiB but for a shared sheet and a homebrew record. Items 26 (a picture from the phone page) and 8 (pictures in messages) need the same path. So this ADR builds it.

## Decision

- **What goes.** The picture of each character paired with a PC that the player's Trifold holds (ADR 0091). It is sent once for each new picture: at the next connection after the picture changed, or at once while connected. Changing the picture on the character card in the player's Library is all a player does. There is no button.
- **How it travels.** A new client message, `picture {creatureId, picture: {type, data}}`, with the bytes in base64. The player's Trifold fits the picture first (`fitTablePicture` in `apps/desktop/src/playerUi/picture.ts`, which the phone page can share): a PNG at most 512 px on its long edge if that is small enough, otherwise WebP, or JPEG where the browser cannot write WebP (Safari on iPhone and iPad; added 2026-12-15), at most 180 KiB. Like a shared sheet, the message may pass the 16 KiB cap, up to the socket's 256 KiB.
- **What the GM's table checks.** Only the device holding the PC may send its picture. The bytes must be at most 180 KiB, and their first bytes must say they are the PNG, JPEG or WebP the message claims. Main never decodes them; the console draws them as it draws every picture. A PC takes one picture every 5 seconds at most. A newer one sent sooner waits for its turn and replaces any other still waiting, so the last picture always lands. A waiting picture is dropped if its PC is released first; it is kept if the device's page reconnects meanwhile.
- **What the GM's Trifold does with it.** It writes the picture to the campaign's `tokens/` with a new name and makes it the PC card's portrait. The GM is told with a notice in Player devices, "New picture", read with Got it as other changes are (ADR 0093). The old file stays until the campaign's unused pictures are removed (ADR 0100).
- **One way only.** The GM can still change the card's portrait. Theirs stays until the player picks a new picture. Taking the picture off the character leaves the card's portrait as it is. A picture the GM sets on a token, or for every creature of its kind, still wins over the portrait on the map, as it always has.
- **What the player's Trifold remembers.** Each pairing in `joined.json` keeps the path of the picture last sent (`pictureSent`). The note is kept while the same character stays with the same PC and dropped when it moves, so a new card gets the picture. A character set waiting again with its note (Switch character, then brought back) also keeps the PC the picture went to (`pictureFor`). If the table gives back that same card, the note stays and the picture is not sent twice. There is no schema bump. An older build that drops the note sends the picture once more, and the GM's Trifold, seeing the same file again, writes a second copy that the sweep later removes. A picture that cannot be fitted is not tried again until the picture changes or the joined campaign is opened again.
- **Older Trifolds.** The table says it takes pictures in its `campaign` greeting (`takesPictures: true`). A player's Trifold at an older table sends nothing, because the older table would answer "bad message". An older player's Trifold never sends one. The phone page does not send pictures yet (item 26).

## Consequences

- A player's token looks the way they chose, without the GM copying files.
- Items 26 and 8 reuse the message, `fitTablePicture` and the table's checks. Item 26 needs only the phone page's own picker.
- A campaign's `tokens/` can now hold WebP and JPEG files beside its PNGs.
