# ADR 0105 · Message attachments kept apart from their conversation

**Status:** accepted, 2026-12-16 (Ian approved the message storage work on 2026-12-16, in the order the message audit proposed). In force. Built: DESIGN §10 item 79.

- **Amends:** ADR 0103 (where a conversation's record, handout text and item record copy are kept); `DATA-FORMATS.md` (conversation files at version 6, `messages/attachments/`).

## Context

ADR 0103 keeps each conversation in one file, `messages/<id>.json`, with every message's attachment inside it. A record (up to 256 KB from the GM) and a handout (up to 60,000 characters) make that file large, and it is rewritten whole, atomically, for every new message, read mark and item taken. In a long campaign the GM's conversation with one player reaches several megabytes. Each change then rewrites all of it, and a synced Library folder uploads all of it again. One attachment that stops reading (a record under a schema that has moved) also took the whole file with it until #411 (audit msg-gm#1, msg-gm#12).

## Decision

- **Apart.** A record, a handout's text and an item's record copy are written once, when their message is, to `messages/attachments/<conversation id>/<message id>.json` (`MessageAttachmentFile`: `{ schemaVersion: 1, record? | body? }`). They never change after that, so later writes of the conversation leave them alone.
- **Inline stays what changes or is shown closed.** A record's message keeps `{ kind: 'record', apart: true, name, recordKind, key }`; a handout keeps its title and pictures (their paths stay where the unused-media sweep reads them); an item keeps everything but its record copy. Pictures, rolls and text are as before.
- **Order.** The attachment file is written before the conversation that names it. A crash in between leaves a file nothing names, never a message naming a file that is not there.
- **Version.** Conversation files go to version 6. The move needs the file system, so the schema migration is an identity step and `ConversationStore.open` makes the move: a version 5 file is read with its attachments inline and written back apart, files first. An older Trifold refuses a version 6 file rather than misread its stubs.
- **Reading.** `ConversationStore` puts each message back together as it opens, so the rest of the app, the table and every page see whole messages exactly as before. Nothing on the wire changes, and no device needs a newer version. An attachment file that cannot be read makes its message one that does not read: kept aside and shown as such (audit msg-gm#1), with an item keeping everything but its record copy.
- **Kept to a size.** A campaign's message attachment files and pictures are kept within 256 MB. When its conversations are first opened, and after each message that carries something, `ConversationStore.trim` adds up their files (each once, though two messages show it). Over the budget, it removes the oldest until they come to 80% of it, so it does not run again with every message. Never removed: anything under 30 days old, a conversation's latest 200 messages (what a page is first sent), or an item still offered. A taken or returned item loses only its record copy. Any other message loses its attachment, and its text says so: "A picture is no longer kept: removed on 2027-01-20 to save space." (or "Handout “Letter”…", "“Alert”…"), after what it said, within its 2,000 characters. Every version of Trifold reads that, so no version check is needed. Messages that show the same picture go together or not at all. The conversation is written first, then the files go: a crash in between leaves files nothing names, never a message naming a file that is gone. What is removed is not sent to pages: only messages older than what a page is first sent change, and a lone older message sent now would leave a gap in what the page asks for before it. A page sees them as they are when it next asks. The log notes each trim.
- **Not yet.** Pages still get attachments inline; sending stubs for pages to fetch on open waits for devices to say what they understand (audit msg-gm#2).

## Consequences

- A conversation file stays small: a new message, read mark or item taken rewrites a few kilobytes, however many records and handouts the conversation holds.
- A campaign's `messages/` folder gains `attachments/`, one folder per conversation. It is left out of a campaign export and kept on Replace, as the rest of `messages/` is.
- A Library backup carries the attachment files as it carries everything under `campaigns/`.
- A long campaign loses its oldest pictures, records and handouts, and the GM cannot keep them by choice. A picture or handout worth keeping belongs in the campaign's notes, where it came from.
