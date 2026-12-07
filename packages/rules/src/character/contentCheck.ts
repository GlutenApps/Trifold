import type { CharacterBuild, CharacterContent, Sheet, SheetRef } from '@trifold/schema';
import { bookKey } from '../books';
import { normalizeKey } from '../normalizeKey';
import type { Finding } from './check';

/**
 * The rules check's second half (ADR 0086): the options on a sheet that are not in the content
 * set of the campaign the character plays in. Each is a finding the GM approves or declines, like
 * one outside the class rules, and Approve automatically leaves it to them.
 *
 * On the GM's side a player's sheet may name the player's own books or homebrew, which the GM's
 * Library may not have. Where the setting allows that origin, it is a note ("From Sam's own copy
 * of Book B: not checked"), not a finding: nothing here can read it.
 */

/** The kinds of option the check looks for in a content set. */
export type ContentKind = 'class' | 'subclass' | 'species' | 'background' | 'feat' | 'spell';

/** A content set's keys by kind, as the compendium lists it. */
export type ContentKeys = Readonly<Record<ContentKind, ReadonlySet<string>>>;

/** One option on a sheet: what it is, and its record. */
export interface SheetOption {
  kind: ContentKind;
  ref: SheetRef;
}

/** The options a sheet (and its build) names by record: classes, subclass, origin, feats, spells. */
export function sheetOptions(
  sheet: Pick<Sheet, 'classes' | 'speciesRef' | 'backgroundRef' | 'features' | 'spells'>,
  build?: Pick<CharacterBuild, 'subclass'> | undefined,
): SheetOption[] {
  const out: SheetOption[] = [];
  const seen = new Set<string>();
  const add = (kind: ContentKind, ref: SheetRef | undefined) => {
    if (!ref?.key) return;
    const id = `${kind}.${ref.key}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ kind, ref });
  };
  for (const c of sheet.classes) add('class', c.ref);
  for (const c of sheet.classes) add('subclass', c.subclassRef);
  add('subclass', build?.subclass);
  add('species', sheet.speciesRef);
  add('background', sheet.backgroundRef);
  for (const f of sheet.features) if (f.ref?.kind === 'feat') add('feat', f.ref);
  for (const s of sheet.spells) if (s.ref?.kind === 'spell') add('spell', s.ref);
  return out;
}

/** Whether a setting allows an option of this origin that the GM's Library cannot see. */
function allowsUnseen(content: CharacterContent, ref: SheetRef): boolean {
  const origin = ref.from?.origin ?? 'own';
  if (origin === 'homebrew') return content.mode === 'sharedOwnHomebrew';
  if (origin !== 'own') return false;
  if (content.mode === 'onlyBooks') {
    const book = ref.from?.book;
    return !!book && content.books.some((b) => b.kind === 'book' && b.key === bookKey(book));
  }
  return content.mode !== 'sharedOnly';
}

/** A content finding's id: its option's kind and key (cut to the length ids are kept at). */
const contentId = (kind: SheetOption['kind'], key: string): string =>
  `content.${kind}.${key}`.slice(0, 300);

/** How a class's content finding's id starts, before its key. */
const CLASS_ID = contentId('class', '');

/** The class key a content finding is about, from its id; null for any other finding. */
function contentClassKey(finding: Finding): string | null {
  return finding.id.startsWith(CLASS_ID) ? finding.id.slice(CLASS_ID.length) : null;
}

/**
 * The findings for a sheet's options outside a content set. `sharedBy` names the player whose
 * sheet the GM is reading; absent, the sheet is read where it was made, so every option outside
 * the set is a finding.
 */
export function contentFindings(
  options: readonly SheetOption[],
  opts: { keys: ContentKeys; content: CharacterContent; sharedBy?: string | undefined },
): Finding[] {
  const out: Finding[] = [];
  for (const { kind, ref } of options) {
    if (opts.keys[kind].has(ref.key)) continue;
    const id = contentId(kind, ref.key);
    if (opts.sharedBy !== undefined && allowsUnseen(opts.content, ref)) {
      const who = `${opts.sharedBy}’s`;
      const book = ref.from?.book;
      out.push({
        id,
        kind: 'uncheckedContent',
        about: ref.name,
        rules:
          ref.from?.origin === 'homebrew'
            ? `From ${who} own homebrew: not checked.`
            : book
              ? `From ${who} own copy of ${book}: not checked.`
              : `From ${who} own content: not checked.`,
        outside: false,
      });
      continue;
    }
    out.push({
      id,
      kind: 'outsideContent',
      about: ref.name,
      rules: `A ${kind} that is not in this campaign’s Player Character Content.`,
      outside: true,
    });
  }
  return out;
}

/**
 * The class rules findings with the content findings after them. A class outside the content set
 * is said once: its "not among the classes Trifold checks against" note goes.
 */
export function withContentFindings(
  classFindings: readonly Finding[],
  content: readonly Finding[],
): Finding[] {
  const classKeys = new Set(
    content.map(contentClassKey).filter((key): key is string => key !== null),
  );
  return [
    ...classFindings.filter(
      (f) => f.kind !== 'unknownClass' || !classKeys.has(normalizeKey(f.about)),
    ),
    ...content,
  ];
}
