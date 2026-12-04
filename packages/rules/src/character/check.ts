import type {
  Ability,
  CharacterBuild,
  CharacterEdition,
  FindingApproval,
  Sheet,
} from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import { spellSlots, type ClassOption } from './build2024';
import { SUBCLASS_FEATURE_2014, spellSlots2014 } from './build2014';
import { ABILITY_NAMES, characterLevel, classLine, deriveSheet, scoreModifier } from './derive';
import type { SubclassOption } from './levelUp';
import { multiclassSlots } from './multiclass';

/**
 * The rules check (ADR 0085): a character's sheet compared with its classes' definitions, for
 * what the class rules do not give. Pure, and it never changes the sheet: the sheet shows each
 * finding in red as Outside of class rules, and the player (or, later, the GM) keeps it as it is.
 * A class with no definition is a note, not a finding: its checks are skipped.
 */

export interface CheckDefinitions {
  classes: readonly ClassOption[];
  subclasses: readonly SubclassOption[];
}

export type FindingKind =
  | 'hitPoints'
  | 'save'
  | 'slots'
  | 'subclassLevel'
  | 'missingFeatures'
  | 'laterFeature'
  | 'unknownClass'
  /** More ability score improvements or feats in the build log than its classes give (item 4c). */
  | 'improvements'
  /** An option not in the campaign's Player Character Content (ADR 0086, `contentCheck.ts`). */
  | 'outsideContent'
  /** A player's own option the GM's Library cannot read (ADR 0086). */
  | 'uncheckedContent';

/** The number on the sheet a finding is about, so the sheet can mark it. */
export type FindingTarget =
  { type: 'maxHp' } | { type: 'save'; ability: Ability } | { type: 'slots' };

export interface Finding {
  /** Stable while the sheet says the same thing, so a finding kept as it is stays kept. */
  id: string;
  kind: FindingKind;
  /** What it is about, short: "Max HP 70", "Wisdom save". */
  about: string;
  /** What the class rules give, as a sentence. */
  rules: string;
  /** False for a note (a class with no definition): unchecked, not outside the rules. */
  outside: boolean;
  target?: FindingTarget;
}

const ABILITIES: readonly Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

/**
 * Class features that are a choice or a heading rather than something a sheet lists by that
 * name: a sheet names what was chosen (a fighting style's feat, the expertise skills).
 */
const NOT_LISTED =
  /^(ability score improvements?|epic boon|spellcasting|pact magic|.* subclass(es)?|subclass features?|hit points|proficiencies|equipment|fighting style|weapon mastery|expertise|metamagic|mystic arcanum|eldritch invocations?|pact boon|magical secrets)$/i;

const signed = (n: number) => (n >= 0 ? `+${n}` : `−${-n}`);
const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
const andList = (xs: readonly string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** Edits between two short strings, for names the SRD text misspells ("Studdied Attacks"). */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const here = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = here;
    }
  }
  return row[b.length]!;
}

/** The same feature name, allowing a typo or two in a long one. */
function sameName(a: string, b: string): boolean {
  if (a === b) return true;
  const allowed = Math.min(a.length, b.length) >= 8 ? 2 : Math.min(a.length, b.length) >= 5 ? 1 : 0;
  return allowed > 0 && distance(a, b) <= allowed;
}

/**
 * The sheet lists a feature: by its name, a longer name that starts with it, or a near miss. A
 * part of a feature ("Channel Divinity: Turn Undead") may be listed by the part's name alone.
 */
function listed(sheetKeys: readonly string[], name: string): boolean {
  const names = [name, ...(name.includes(':') ? [name.slice(name.lastIndexOf(':') + 1)] : [])];
  return names.some((n) => {
    const key = normalizeKey(n);
    return !!key && sheetKeys.some((k) => sameName(k, key) || k.startsWith(`${key} `));
  });
}

/** A sheet's class row's definition, by its record's key or its name (Level up uses it too). */
export function findClass(
  c: Pick<Sheet['classes'][number], 'name' | 'ref'>,
  defs: Pick<CheckDefinitions, 'classes'>,
): ClassOption | undefined {
  const keys = [c.ref?.key, normalizeKey(c.name)].filter((k): k is string => !!k);
  return defs.classes.find((o) => keys.includes(o.key) || keys.includes(normalizeKey(o.name)));
}

