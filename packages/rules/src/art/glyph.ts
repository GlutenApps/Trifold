/**
 * Glyph selection for generated tokens (DESIGN.md §6.8, DATA-FORMATS.md §6). Pure lookups over
 * the mapping tables in resources/icons/mapping.json; the caller checks the result against the
 * fetched icon set and logs misses.
 */

export interface IconTableSet {
  creatureType: Record<string, string>;
  /** The tag in a creature type's brackets (`goblinoid` in `humanoid (goblinoid)`), any case. */
  typeTags: Record<string, string>;
  /** Creature words: species, monsters, animals. */
  nameKeywords: Record<string, string>;
  /** Role and occupation words (`warrior`, `captain`, `swarm`), used when no creature word is. */
  roleKeywords: Record<string, string>;
  /** Word → replacement; an empty replacement drops the word (`dire`, `young`, …). */
  synonyms: Record<string, string>;
}

/**
 * How a glyph was picked: a creature word in the name, one after synonyms, the type's tag, a
 * role word, or the creature type's default (the generic icon).
 */
export type GlyphVia = 'keyword' | 'synonym' | 'tag' | 'role' | 'type';

export interface GlyphMatch {
  icon: string;
  via: GlyphVia;
}

// Not normalizeKey: hyphens stay because mapping keywords use them ("half-orc") and
// containsWord treats a hyphen as a word boundary. Accents fold the same way.
function fold(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

function clean(text: string): string {
  return text
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalize(name: string): string {
  return clean(fold(name).replace(/\[.*?\]|\(.*?\)/g, ' '));
}

/** The words in a type's brackets: `humanoid (goblinoid)` → `goblinoid`, '' without any. */
function typeTag(type: string): string {
  const tags = [...fold(type).matchAll(/\((.*?)\)/g)].map((m) => m[1] ?? '');
  return clean(tags.join(' '));
}

function escape(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface Keyword {
  key: string;
  icon: string;
  pattern: RegExp;
}

/** Longest keyword first so "hobgoblin" beats "goblin" and "sea hag" beats "hag". */
function compile(table: Record<string, string>): Keyword[] {
  return Object.entries(table)
    .filter(([, icon]) => icon)
    .map(([key, icon]) => {
      const word = clean(fold(key));
      return { key: word, icon, pattern: new RegExp(`(^|[\\s-])${escape(word)}(s|es)?($|[\\s-])`) };
    })
    .sort((a, b) => b.key.length - a.key.length);
}

/**
 * The first keyword (longest first) found as a whole word, plural or not. Of keywords the same
 * length, the one further right wins: the head word, so "Warhorse Skeleton" is a skeleton.
 */
function findKeyword(text: string, keywords: readonly Keyword[]): Keyword | null {
  let best: Keyword | null = null;
  let bestAt = -1;
  for (const keyword of keywords) {
    if (best && keyword.key.length < best.key.length) break;
    const found = keyword.pattern.exec(text);
    if (found && found.index > bestAt) {
      best = keyword;
      bestAt = found.index;
    }
  }
  return best;
}

interface Compiled {
  creatureType: Keyword[];
  typeTags: Keyword[];
  nameKeywords: Keyword[];
  roleKeywords: Keyword[];
  synonyms: Array<{ pattern: RegExp; replacement: string }>;
}

const compiled = new WeakMap<IconTableSet, Compiled>();

/** Each table set's patterns, built once: a page of rows asks for hundreds of glyphs. */
function compiledFor(tables: IconTableSet): Compiled {
  let out = compiled.get(tables);
  if (!out) {
    out = {
      creatureType: compile(tables.creatureType),
      typeTags: compile(tables.typeTags),
      nameKeywords: compile(tables.nameKeywords),
      roleKeywords: compile(tables.roleKeywords),
      synonyms: Object.keys(tables.synonyms)
        .sort((a, b) => b.length - a.length)
        .map((word) => ({
          pattern: new RegExp(`(?<=[\\s-])${escape(word)}(s|es)?(?=[\\s-])`, 'g'),
          replacement: tables.synonyms[word] ?? '',
        })),
    };
    compiled.set(tables, out);
  }
  return out;
}

function replaceSynonyms(normalized: string, synonyms: Compiled['synonyms']): string {
  let out = ` ${normalized} `;
  for (const { pattern, replacement } of synonyms) out = out.replace(pattern, replacement);
  return out.replace(/\s+/g, ' ').trim();
}

/** Applies the synonym table: blanked words are removed, others replaced. */
export function applySynonyms(name: string, synonyms: Record<string, string>): string {
  return replaceSynonyms(
    normalize(name),
    compiledFor({
      creatureType: {},
      typeTags: {},
      nameKeywords: {},
      roleKeywords: {},
      synonyms,
    }).synonyms,
  );
}

/**
 * A monster's whole type as its stat block writes it, the tag in brackets: `humanoid` and
 * `goblinoid` → `humanoid (goblinoid)`. What `glyphForCreature` reads the tag from.
 */
export function creatureTypeText(type: string | null | undefined, subtype?: string | null): string {
  const t = (type ?? '').trim();
  const sub = (subtype ?? '').trim();
  return sub ? `${t} (${sub})`.trim() : t;
}

/**
 * Creature chain: creature words in the name → the same after synonyms → the tag in the type's
 * brackets → role words in the name (also after synonyms) → the creature type's default. A
 * creature word beats a role word ("Goblin Warrior" is a goblin, "Hunter Shark" a shark), and the
 * type's tag says more than a role. Returns null when nothing matches so the caller can log the
 * miss. `type` is the whole type, tag included (`creatureTypeText`).
 */
export function glyphForCreature(
  creature: { name: string; type?: string | null },
  tables: IconTableSet,
): GlyphMatch | null {
  const c = compiledFor(tables);
  const name = normalize(creature.name);
  const byName = findKeyword(name, c.nameKeywords);
  if (byName) return { icon: byName.icon, via: 'keyword' };
  const replaced = replaceSynonyms(name, c.synonyms);
  if (replaced !== name) {
    const bySynonym = findKeyword(replaced, c.nameKeywords);
    if (bySynonym) return { icon: bySynonym.icon, via: 'synonym' };
  }
  const rawType = creature.type ?? '';
  const tag = typeTag(rawType);
  if (tag) {
    const byTag = findKeyword(tag, c.typeTags);
    if (byTag) return { icon: byTag.icon, via: 'tag' };
  }
  const byRole = findKeyword(name, c.roleKeywords) ?? findKeyword(replaced, c.roleKeywords);
  if (byRole) return { icon: byRole.icon, via: 'role' };
  const type = normalize(rawType);
  const byType = type ? findKeyword(type, c.creatureType) : null;
  return byType ? { icon: byType.icon, via: 'type' } : null;
}

/** Every distinct icon name a table set refers to (for build-time verification). */
export function iconNamesIn(tables: IconTableSet): Set<string> {
  const names = new Set<string>();
  for (const table of [
    tables.creatureType,
    tables.typeTags,
    tables.nameKeywords,
    tables.roleKeywords,
  ]) {
    for (const icon of Object.values(table)) if (icon) names.add(icon);
  }
  return names;
}
