import {
  ABILITY_NAMES,
  ABILITY_SHORT,
  attackBonus,
  attunedCount,
  coinsText,
  damageDice,
  damageKind,
  heldOptions,
  itemPlaces,
  normalizeKey,
  proficiencyLines,
  SKILL_ABILITY,
  SKILL_NAMES,
  type FindingTarget,
  type HitDieLookup,
  type SheetNumbers,
} from '@trifold/rules';
import {
  ABILITIES,
  SKILLS,
  type Character,
  type Sheet,
  type SheetItem,
  type TableNumbers,
} from '@trifold/schema';
import { listFull } from './editorParts';
import { useState } from 'react';
import { Icon } from '../shell/icons';
import { SheetRow } from './LinkedRow';
import { Pips, ResourcesSection } from './Resources';
import { signed } from './fields';
import { d20 } from './sheetRolls';
import { AddPanel, ItemEditor, Unlinked } from './SheetEdit';
import { AttuneButton, AttunedCount, EquipButton } from './rowActions';
import { useAttackWeapons } from './itemFacts';
import { OffNum, ProfMark, RollNum, Section, SetNum } from './sheetParts';
import { storyShown } from './story';
import { SwapButton, SwapEditor, type RowSwap } from './SwapChoice';
import type { SheetActions, SheetResources, SheetRolls } from './useSheetActions';

/**
 * The sheet view's sections (SheetView, ADR 0069; its layout, ADR 0080), as the editor has its
 * own (editorSections): abilities and saves, skills, actions, features, equipment and notes. The
 * spells are in viewSpells. Each draws from the one `ViewApi` the sheet view builds.
 */

/** What every section of the sheet view reads: the character, its numbers and the actions. */
export interface ViewApi extends SheetActions {
  character: Character;
  /** The Trifold sheet; absent for an external character, which has only the table's numbers. */
  sheet: Sheet | undefined;
  n: SheetNumbers | null;
  t: TableNumbers;
  /** A sheet rendered with `resources`: it can be changed. */
  editable: boolean;
  /** The title for a number the class rules do not give; undefined where they do. */
  offAt(t: FindingTarget): string | undefined;
  onEdit: (() => void) | undefined;
  resources: SheetResources | undefined;
  rolls: SheetRolls | undefined;
  away: { heldAt: string | null } | undefined;
  dieOf: HitDieLookup | undefined;
  /** Feature rows whose class choice can be changed on the sheet (ADR 0085), by row id. */
  swaps: ReadonlyMap<string, RowSwap>;
  /** Give to…: an item into a conversation (ADR 0103), while held at a table. */
  give: ((item: SheetItem) => void) | undefined;
  /** How many of a row Give to… can still give; the row's quantity when not given. */
  giveLeft: ((item: SheetItem) => number) | undefined;
}

/** The tab's Add button, in its header (UI guidelines §9). */
export function AddButton({ api, kind }: { api: ViewApi; kind: 'spell' | 'item' }) {
  const { save, adding, setAdding, sheet } = api;
  if (!save) return null;
  const full = sheet && listFull(sheet, kind === 'spell' ? 'spells' : 'equipment');
  return (
    <button
      type="button"
      className="btn small"
      disabled={!!full}
      title={full}
      aria-expanded={adding === kind && !full}
      onClick={() => setAdding(adding === kind ? null : kind)}
    >
      <Icon name="plus" />
      {kind === 'spell' ? 'Add a spell' : 'Add an item'}
    </button>
  );
}