/** A class's subclass by the name a sheet gives it; a name in brackets may be left off. */
export function findSubclass(
  cls: Pick<ClassOption, 'name'>,
  name: string,
  defs: Pick<CheckDefinitions, 'subclasses'>,
): SubclassOption | undefined {
  const key = normalizeKey(name);
  if (!key) return undefined;
  return defs.subclasses.find(
    (s) => normalizeKey(s.of) === normalizeKey(cls.name) && normalizeKey(s.name) === key,
  );
}

/**
 * Hit points a sheet's features add on top of the classes (the most they can): +2 a level for
 * a Tough-like feat, +1 a level and a little more for Dwarven Toughness or Draconic Resilience.
 */
function hitPointAllowance(sheet: Sheet, level: number): number {
  let extra = 0;
  for (const f of sheet.features) {
    const text = `${f.name}. ${f.text ?? ''}`;
    if (/^tough$/i.test(f.name.trim()) || /twice your (?:character )?level/i.test(text)) {
      extra += 2 * level;
    } else if (
      /\b(toughness|resilience)\b/i.test(f.name) ||
      /hit point maximum increases by \d+[^.]*\b(whenever|again)\b/i.test(text)
    ) {
      extra += level + 3;
    }
  }
  return extra;
}

/** Saves the sheet's features give proficiency in, and how many they let the player pick. */
function savesGranted(sheet: Sheet): { abilities: Set<Ability>; picks: number } {
  const abilities = new Set<Ability>();
  let picks = 0;
  for (const f of sheet.features) {
    const sentences = `${f.text ?? ''}`.split(/(?<=\.)\s+/);
    let named = false;
    for (const s of sentences) {
      if (!/proficiency in [^.]*saving throws?|saving throw proficiency/i.test(s)) continue;
      if (/all saving throws/i.test(s)) {
        ABILITIES.forEach((a) => abilities.add(a));
        named = true;
        continue;
      }
      const here = ABILITIES.filter((a) => new RegExp(ABILITY_NAMES[a], 'i').test(s));
      here.forEach((a) => abilities.add(a));
      if (here.length) named = true;
      else picks += 1;
    }
    if (!named && /^resilient\b/i.test(f.name.trim())) picks += 1;
  }
  return { abilities, picks };
}

function slotsText(slots: readonly number[]): string {
  const parts = slots.flatMap((n, i) => (n > 0 ? [`${n} ${ordinal(i + 1)}`] : []));
  return parts.length ? parts.join(', ') : 'none';
}

const trimmed = (slots: readonly number[]) => {
  const out = [...slots];
  while (out.length && !out[out.length - 1]) out.pop();
  return out;
};

/**
 * What a sheet has that its classes' rules do not give, with a note for each class Trifold has
 * no definition for. Nothing when there are no definitions at all (the SRD switched off).
 */
