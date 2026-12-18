# CLAUDE.md — Trifold repo conventions

Trifold is a local desktop app for Windows and macOS (Electron + React + TypeScript) for a game master running 5e (2024 rules) sessions: compendium, campaign notes, encounters and combat tracker, a second-screen presenter, and a music controller. Read `docs/DESIGN.md` for what to build and why, and `docs/DATA-FORMATS.md` for every file format and parsing rule. When the two disagree with this file, `DESIGN.md` wins on product decisions and this file wins on code conventions.

## Ground rules

1. **Local only.** Trifold never phones home: no cloud services, no telemetry, no accounts, and no network calls the app makes on its own. Four network uses exist, all started by the person at the computer: **web tabs** (ADR 0011), pages the DM typed the address of, hosted in a sandboxed webview; and the **update check** (ADR 0034, ADR 0045), off until the DM turns it on, then at launch and daily reading the project's public releases list and sending only the app's version, and on the installed Windows build downloading the release's signed update in the background, installing it only when the DM chooses Restart now; and the **table server** (ADR 0043), the player connector's page, off until the DM starts it in the VTT tab, listening only on the private LAN and serving the open campaign to browsers at the table; and **joining a table** (ADR 0058), a player's Trifold searching the local network by mDNS for another Trifold's table and connecting to it, only while the player has Join a campaign or a joined campaign open, and only to a private LAN address. Nothing in the repo, the UI copy or the defaults names a site, except the update check's two release addresses in `apps/desktop/src/main/updates.ts` and `docs/RELEASING.md` (installers come only from the releases' `download/` folders under them), and the credits a licence asks for, which are plain text that nothing opens or fetches: the two SRD attribution statements, word for word in `packages/importers/src/open5e/attribution.ts`, and the other credits on Settings › About; and the build-time fetch scripts under `scripts/`, which name where the SRD snapshot and the icons come from and never run inside the app. If a task seems to need a server, stop and ask. (Receiving a phone's audio over Bluetooth, ADR 0007, is an OS feature and not a network call.)
2. **Files-first.** All user data lives in the Library folder as JSON + media (`DESIGN.md` §4.2). SQLite is a derived index and must be rebuildable from files at any time. Never store anything only in SQLite. Never write to the Library except through `LibraryStore` in the main process; writes are atomic (temp file → fsync → rename).
3. **Content licensing is a hard constraint.** The repo and the package contain only: SRD 5.1 / 5.2.1 content fetched at build time, open third-party documents the user opts into, game-icons SVGs, the bundled fonts under the SIL Open Font License, the sample campaign's maps under the licence `samples/greyford/images/CREDITS.md` gives (ADR 0016), and our own text. No non-SRD game text, no WotC art or maps, no community compendium files, no token packs, no links to aggregator sites — not in code, tests, fixtures, screenshots, or comments. The full community XML used for local testing lives outside the repo and is git-ignored (`*.local.xml`, `fixtures/local/`).
4. **No WotC trademarks** in the app name, window titles, UI chrome, README or package metadata. Say "5e-compatible". Book names appear only as imported data or SRD attribution.
5. **Lenient importers.** Unknown XML elements are preserved, missing fields warn, nothing throws on a single bad record. Every convention in `DATA-FORMATS.md` §2 has a unit test with a fixture that uses SRD-only content.
6. **Never lose user data.** Autosave on change, daily backup zip, schema versions on every file with forward migrations in `packages/schema/migrations`.
7. **Ask before widening scope.** The one-shot cut (M1 in `DESIGN.md` §10) is the priority. Anything not in M1 goes behind a feature flag or waits.

## Stack (pin versions in package.json; do not add native deps beyond better-sqlite3 without asking)

Electron (current LTS) · electron-vite · electron-builder (NSIS + portable on Windows, dmg + zip on macOS) · electron-updater (installed Windows build only, ADR 0045) · Vite · React 18 · TypeScript strict · Zustand · Zod · Tiptap (notes editor, ADR 0010) · better-sqlite3 (FTS5) · music-metadata · yauzl/yazl (backup and package zips) · pdf.js (`pdfjs-dist`, reading character sheet PDFs in main, ADR 0073; its optional native canvas package stays out) · ws + multicast-dns + dns-packet (the table server and finding it, ADR 0043, ADR 0058) · qrcode-generator (the join code) · sax (the XML stream parser) · ulid · Vitest + @testing-library/react · Playwright (Electron) for smoke tests · ESLint + Prettier.

## Repo layout

```
apps/desktop/            Electron main + preload + renderer (hash routes #/console and #/player, ADR 0002)
  src/main/              index.ts (entry), api.ts + campaignApi.ts + musicApi.ts + messagesApi.ts (IPC implementations), ipc.ts,
                         library/ (LibraryStore, atomic writes, session), index/ (sqlite + FTS5), sources/ (bundled SRD,
                         XML import, homebrew), campaign/ (repository, entities, GM-export import, images, pictures, packages, the unused-media sweep),
                         music/, phoneAudio/ (receiver + helper.ps1), characters.ts, dialogs.ts (open-dialog results, safe file names), pdfFields.ts (pdf.js: a PDF's widget fields), backups.ts, backupCopy.ts, windows.ts, menu.ts,
                         libraryOpen.ts, appConfig.ts, saveFlush.ts, zipWrite.ts, art.ts, noteTemplates.ts, navigation.ts, updates.ts,
                         media.ts (trifold-media:// scheme), webTabs.ts, systemPages.ts, log.ts,
                         table/ (player connector server, ADR 0043: hub (lifecycle, sockets, claims, summons) with protocol (message schemas), http, drags, sheets and talk (messages); LAN listeners, mDNS, players.json),
                         joined/ (player mode, ADR 0058: joined-campaign files, table discovery, the connection to a GM's table),
                         messages/ (conversations, handouts and the talk service, ADR 0103)
  src/web/               player connector browser client (React): the phone page's own App, Playing, CharacterEdit, PhoneMessages, layout and page.css,
                         built to out/web by vite.web.config.ts
  src/playerUi/          what the phone page and the player console share: map, screens, overlays, picker,
                         Add a companion, the initiative box, the move plan, the stage (TableStage), Messages, Portrait and picture fitting, the connection and its
                         requests, and their styles (web.css); the view pieces the TV window and the map editor draw with too
                         (MapLayer, TokenDisc, InitiativeStrip, TvCorner); also the phone page's tools (tools.tsx), which only
                         it imports. Nothing here or in src/web/ imports renderer/stores or renderer/features (ESLint)
  src/preload/           typed bridge → window.trifold (generated from packages/api)
  src/renderer/          React app: features/{shell,library,compendium,campaign,counters,timers,encounters,presenter,players,joined,messages,character,music,dice,settings},
                         stores/ (Zustand), styles/ (global.css tokens, then in cascade order shell, sources, character, compendium, combat, tv, music, editors, notes, tools, map, then ../playerUi/web.css, then responsive), hotkeys.ts, platform.ts,
                         navigate.ts (deep links, ADR 0017: navigate/useNavTarget/landOn; see docs/DEEP-LINKS.md)
  smoke/                 Playwright specs that drive the real app (app.spec.ts, webtabs.spec.ts, players.spec.ts, …);
                         launch.ts starts the app for all of them
  build/                 icon.icns/.png/.ico, installer and DMG art, copied unchanged from the brand kit's build/ (docs/brand/BRAND.md)
packages/schema/         Zod schemas + TS types for every stored object (src/), migrations/
packages/api/            the single TypeScript interface between renderer and main
packages/rules/          pure functions: dice, CR/XP tables, 2024 budgets, combat/ (turns, damage, rolls, the players' combat summary), fog, map/ (grid and camera maths, the ruler, token links), sourceIds (how source and record ids are spelled), table/ (player connector views, talk and message items), character/ (sheet numbers), statblock/ parsers
                         (regexes from DATA-FORMATS.md §2.5), art/ (glyph matching), tree, noteSearch, normalizeKey, abilities (the six abilities' names), numbers (clamp, signed)
packages/importers/      xml/ (stream parser), compendium/ (Lion's Den XML import and export), campaign/ (campaign XML, GM export, package export),
                         open5e/ (build-time SRD normalisation), pdfSheet/ (character sheet PDF fields → sheet, ADR 0073),
                         sample/ (builds the sample campaign, exported as @trifold/importers/sample)
resources/               built at build time: srd-2024.jsonl, srd-2014.jsonl (git-ignored), srd-manifest.json,
                         sample/ (git-ignored), icons/ (glyphs.json and credits.json git-ignored; mapping.json and manifest.json committed)
scripts/                 dev.mjs, dev-player.mjs, fetch-content.ts (runs fetch-open5e.ts + fetch-game-icons.ts + verify-mapping.ts
                         + build-sample.ts), rebuild-native.mjs, test-sqlite.mjs (Vitest under Electron's Node for `*.sqlite.test.ts`), check-content.mjs (build guard),
                         update-keygen.mjs + update-manifest.mjs (update signing key and signed latest.yml, ADR 0045),
                         third-party-notices.mjs (bundled libraries' licence texts, run by `pnpm build`, ADR 0056),
                         cr-audit/ (fight simulation of the CR scaler and hordes, SRD data only, ADR 0051)
samples/greyford/        source of the bundled sample campaign (ADR 0016): campaign.json, notes/*.md, images/ + CREDITS.md;
                         built into resources/sample/ (git-ignored) by scripts/build-sample.ts
fixtures/                small SRD-only XML/JSON samples used by tests (fixtures/local/ is git-ignored; real character sheet PDFs go in fixtures/local/pdf-sheets/)
docs/                    README.md (index), brand/ (logo kit and BRAND.md: which version goes where), DESIGN.md, DATA-FORMATS.md, UI-GUIDELINES.md, USER-GUIDE.md, RELEASING.md,
                         PLAYER-MODE.md (player mode's plan, built), PLAYER-CONNECTOR.md (the table's messages), BUILDER.md,
                         CHARACTER-SHEET.md, TOKENS.md + tokens.json, adr/, design-brief/ (frozen 2026-09 shell brief)
.github/workflows/       ci.yml (lint, typecheck, test, smoke on Windows and macOS), release.yml (tag → installers)
```

Rules of thumb: all parsing and rules math lives in `packages/*` as pure, tested functions; the renderer never imports `fs`, `sqlite`, or `electron` directly; the player window is a pure view of state pushed from the console.

## Commands

`pnpm i` · `pnpm dev` (console + player windows, hot reload) · `pnpm dev:player` (with `pnpm dev` running, a second copy of the app as a player, with its own user data and Library in the git-ignored `.dev-player/`; `-- --fresh` starts it empty) · `pnpm test` (Vitest, then the tests that open a real SQLite file, `*.sqlite.test.ts`, under Electron's own Node through `scripts/test-sqlite.mjs`; `pnpm test:sqlite` runs those alone) · `pnpm typecheck` · `pnpm lint` · `pnpm fetch:content` (Open5e snapshot + game-icons; requires network; commits nothing but the manifests) · `pnpm build:sample` (builds `resources/sample/greyford.trifold-campaign` from `samples/greyford/`; needs the SRD snapshot; runs inside `fetch:content`, `prebuild` and `smoke`) · `pnpm check:content` (fails unless the fetched content and the sample are present and match the manifests; runs automatically before `build`) · `pnpm build` (electron-builder → `dist/`; see `docs/RELEASING.md`) · `pnpm smoke` (Playwright against the real app: create a Library, import the fixture, homebrew, backups and restore, campaign export and import, the player window, a short mock combat, the TV tab, music scan, phone audio, web tabs, players joining on the LAN). Set `TRIFOLD_SMOKE_EXE=<path to dist/win-unpacked/Trifold.exe or dist/mac*/Trifold.app/Contents/MacOS/Trifold>` and run `playwright test -c smoke/playwright.config.ts` in `apps/desktop` to run the same smoke test against a packaged build.

A pre-commit hook (simple-git-hooks + lint-staged, installed by the root `prepare` script on `pnpm i`) runs `eslint --fix` and `prettier --write` on staged files and blocks the commit on any lint error. It covers formatting and lint only; run `pnpm typecheck` and `pnpm test` yourself before pushing. `SKIP_SIMPLE_GIT_HOOKS=1 git commit` bypasses it when you must.

## Conventions

- **IDs:** ULIDs. **Keys:** `normalizeKey(name)` = lowercase, strip `[…]`/`(…)` edition tags, strip punctuation, collapse spaces. One implementation in `packages/rules`.
- **Dates:** ISO 8601 UTC strings on disk; `Date` only at the edges.
- **Schema versions:** a new saved field whose loss would matter raises its file's `schemaVersion`, with a migration (an identity one when nothing else changes): older builds drop keys they do not know when they save, and the bump makes them refuse the file instead (`CURRENT_SCHEMA_VERSION` in `packages/schema/migrations`).
- **Errors:** importers return `{ records, warnings }`; UI surfaces warnings on the source page. Main-process failures are logged to `Library/logs/` (to the app's `userData/logs/` before a Library is open) and shown as a banner in the panel that asked, never a silent no-op. There are no toasts, apart from the table roll floats (ADR 0099).
- **Performance budgets** (`DESIGN.md` §9) are tests: search < 50 ms on the 5,000-monster fixture set, index rebuild < 10 s on a 31 MB XML, player-window frame updates ≤ 16 ms.
- **UI:** dark theme default; sentence case; hotkeys are the core table-time set and the usual app keys of ADR 0106, no more without asking, registered in one `hotkeys.ts` and matched by key position (written `Ctrl+…`, which is Cmd on macOS; show combos through `hk()` from `platform.ts`, never as literal text, which also shows the local keycap; the platform is otherwise invisible to features, ADR 0006); every other action has its button; no modal dialogs during combat. Features render inside workspace panels (ADR 0003): no page-level `h1`, stretch to the panel body, scroll inside it; a control lives in one home (tray or panel), and where it must appear in both, the accessible names differ. Colours come from the tokens in `global.css`, never literals. Follow `docs/UI-GUIDELINES.md` (ADR 0013) for every control: one height tier per line (30 px content, 26 px chrome, 22 px `chrome-btn xs` row actions), no height/padding/font-size/radius overrides on controls, icon size from the button, nothing under 12 px except keycaps and badges, and the shared patterns for delete, remove, confirm, add, back and close; panels work from a 480 px floor (dock tools 360 px) with no sideways scroll, and change columns only at 640 or 960 px (ADR 0014); prefer an icon toolbar with a `title` tooltip and an `aria-label` over a row of text buttons, and give per-row actions their own place, always on screen and quiet until the row is hovered, focused or selected (ADR 0020).
- **Audio:** one `AudioContext`; per-layer and per-track gain nodes; every transition through a ramp (`linearRampToValueAtTime` on an equal-power curve). Never call `stop()` without a fade.
- **Presenter:** state lives in the console's Zustand store; IPC to main; broadcast to player. The player window never mutates state or reads the Library.
- **Tests:** a convention from `DATA-FORMATS.md` is not done until a fixture exercises it (hp/ac/speed/save formats, recharge codes, bonus-action suffix, legendary header + lair, attack triples incl. blank to-hit and compound dice, both attack regexes, both save regexes, Source line parsing, `[5.5e]` tagging, edition collapse, slots parsing, Proficiency Bonus trait extraction).
- **Commits:** conventional commits (`feat(presenter): …`). One feature per PR; PR description lists which `DESIGN.md` section it implements.
- **ADRs:** any deviation from `DESIGN.md` gets a short ADR in `docs/adr/` and a row in its area in `docs/adr/README.md`; an ADR that changes an earlier one also updates that ADR's Status line and README row in the same PR (ADR 0096). Work left for later goes in the one list, `DESIGN.md` §10 "What comes next", and the ADR or doc names its item number (ADR 0088); no doc keeps its own list of ideas not built.

## Definition of done for M1

Every item in `DESIGN.md` §10 M1 works end to end on Windows 11 and macOS with a second display; the acceptance test there passes; `pnpm test`, `typecheck`, `lint`, `smoke` are green; the installer runs on a clean machine; About page shows SRD and game-icons attribution; no non-SRD content anywhere in the repo or package.

## When unsure

Prefer the simpler, local, file-based option. If a format detail is marked **(verify)** in `DATA-FORMATS.md`, write the parser to tolerate both plausible shapes and ask the DM for a real file rather than guessing silently. Do not invent game content, book names, or license texts; use the exact SRD attribution statements, kept word for word in `packages/importers/src/open5e/attribution.ts` from each SRD's own legal page (the snapshot fetched at build time does not carry them).
