# ADR 0100 · A campaign's unused pictures are removed when it opens

**Status:** accepted, 2026-12-12 (Ian). In force.

- **Amends:** `DATA-FORMATS.md` §5.4 (what `images/` and `tokens/` hold, and when a file there goes).

## Context

Every picture a campaign shows is copied into its folder, so the campaign stays portable: scene art and its TV copy in `images/`, pictures in notes in `images/`, token art and PC and NPC portraits in `tokens/`, the card picture as `tokens/cover-<id>.png`. A few actions remove the file they replace (the card picture), but most leave it behind. Deleting a scene or replacing its art, removing a picture from a note, changing token art or a portrait all leave the old file in the folder. A long campaign grows by every map it ever used, and the files go into every backup and campaign export. The GM has no way to see why.

Removing the file at the moment it stops being used does not work. Duplicating a scene or a note shares its files (Import as a copy of a campaign writes its own), so one scene or note cannot tell whether another still needs a file. Ian asked what fixing this would take and chose an automatic sweep when a campaign opens (2026-12-12).

## Decision

- **When a campaign opens,** once per run of the app, Trifold removes the files in its `images/` and `tokens/`, and in `messages/pictures/` (ADR 0103: a picture added to a message and never sent), that nothing in the campaign names. It runs in the background, so opening never waits for it. What it removed, and any failure, goes to the log only.
- **What counts as named:** every other file in the campaign folder is read as text, and any mention of the file's path counts as a use. That covers every field that holds a path (scene art and its TV copy, art variants, token art, portraits, the card picture) and the pictures in a note's markdown, and any field added later. A file that cannot be read stops the sweep before anything is removed. Pictures and sounds outside the media folders are skipped, as they hold no text, and a file written while the walk ran is read again at its end, so a mention moved from one note to another meanwhile is still seen (2026-12-14, audit main-data#8).
- **What is never removed:**
  - A file written in the last day, so a picture just made is never caught before the scene, card or note that uses it is saved.
  - A file whose name Trifold did not give it. Trifold's names are a ULID, with `.display` for a scene's TV copy or `cover-` for the card picture. A file the GM put in the folder by hand stays.
  - Anything outside those three folders, and anything in another campaign or the Library's own folders. Library characters' portraits and creature art clean up after themselves already.
- **Recovery:** a removed file is in the backups taken before the sweep.

## Consequences

- A campaign's folder, its backups and its exports hold only the pictures it uses, plus whatever changed in the last day.
- Actions that leave a file behind need no cleanup of their own, and a new picture field needs nothing from the sweep.
- A file the GM wants to keep in the folder must not have a Trifold-style name. Nothing in the app makes one.