export function checkSheet(
  sheet: Sheet,
  defs: CheckDefinitions,
  edition: CharacterEdition,
  /** The build log, for the count of ability score improvements or feats (ADR 0085 item 4c). */
  build?: CharacterBuild,
): Finding[] {
  if (!defs.classes.length) return [];
  const out: Finding[] = [];
  const rows = sheet.classes.filter((c) => c.name.trim());
  if (!rows.length) return [];
  const matched = rows.map((c) => ({ row: c, cls: findClass(c, defs) }));

  for (const { row, cls } of matched) {
    if (cls) continue;
    out.push({
      id: `unknown.${normalizeKey(row.name)}`,
      kind: 'unknownClass',
      about: row.name.trim(),
      rules: 'Not among the classes Trifold checks against, so its class rules are not checked.',
      outside: false,
    });
  }
  const known = matched.filter(
    (m): m is { row: Sheet['classes'][number]; cls: ClassOption } => !!m.cls,
  );
  const allKnown = known.length === matched.length;
  const level = characterLevel(sheet);
  const con = scoreModifier(sheet.abilities.con);
  const line = classLine({ classes: rows.map((r) => ({ ...r, subclass: '' })) });

  // Hit points: between every later level's 1 and every level's maximum, with Constitution.
  if (allKnown) {
    let max = 0;
    let min = 0;
    known.forEach(({ row, cls }, i) => {
      for (let l = 1; l <= row.level; l += 1) {
        const first = i === 0 && l === 1;
        max += cls.hitDie + con;
        min += first ? Math.max(1, cls.hitDie + con) : Math.max(1, 1 + con);
      }
    });
    max += hitPointAllowance(sheet, level);
    const hp = deriveSheet(sheet).maxHp.value;
    const withCon = `Constitution ${signed(con)}`;
    if (hp > max) {
      out.push({
        id: `hp.${hp}.${max}`,
        kind: 'hitPoints',
        about: `Max HP ${hp}`,
        rules: `A ${line} with ${withCon} has at most ${max}.`,
        outside: true,
        target: { type: 'maxHp' },
      });
    } else if (hp < min) {
      out.push({
        id: `hp.${hp}.${min}`,
        kind: 'hitPoints',
        about: `Max HP ${hp}`,
        rules: `A ${line} with ${withCon} has at least ${min}.`,
        outside: true,
        target: { type: 'maxHp' },
      });
    }
  }

  // Saves come from the first class only; features can add more.
  const first = matched[0];
  if (first?.cls && first.cls.saves.length) {
    const classSaves = first.cls.saves;
    const granted = savesGranted(sheet);
    let picks = granted.picks;
    const names = andList(classSaves.map((a) => ABILITY_NAMES[a]));
    for (const a of ABILITIES) {
      if (!sheet.saves.includes(a) || classSaves.includes(a) || granted.abilities.has(a)) continue;
      if (picks > 0) {
        picks -= 1;
        continue;
      }
      out.push({
        id: `save.${a}`,
        kind: 'save',
        about: `${ABILITY_NAMES[a]} save`,
        rules: `Proficiency a ${first.cls.name} does not give: its saves are ${names}.`,
        outside: true,
        target: { type: 'save', ability: a },
      });
    }
    for (const a of classSaves) {
      if (sheet.saves.includes(a)) continue;
      out.push({
        id: `save-missing.${a}`,
        kind: 'save',
        about: `${ABILITY_NAMES[a]} save`,
        rules: `Not proficient, though every ${first.cls.name} is: its saves are ${names}.`,
        outside: true,
        target: { type: 'save', ability: a },
      });
    }
  }

  // Spell slots: one class's own table, or the multiclass rules for several.
  if (known.length === 1 && rows.length === 1) {
    const { row, cls } = known[0]!;
    const base = spellSlots(cls, row.level);
    let expected = trimmed(edition === '2014' ? spellSlots2014(cls, row.level, base) : base);
    // A class with no slots of its own may cast through its subclass, when the book says how.
    const subclass = findSubclass(cls, row.subclass.trim(), defs);
    const subclassSlots = expected.length ? undefined : subclass?.slots;
    if (subclassSlots) expected = trimmed(subclassSlots(row.level));
    const have = trimmed(sheet.slots);
    // Otherwise a subclass or an item may still give slots: they are not checked.
    if (expected.length && expected.join(',') !== have.join(',')) {
      const who = subclassSlots && subclass ? `${subclass.name} ${cls.name}` : cls.name;
      out.push({
        id: `slots.${have.join('-')}`,
        kind: 'slots',
        about: 'Spell slots',
        rules: `A ${who} ${row.level} has ${slotsText(expected)}; the sheet has ${slotsText(have)}.`,
        outside: true,
        target: { type: 'slots' },
      });
    }
  } else if (known.length > 1 && known.length === rows.length) {
    // Several classes, all known (ADR 0085 item 6): the multiclass rules.
    const expected = trimmed(
      multiclassSlots(
        known.map(({ row, cls }) => ({ cls, level: row.level })),
        edition === '2014' ? '2014' : '2024',
      ),
    );
    const have = trimmed(sheet.slots);
    if (expected.length && expected.join(',') !== have.join(',')) {
      const who = known.map(({ row, cls }) => `${cls.name} ${row.level}`).join(' / ');
      out.push({
        id: `slots.${have.join('-')}`,
        kind: 'slots',
        about: 'Spell slots',
        rules: `A ${who} has ${slotsText(expected)}; the sheet has ${slotsText(have)}.`,
        outside: true,
        target: { type: 'slots' },
      });
    }
  }

  const sheetKeys = sheet.features
    .filter((f) => f.ref?.kind !== 'feat')
    .map((f) => normalizeKey(f.name))
    .filter(Boolean);

  for (const { row, cls } of known) {
    // A subclass taken before its level.
    const subclassName = row.subclass.trim();
    if (subclassName && cls.subclassLevel && row.level < cls.subclassLevel) {
      out.push({
        id: `subclass.${normalizeKey(cls.name)}.${normalizeKey(subclassName)}.${row.level}`,
        kind: 'subclassLevel',
        about: subclassName,
        rules: `A ${cls.name} chooses a subclass at level ${cls.subclassLevel}; this one is level ${row.level}.`,
        outside: true,
      });
    }

    // Features the levels give that the sheet does not list.
    const subclass = findSubclass(cls, subclassName, defs);
    const due = new Map<string, string>();
    for (let l = 1; l <= row.level; l += 1) {
      const names = [
        ...cls.features(l).map((f) => f.name),
        ...(subclass ? subclass.features(l).map((f) => f.name) : []),
      ];
      for (const name of names) {
        if (NOT_LISTED.test(name.trim()) || SUBCLASS_FEATURE_2014.test(name.trim())) continue;
        due.set(normalizeKey(name), name.trim());
      }
    }
    const missing = [...due.entries()].filter(([, name]) => !listed(sheetKeys, name));
    if (missing.length) {
      out.push({
        id: `missing.${normalizeKey(cls.name)}.${missing.map(([k]) => k).join('+')}`.slice(0, 300),
        kind: 'missingFeatures',
        about: `${cls.name} features`,
        rules: `Not on the sheet: ${andList(missing.map(([, n]) => n))}. A ${cls.name} ${row.level} has ${missing.length === 1 ? 'it' : 'them'}.`,
        outside: true,
      });
    }
  }

  // A class feature from a later level than the class has, by its exact name.
  const earliest = new Map<string, { name: string; cls: ClassOption; level: number }>();
  const dueSomewhere = new Set<string>();
  for (const { row, cls } of known) {
    const subclass = findSubclass(cls, row.subclass.trim(), defs);
    for (let l = 1; l <= 20; l += 1) {
      const names = [
        ...cls.features(l).map((f) => f.name),
        ...(subclass ? subclass.features(l).map((f) => f.name) : []),
      ];
      for (const name of names) {
        const key = normalizeKey(name);
        if (!key || NOT_LISTED.test(name.trim())) continue;
        if (l <= row.level) dueSomewhere.add(key);
        else if (!earliest.has(key)) earliest.set(key, { name: name.trim(), cls, level: l });
      }
    }
  }
  const flagged = new Set<string>();
  for (const key of sheetKeys) {
    if (flagged.has(key) || [...dueSomewhere].some((d) => sameName(d, key))) continue;
    const hit = [...earliest.entries()].find(([k]) => sameName(k, key));
    if (!hit) continue;
    flagged.add(key);
    const { name, cls, level: at } = hit[1];
    const have = known.find((k) => k.cls === cls)!.row.level;
    out.push({
      id: `later.${key}.${have}`,
      kind: 'laterFeature',
      about: name,
      rules: `A ${cls.name} feature from level ${at}; this ${cls.name} is level ${have}.`,
      outside: true,
    });
  }

  if (build && allKnown) {
    const counted = improvementsCounted(sheet, build, known);
    if (counted && counted.taken > counted.allowed) {
      const what = (n: number) =>
        `${n} ability score improvement${n === 1 ? '' : 's'} or feat${n === 1 ? '' : 's'}`;
      out.push({
        id: `asi.${counted.taken}.${counted.allowed}`,
        kind: 'improvements',
        about: `${what(counted.taken)} taken`,
        rules: counted.allowed
          ? `The levels in the build log give ${what(counted.allowed)}${counted.at.length ? ` (${andList(counted.at)})` : ''}.`
          : 'The levels in the build log give none.',
        outside: true,
      });
    }
  }

  return out;
}

