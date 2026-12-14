import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { dialog } from 'electron';
import { pickedPath, safeFileName } from './dialogs';
import { ulid } from 'ulid';
import type { SkippedCharacters, TrifoldApi } from '@trifold/api';
import { linkSheetRecords, readPdfSheet, type PdfSheetProblem } from '@trifold/importers';
import { recordForEdition } from '@trifold/rules';
import {
  CHARACTER_SCHEMA_VERSION,
  Character,
  migrate,
  NewerFileError,
  nowIso,
  errorMessage,
} from '@trifold/schema';
import { chooseImage, fitArt } from './art';
import { FileTooNewError, type LibraryStore } from './library/LibraryStore';
import type { LibrarySession } from './library/session';
import type { Logger } from './log';
import { PdfLockedError, readPdfFields } from './pdfFields';

/**
 * The player's characters (docs/PLAYER-MODE.md, Part 3; ADR 0068): one JSON file each under
 * `Library/characters/`, read, written and deleted through `LibraryStore`. A character can also
 * be exported as a file of its own and imported into another
 * Library.
 */
const DIR = 'characters';
/** Characters' pictures (fitted PNGs), one file each; never shared between two characters. */
const PORTRAITS = `${DIR}/portraits`;
/** A picture this repository wrote, and so may delete or copy. */
const PORTRAIT = /^characters\/portraits\/[0-9A-Z]{26}\.png$/;
/** How an exported file carries its picture. */
const PNG_DATA = 'data:image/png;base64,';

/** Larger than any character sheet; the 25-page extended sheet is a few megabytes. */
const MAX_PDF_BYTES = 50 * 1024 * 1024;

/** What Import from PDF says when a PDF holds no sheet it can read (ADR 0073). */
const PDF_PROBLEM: Record<PdfSheetProblem, string> = {
  noFields:
    'This PDF has no fields to read. It may have been printed to PDF or scanned. Export the sheet from your character app as a PDF, or fill in a blank sheet by hand.',
  unknownLayout:
    'Trifold could not find a character sheet in this PDF. It reads fillable sheets that use the usual field names; fill in a blank sheet by hand instead.',
  empty: 'This sheet’s fields are empty. Fill it in first, or start from a blank sheet.',
};

export class CharactersRepository {
  constructor(
    private readonly store: LibraryStore,
    private readonly logger: Logger,
  ) {}

  async list(): Promise<Character[]> {
    return (await this.scan()).characters;
  }

  /** How many character files `list` leaves out, and why. */
  async skipped(): Promise<SkippedCharacters> {
    return (await this.scan()).skipped;
  }