export function ViewAbilities({ api }: { api: ViewApi }) {
  const { sheet, n, t, offAt, roll } = api;
  return (
    <Section
      title="Abilities and saves"
      className="sh-abilities"
      meta={
        n && (
          <span className="sh-kv">
            <span className="k">Proficiency</span>
            <span className="num">
              <SetNum set={n.proficiencyBonus.overridden}>
                {signed(n.proficiencyBonus.value)}
              </SetNum>
            </span>
          </span>
        )
      }
    >
      <div className="sh-abils">
        {ABILITIES.map((a) => {
          const trained = sheet?.saves.includes(a);
          const bonus = t.saves[a];
          return (
            <div key={a} className="sh-abil">
              <span className="sh-abil-name">{ABILITY_NAMES[a]}</span>
              {sheet && n && (
                <>
                  <span className="sh-abil-mod">{signed(n.modifiers[a])}</span>
                  <span className="sh-abil-score">{sheet.abilities[a]}</span>
                </>
              )}
              <span className={`sh-abil-save${trained ? ' trained' : ''}`}>
                <OffNum off={offAt({ type: 'save', ability: a })}>
                  <ProfMark trained={trained ? 'proficient' : undefined} />
                  Save
                </OffNum>
                {bonus === undefined ? (
                  <span className="sh-ro">—</span>
                ) : (
                  <RollNum
                    label={`${ABILITY_NAMES[a]} save`}
                    expression={d20(bonus)}
                    onRoll={roll}
                    set={n?.saves[a].overridden}
                  >
                    {signed(bonus)}
                  </RollNum>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

/** The passive senses, under the skills. */
function ViewPassives({ api }: { api: ViewApi }) {
  const { sheet, n, t } = api;
  return (
    <dl className="sh-mini">
      <div>
        <dt>Passive Perception</dt>
        <dd>
          <SetNum set={n?.passivePerception.overridden}>{t.passives.perception}</SetNum>
        </dd>
      </div>
      <div>
        <dt>Passive Insight</dt>
        <dd>
          <SetNum set={n?.passiveInsight.overridden}>{t.passives.insight}</SetNum>
        </dd>
      </div>
      <div>
        <dt>Passive Investigation</dt>
        <dd>
          <SetNum set={n?.passiveInvestigation.overridden}>{t.passives.investigation}</SetNum>
        </dd>
      </div>
      {!sheet && t.spellSaveDc !== undefined && (
        <div>
          <dt>Spell save DC</dt>
          <dd>{t.spellSaveDc}</dd>
        </div>
      )}
    </dl>
  );
}

export function ViewSkills({ api }: { api: ViewApi }) {
  const { sheet, n, roll } = api;
  return (
    <Section title="Skills" className="sh-skills-sec">
      {sheet && n && (
        <div className="sh-skills">
          {SKILLS.map((s) => {
            const trained = sheet.skills[s];
            return (
              <div key={s} className={`sh-skill${trained ? ' trained' : ''}`}>
                <ProfMark trained={trained} />
                <span className="sh-skill-name">{SKILL_NAMES[s]}</span>
                <span className="sh-skill-ab">{ABILITY_SHORT[SKILL_ABILITY[s]]}</span>
                <RollNum
                  label={`${SKILL_NAMES[s]} check`}
                  expression={d20(n.skills[s].value)}
                  onRoll={roll}
                  set={n.skills[s].overridden}
                >
                  {signed(n.skills[s].value)}
                </RollNum>
              </div>
            );
          })}
        </div>
      )}
      <ViewPassives api={api} />
      {sheet?.otherProficiencies.trim() && (
        <dl className="sh-profs">
          {proficiencyLines(sheet.otherProficiencies).map((p, i) => (
            <div key={i}>
              {p.label && <dt>{p.label}</dt>}
              <dd>{p.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Section>
  );
}

export function ViewActions({ api }: { api: ViewApi }) {
  const { character, sheet, n, t, roll, save, say, latest, resources, rolls, away, dieOf, onEdit } =
    api;
  // A linked weapon's properties, and its mastery when Weapon Mastery names the weapon
  // (docs/CHARACTER-SHEET.md, item 12).
  const weapons = useAttackWeapons(sheet?.attacks ?? [], character.edition);
  const mastered = new Set(
    heldOptions(sheet?.features ?? [], { feature: 'Weapon Mastery', of: 'weapon' }).map((w) =>
      normalizeKey(w),
    ),
  );
  const nothingElse =
    sheet &&
    !sheet.attacks.length &&
    !sheet.spells.length &&
    !sheet.features.length &&
    !sheet.equipment.length;
  return (
    <>
      {sheet && n && sheet.attacks.length > 0 && (
        <Section title="Attacks" className="sh-attacks">
          <div className="sh-atk-cols" aria-hidden="true">
            <span />
            <span>To hit</span>
            <span>Damage</span>
          </div>
          {sheet.attacks.map((a) => {
            const name = a.name || 'Attack';
            const dice = damageDice(a.damage);
            const kind = damageKind(a.damage);
            const weapon = weapons.get(a.id);
            const mastery =
              weapon?.mastery && mastered.has(normalizeKey(weapon.name)) ? weapon.mastery : null;
            const about = [kind, ...(weapon?.properties ?? [])].filter(Boolean).join(' · ');
            return (
              <div key={a.id} className="sh-atk">
                <span className="sh-atk-name">
                  <span className="sh-name">{name}</span>
                  {(about || mastery) && (
                    <span className="sh-subtext">
                      {about}
                      {mastery && (
                        <>
                          {about && ' · '}
                          <span
                            className="sh-mastery"
                            {...(mastery.text ? { title: mastery.text } : {})}
                          >
                            Mastery: {mastery.name}
                          </span>
                        </>
                      )}
                    </span>
                  )}
                </span>
                <RollNum label={`${name} attack`} expression={d20(attackBonus(a, n))} onRoll={roll}>
                  {signed(attackBonus(a, n))}
                </RollNum>
                {dice ? (
                  <RollNum label={`${name} damage`} expression={dice} onRoll={roll} dice>
                    {dice}
                  </RollNum>
                ) : (
                  <span className="sh-ro dice">{a.damage || '—'}</span>
                )}
              </div>
            );
          })}
        </Section>
      )}
      {sheet && resources && save && (
        <ResourcesSection
          sheet={sheet}
          latest={() => latest() ?? sheet}
          edition={character.edition}
          onChange={save}
          {...(resources.onHeal ? { onHeal: resources.onHeal } : {})}
          // Away from a table, a hit die and a long rest change the sheet's own HP (ADR 0090).
          {...(away && !away.heldAt ? { hpAway: t.maxHp } : {})}
          // Held at a table, HP is the table's: a hit die spent here would heal nothing.
          {...(away?.heldAt && !resources.onHeal
            ? {
                spendOff: `Spend hit dice from the campaign’s Sheets tab while at the table in ${away.heldAt}`,
              }
            : {})}
          onSaid={say}
          actor={rolls?.actor ?? character.name}
          {...(rolls?.actorId ? { actorId: rolls.actorId } : {})}
          {...(dieOf ? { dieOf } : {})}
        />
      )}
      {nothingElse && (
        <div className="sh-empty">
          <p>
            {onEdit
              ? 'No attacks, spells, features or equipment yet.'
              : 'Nothing else on this sheet yet.'}
          </p>
          {onEdit && (
            <button type="button" className="btn small" onClick={onEdit}>
              <Icon name="pencil" />
              Add in Edit
            </button>
          )}
        </div>
      )}
      {!sheet && (
        <div className="sh-empty">
          <p>
            {character.sheetUrl
              ? 'The rest of this sheet is at its link.'
              : 'This character keeps only the numbers the table needs.'}
          </p>
        </div>
      )}
    </>
  );
}

export function ViewFeatures({ api, sheet }: { api: ViewApi; sheet: Sheet }) {
  const { save, setFeatureUsed, swaps, character } = api;
  // The row whose choice is being changed (ADR 0085), if any.
  const [swapping, setSwapping] = useState<string | null>(null);
  return (
    <Section title="Features and traits" solo className="sh-feats">
      <div className="sh-flow">
        {sheet.features.map((f) => (
          <SheetRow
            key={f.id}
            name={f.name || 'Feature'}
            sheetRef={f.ref}
            text={f.text}
            after={
              <>
                {f.from && <span className="sh-src">{f.from}</span>}
                {f.uses && (
                  <Pips
                    label={`${f.name || 'Feature'} use`}
                    max={f.uses.max}
                    used={f.uses.used}
                    onChange={save && ((used) => setFeatureUsed(f.id, used))}
                  />
                )}
              </>
            }
            actions={
              save &&
              swaps.get(f.id) && (
                <SwapButton
                  name={f.name}
                  swap={swaps.get(f.id)!.swap}
                  open={swapping === f.id}
                  onToggle={() => setSwapping(swapping === f.id ? null : f.id)}
                />
              )
            }
            below={
              save &&
              swapping === f.id &&
              swaps.get(f.id) && (
                <SwapEditor
                  character={character}
                  sheet={sheet}
                  row={swaps.get(f.id)!}
                  onDone={() => setSwapping(null)}
                />
              )
            }
          />
        ))}
      </div>
    </Section>
  );
}

export function ViewEquipment({ api, sheet }: { api: ViewApi; sheet: Sheet }) {
  const {
    save,
    editing,
    editingItem,
    setEditingItem,
    needAttune,
    toggle,
    removeFrom,
    unlinked,
    patchItem,
    adding,
    setAdding,
    addItem,
    placeOf,
    setItemUsed,
    give,
    giveLeft,
  } = api;
  // Grouped by where each item is kept: on the character first, then each place by name.
  const { places, suggestions: allPlaces } = itemPlaces(sheet.equipment, editing);
  const attuned = attunedCount(sheet);
  const attunable = sheet.equipment.some((i) => i.attunement || i.attuned || needAttune.has(i.id));
  const row = (item: SheetItem) => {
    const name = item.name || 'Item';
    const canAttune = item.attunement || item.attuned || needAttune.has(item.id);
    return (
      <SheetRow
        key={item.id}
        name={name}
        sheetRef={item.ref}
        after={
          <>
            {item.quantity !== 1 && <span className="sh-qty">×{item.quantity}</span>}
            {item.uses && (
              <Pips
                label={`${name} charge`}
                max={item.uses.max}
                used={item.uses.used}
                onChange={save && ((used) => setItemUsed(item.id, used))}
              />
            )}
            {/* Where nothing can be changed, say it in words. */}
            {!save && item.equipped && <span className="sh-tag">equipped</span>}
            {!save && item.attuned && <span className="sh-tag">attuned</span>}
          </>
        }
        actions={
          save && (
            <>
              <EquipButton
                name={name}
                equipped={!!item.equipped}
                onToggle={() => toggle(item.id, 'equipped')}
              />
              <AttuneButton
                name={name}
                attuned={!!item.attuned}
                canAttune={canAttune}
                onToggle={() => toggle(item.id, 'attuned')}
              />
              {give && (giveLeft ? giveLeft(item) : item.quantity) > 0 && (
                <button
                  type="button"
                  className="chrome-btn xs"
                  aria-label={`Give ${name} to…`}
                  title="Give to someone in a conversation: it leaves your sheet when they take it"
                  onClick={() => give(item)}
                >
                  <Icon name="send" />
                </button>
              )}
              <button
                type="button"
                className="chrome-btn xs"
                aria-pressed={editingItem === item.id}
                aria-label={`Change ${name}`}
                title="Change its name, how many, where it is kept or its charges"
                onClick={() => setEditingItem(editingItem === item.id ? null : item.id)}
              >
                <Icon name="pencil" />
              </button>
              <button
                type="button"
                className="chrome-btn xs"
                aria-label={`Remove ${name}`}
                title="Remove from the sheet"
                onClick={() => removeFrom('equipment', item.id, name)}
              >
                <Icon name="close" />
              </button>
            </>
          )
        }
        below={
          save &&
          editingItem === item.id && (
            <>
              <Unlinked was={unlinked?.id === item.id && !item.ref ? unlinked.was : null} />
              <ItemEditor
                item={item}
                places={allPlaces}
                onChange={(patch) => patchItem(item.id, patch)}
                onDone={() => setEditingItem(null)}
              />
            </>
          )
        }
      />
    );
  };
  return (
    <Section
      title="Equipment"
      solo
      className="sh-gear"
      meta={
        <>
          <AddButton api={api} kind="item" />
          {coinsText(sheet) && (
            <span className="sh-kv">
              <span className="k">Coins</span>
              <span className="num">{coinsText(sheet)}</span>
            </span>
          )}
          {attunable && <AttunedCount attuned={attuned} explain />}
        </>
      }
    >
      {adding === 'item' && !listFull(sheet, 'equipment') && (
        <AddPanel kind="item" onAdd={addItem} onClose={() => setAdding(null)} />
      )}
      {sheet.equipment.length === 0 && (
        <p className="muted small">No equipment on this sheet yet.</p>
      )}
      {places.map((place) => {
        const items = sheet.equipment.filter((i) => placeOf(i) === place);
        return (
          <div key={place || 'on-you'} className="sh-place" data-testid="item-place">
            {/* Always named, so where things are kept is plain before any place is set. */}
            <h4 className="sh-place-head">
              {place || 'On you'}
              <span className="sh-lvl-count">{items.length}</span>
            </h4>
            <div className="sh-flow">{items.map(row)}</div>
          </div>
        );
      })}
    </Section>
  );
}

/**
 * The Character tab: who the character is, each part written by the player, then the notes. The
 * story is on the sheet and a shared sheet shows it to the GM; the notes never leave the player.
 */
export function ViewCharacter({ character }: { character: Character }) {
  const story = storyShown(character.sheet);
  const notes = character.notes.trim();
  return (
    <>
      {story.length > 0 && (
        <Section title="Character" solo className="sh-story-sec">
          <dl className="sh-story">
            {story.map((p) => (
              <div key={p.key}>
                <dt>{p.label}</dt>
                <dd>{p.text}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {notes && (
        <Section
          title="Notes"
          className="sh-notes-sec"
          meta={<span className="sh-subtext">Only you see these</span>}
        >
          <p className="sh-notes">{character.notes}</p>
        </Section>
      )}
    </>
  );
}
