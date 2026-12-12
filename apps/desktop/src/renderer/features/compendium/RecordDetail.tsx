import { FormToggle } from '../character/Forms';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { errorMessage, type CompendiumRecord, type Roll } from '@trifold/schema';
import { isCampaignSource, spellRollDice, textOptions } from '@trifold/rules';
import { useRollLogStore } from '../../stores/rollLogStore';
import { InlineConfirm } from '../shell/InlineConfirm';
import { RollReveal, useRollReveal } from '../dice/RollReveal';
import { Icon } from '../shell/icons';
import { compendiumActions, logDiceRoll } from './compendiumRolls';
import { itemTypeName, SCHOOL_NAMES, spellLevelLabel } from './formatting';
import { editionLabel } from '../../format';
import { isOwnRecord, isSharedRecord } from './homebrew';
import { MarkdownView } from './MarkdownView';
import { diffRecords, type DiffLine } from './recordDiff';
import { StatBlock } from './StatBlock';
import { ReplaceInCampaign } from './ReplaceInCampaign';
import { UsedBy } from './UsedBy';
import { SendToGm, ShareToggle } from '../players/SharedTab';
import { SummonableToggle } from '../players/SummonableToggle';
import { UseThisCopy } from './UseThisCopy';

/**
 * One open compendium record (DESIGN.md §6.1): a bar with Back, the edition dropdown, the source
 * citation and Edit (ADR 0035; a record that is not the DM's own is edited as a copy), then the record laid out by kind (monsters as
 * the 2024 stat block). Rolls made from the record land in the shared log through
 * compendiumRolls. A homebrew record also gets the homebrew bar: Edit, Changes from original
 * and Delete (DESIGN.md §6.2).
 */
interface Props {
  record: CompendiumRecord;
  editions: CompendiumRecord[];
  canGoBack: boolean;
  /** The name of the record Back returns to, for its tooltip and accessible name. */
  backTo?: string;
  onBack(): void;
  /** Returns to the results list in a narrow panel, where the list and the record take turns. */
  onBackToResults?(): void;
  onSwitchEdition(record: CompendiumRecord): void;
  onOpenSpell(key: string): void;
  /** Source names by id, used to tell apart editions that come from different sources. */
  sourceNames?: Record<string, string>;
  homebrew?: {
    /** Edit: the DM's own record in place, any other as a copy (ADR 0035). */
    onEdit(): void;
    onRemove(recordId: string): void;
    /** A campaign creature into the Library's homebrew (ADR 0035). */
    onAddToLibrary(): void;
  };
}

/**
 * Edit / Changes from original / Delete on the DM's own records (DESIGN.md §6.2): homebrew, and
 * the open campaign's creatures, which also offer Use in all campaigns (ADR 0035, 0037).
 */