  /**
   * Every character file read: the characters, by name, and a count of those left out, either
   * written by a newer Trifold (never read, so never saved back without what it added) or
   * damaged. A file left out stays where it is.
   */
  private async scan(): Promise<{ characters: Character[]; skipped: SkippedCharacters }> {
    const skipped: SkippedCharacters = { newer: 0, unreadable: 0 };
    let files: string[];
    try {
      files = await readdir(this.store.resolvePath(DIR));
    } catch {
      return { characters: [], skipped };
    }
    const out: Character[] = [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        out.push(await this.store.readJson(`${DIR}/${file}`, Character, 'character'));
      } catch (err) {
        if (err instanceof NewerFileError) skipped.newer += 1;
        else skipped.unreadable += 1;
        this.logger.warn(`${DIR}/${file} skipped: ${errorMessage(err)}`);
      }
    }
    out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { characters: out, skipped };
  }

  /**
   * One character, by id: its own file, `<id>.json`, the name every save gives it. Null when
   * there is none, it cannot be read (written by a newer Trifold, or damaged) or it holds
   * another id, as `list` would leave it out.
   */
  async get(id: string): Promise<Character | null> {
    if (!Character.shape.id.safeParse(id).success) return null;
    const character = await this.read(id);
    return character?.id === id ? character : null;
  }

  async save(input: Character): Promise<Character> {
    const character = Character.parse({
      ...input,
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      name: input.name.trim() || 'Unnamed character',
      updatedAt: nowIso(),
    });
    if (character.portrait && !PORTRAIT.test(character.portrait)) {
      throw new Error('A character’s picture must be one Trifold saved in this Library.');
    }
    // A file a newer Trifold wrote is left for it: what it added would go with this write.
    const before = await this.read(character.id, { refuseNewer: true });
    await this.store.writeJson(`${DIR}/${character.id}.json`, character);
    // A picture replaced or taken off: its file goes.
    if (before?.portrait && before.portrait !== character.portrait) {
      await this.dropPortrait(before.portrait);
    }
    return character;
  }

  async remove(id: string): Promise<void> {
    Character.shape.id.parse(id);
    const before = await this.read(id);
    await this.store.removeFile(`${DIR}/${id}.json`);
    if (before?.portrait) await this.dropPortrait(before.portrait);
  }

  /**
   * One character's file, or null when there is none or it cannot be read. With `refuseNewer`,
   * one written by a newer Trifold throws `FileTooNewError` instead.
   */
  private async read(id: string, opts?: { refuseNewer: boolean }): Promise<Character | null> {
    const relative = `${DIR}/${id}.json`;
    try {
      return await this.store.readJson(relative, Character, 'character');
    } catch (err) {
      if (opts?.refuseNewer && err instanceof NewerFileError) {
        throw new FileTooNewError(relative, err);
      }
      return null;
    }
  }

  private async dropPortrait(path: string): Promise<void> {
    if (PORTRAIT.test(path)) await this.store.removeFile(path);
  }

  /** Writes a picture (a fitted PNG) as a new file; resolves to its Library path. */
  async writePortrait(png: Uint8Array): Promise<string> {
    const path = `${PORTRAITS}/${ulid()}.png`;
    await this.store.writeBytes(path, png);
    return path;
  }

  /** A copy with a new id and its own copy of the picture, linked to no campaign. */
  async duplicate(id: string): Promise<Character> {
    const original = await this.read(id);
    if (!original) throw new Error('That character is no longer in the Library.');
    const at = nowIso();
    // A copy starts living and in the lists (ADR 0091).
    const { portrait, dead: _dead, archived: _archived, ...rest } = original;
    let copied: string | null = null;
    if (portrait && PORTRAIT.test(portrait)) {
      copied = `${PORTRAITS}/${ulid()}.png`;
      if (!(await this.store.copyFile(portrait, copied))) copied = null;
    }
    return this.save({
      ...rest,
      id: ulid(),
      name: `${original.name} (copy)`.slice(0, 80),
      ...(copied ? { portrait: copied } : {}),
      createdAt: at,
      updatedAt: at,
    });
  }

  /** The character as an exported file holds it: its picture inline, as a PNG data URL. */
  async exported(id: string): Promise<Character> {
    const character = await this.read(id);
    if (!character) throw new Error('That character is no longer in the Library.');
    const { portrait, ...rest } = character;
    if (!portrait || !PORTRAIT.test(portrait)) return rest;
    try {
      const png = await readFile(this.store.resolvePath(portrait));
      return { ...rest, portrait: `${PNG_DATA}${png.toString('base64')}` };
    } catch {
      return rest;
    }
  }

  /**
   * A character from a file outside the Library, migrated and checked; a new id when this
   * Library already has one with its id, so an import never overwrites a character.
   */
  async adopt(text: string): Promise<Character> {
    const { portrait, ...data } = readCharacterFile(text);
    // The picture comes inline; a path from another Library means nothing here.
    let picture: string | null = null;
    if (portrait?.startsWith(PNG_DATA)) {
      const png = Buffer.from(portrait.slice(PNG_DATA.length), 'base64');
      if (png.length) picture = await this.writePortrait(png);
    }
    // A file left out of the list (a newer Trifold's, or damaged) still holds its id.
    const taken =
      (await this.list()).some((c) => c.id === data.id) ||
      (await stat(this.store.resolvePath(`${DIR}/${data.id}.json`)).then(
        () => true,
        () => false,
      ));
    return this.save({
      ...data,
      ...(taken ? { id: ulid(), createdAt: nowIso() } : {}),
      ...(picture ? { portrait: picture } : {}),
    });
  }
}

/** A character file's character, migrated and checked; nothing is written. */
export function readCharacterFile(text: string): Character {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error('This file is not a Trifold character.');
  }
  let current: unknown;
  try {
    current = migrate('character', doc);
  } catch (err) {
    if (err instanceof NewerFileError) {
      throw new Error(
        'This character was saved by a newer version of Trifold. Update Trifold to open it.',
      );
    }
    throw new Error('This file is not a Trifold character.');
  }
  const parsed = Character.safeParse(current);
  if (!parsed.success) throw new Error('This file is not a Trifold character.');
  return parsed.data;
}

/** Asks for a character file; its path, or null when cancelled. */
async function chooseCharacterFile(): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: 'Import a character',
    properties: ['openFile'],
    filters: [{ name: 'Trifold character', extensions: ['json'] }],
  });
  return pickedPath(result);
}