/**
 * Ability score improvements or feats in a build log against the levels it covers (ADR 0085 item
 * 4c): each level after where the log starts, in its class, counts where that class level is one
 * of the class's ASI levels. Levels before the log (a sheet's at Level up's first use) are not
 * known, so they are not counted either way. Null when a level's class is not among the sheet's.
 */
function improvementsCounted(
  sheet: Sheet,
  build: CharacterBuild,
  known: ReadonlyArray<{ row: Sheet['classes'][number]; cls: ClassOption }>,
): { taken: number; allowed: number; at: string[] } | null {
  const start = build.asImported?.level ?? 1;
  const keys = build.hitPoints.map((_, i) => build.levelClasses?.[i] ?? build.class.key);
  const byKey = (key: string) =>
    known.find(
      (k) =>
        normalizeKey(k.cls.key) === normalizeKey(key) ||
        normalizeKey(k.cls.name) === normalizeKey(key),
    );
  // Each class's level where the log starts: the sheet's level less the levels the log adds.
  const level = new Map<string, number>();
  for (const k of known) {
    const added = keys.filter((key) => byKey(key) === k).length;
    level.set(k.cls.key, k.row.level - added);
  }
  let allowed = 0;
  const at: string[] = [];
  for (const key of keys) {
    const k = byKey(key);
    if (!k) return null;
    const now = (level.get(k.cls.key) ?? 0) + 1;
    level.set(k.cls.key, now);
    if (k.cls.asiLevels.includes(now)) {
      allowed += 1;
      at.push(`${k.cls.name} ${now}`);
    }
  }
  const taken = build.improvements.filter((i) => i.level > start).length;
  return { taken, allowed, at };
}