function HomebrewBar({
  record,
  actions,
}: {
  record: CompendiumRecord;
  actions: NonNullable<Props['homebrew']>;
}) {
  const [confirm, setConfirm] = useState(false);
  // 'gone' when the record it was copied from is no longer in the compendium.
  const [diff, setDiff] = useState<DiffLine[] | 'gone' | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const own = isOwnRecord(record);
  const campaignCreature = isCampaignSource(record.sourceId);
  useEffect(() => {
    setConfirm(false);
    setDiff(null);
    setDiffError(null);
  }, [record.id]);
  if (!own) return null;
  const showDiff = async () => {
    if (diff) {
      setDiff(null);
      return;
    }
    setDiffError(null);
    try {
      const original = record.basedOn
        ? await window.trifold.compendium.get(record.basedOn.recordId)
        : null;
      setDiff(original ? diffRecords(original, record) : 'gone');
    } catch (err) {
      // Not read is not the same as gone: say so rather than show nothing.
      setDiffError(`Could not read the original: ${errorMessage(err)}`);
    }
  };
  return (
    <div className="homebrew-bar" data-testid="homebrew-bar">
      <div className="row">
        <button type="button" className="btn primary" onClick={actions.onEdit}>
          <Icon name="pencil" />
          Edit
        </button>
        {record.basedOn && (
          <button type="button" className="btn" onClick={() => void showDiff()}>
            {diff ? 'Hide changes' : 'Changes from original'}
          </button>
        )}
        {campaignCreature && (
          <button
            type="button"
            className="btn"
            title="Copy it into your homebrew for every campaign; this campaign keeps its own"
            onClick={actions.onAddToLibrary}
          >
            <Icon name="plus" />
            Use in all campaigns
          </button>
        )}
        <span className="spacer" />
        {confirm ? (
          <InlineConfirm
            name={record.displayName}
            onConfirm={() => actions.onRemove(record.id)}
            onKeep={() => setConfirm(false)}
          />
        ) : (
          <button
            type="button"
            className="chrome-btn danger"
            aria-label={`Delete ${record.displayName}`}
            title={
              campaignCreature ? 'Delete this campaign creature' : 'Delete this homebrew record'
            }
            onClick={() => setConfirm(true)}
          >
            <Icon name="trash" />
          </button>
        )}
      </div>
      {diffError && (
        <p className="banner error" role="alert">
          {diffError}
        </p>
      )}
      {diff && (
        <div className="diff" data-testid="record-diff">
          {diff === 'gone' ? (
            <p className="muted small">The original is no longer in the compendium.</p>
          ) : diff.length === 0 ? (
            <p className="muted small">No changes from the original.</p>
          ) : (
            <dl className="sb-details">
              {diff.map((l) => (
                <div key={l.field} className="dl-row">
                  <dt>{l.field}</dt>
                  <dd>
                    <span className="diff-from">{l.from}</span> →{' '}
                    <span className="diff-to">{l.to}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}

const BULLET = /^\s*[*-]\s+/;

/**
 * Record text as paragraphs. A paragraph whose lines are bullets (`* ` or `- `, as the SRD
 * conditions and some spell text are written) becomes a list, with any first unbulleted line
 * as its lead; everything else is shown as written.
 */
function Text({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n{2,}/).map((p, i) => {
        const lines = p.split('\n');
        const bullets = lines.filter((l) => BULLET.test(l));
        if (bullets.length === 0 || bullets.length < lines.length - 1) return <p key={i}>{p}</p>;
        const lead = lines.find((l) => !BULLET.test(l));
        return (
          <Fragment key={i}>
            {lead && <p>{lead}</p>}
            <ul>
              {bullets.map((l, j) => (
                <li key={j}>{l.replace(BULLET, '')}</li>
              ))}
            </ul>
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * The `<roll>` entries of a spell, item, feat or trait as pills that roll into the shared log. A
 * cantrip's roll levels are the caster's (`cantrip`): "character level 5", not a slot.
 */
function RollPills({
  actor,
  rolls,
  cantrip = false,
}: {
  actor: string;
  rolls: Roll[];
  cantrip?: boolean;
}) {
  if (rolls.length === 0) return null;
  return (
    <p className="roll-pills">
      {rolls.map((r, i) => {
        const at = cantrip ? 'character level' : 'level';
        const label = `${r.description ?? 'Roll'}${r.level ? ` (${at} ${r.level})` : ''}`;
        // A book's SPELL (or %0) is the caster's modifier; with no caster here it is said in
        // words and the dice roll alone (ADR 0089).
        const { dice, leftOut } = spellRollDice(r.dice, null);
        const shown = leftOut ? `${dice} + spellcasting modifier` : dice;
        return (
          <button
            key={i}
            type="button"
            className="badge roll clickable"
            title={`Roll ${dice}${leftOut ? ', without a caster’s modifier' : ''}`}
            onClick={() => void logDiceRoll(actor, label, dice)}
          >
            {label}: {shown}
          </button>
        );
      })}
    </p>
  );
}

/** The newest roll made from this record, so a click shows its result without opening Dice. */
function LastRoll({ actor }: { actor: string }) {
  const last = useRollLogStore(
    (s) => s.entries.find((e) => e.source === 'compendium' && e.actor === actor) ?? null,
  );
  const reveal = useRollReveal(last);
  if (!last) return null;
  return (
    <output className="detail-last-roll" aria-live="polite" data-testid="detail-last-roll">
      <RollReveal entry={last} reveal={reveal} className="last-roll-total" />
      <span className={`muted small reveal-detail${reveal.settled ? ' settled' : ''}`}>
        {last.label}
        {reveal.settled && last.faces ? ` · ${last.faces}` : ''}
      </span>
    </output>
  );
}

function Rows({ rows }: { rows: Array<[string, string | undefined | null]> }) {
  return (
    <dl className="sb-details">
      {rows
        .filter((r): r is [string, string] => Boolean(r[1]))
        .map(([k, v]) => (
          <div key={k} className="dl-row">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
    </dl>
  );
}

/** A record's text as the compendium shows it, without the bar above it (a sheet's linked rows use it). */
export function RecordBody({
  record,
  onOpenSpell,
  classes = true,
  rolls,
}: {
  record: CompendiumRecord;
  onOpenSpell(key: string): void;
  /**
   * A spell's class list. A sheet leaves it out: the spell is already the character's, and a full
   * compendium's list (every class and subclass in every book) runs to a paragraph.
   */
  classes?: boolean;
  /** Which of a spell's rolls to offer: a sheet offers only the levels its character can cast. */
  rolls?(all: readonly Roll[]): Roll[];
}) {
  const actions = useMemo(
    () => (record.kind === 'monster' ? compendiumActions(record) : undefined),
    [record],
  );
  switch (record.kind) {
    case 'monster':
      return <StatBlock record={record} onOpenSpell={onOpenSpell} actions={actions} />;
    case 'spell': {
      const d = record.data;
      return (
        <article className="statblock">
          <h2>{record.displayName}</h2>
          <p className="muted">
            {spellLevelLabel(d.level)}
            {d.school ? ` ${SCHOOL_NAMES[d.school] ?? d.school}` : ''}
            {d.ritual ? ' (ritual)' : ''}
          </p>
          <Rows
            rows={[
              ['Casting time', d.time],
              ['Range', d.range],
              ['Components', d.components],
              ['Duration', d.duration],
              ['Classes', classes ? d.classes.join(', ') : undefined],
            ]}
          />
          <RollPills
            actor={record.displayName}
            rolls={rolls ? rolls(d.rolls) : d.rolls}
            cantrip={d.level === 0}
          />
          <Text text={d.text} />
        </article>
      );
    }
    case 'item': {
      const d = record.data;
      return (
        <article className="statblock">
          <h2>{record.displayName}</h2>
          <p className="muted">
            {itemTypeName(d.typeCode)}
            {d.rarity ? ` · ${d.rarity}` : ''}
            {d.requiresAttunement ? ' · requires attunement' : ''}
            {d.magic ? ' · magic' : ''}
          </p>
          <Rows
            rows={[
              [
                'Damage',
                d.dmg1
                  ? `${d.dmg1}${d.dmg2 ? ` / ${d.dmg2}` : ''}${d.dmgType ? ` ${d.dmgType}` : ''}`
                  : undefined,
              ],
              ['Properties', d.properties.join(', ')],
              ['Range', d.range],
              ['AC', d.ac !== undefined ? String(d.ac) : undefined],
              ['Strength', d.strength !== undefined ? String(d.strength) : undefined],
              ['Stealth', d.stealthDisadvantage ? 'disadvantage' : undefined],
              ['Weight', d.weight !== undefined ? `${d.weight} lb.` : undefined],
              ['Value', d.value !== undefined ? `${d.value} gp` : undefined],
            ]}
          />
          <RollPills actor={record.displayName} rolls={d.rolls} />
          <Text text={d.text} />
          {d.contents.length > 0 && (
            <p>Contents: {d.contents.map((c) => `${c.quantity} × ${c.name}`).join(', ')}</p>
          )}
          {d.modifiers.length > 0 && (
            <p className="muted">Modifiers: {d.modifiers.map((m) => m.raw).join(', ')}</p>
          )}
        </article>
      );
    }
    case 'feat': {
      const d = record.data;
      return (
        <article className="statblock">
          <h2>{record.displayName}</h2>
          <Rows
            rows={[
              ['Prerequisite', d.prerequisite],
              ['Proficiencies', d.proficiency],
            ]}
          />
          <RollPills actor={record.displayName} rolls={d.rolls} />
          <Text text={d.text} />
        </article>
      );
    }
    case 'condition':
      return (
        <article className="statblock">
          <h2>{record.displayName}</h2>
          <Text text={record.data.text} />
        </article>
      );
    case 'rule':
      return (
        <article className="statblock rule">
          <h2>{record.displayName}</h2>
          {record.data.section && record.data.section !== record.displayName && (
            <p className="muted small rule-section">{record.data.section}</p>
          )}
          <MarkdownView markdown={record.data.text} />
        </article>
      );
    case 'species':
    case 'background': {
      const d = record.data;
      return (
        <article className="statblock">
          <h2>{record.displayName}</h2>
          {record.kind === 'species' && (
            <Rows
              rows={[
                ['Size', record.data.size],
                ['Speed', record.data.speed],
                ['Other speeds', record.data.speedOther],
                ['Ability scores', record.data.ability],
                ['Languages', record.data.languages],
                ['Skills', record.data.proficiency],
                ['Weapons', record.data.weapons],
                ['Armor', record.data.armor],
                ['Tools', record.data.tools],
                ['Damage resistances', record.data.resist],
                ['Damage vulnerabilities', record.data.vulnerable],
                ['Condition resistances', record.data.conditionResist],
                ['Condition immunities', record.data.conditionImmune],
                ['Spellcasting', record.data.spellAbility],
              ]}
            />
          )}
          {record.kind === 'background' && (
            <Rows rows={[['Proficiencies', record.data.proficiency]]} />
          )}
          {d.traits.map((t, i) => (
            <div key={i} className="sb-feature">
              <strong>{t.name}</strong>
              <RollPills actor={record.displayName} rolls={t.rolls} />
              <Text text={t.text} />
            </div>
          ))}
        </article>
      );
    }
    case 'class': {
      const d = record.data;
      return (
        <article className="statblock">
          <h2>{record.displayName}</h2>
          <Rows
            rows={[
              ['Hit die', d.hd ? `d${d.hd}` : undefined],
              ['Saving throws and skills', d.proficiency],
              ['Skills', d.numSkills ? `Choose ${d.numSkills}` : undefined],
              ['Armor', d.armor],
              ['Weapons', d.weapons],
              ['Tools', d.tools],
              ['Starting wealth', d.wealth],
              ['Starting equipment', d.extra['equipment']?.join('; ')],
              ['Spellcasting', d.spellAbility],
            ]}
          />
          {d.levels.map((l) => (
            <section key={l.level} className="sb-section">
              <h3>
                Level {l.level}
                {l.scoreImprovement ? ' · ability score improvement' : ''}
              </h3>
              {l.slots && <p className="muted">Slots: {l.slots.values.join(', ')}</p>}
              {l.features.map((f, i) => (
                <div key={i} className="sb-feature">
                  <strong>{f.name}</strong>
                  {f.optional && <span className="badge">optional</span>}
                  <Text text={f.text} />
                </div>
              ))}
            </section>
          ))}
          {/* Option lists that belong to no level: the Metamagic and Eldritch Invocation options. */}
          {Object.entries(d.extra)
            .filter(([k]) => k.startsWith('options:'))
            .map(([k, v]) => {
              const list = v.join('\n\n');
              const options = textOptions(list);
              // The text before the first option: a heading, or a bold name.
              const intro = list.slice(0, Math.max(0, list.search(/^(#{2,4}\s|\*\*)/m))).trim();
              return (
                <section key={k} className="sb-section">
                  <h3>{k.slice('options:'.length)}</h3>
                  {options.length ? (
                    <>
                      {intro && <Text text={intro} />}
                      {options.map((o) => (
                        <div key={o.name} className="sb-feature">
                          <strong>{o.name}</strong>
                          <Text text={o.text} />
                        </div>
                      ))}
                    </>
                  ) : (
                    <Text text={list} />
                  )}
                </section>
              );
            })}
        </article>
      );
    }
  }
}

export function RecordDetail({
  record,
  editions,
  canGoBack,
  backTo,
  onBack,
  onBackToResults,
  onSwitchEdition,
  onOpenSpell,
  sourceNames = {},
  homebrew,
}: Props) {
  const editionName = (e: CompendiumRecord) =>
    `${e.edition === '2014' ? 'Legacy' : e.edition} · ${sourceNames[e.sourceId] ?? e.sourceBook ?? e.sourceId}`;

  return (
    <div className="detail">
      <div className="row detail-bar">
        {onBackToResults && (
          <button
            type="button"
            className="chrome-btn results-back"
            aria-label="Back to results"
            title="Back to results"
            onClick={onBackToResults}
          >
            <Icon name="left" />
          </button>
        )}
        {canGoBack && (
          <button
            type="button"
            className="chrome-btn"
            aria-label={backTo ? `Back to ${backTo}` : 'Back'}
            title={backTo ? `Back to ${backTo}` : 'Back'}
            onClick={onBack}
          >
            <Icon name="left" />
          </button>
        )}
        {editions.length > 1 ? (
          // A dropdown, not a toggle: the list can grow and source names can be long (ADR 0026).
          <select
            className="edition-select"
            aria-label="Switch edition"
            title="Other versions of this record"
            value={record.id}
            onChange={(ev) => {
              const next = editions.find((e) => e.id === ev.target.value);
              if (next) onSwitchEdition(next);
            }}
          >
            {editions.map((e) => (
              <option key={e.id} value={e.id}>
                {editionName(e)}
              </option>
            ))}
          </select>
        ) : (
          <span className="badge">{editionLabel(record.edition)}</span>
        )}
        {record.sourceBook &&
          !(editions.length > 1 && record.sourceBook === sourceNames[record.sourceId]) && (
            <span className="muted">
              {record.sourceBook}
              {record.sourcePage !== undefined ? ` p. ${record.sourcePage}` : ''}
            </span>
          )}
        {/* What a GM shared with a joined campaign (ADR 0060): to read, never to edit or copy. */}
        {isSharedRecord(record) && (
          <span
            className="badge"
            data-testid="shared-badge"
            title="Your GM shared this with the campaign’s players. It shows only in this campaign and cannot be edited or copied."
          >
            Shared by your GM
            {record.sharedFrom ? ` · ${record.sharedFrom.sourceName}` : ''}
          </span>
        )}
        <span className="spacer" />
        <UseThisCopy record={record} copies={editions} />
        <SummonableToggle record={record} />
        <FormToggle record={record} />
        <ShareToggle record={record} />
        <SendToGm record={record} />
        {/* SRD rules are read, not copied: house rules belong in notes (ADR 0041). */}
        {homebrew && !isOwnRecord(record) && !isSharedRecord(record) && record.kind !== 'rule' && (
          <button
            type="button"
            className="btn"
            title="Edit a copy; Save asks where it lives and where to use it"
            onClick={homebrew.onEdit}
          >
            <Icon name="pencil" />
            Edit
          </button>
        )}
      </div>

      {homebrew && <HomebrewBar record={record} actions={homebrew} />}
      {isOwnRecord(record) && <ReplaceInCampaign record={record} />}
      <LastRoll actor={record.displayName} />
      <RecordBody record={record} onOpenSpell={onOpenSpell} />
      {record.kind === 'monster' && <UsedBy record={record} />}
    </div>
  );
}
