# ADR 0095 · The list before the beta, and store releases

**Status:** accepted, 2026-12-09 (Ian). In force.

- **Amends:** ADR 0087 and ADR 0088 (the groups of `DESIGN.md` §10 "What comes next" and their order), ADR 0029 (the release phases), `DESIGN.md` §10 "Releases".
- **Prompted by:** a check of the list against `main` after v0.5.0. Two items were done (the first code audit and a beta release with the Library UI pass), three were half built (archiving was built for characters but not campaigns; concentration and death saves work in Library play but not at a table), multiclassing had gaps the list did not name, and SignPath turned down the project's code-signing request.

## Context

ADR 0087 ordered the list in seven groups and made "before the public beta" mostly decisions: code signing, a legal review and the CLA bot. The beta itself was to be Windows-only on an indie games store, once the build was signed through SignPath (ADR 0029). SignPath declined in 2026-12 until the project is older and has more users. That leaves the beta waiting on something no code change can bring closer.

## Decision

- **The beta is called when the app is ready, not when it is signed.** It ships as the alpha does, on GitHub Releases for Windows and macOS, unsigned, to a wider group of testers.
- **The list has two parts.** **Before the beta** is built in this order:
  1. bugs, which testers' reports join;
  2. an ADR audit;
  3. features left incomplete;
  4. a short list of new features;
  5. a code audit of what changed.
  
  **After the beta** holds releases and legal, the character sheet, the console's smaller ideas, what waits on outside input, and the large items. Testers' feedback orders it.
- **Items keep their numbers when they move.** New items take the next free number (58 on), so every reference to an item number in the docs stays good. Items 5 and 57 are done and leave the list.
- **Store releases replace that store beta and Mac notarization at 1.0.** The Microsoft Store is the main Windows route (it signs and updates the package), and the Mac App Store is the macOS route. Both come after the beta, under item 1, with their own ADR before work starts. A notarized Mac build outside the store stays as a fallback (item 45).
- **New requests from testers:** pictures in notes (item 65) and the player camera's zoom (item 66) go before the beta, and importing a book from its PDF (item 67) goes to the large items.
- **Messages replace private handouts** (item 8, 2026-12-10): conversations that always include the GM, with one player or a group, saved in the campaign, carrying text, pictures, compendium references, notes, items to add to an inventory and shared rolls. Rolls stay their own tool and share their card with item 7. Compendium records follow what the campaign shares: the GM is offered to share a book or a homebrew record in place before sending, and a creature goes with its full stat block inside that message only. It stays before the beta, now sized L.

## Consequences

- What blocks the beta is work on the app, in one order, with bugs first.
- A store build and the GitHub build will differ in how they update. The Store updates its own package, so `electron-updater` (ADR 0045) stays in the GitHub Windows build only. The Mac App Store's sandbox will need a look at the Library folder, music folders and the table server before item 1 starts.
- `DESIGN.md` §10 says all of this. ADR 0087's groups and ADR 0029's release phases are history.