/** The findings still outside the class rules: those not kept as they are. */
export function outsideClassRules(
  findings: readonly Finding[],
  kept: readonly string[] | undefined,
): Finding[] {
  const keptSet = new Set(kept ?? []);
  return findings.filter((f) => f.outside && !keptSet.has(f.id));
}

/** A GM's answer as the player's Trifold hears it (ADR 0086): no date. */
export type FindingAnswer = Pick<FindingApproval, 'id' | 'answer' | 'auto'>;

/**
 * The rules check's findings sorted for the sheet (ADR 0085, ADR 0086):
 * - `pending`, outside the class rules and unanswered: red;
 * - `declined` by the GM: red, "Declined by your GM";
 * - `approved` by the GM, by hand or automatically: back to the normal colour;
 * - `kept` as they are by the player: only for a character in no campaign, whose player decides;
 * - `notes`: classes that are not checked.
 */
export function reviewFindings(
  findings: readonly Finding[],
  opts: {
    kept?: readonly string[] | undefined;
    approvals?: readonly FindingAnswer[] | undefined;
    /** The character plays in a campaign: its GM answers, and its player's Keep as is does not apply. */
    inCampaign: boolean;
  },
): {
  pending: Finding[];
  declined: Finding[];
  approved: Array<Finding & { auto: boolean }>;
  kept: Finding[];
  notes: Finding[];
} {
  const answers = new Map((opts.approvals ?? []).map((a) => [a.id, a]));
  const keptSet = new Set(opts.inCampaign ? [] : (opts.kept ?? []));
  const out = {
    pending: [] as Finding[],
    declined: [] as Finding[],
    approved: [] as Array<Finding & { auto: boolean }>,
    kept: [] as Finding[],
    notes: [] as Finding[],
  };
  for (const f of findings) {
    if (!f.outside) {
      out.notes.push(f);
      continue;
    }
    const answer = opts.inCampaign ? answers.get(f.id) : undefined;
    if (answer?.answer === 'approved') out.approved.push({ ...f, auto: !!answer.auto });
    else if (answer?.answer === 'declined') out.declined.push(f);
    else if (keptSet.has(f.id)) out.kept.push(f);
    else out.pending.push(f);
  }
  return out;
}

/** A PC's approvals with one finding answered: a new answer replaces the old one. */
export function withAnswer(
  approvals: readonly FindingApproval[] | undefined,
  id: string,
  answer: FindingApproval['answer'],
  at: string,
  auto = false,
): FindingApproval[] {
  return newest([
    ...(approvals ?? []).filter((a) => a.id !== id),
    { id, answer, ...(auto ? { auto: true } : {}), at },
  ]);
}

/** The most answers a card keeps (the schema's limit): the oldest go first. */
export const MAX_APPROVALS = 200;
const newest = (list: FindingApproval[]) => list.slice(-MAX_APPROVALS);

/**
 * Approve automatically (ADR 0086): the findings outside the class rules with no answer yet,
 * approved and marked so; never an option outside the setting. Answered ones keep their answer, so a GM's decline stands. Null when nothing changes.
 */
export function autoApprove(
  findings: readonly Finding[],
  approvals: readonly FindingApproval[] | undefined,
  at: string,
): FindingApproval[] | null {
  const answered = new Set((approvals ?? []).map((a) => a.id));
  // What players build from is the setting's job: an option outside it waits for the GM.
  const fresh = findings.filter(
    (f) => f.outside && f.kind !== 'outsideContent' && !answered.has(f.id),
  );
  if (!fresh.length) return null;
  return newest([
    ...(approvals ?? []),
    ...fresh.map((f) => ({ id: f.id, answer: 'approved' as const, auto: true, at })),
  ]);
}
