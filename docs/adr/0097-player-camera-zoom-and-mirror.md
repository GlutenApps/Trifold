# ADR 0097 · The player camera's zoom, and Mirror my view

**Status:** accepted, 2026-12-12 (Ian, DESIGN §10 item 66). In force.

- **Amends:** `DESIGN.md` §6 ("Cameras": manual pan and zoom becomes Mirror my view) and the scene's `playerCamera` (§5).

## Context

Testers asked for a way to bring the TV closer or further on Fit tokens and Follow active, which used a fixed framing: two cells of margin and at least 8 cells wide for Fit tokens, 16 cells wide for Follow active. Use my view copied the GM's view once, when pressed. A GM who had not panned or zoomed yet saw no change from Fit map, and the button did not say that the TV would then stay put.

## Decision

- **A zoom for Fit tokens and Follow active.** The Player camera pop-up shows **Zoom − 100% +** while either mode is on, in steps from 50% to 300%; the percent resets it to 100%. One zoom per scene serves both modes (`playerCamera.fitZoom`, optional; none frames as before). It scales the mode's framing about its centre: 200% shows half as wide, 50% twice as wide. A zoom out never makes the TV wider than the whole map, unless the tokens already were. A zoom in may leave tokens at the edge off the TV; the dashed box on the GM's map shows what the TV frames.
- **Mirror my view replaces Use my view** (Ian chose a live mirror over a clearer one-time copy). While it is on, the TV follows the GM's view of the map as they pan and zoom. The view is written to the scene's `playerCamera` (mode `manual`, centre and zoom) at most every 120 ms while it moves, so the TV glides after it and keeps the last view when the map is closed. The stored view is as wide as the GM's, or wider when the GM's map is taller than the TV's shape, so the TV shows everything the GM sees. Opening a mirrored scene places the GM's map on the view the TV shows, so it does not move the TV.
- **The trade:** with the mirror on, the players see wherever the GM looks on that map. A GM who wants to look around without the TV moving picks another mode first.
- **No schema bump.** `fitZoom` is optional; an older build that drops it frames as before. A scene stored with a Use my view copy reads as mirrored, from the view it held.

## Consequences

- The camera has no hotkeys, as before: it is set up from the pop-up, not during a turn.
- `mirrorView.ts` holds the conversion between the GM's camera and the stored view, both ways, and `stepCameraZoom` in `packages/rules` the zoom steps.