export function createCharactersApi(
  session: LibrarySession,
  logger: Logger,
  /** A character was written (ADR 0071): a joined campaign linked to it may offer its numbers. */
  onSaved: (characterId: string) => void = () => undefined,
  /**
   * The joined campaign each paired character is in (ADR 0091): listing the characters moves
   * any whose own campaign says otherwise, so the two never disagree.
   */
  pairedCampaigns?: () => Promise<ReadonlyMap<string, { campaignId: string; name: string }>>,
): Pick<TrifoldApi, 'characters'> {
  const repo = () => {
    return new CharactersRepository(session.requireStore(), logger);
  };
  // One write at a time for each character: the pairing patch below re-reads the file after a
  // save from the console has landed, so it never writes back what that save replaced.
  const writing = new Map<string, Promise<unknown>>();
  const oneAtATime = <T>(id: string, run: () => Promise<T>): Promise<T> => {
    const next = (writing.get(id) ?? Promise.resolve()).catch(() => undefined).then(run);
    writing.set(id, next);
    const done = () => {
      if (writing.get(id) === next) writing.delete(id);
    };
    next.then(done, done);
    return next;
  };
  /** Moves a character into the campaign it is paired in, from its file as it is now. */
  const moveTo = (character: Character, campaign: { campaignId: string; name: string }) =>
    oneAtATime(character.id, async () => {
      const now = await repo().get(character.id);
      // Removed meanwhile: nothing to move, and nothing to write back.
      if (!now) return { ...character, campaign };
      if (now.campaign?.campaignId === campaign.campaignId) return now;
      logger.info(`characters: ${character.id} moved to the campaign it is paired in`);
      return repo().save({ ...now, campaign });
    }).catch((err: unknown) => {
      // Listed as paired all the same; the move is tried again at the next listing.
      logger.warn(
        `characters: could not move ${character.id} to its campaign: ${errorMessage(err)}`,
      );
      return { ...character, campaign };
    });
  return {
    characters: {
      async list() {
        const characters = await repo().list();
        if (!pairedCampaigns) return characters;
        const paired = await pairedCampaigns().catch((err: unknown) => {
          logger.warn(
            `characters: could not read the joined campaigns' pairings: ${errorMessage(err)}`,
          );
          return new Map<string, { campaignId: string; name: string }>();
        });
        return Promise.all(
          characters.map(async (character) => {
            const campaign = paired.get(character.id);
            if (!campaign || character.campaign?.campaignId === campaign.campaignId) {
              return character;
            }
            return moveTo(character, campaign);
          }),
        );
      },
      async skipped() {
        return repo().skipped();
      },
      async save(character) {
        const saved = await oneAtATime(character.id, () => repo().save(character));
        onSaved(saved.id);
        return saved;
      },
      async remove(id) {
        await oneAtATime(id, () => repo().remove(id));
      },
      async exportFile(id) {
        const character = await repo().exported(id);
        const result = await dialog.showSaveDialog({
          title: 'Export character',
          defaultPath: `${safeFileName(character.name)}.trifold-character.json`,
          filters: [{ name: 'Trifold character', extensions: ['json'] }],
        });
        if (result.canceled || !result.filePath) return null;
        // A copy outside the Library, which is the player's to keep: not a Library write.
        await writeFile(result.filePath, `${JSON.stringify(character, null, 2)}\n`, 'utf8');
        logger.info(`character ${id} exported`);
        return result.filePath;
      },
      async duplicate(id) {
        const copy = await repo().duplicate(id);
        logger.info(`character ${id} duplicated as ${copy.id}`);
        return copy;
      },
      async choosePortrait(file) {
        const source = file ?? (await chooseImage('Choose a picture for the character'));
        if (!source) return null;
        return repo().writePortrait(fitArt(source));
      },
      async readFile() {
        const path = await chooseCharacterFile();
        if (!path) return null;
        return { path, character: readCharacterFile(await readFile(path, 'utf8')) };
      },
      async importFile(chosen) {
        const path = chosen ?? (await chooseCharacterFile());
        if (!path) return null;
        const character = await repo().adopt(await readFile(path, 'utf8'));
        logger.info(`character ${character.id} imported`);
        return character;
      },
      async readPdf() {
        const result = await dialog.showOpenDialog({
          title: 'Import a character sheet PDF',
          properties: ['openFile'],
          filters: [{ name: 'PDF', extensions: ['pdf'] }],
        });
        const path = pickedPath(result);
        if (!path) return null;
        if ((await stat(path)).size > MAX_PDF_BYTES) {
          throw new Error('This file is too large to be a character sheet.');
        }
        let fields;
        try {
          fields = await readPdfFields(new Uint8Array(await readFile(path)));
        } catch (err) {
          if (err instanceof PdfLockedError) throw err;
          logger.warn(`PDF sheet ${basename(path)} unreadable: ${errorMessage(err)}`);
          throw new Error('Trifold could not read this file as a PDF.');
        }
        const read = readPdfSheet(fields);
        if (!read.ok) {
          logger.info(`PDF sheet ${basename(path)}: ${read.problem} (${fields.length} fields)`);
          throw new Error(PDF_PROBLEM[read.problem]);
        }
        logger.info(
          `PDF sheet ${basename(path)} read: ${read.imported.layout}, ${fields.length} fields, ${read.warnings.length} warnings`,
        );
        const { name, edition, notes } = read.imported;
        // Names the compendium has become links, so the sheet can show their text.
        const index = session.index;
        const { sheet, linked } = index
          ? linkSheetRecords(read.imported.sheet, (kind, key) => {
              // A legacy sheet links the SRD 5.1 record of a name, as its rows will read it.
              const hit = recordForEdition(index.findByKey(kind, key), edition);
              return hit ? { key: hit.key, name: hit.displayName } : null;
            })
          : { sheet: read.imported.sheet, linked: 0 };
        logger.info(`PDF sheet ${basename(path)}: ${linked} names linked to the compendium`);
        return { fileName: basename(path), name, edition, sheet, notes, warnings: read.warnings };
      },
    },
  };
}
