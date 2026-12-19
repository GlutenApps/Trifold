# ADR 0103 · Messages between the GM and the players

**Status:** accepted, 2026-12-13 (Ian; his decisions of 2026-12-10 and 2026-12-13). In force. Built: DESIGN §10 item 8, in the five PRs below. Amended by ADR 0105 (attachments kept apart from their conversation file). Amended by ADR 0106 (its hotkey dropped; the button stays).

- **Amends:** DESIGN §10 item 8 (built from here), §4.2 (a new campaign folder, `messages/`), ADR 0060 (a shared record can travel in a message), ADR 0059 (a roll can be made into a conversation), ADR 0101 (a player's picture can go in a message as well as to the card); `PLAYER-CONNECTOR.md` (new messages), `DATA-FORMATS.md` (conversation files, `joined/<id>/messages.json`), and the layouts' dock tools (`MinorKind`, `PlayerMinorKind`).

## Context

A GM hands one player something private today by saying it, passing a note, or showing it on the TV to everyone. ADR 0008 lets the player window show a handout, but only to the whole table. PLAYER-MODE schedule item 15 asked for private handouts or messages, and Ian chose messages in place of handouts (2026-12-10). His decisions were:

- Every conversation includes the GM, with one player or a group (a split party).
- Messages live in the side panel of both consoles and behind their own button on the phone page. They are never on the TV, and there are no pop-ups during combat: an unread badge instead.
- A message can carry text; a picture from anyone, shrunk on upload; a compendium record; a campaign note as a read-only handout; an item the receiver can add to their character's inventory; and a roll.
- Rolls stay their own tool: a roll is shared into a conversation from the roll log, and a dice button in a conversation rolls into it, privately when the GM is its only other member. The roll card is built from the table roll's float (ADR 0099).
- Conversations are kept in the campaign, and a player gets what they missed when they connect.
- Compendium records follow what the campaign shares (ADR 0060), with inline confirms to share a book or a record, and a creature sent with its full stat block inside that message only.

This ADR settles how that is built: who a conversation belongs to, where it is kept, how it travels, and what each attachment does.

## Decision

### Conversations belong to characters

- **Members are PCs, not devices.** A conversation is the GM and one or more PC cards. The device holding a PC (a phone or a player's Trifold) reads and writes that PC's conversations, as that PC. A player holding two PCs picks which one a message is from. A device that lets a PC go loses its conversations with it, and the next device to hold it gets them, the history included. A companion has no conversations.
- **Each PC has one conversation with the GM**, made the first time either side writes. It is called by the PC's name on the GM's side and "Your GM" on the player's.
- **Groups.** The GM or a player starts one from **New conversation**, choosing PCs and optionally naming it ("The rooftop"). The GM is always in it, and sees it even when a player started it (Ian, 2026-12-13). Without a name it is called by its members' names.
  - A player can choose any PC on the campaign's party list. Their own PC is always a member.
  - The GM can add and remove members later; the player who started it can add members while they are still in it.
  - A member who is removed keeps nothing on their device and gets nothing new.
- **A PC that leaves the campaign** (ADR 0093) keeps its place in the conversation's history. Its conversations stay readable to the GM, and come back with the card.

### Where they are kept

- **The GM's campaign holds them**, one file per conversation: `campaigns/<slug>/messages/<id>.json`, schema `Conversation`, through `LibraryStore` like every campaign file. It holds `id`, `title?`, `members` (PC ids), `messages` and `read`. Each message holds:
  - `id`, a ULID, so messages sort by time;
  - `at`;
  - `from`, either `gm` or a PC id, with the `deviceLabel` that sent it;
  - `text?` and one `attachment?`.

  `read` keeps the last message each side has read: the GM's, and each member PC's. A phone keeps nothing, so its unread count comes from here. Backups carry these files like the rest of the campaign.
- **Pictures in messages** are files in the campaign's `messages/pictures/` with Trifold's names, which the message's `attachment` names. Built in PR 2 there rather than in `images/` as first planned: campaign export copies all of `images/`, and export leaves conversations out, so a picture sent privately would otherwise leave in an exported campaign. The unused-picture sweep (ADR 0100) looks here too: a picture is copied in as it is added to the composer, so one never sent is named by no conversation and goes once it is a day old. One a conversation names stays with it.
- **A player's Trifold keeps a copy** of the conversations it was sent, in `joined/<campaignId>/messages.json`, so they can be read with the table down, as the map can (ADR 0058). The GM's copy is the record. The player's copy is replaced from it at each connection.
- **Campaign export leaves them out** (Ian, 2026-12-13), as it leaves out `players.json`. They are between the people at one table, and an exported campaign usually goes to another GM. Backups keep them, and so does importing a campaign over itself with Replace (or putting the sample back as shipped), as it keeps `players.json`.

### How they travel

The message names below are as built; `PLAYER-CONNECTOR.md` lists each with its fields.

- **To a page** the table sends `conversations` when the device's held PCs change (a change to the party alone, a PC renamed or offered or not, goes as `talkParty {party}` to a device whose `hello` said `accepts`, ADR 0076, rather than every list again; amended 2026-12-16, audit msg-gm#5; a page that reconnects with the last list's `resume` in its `hello` gets `conversationsResume`, only the conversations that changed since, when the table still knows that list, amended 2026-12-17, audit msg-gm#4): each conversation of those PCs, with its last 200 messages and the read marks of the PCs the device holds, from which the page counts what is unread. It sends `conversation` when one is started, renamed or gains members, and `messageNew {conversationId, message}` for each new message to every device holding a member, and to the console. A read mark goes as `conversationRead {conversationId, reader, upTo}`, only to the devices holding the reader, since a page shows only its own PCs' marks; the GM's reads go to no device. An older message is fetched on request (`messageHistory {conversationId, before}`, answered with `messageHistory {conversationId, messages, more}`). What one list, conversation or page of history carries keeps to 4 MiB of messages (`TALK_SEND_BYTES`), half of what a player’s Trifold takes in one message, the latest first; the rest waits for history. A conversation past that budget still gets its newest message when it is at most 4 KiB (`TALK_NEWEST_BYTES`), so it shows what it last said and sorts by it; one sent empty offers Show older messages, which asks with no `before` for its latest (amended 2026-12-16, audit msg-gm#6, msg-player#12). Unread counts are still worked out on the page from the messages it has, so unread messages older than what it was sent are not counted. A record a player sends is held to 64 KiB (`TALK_RECORD_BYTES`).
- **From a page:** `messageSend {as, conversationId?, clientId?, text, …}`, with one attachment beside the text; `messageSent {clientId}` says it was kept. A group started, members added and an item taken or taken back carry a `clientId` too, answered the same way and done once a name, at a table that says `confirmsAll`: New conversation stays open with what was typed when the table refuses, and an item's buttons come back (amended 2026-12-16, audit msg-player#9). Every refusal of a named send names it, a page waits 15 seconds for its answer, and the table remembers a device's last 100 `clientId`s for 10 minutes, so a send tried again under its name is kept once (amended 2026-12-16, audit msg-gm#8, msg-gm#9). A player starts a group with `conversationStart`, adds to one they started with `conversationAdd`, and takes an item with `messageItem`. `as` is a PC the device holds, and without `conversationId` the message goes to that PC's conversation with the GM. The table checks that the device holds `as`, that `as` is a member, and the limits. A `messageRead {as, conversationId, upTo}` moves that PC's read mark. Text is at most 2,000 characters. A device may send 10 messages in any 10 seconds; adding people to a group counts as one, and an add that changes nothing is not written or sent (amended 2026-12-14). A page may ask for older messages 5 times a second. A campaign keeps at most 500 conversations and a PC may start at most 50 groups; a record in a message is at most 64 KB from a player and 256 KB from the GM (a player's picker shows a larger one as too large to send); a device's message pictures come to at most 20 MB an hour; and a GM's picture still over 4 MB once fitted is fitted again at 1024 px (amended 2026-12-16, audit msg-gm#11, msg-player#10). A player never speaks as `gm`, and a card with that id cannot be in a conversation. A message with a picture or a record may pass the 16 KiB cap, up to the socket's 256 KiB, as a shared sheet may.
- **The console** sends and reads through IPC, and the table server writes through the campaign repository, so the GM's Trifold writes each conversation in one place and in order.
- **Only to a table that takes them.** The `campaign` greeting says `messages: true`. A player's Trifold at an older table shows no Messages tool. The phone page is always served by its own table, so it never needs the flag (ADR 0102).

### Where they show

- **The GM's console:** a **Messages** dock tool after Timers, and `Ctrl+Alt+E` (`Ctrl+Alt+M` is music panic; changed while building PR 1). It lists the conversations, the most recent first, each with its unread count, and opens one into its thread and a composer below. The dock icon carries an unread badge, folded or not. There is no pop-up, float or sound, in combat or out. The live strip gets no Messages control: the dock tool is its home (`live-strip-is-a-mirror`).
- **A player's console:** the same dock tool, with that player's conversations.
- **The phone page:** a **Messages** tool beside the character's four, with its badge (built in PR 1 as a fifth tool button rather than a header button, so it opens as the others do with no new control: a sheet on a phone in portrait, the panel beside the rail in landscape, and the side panel on a tablet or laptop). It shows while the phone holds a PC.
- **New layout kinds:** `messages` joins `MinorKind` and `PlayerMinorKind`, with a library schema bump and a migration that adds it to saved layouts, so an older build refuses the layouts rather than dropping the tool.

### What a message can carry

One attachment a message, beside its text.

- **A picture**, from anyone. The GM's is fitted in main as a note's picture is, to 2048 px (`fitPicture`, DESIGN §6.3). A player's is fitted on their device to 1024 px and at most 180 KiB (built in PR 2 at 180 KiB, not the 240 KiB first planned, so its base64 and the rest of the message fit the socket's 256 KiB), by `fitTablePicture` with those limits. The table checks it as ADR 0101 checks a portrait, and writes it to `messages/pictures/`. A picture can go with text or alone. Members' devices fetch it from the table at a path that names the conversation and the message, never a campaign file. The path carries no device token: it is served while a device holding a member is connected, and kept from others by being unguessable (both ids are ULIDs) and told only to members. A device that held a member earlier keeps the paths it was told (amended 2026-12-14, audit main-runtime#6; checking the device as `/shared` does would need the page to fetch pictures with its token).
- **A compendium record**, as decided above. The message carries the record itself, as homebrew does when a player sends it (ADR 0086), so a phone can show it and a later change to the book does not change what was sent. A player's Trifold that has the record offers **Open in Compendium**.
  - The GM's picker searches what the campaign shares and can widen to its other sources. A record from a book that is not shared gets an inline confirm, **Share the book and send**; a homebrew record gets **Share this record and send**.
  - A creature goes with its full stat block, in that message only. Its book must still be shared.
  - Players attach only records they can open.

  Built in PR 4, with these details:
  - **The GM's picker** is **Add a record** in the composer: a search of the compendium that lists only what the campaign shares, with **Include books your players don’t have** to widen it. A row from an unshared book or homebrew record says **not shared**, and picking it shows the inline confirm. The sharing is done by the console, through the campaign's settings as the Books tab and Shared sources do, before the message goes; if it fails, nothing is sent.
  - **A homebrew or campaign creature goes without sharing**: its stat block travels in the message only, as the plan says for creatures, so it needs no confirm. A creature from an imported book still needs its book shared.
  - **On a card** a record is shown closed, by its name and kind, and opens to its full text; **Open in Compendium** shows on a GM's console and on a player's Trifold that has the same record (by kind and key, the same edition first).
  - **Phones** read records but attach none. A phone page has no compendium to pick from; a player's Trifold attaches from its own.
- **A note as a handout**, from the GM: the note's title, text and pictures, read-only. It is a copy made when it is sent (Ian, 2026-12-13): what a player was shown stays what they were shown, and nothing the GM adds to the note later reaches them. Sending the note again sends the new text.

  Built in PR 4, with these details:
  - **Add a handout** in the GM's composer lists the campaign's notes, newest first, with a search by title.
  - **The note's pictures are copied** into `messages/pictures/` when it is sent, as a picture in a message is, and the handout's text names them `picture:0`, `picture:1` and so on, fetched by the message and their number. A picture the note names that is not one of the campaign's own (a link to a file elsewhere), or one past the twentieth, shows as its words.
  - **Limits:** a handout's text is at most 60,000 characters and it carries at most 20 pictures. A longer note is refused with a message rather than cut.
  - **On a card** a handout is shown open, its title marked **Handout**, with its text drawn read-only from its Markdown; links keep only their text.
- **An item.** The GM gives one from the compendium (its record) or by name and quantity. On a player's Trifold, a Trifold sheet's holder gets **Add to inventory**, once. An external sheet or a phone shows the item as text, for the player to note.
  - A player gives an item from their sheet's inventory with **Give to…**, to the GM or to a group they share.
  - **It leaves the giver's inventory when the receiver adds it** (Ian, 2026-12-13). Until then the message shows it as offered, and the giver can take it back. That way an item sent to someone who never takes it, or to a phone, is never lost.
  - **An offer is refused, never shrunk** (Ian, 2026-12-18, audit msg-player#8). When the giver's row no longer covers what it has on offer (some used, or the row deleted) for two seconds, the giver's Trifold takes back the newest of that row's offers whole, with `messageItem {action: 'return'}`, until the rest fit, and tells the player why in their Messages. Only a PC the device holds takes its offer back. An item taken while the giver's Trifold was away still leaves the row with what it has, and the player is told how many were missing.

  Built in PR 5, with these details:
  - **The GM's picker** is **Give an item** in the composer: the compendium's items only, under the same rule as a record (Ian, 2026-12-13), so an item from a book the players don't have gets **Share the book and send**, and the player's sheet can link to it. **Give "…" by name** gives what was typed. Before it goes, **How many** sets the quantity.
  - **Phones and external sheets get Take** (Ian, 2026-12-13; the plan had them show the item as text only), with "Write it on your sheet." beside it. The GM gets **Take** for an item given to them. Anyone in the conversation but its giver may take it, and the first to take it has it. The giver's **Take back** works until then.
  - **On a player's Trifold,** **Add to inventory** shows for a PC whose sheet here is a Trifold sheet, and the take names that character. When the table says it was taken, that Trifold adds it to the sheet: to a plain stack of the same name and link, or as a new row. The giver's Trifold takes the quantity off the row it came from (the row goes at none). Each is done once, noted in `joined/<id>/handoffs.json` (a file that can’t be opened is read again later, never as nothing done; a damaged one is set aside and made again, every item the kept conversations show taken counted as done); a handoff is noted there only once the sheet it changed is written, and a note that fails is tried again and said on the Sheets tab, so a quit or a held file between the two does it again on the sheet as it was rather than twice (amended 2026-12-16, audit msg-player#7), whenever that Trifold next hears of the item: a giver away from the table loses it when they come back. A Trifold changes a sheet only for the PC paired with it there: the item was given by that PC, or taken by it. The table keeps the character a page names for a given row or a take only when the PC’s card has not learned another character (ADR 0093).
  - **Give to…** is on each item row of the Sheets tab's sheet while its PC is held at a table that keeps messages. Like **Share** on a roll, it asks which of that PC's conversations, then waits beside the message box with **How many**, up to what the sheet has less what that row has on offer already (given and not yet taken or taken back). A row with none left to give has no **Give to…**.
  - **What travels:** the GM's item carries its record; a player's names its record by its link only. Taking and taking back are a new request, `messageItem`, and the changed message is sent to pages again as `messageNew`, which replaces the page's copy.
- **A roll.** **Share** on a roll in the roll log puts it into a conversation, as a card shaped like its float (ADR 0099): the total, what it was, the faces, and where it was made. A dice button in the composer rolls into the conversation, with what is written as its caption. Built in PR 3 with three changes Ian made on 2026-12-13:
  - **Every roll made in a conversation is made at the table,** on the GM's machine as a table roll is (ADR 0059), and shown only in that conversation, not in a roll log or as a float. The plan had made it on the roller's own machine when the GM was the only other member; but messages go only while the GM's table is up, so the table can always make it, and the GM can then trust every roll made in a conversation.
  - **Phones roll in conversations too.** The roll is made on the GM's machine, so the phone page needs no dice of its own. Rolling from the phone outside messages is still DESIGN §10 item 74.
  - **Any roll of one's own can be shared, and the card says where it was made.** A player's table roll is shared by its id: the table keeps the last 500 table rolls in memory with the device that made each, and shares its own record of one this device made, marked **Rolled at the table**. Anything else a player shares (a Private roll, made on their computer) is marked **Rolled privately**, so the GM knows which to trust. A player cannot share another player's table roll. Every roll in the GM's log was made on the GM's machine or at its table, so the GM's shared rolls are marked as made at the table, named for who rolled them.

### How it is built

Five PRs, each shippable on its own:

1. Text conversations end to end: storage, the protocol, the three places they show, and the badges. Built (PR 1).
2. Pictures. Built (PR 2).
3. Rolls. Built (PR 3).
4. Records and note handouts. Built (PR 4).
5. Items. Built (PR 5).

## Consequences

- A GM can hand one player, or part of the party, something no one else sees, and a player can ask the GM something quietly, from a phone or their own Trifold.
- Conversations are campaign files like any other: backed up, readable without the table, and owned by the GM's Library.
- The table server gains a third kind of thing it stores for players (beside `players.json` and sheet notices), so the GM's Trifold must be running for a message to go. There is no store-and-forward between players.
- Items given between players add a state (offered, taken, taken back) to a message, the only message that changes after it is sent.
