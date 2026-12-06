import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ABILITIES } from '@trifold/schema';
import type { Combatant, ConditionDuration, Scene, Token } from '@trifold/schema';
import {
  CONDITION_NAMES,
  HORDE_HIT_MEMBERS,
  hordeStanding,
  normalizeKey,
  TRACKER_ONLY_CONDITIONS,
} from '@trifold/rules';
import { registerHotkey } from '../../hotkeys';
import { navigate } from '../../navigate';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore, type DamageTarget } from '../../stores/combatStore';
import { editFighter } from './creatureEdits';
import { COMBAT_NOTES_SLOT, hasPendingSave, scheduleSave } from '../../stores/pendingSaves';
import { useIconStore } from '../../stores/iconStore';
import { usePresenterStore } from '../../stores/presenterStore';
import { useSceneStore } from '../../stores/sceneStore';
import { AddToFight } from './AddToFight';
import { StatBlock } from '../compendium/StatBlock';
import { logTestRoll } from '../compendium/compendiumRolls';
import { signed } from '../compendium/formatting';
import { DEFAULT_GRID, footprintForSize, mapSize, pixelToGrid } from '../presenter/mapMath';
import { newToken } from '../presenter/tokenBuild';
import { sceneInPlay, tokenCandidates } from '../presenter/tokenLinks';
import { Icon } from '../shell/icons';
import { useCompendiumStore } from '../../stores/compendiumStore';
import { useShellStore } from '../../stores/shellStore';
import { hk } from '../../platform';

/**
 * The combat tracker (DESIGN.md §6.4), which the Encounters tab shows while a fight runs
 * (ADR 0005). `CombatView` near the end of the file is the panel; before it come the combatant
 * row and drawer, the damage popup and the hook that turns a stat block roll into a damage
 * request. Rows link to tokens on the map in play by identity, and a combatant's hidden and
 * dead flags write through to its token (ADR 0012).
 */
const NO_SCENES: Scene[] = [];
const NO_COMBATANTS: Combatant[] = [];

/** The map the running fight is compared against, if any (ADR 0012). */
function useMapInPlay(): Scene | null {
  const scenes = useCampaignStore((s) => s.current?.scenes ?? NO_SCENES);
  const encounterId = useCombatStore((s) => s.encounterId);
  const encounter = useCampaignStore(
    (s) => s.current?.encounters.find((e) => e.id === encounterId) ?? null,
  );
  const liveSceneId = usePresenterStore((s) => s.state.scene?.id ?? null);
  return sceneInPlay(scenes, liveSceneId, encounter);
}

const CONDITIONS = CONDITION_NAMES;
/** Markers the tracker keeps that have no rules text in the compendium (DESIGN.md §7.3). */
const TRACKER_ONLY = TRACKER_ONLY_CONDITIONS;

/**
 * Opens a condition's rules in the Compendium tab through the deep link (ADR 0017), preferring
 * the campaign's edition. Resolves to a message when no enabled source has it.
 */
async function openConditionRules(name: string): Promise<string | null> {
  const matches = await window.trifold.compendium.findByKey('condition', normalizeKey(name));
  const preferred = useCampaignStore.getState().current?.campaign.preferredEdition;
  const pick = matches.find((m) => m.edition === preferred) ?? matches[0];
  if (!pick) return `No rules text for ${name} in the enabled sources.`;
  navigate({ type: 'record', id: pick.id });
  return null;
}
const DAMAGE_TYPES = [
  '',
  'bludgeoning',
  'piercing',
  'slashing',
  'acid',
  'cold',
  'fire',
  'force',
  'lightning',
  'necrotic',
  'poison',
  'psychic',
  'radiant',
  'thunder',
];

function hpClass(c: Combatant): string {
  if (c.dead) return 'hp dead';
  if (c.hp.max > 0 && c.hp.current <= c.hp.max / 2) return 'hp bloodied';
  return 'hp';
}

function CombatantRow({
  c,
  active,
  selected,
  open,
  onMap,
  onToggle,
}: {
  c: Combatant;
  active: boolean;
  selected: boolean;
  open: boolean;
  /** Tied to a token on the map in play. */
  onMap: boolean;
  onToggle(): void;
}) {
  const setInitiative = useCombatStore((s) => s.setInitiative);
  const rollInit = useCombatStore((s) => s.rollInitiativeFor);
  const move = useCombatStore((s) => s.move);
  return (
    <div
      className={`combatant-row role-${c.role}${active ? ' active' : ''}${selected ? ' selected' : ''}${open ? ' open' : ''}${c.dead ? ' dead' : ''}`}
      data-testid="combatant-row"
      onClick={onToggle}
      aria-current={active ? 'step' : undefined}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onToggle();
      }}
    >
      <span className="init">
        <input
          type="number"
          aria-label={`Initiative for ${c.name}`}
          className="narrow"
          value={c.initiative ?? ''}
          placeholder="—"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) =>
            setInitiative(c.id, e.target.value === '' ? null : Number(e.target.value))
          }
        />
        {c.initiative === null && !c.isLair && (
          <button
            type="button"
            className="chrome-btn xs"
            aria-label={`Roll initiative for ${c.name}`}
            title="Roll initiative"
            onClick={(e) => {
              e.stopPropagation();
              rollInit(c.id);
            }}
          >
            <Icon name="dice" />
          </button>
        )}
      </span>
      <span className="name">
        {c.name}
        {c.horde && (
          <span
            className="badge"
            data-testid="horde-standing"
            title="Members still standing: one attack a turn, rolling damage once for each (ADR 0047)"
          >
            {hordeStanding(c.hp.current, c.horde.memberHp, c.horde.size)}/{c.horde.size} standing
          </span>
        )}
        {c.hidden && <span className="badge">hidden</span>}
        {onMap && (
          <span className="badge" title="On the map in play">
            map
          </span>
        )}
        {!c.revealed && c.ref.kind !== 'pc' && !c.isLair && (
          <span className="badge" title="Players see this name">
            {c.maskedName}
          </span>
        )}
        {c.concentrating && <span className="badge save">conc: {c.concentrating.on}</span>}
        {c.conditions.map((k) => (
          <span key={k.id} className="badge warn">
            {k.name}
            {k.level ? ` ${k.level}` : ''}
          </span>
        ))}
      </span>
      {!c.isLair && (
        <span className={hpClass(c)}>
          {c.dead ? 'dead' : `${c.hp.current}/${c.hp.max}`}
          {c.hp.temp > 0 ? ` +${c.hp.temp}` : ''}
          {c.deathSaves ? ` ☑${c.deathSaves.successes} ☒${c.deathSaves.failures}` : ''}
        </span>
      )}
      <span className="reorder">
        <button
          type="button"
          className="chrome-btn xs"
          aria-label={`Move ${c.name} up`}
          title="Move up"
          onClick={(e) => {
            e.stopPropagation();
            move(c.id, -1);
          }}
        >
          <Icon name="up" />
        </button>
        <button
          type="button"
          className="chrome-btn xs"
          aria-label={`Move ${c.name} down`}
          title="Move down"
          onClick={(e) => {
            e.stopPropagation();
            move(c.id, 1);
          }}
        >
          <Icon name="down" />
        </button>
      </span>
    </div>
  );
}

/**
 * The selected combatant's controls, opened under its row in the initiative list: HP first,
 * then conditions, concentration and resources, with the row-level toggles in one toolbar.
 */
function CombatantDrawer({
  c,
  onAssign,
}: {
  c: Combatant;
  onAssign(amount: number, type: string): void;
}) {
  const store = useCombatStore();
  const map = useMapInPlay();
  const glyphFor = useIconStore((s) => s.glyphForCreature);
  const [amount, setAmount] = useState('');
  const [type, setType] = useState('');
  /** Free tokens the DM must choose between when more than one could be this combatant. */
  const [tokenChoices, setTokenChoices] = useState<Token[] | null>(null);
  const onMap = !!map && !!c.tokenId && map.tokens.some((t) => t.id === c.tokenId);

  /** Ties the combatant to the one matching free token, asks when there are several, else
   * drops a new token for it in the middle of the map. */
  const placeOnMap = () => {
    if (!map || !store.state) return;
    const candidates = tokenCandidates(c, store.state.combatants, map.tokens);
    if (candidates.length === 1) {
      store.linkToken(c.id, candidates[0]!.id);
      return;
    }
    if (candidates.length > 1) {
      setTokenChoices(candidates);
      return;
    }
    const record = c.recordId ? store.records[c.recordId] : undefined;
    const size = mapSize(map);
    const cell = pixelToGrid(size.width / 2, size.height / 2, map.grid ?? DEFAULT_GRID);
    const type = record?.kind === 'monster' ? record.data.type : undefined;
    const glyph =
      c.ref.kind === 'pc'
        ? null
        : glyphFor({ name: c.name, ...(type ? { type } : {}) }, 'creature');
    const token = newToken({
      kind: c.ref.kind === 'pc' ? 'pc' : 'creature',
      ref: c.ref,
      label: c.name,
      maskedLabel: c.maskedName,
      at: { x: Math.round(cell.x), y: Math.round(cell.y) },
      footprint: footprintForSize(record?.kind === 'monster' ? record.data.size : undefined),
      role: c.role,
      hidden: c.hidden,
      nameMasked: c.ref.kind !== 'pc' && !c.revealed,
      dead: c.dead,
      glyph,
    });
    useSceneStore.getState().patchScene(map.id, (s) => ({ ...s, tokens: [...s.tokens, token] }));
    store.linkToken(c.id, token.id);
  };
  const [condition, setCondition] = useState('Frightened');
  const [rulesMissing, setRulesMissing] = useState<string | null>(null);
  const [durationKind, setDurationKind] = useState<
    'none' | 'rounds' | 'untilStartOfTurn' | 'untilEndOfTurn' | 'untilSave'
  >('none');
  const [rounds, setRounds] = useState('1');
  const [saveAbility, setSaveAbility] = useState('con');
  const [saveDc, setSaveDc] = useState('13');
  const [concentrationOn, setConcentrationOn] = useState('');
  const n = Number.parseInt(amount, 10);
  const valid = Number.isFinite(n) && n > 0;

  const duration = (): ConditionDuration | undefined => {
    switch (durationKind) {
      case 'rounds':
        return { kind: 'rounds', remaining: Math.max(1, Number(rounds) || 1) };
      case 'untilStartOfTurn':
      case 'untilEndOfTurn':
        return {
          kind: durationKind,
          combatantId: store.state?.combatants[store.state.turnIndex]?.id ?? c.id,
        };
      case 'untilSave':
        return {
          kind: 'untilSave',
          ability: saveAbility as ConditionDuration extends { ability: infer A } ? A : never,
          dc: Number(saveDc) || 10,
        };
      default:
        return undefined;
    }
  };

  return (
    <div className="combatant-drawer" data-testid="combatant-drawer">
      <div className="drawer-body" role="region" aria-label={`${c.name} controls`}>
        <div className="row drawer-head">
          <span className="muted">
            {c.ac !== undefined ? `AC ${c.ac} · ` : ''}init {signed(c.initiativeBonus)}
          </span>
          <span className="spacer" />
          <span className="icon-toolbar state-toolbar" role="group" aria-label="Combatant actions">
            {c.ref.kind !== 'pc' && (
              <button
                type="button"
                className={`chrome-btn${c.revealed ? '' : ' on'}`}
                aria-label={c.revealed ? 'Mask name' : 'Reveal name'}
                aria-pressed={!c.revealed}
                title={
                  c.revealed
                    ? `Players see "${c.name}". Mask it as "${c.maskedName}"`
                    : `Players see "${c.maskedName}". Reveal "${c.name}"`
                }
                onClick={() => store.reveal(c.id, !c.revealed)}
              >
                <Icon name={c.revealed ? 'maskOff' : 'mask'} />
              </button>
            )}
            <button
              type="button"
              className={`chrome-btn${c.hidden ? ' on' : ''}`}
              aria-label={c.hidden ? 'Show to players' : 'Hide from players'}
              aria-pressed={c.hidden}
              title={
                c.hidden
                  ? 'Show to the players (initiative strip and map)'
                  : 'Hide from the players (initiative strip and map)'
              }
              onClick={() => store.toggleHidden(c.id)}
            >
              <Icon name={c.hidden ? 'eyeOff' : 'eye'} />
            </button>
            {!c.isLair && (
              <button
                type="button"
                className={`chrome-btn${c.dead ? ' on' : ''}`}
                aria-label={c.dead ? 'Revive' : 'Mark dead'}
                aria-pressed={c.dead}
                title={c.dead ? 'Revive' : 'Mark dead'}
                onClick={() => store.markDead(c.id, !c.dead)}
              >
                <Icon name={c.dead ? 'skull' : 'skullOff'} />
              </button>
            )}
            {(c.ref.kind === 'record' || c.ref.kind === 'custom') && !c.isLair && (
              <button
                type="button"
                className="chrome-btn"
                aria-label="Track as NPC"
                title="Make this a named NPC whose HP carries to the next fight"
                onClick={() => void store.trackAsNpc(c.id)}
              >
                <Icon name="person" />
              </button>
            )}
            {c.ref.kind === 'record' && c.templateId && !c.isLair && (
              <button
                type="button"
                className="chrome-btn"
                aria-label={`Edit ${c.name}`}
                title="Edit this creature: change anything, then Save asks where it lives and where to use it"
                onClick={() => void editFighter(c.id)}
              >
                <Icon name="pencil" />
              </button>
            )}
            {map && !c.isLair && (
              <button
                type="button"
                className={`chrome-btn${onMap ? ' on' : ''}`}
                aria-label={onMap ? 'Unlink from map' : 'Link to map'}
                aria-pressed={onMap}
                title={
                  onMap
                    ? 'Linked to a token on the map in play. Unlink it'
                    : 'Link to a token on the map in play, or drop one there'
                }
                onClick={onMap ? () => store.linkToken(c.id, null) : placeOnMap}
              >
                <Icon name={onMap ? 'link' : 'linkOff'} />
              </button>
            )}
            <button
              type="button"
              className="chrome-btn"
              aria-label={`Remove ${c.name}`}
              title="Remove from the fight"
              onClick={() => store.remove(c.id)}
            >
              <Icon name="close" />
            </button>
          </span>
        </div>
        {tokenChoices && (
          <div className="row" role="group" aria-label="Which token">
            <span className="muted">Which token is {c.name}?</span>
            {tokenChoices.map((t) => (
              <button
                key={t.id}
                type="button"
                className="btn small"
                onClick={() => {
                  store.linkToken(c.id, t.id);
                  setTokenChoices(null);
                }}
              >
                {t.label}
              </button>
            ))}
            <button type="button" className="btn small" onClick={() => setTokenChoices(null)}>
              Cancel
            </button>
          </div>
        )}

        <div className="lanes">
          {!c.isLair && (
            <>
              <span className="lane-label">HP</span>
              <div className="lane-line">
                <input
                  type="number"
                  aria-label="Amount"
                  className="narrow hp-amount"
                  placeholder="amount"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && valid) {
                      store.damage(c.id, n, type || undefined);
                      setAmount('');
                    }
                  }}
                />
                <select
                  aria-label="Damage type"
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                >
                  {DAMAGE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t || 'any type'}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn primary"
                  disabled={!valid}
                  title={`Deal the damage (${hk('Enter')} in the amount)`}
                  onClick={() => {
                    store.damage(c.id, n, type || undefined);
                    setAmount('');
                  }}
                >
                  Damage
                </button>
                <span className="icon-toolbar" role="group" aria-label="Other HP changes">
                  <button
                    type="button"
                    className="chrome-btn"
                    disabled={!valid}
                    aria-label="Heal"
                    title="Heal this amount"
                    onClick={() => {
                      store.heal(c.id, n);
                      setAmount('');
                    }}
                  >
                    <Icon name="heart" />
                  </button>
                  <button
                    type="button"
                    className="chrome-btn"
                    disabled={!valid}
                    aria-label="Temp HP"
                    title="Give this much temporary HP"
                    onClick={() => {
                      store.tempHp(c.id, n);
                      setAmount('');
                    }}
                  >
                    <Icon name="shield" />
                  </button>
                  <button
                    type="button"
                    className="chrome-btn"
                    disabled={!valid}
                    aria-label="Damage several"
                    title="Deal this damage to several combatants, full or half each"
                    onClick={() => {
                      onAssign(n, type);
                      setAmount('');
                    }}
                  >
                    <Icon name="fanout" />
                  </button>
                </span>
                {c.deathSaves && (
                  <button type="button" className="btn" onClick={() => store.deathSave(c.id)}>
                    Death save
                  </button>
                )}
              </div>
            </>
          )}

          <span className="lane-label">Conditions</span>
          <div className="lane-body">
            {c.conditions.length > 0 && (
              <div className="lane-line">
                {c.conditions.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    className="badge warn clickable condition-chip"
                    aria-label={`Remove ${k.name}`}
                    title="Remove"
                    onClick={() => store.removeCondition(c.id, k.id)}
                  >
                    {k.name}
                    {k.level ? ` ${k.level}` : ''}
                    <Icon name="close" size={12} />
                  </button>
                ))}
              </div>
            )}
            <div className="lane-line">
              <select
                aria-label="Condition"
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
              >
                {CONDITIONS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <select
                aria-label="Duration"
                value={durationKind}
                onChange={(e) => setDurationKind(e.target.value as typeof durationKind)}
              >
                <option value="none">no duration</option>
                <option value="rounds">rounds</option>
                <option value="untilStartOfTurn">until start of active turn</option>
                <option value="untilEndOfTurn">until end of active turn</option>
                <option value="untilSave">until save</option>
              </select>
              {durationKind === 'rounds' && (
                <input
                  type="number"
                  className="narrow"
                  aria-label="Rounds"
                  value={rounds}
                  onChange={(e) => setRounds(e.target.value)}
                />
              )}
              {durationKind === 'untilSave' && (
                <>
                  <select
                    aria-label="Save ability"
                    value={saveAbility}
                    onChange={(e) => setSaveAbility(e.target.value)}
                  >
                    {ABILITIES.map((a) => (
                      <option key={a} value={a}>
                        {a.toUpperCase()}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    className="narrow"
                    aria-label="Save DC"
                    value={saveDc}
                    onChange={(e) => setSaveDc(e.target.value)}
                  />
                </>
              )}
              <button
                type="button"
                className="chrome-btn"
                aria-label="Add condition"
                title="Add the condition"
                onClick={() => {
                  // Exhaustion goes up a level each time it is added, and stays at 6.
                  const level =
                    condition === 'Exhaustion'
                      ? Math.min(
                          6,
                          (c.conditions.find((k) => k.name === 'Exhaustion')?.level ?? 0) + 1,
                        )
                      : undefined;
                  store.addCondition(c.id, condition, duration(), level);
                }}
              >
                <Icon name="plus" />
              </button>
              <button
                type="button"
                className="chrome-btn"
                aria-label={`Rules for ${condition}`}
                title={
                  TRACKER_ONLY.has(condition)
                    ? 'A tracker marker; it has no rules text'
                    : `Open ${condition} in the compendium`
                }
                disabled={TRACKER_ONLY.has(condition)}
                onClick={() => {
                  void openConditionRules(condition).then(setRulesMissing);
                }}
              >
                <Icon name="tome" />
              </button>
            </div>
            {rulesMissing && (
              <p className="muted small" role="status">
                {rulesMissing}
              </p>
            )}
          </div>

          <span className="lane-label">Concentration</span>
          <div className="lane-line">
            {c.concentrating ? (
              <button
                type="button"
                className="badge save clickable condition-chip"
                aria-label={`Stop concentrating on ${c.concentrating.on}`}
                title="Stop concentrating"
                onClick={() => store.setConcentration(c.id, null)}
              >
                {c.concentrating.on}
                <Icon name="close" size={12} />
              </button>
            ) : (
              <input
                type="text"
                className="lane-grow"
                aria-label="Concentrating on"
                placeholder={`spell, then ${hk('Enter')}`}
                value={concentrationOn}
                onChange={(e) => setConcentrationOn(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && concentrationOn.trim()) {
                    store.setConcentration(c.id, concentrationOn.trim());
                    setConcentrationOn('');
                  }
                }}
              />
            )}
          </div>

          {c.counters.some((k) => k.kind === 'spellSlot') && (
            <>
              <span className="lane-label">Slots</span>
              <div className="lane-line counters slot-tracker" data-testid="slot-tracker">
                {c.counters
                  .filter((k) => k.kind === 'spellSlot')
                  .map((k) => (
                    <span
                      key={k.id}
                      className="slot-level"
                      title={`${k.name}: ${k.current} of ${k.max} left`}
                    >
                      <span className="slot-label">{ordinal(k.level ?? 0)}</span>
                      {Array.from({ length: k.max }, (_, i) => {
                        const available = i < k.current;
                        return (
                          <button
                            key={i}
                            type="button"
                            className={`slot-pip${available ? ' available' : ' spent'}`}
                            aria-label={`${available ? 'Spend' : 'Restore'} level ${k.level} slot`}
                            aria-pressed={!available}
                            onClick={() => store.useCounter(c.id, k.id, available ? -1 : 1)}
                          />
                        );
                      })}
                    </span>
                  ))}
              </div>
            </>
          )}

          {(c.counters.some((k) => k.kind !== 'spellSlot') || c.recharges.length > 0) && (
            <>
              <span className="lane-label">Resources</span>
              <div className="lane-line counters">
                {c.counters
                  .filter((k) => k.kind !== 'spellSlot')
                  .map((k) => (
                    <span key={k.id} className="counter">
                      {k.name} {k.current}/{k.max}
                      <button
                        type="button"
                        className="chrome-btn xs"
                        aria-label={`Use one ${k.name}`}
                        title={`Use one ${k.name}`}
                        onClick={() => store.useCounter(c.id, k.id, -1)}
                      >
                        <Icon name="minus" />
                      </button>
                      <button
                        type="button"
                        className="chrome-btn xs"
                        aria-label={`Restore one ${k.name}`}
                        title={`Restore one ${k.name}`}
                        onClick={() => store.useCounter(c.id, k.id, 1)}
                      >
                        <Icon name="plus" />
                      </button>
                    </span>
                  ))}
                {c.recharges.map((r) => (
                  <span key={r.id} className={`counter${r.available ? '' : ' spent'}`}>
                    {r.featureName}: {r.available ? 'ready' : `recharges on ${r.min}+`}
                    {r.available && (
                      <button
                        type="button"
                        className="chrome-btn xs"
                        aria-label={`Use ${r.featureName}`}
                        title={`Use ${r.featureName} (it recharges on ${r.min}+)`}
                        onClick={() => store.spendRecharge(c.id, r.id)}
                      >
                        <Icon name="play" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

type Share = 'none' | DamageTarget['share'];

/** What the damage pop-up is assigning: a rolled attack, a called save, or a typed amount. */
interface DamageRequest {
  key: string;
  title: string;
  detail?: ReactNode;
  sourceId?: string;
  /** Rolled parts are fixed; without them the DM types the amount and type. */
  parts?: Array<{ amount: number; type?: string }>;
  amount?: number;
  type?: string;
  initial: Record<string, Share>;
  /** A save result (creatures) or save bonus (PCs) shown beside each target. */
  notes?: Record<string, { text: string; title: string; success?: boolean }>;
  apply(targets: DamageTarget[], parts: Array<{ amount: number; type?: string }>): void;
  dismiss(): void;
}

const SHARES: Array<{ share: Share; label: string; name: (who: string) => string }> = [
  { share: 'none', label: 'None', name: (who) => `No damage to ${who}` },
  { share: 'half', label: 'Half', name: (who) => `Half damage to ${who}` },
  { share: 'full', label: 'Full', name: (who) => `Full damage to ${who}` },
];

function affinity(c: Combatant, types: string[]): string | null {
  if (types.some((t) => c.damageImmunities.includes(t))) return 'immune';
  if (types.some((t) => c.damageResistances.includes(t))) return 'resists';
  if (types.some((t) => c.damageVulnerabilities.includes(t))) return 'vulnerable';
  return null;
}

/**
 * Assigns one damage roll to any number of combatants, full or half each. It floats over the
 * tracker without a backdrop or focus trap, so the fight stays usable while it is open
 * (CLAUDE.md: no modal dialogs during combat).
 */
function DamagePopup({ request, queued }: { request: DamageRequest; queued: number }) {
  const combatants = useCombatStore((s) => s.state?.combatants ?? NO_COMBATANTS);
  const [shares, setShares] = useState<Record<string, Share>>(request.initial);
  const [amount, setAmount] = useState(request.amount ? String(request.amount) : '');
  const [type, setType] = useState(request.type ?? '');
  // Members of a horde inside an area effect (ADR 0052); 1 is a single attack.
  const [caught, setCaught] = useState<Record<string, number>>({});
  const ref = useRef<HTMLDivElement>(null);
  const targets = combatants.filter((c) => !c.isLair && !c.dead && c.id !== request.sourceId);
  const n = Number.parseInt(amount, 10);
  const parts =
    request.parts ??
    (Number.isFinite(n) && n > 0 ? [{ amount: n, ...(type ? { type } : {}) }] : []);
  const total = parts.reduce((sum, p) => sum + p.amount, 0);
  const halfTotal = parts.reduce((sum, p) => sum + Math.floor(p.amount / 2), 0);
  const types = parts.flatMap((p) => (p.type ? [p.type] : []));
  const chosen: DamageTarget[] = targets.flatMap((c) => {
    const share = shares[c.id] ?? 'none';
    if (share === 'none') return [];
    const members = c.horde ? (caught[c.id] ?? 1) : 1;
    return [{ id: c.id, share, ...(members > 1 ? { caught: members } : {}) }];
  });
  const canApply = chosen.length > 0 && parts.length > 0;
  const apply = () => {
    if (canApply) request.apply(chosen, parts);
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  useEffect(
    () =>
      registerHotkey({
        id: 'combat.applyDamage',
        combo: 'Ctrl+Enter',
        description: 'Apply the damage in the pop-up',
        run: () => applyRef.current(),
      }),
    [],
  );

  const setAll = (share: Share) => setShares(Object.fromEntries(targets.map((c) => [c.id, share])));

  return (
    <div
      ref={ref}
      className="damage-popup"
      role="dialog"
      aria-modal="false"
      aria-labelledby="damage-popup-title"
      data-testid="damage-popup"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          request.dismiss();
        }
      }}
    >
      <div className="row popup-head">
        <strong id="damage-popup-title">{request.title}</strong>
        {queued > 1 && <span className="badge">1 of {queued}</span>}
        <span className="spacer" />
        <button
          type="button"
          className="chrome-btn xs"
          aria-label="Dismiss damage"
          title={`Dismiss (${hk('Escape')})`}
          onClick={request.dismiss}
        >
          <Icon name="close" />
        </button>
      </div>
      {request.detail && <div className="muted small popup-detail">{request.detail}</div>}
      {request.parts ? (
        <div className="popup-total">
          {request.parts.map((x) => `${x.amount}${x.type ? ` ${x.type}` : ''}`).join(' + ')}
          {request.parts.length > 1 ? ` = ${total}` : ''}
          <span className="muted"> · half {halfTotal}</span>
        </div>
      ) : (
        <div className="row">
          <input
            type="number"
            className="narrow"
            aria-label="Damage amount"
            placeholder="damage"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <select
            aria-label="Damage type for all targets"
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            {DAMAGE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t || 'any type'}
              </option>
            ))}
          </select>
          {total > 0 && <span className="muted">half {halfTotal}</span>}
        </div>
      )}
      <div className="row popup-quick">
        <span className="muted small">Set all</span>
        <button type="button" className="btn small" onClick={() => setAll('full')}>
          Full
        </button>
        <button type="button" className="btn small" onClick={() => setAll('half')}>
          Half
        </button>
        <button type="button" className="btn small" onClick={() => setAll('none')}>
          None
        </button>
      </div>
      <div className="damage-targets" role="group" aria-label="Targets">
        {targets.map((c) => {
          const share = shares[c.id] ?? 'none';
          const note = request.notes?.[c.id];
          const tag = affinity(c, types);
          return (
            <div
              key={c.id}
              className={`dmg-target role-${c.role}${share !== 'none' ? ' assigned' : ''}`}
            >
              <span className="dmg-name">
                <span className="dmg-label">{c.name}</span>
                <span className={hpClass(c)}>
                  {c.hp.current}/{c.hp.max}
                  {c.hp.temp > 0 ? ` +${c.hp.temp}` : ''}
                </span>
                {note && (
                  <span
                    className={`badge${note.success === true ? ' save' : note.success === false ? ' warn' : ''}`}
                    title={note.title}
                  >
                    {note.text}
                  </span>
                )}
                {tag && <span className="badge">{tag}</span>}
              </span>
              <span className="seg" role="group" aria-label={`Damage to ${c.name}`}>
                {SHARES.map((s) => (
                  <button
                    key={s.share}
                    type="button"
                    className="btn small"
                    aria-label={s.name(c.name)}
                    aria-pressed={share === s.share}
                    onClick={() => setShares({ ...shares, [c.id]: s.share })}
                  >
                    {s.label}
                  </button>
                ))}
              </span>
              {c.horde && share !== 'none' && (
                <HordeCaught
                  combatant={c}
                  value={caught[c.id] ?? 1}
                  onChange={(v) => setCaught({ ...caught, [c.id]: v })}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="row popup-foot">
        <span className="muted small">
          {chosen.length === 0 ? 'Pick who takes it' : `${chosen.length} selected`}
        </span>
        <span className="spacer" />
        <button type="button" className="btn" onClick={request.dismiss}>
          Dismiss
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!canApply}
          title={`Apply (${hk('Ctrl+Enter')})`}
          onClick={apply}
        >
          Apply
        </button>
      </div>
    </div>
  );
}

/**
 * How many of a horde's members an area effect catches (ADR 0052): each takes the damage, up to
 * one member's hit points. A single attack leaves it at 1. Shown under a horde chosen in the
 * damage pop-up, with a line saying what it is for.
 */
function HordeCaught({
  combatant: c,
  value,
  onChange,
}: {
  combatant: Combatant;
  value: number;
  onChange(v: number): void;
}) {
  if (!c.horde) return null;
  const standing = hordeStanding(c.hp.current, c.horde.memberHp, c.horde.size);
  return (
    <div className="dmg-caught" data-testid="horde-caught">
      <label className="row">
        <span>Members in the area</span>
        <input
          type="number"
          className="narrow"
          aria-label={`Members of ${c.name} in the area`}
          min={1}
          max={Math.max(1, standing)}
          value={value}
          onChange={(e) =>
            onChange(Math.max(1, Math.min(Math.max(1, standing), Number(e.target.value) || 1)))
          }
        />
        <span className="muted small">of {standing} standing</span>
      </label>
      <p className="muted small">
        For an area effect such as a Fireball: each member inside it takes the damage, up to{' '}
        {c.horde.memberHp} (one member&rsquo;s hit points). Leave it at 1 for a single hit, which
        fells at most {HORDE_HIT_MEMBERS} members.
      </p>
    </div>
  );
}

/** Builds the pop-up's request: a typed amount first, then a called save, then rolled damage. */
function useDamageRequest(
  manual: { key: string; amount: number; type: string; targetId: string } | null,
  clearManual: () => void,
): { request: DamageRequest | null; queued: number } {
  const pending = useCombatStore((s) => s.pendingDamage);
  const call = useCombatStore((s) => s.saveCall);
  const store = useCombatStore();
  const queued = pending.length + (call ? 1 : 0) + (manual ? 1 : 0);

  if (manual) {
    return {
      queued,
      request: {
        key: manual.key,
        title: 'Damage several',
        amount: manual.amount,
        type: manual.type,
        initial: { [manual.targetId]: 'full' },
        apply: (targets, parts) => {
          store.damageTargets(targets, parts);
          clearManual();
        },
        dismiss: clearManual,
      },
    };
  }

  if (call) {
    const initial: Record<string, Share> = {};
    const notes: DamageRequest['notes'] = {};
    for (const x of call.creatures) {
      initial[x.id] = x.success ? (call.halfOnSuccess ? 'half' : 'none') : 'full';
      notes[x.id] = {
        text: `${x.total}${x.natural === 20 ? ' nat 20' : ''} ${x.success ? '✓' : '✗'}`,
        title: x.success ? 'Saved' : 'Failed',
        success: x.success,
      };
    }
    for (const p of call.pcs) {
      notes[p.id] = { text: signed(p.bonus), title: 'Ask the player to roll' };
    }
    return {
      queued,
      request: {
        key: call.id,
        title: `${call.sourceName} — ${call.featureName}`,
        detail: `DC ${call.dc} ${call.ability.toUpperCase()} save · ${call.halfOnSuccess ? 'half on success' : 'no damage on success'}`,
        sourceId: call.sourceId,
        initial,
        notes,
        apply: (targets, parts) =>
          store.applySaveDamage(parts[0]?.amount ?? 0, parts[0]?.type, targets),
        dismiss: store.clearSaveCall,
      },
    };
  }

  const p = pending[0];
  if (!p) return { request: null, queued };
  return {
    queued,
    request: {
      key: p.id,
      title: `${p.sourceName} — ${p.featureName}`,
      detail: p.hit ? (
        <span className={p.hit.crit ? 'crit' : p.hit.fumble ? 'fumble' : ''}>
          To hit {p.hit.total}
          {p.hit.crit ? ' (crit)' : p.hit.fumble ? ' (natural 1)' : ''}
        </span>
      ) : undefined,
      sourceId: p.sourceId,
      parts: p.parts,
      initial: {},
      apply: (targets) => store.applyPendingDamage(p.id, targets),
      dismiss: () => store.dismissPendingDamage(p.id),
    },
  };
}

/** The combat tracker (DESIGN.md §6.4). */
export function CombatView() {
  const state = useCombatStore((s) => s.state);
  const records = useCombatStore((s) => s.records);
  const selectedId = useCombatStore((s) => s.selectedId);
  const missing = useCombatStore((s) => s.missing);
  const savePrompts = useCombatStore((s) => s.savePrompts);
  const concentration = useCombatStore((s) => s.concentrationPrompt);
  const error = useCombatStore((s) => s.error);
  const store = useCombatStore();
  const reload = useCampaignStore((s) => s.load);
  const map = useMapInPlay();
  const mapTokenIds = new Set(map?.tokens.map((t) => t.id) ?? []);
  const openByKey = useCompendiumStore((s) => s.openByKey);
  const openMajor = useShellStore((s) => s.openMajor);
  const [showLog, setShowLog] = useState(true);
  const [adding, setAdding] = useState(false);
  useEffect(
    () =>
      registerHotkey({
        id: 'combat.add',
        combo: 'A',
        description: 'Add to the fight',
        run: () => setAdding((v) => !v),
      }),
    [],
  );
  const [drawerOpen, setDrawerOpen] = useState(true);
  /** The encounter's notes start open when there are any; collapsing them sticks for the fight. */
  const [notesOpen, setNotesOpen] = useState(() => {
    const { encounterId } = useCombatStore.getState();
    const encounter = useCampaignStore
      .getState()
      .current?.encounters.find((e) => e.id === encounterId);
    return !!encounter?.notes?.trim();
  });
  const [manual, setManual] = useState<{
    key: string;
    amount: number;
    type: string;
    targetId: string;
  } | null>(null);
  const { request, queued } = useDamageRequest(manual, () => setManual(null));

  // A new selection (a click, or the turn moving on) opens its drawer.
  useEffect(() => setDrawerOpen(true), [selectedId]);

  if (!state) return null;
  const selected = state.combatants.find((c) => c.id === selectedId) ?? null;
  const record = selected?.recordId ? records[selected.recordId] : undefined;
  const unrolled = state.combatants.filter((c) => c.initiative === null);
  const active = state.combatants[state.turnIndex];

  const endCombat = async () => {
    const result = await store.end();
    // Finishing wrote HP back to PC cards and NPCs (ADR 0012): take the whole bundle again.
    if (result) await reload();
  };

  return (
    <section className="combat">
      <div className="row combat-bar">
        <span className="icon-toolbar" role="group" aria-label="Navigation">
          <button
            type="button"
            className="chrome-btn"
            aria-label="Back to encounters"
            title="Back to list (the fight stays in progress)"
            onClick={() => void store.pause()}
          >
            <Icon name="left" />
          </button>
        </span>
        <h2>
          {state.turnIndex < 0 ? 'Set initiative' : `Round ${state.round}`}
          {active && state.turnIndex >= 0 ? <span className="muted"> · {active.name}</span> : null}
        </h2>
        {state.turnIndex < 0 ? (
          <>
            <button
              type="button"
              className="btn"
              disabled={unrolled.length === 0}
              onClick={() => store.rollMissingInitiatives()}
            >
              Roll remaining ({unrolled.length})
            </button>
            <button type="button" className="btn" onClick={() => store.sortByInitiative()}>
              Sort
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={unrolled.length > 0}
              onClick={() => {
                store.sortByInitiative();
                store.next();
              }}
            >
              Begin
            </button>
          </>
        ) : (
          <>
            <span className="icon-toolbar" role="group" aria-label="Turn">
              <button
                type="button"
                className="chrome-btn"
                aria-label="Previous"
                title={`Previous turn (${hk('P')})`}
                onClick={() => store.previous()}
              >
                <Icon name="prev" />
              </button>
            </span>
            <button type="button" className="btn primary" onClick={() => store.next()}>
              Next turn ({hk('N')})
            </button>
          </>
        )}
        <span className="icon-toolbar" role="group" aria-label="Fight">
          <button
            type="button"
            className={`chrome-btn${adding ? ' on' : ''}`}
            aria-label="Add to fight"
            aria-pressed={adding}
            title={`Add PCs, NPCs or creatures to the fight (${hk('A')})`}
            onClick={() => setAdding((v) => !v)}
          >
            <Icon name="plus" />
          </button>
        </span>
        <button
          type="button"
          className="btn danger"
          title="End the fight: HP carries to PC cards and tracked NPCs"
          onClick={() => void endCombat()}
        >
          End combat
        </button>
      </div>

      {adding && <AddToFight onClose={() => setAdding(false)} />}
      {error && (
        <div className="banner error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn small" onClick={() => store.clearError()}>
            Dismiss
          </button>
        </div>
      )}
      {missing.length > 0 && (
        <div className="banner warn">
          Records not found (cached values used): {missing.join(', ')}
        </div>
      )}
      {concentration && (
        <div className="banner warn" role="alert">
          <span>
            {concentration.name} must make a DC {concentration.dc} Constitution save to keep
            concentrating.
          </span>
          <span className="row">
            <button
              type="button"
              className="btn"
              onClick={() => {
                store.setConcentration(concentration.combatantId, null);
                store.dismissConcentration();
              }}
            >
              Failed, drop it
            </button>
            <button type="button" className="btn" onClick={() => store.dismissConcentration()}>
              Kept it
            </button>
          </span>
        </div>
      )}
      {savePrompts.map((p, i) => (
        <div key={`${p.combatantId}-${p.conditionId}`} className="banner warn" role="alert">
          <span>
            End of turn: {state.combatants.find((c) => c.id === p.combatantId)?.name} saves against{' '}
            {p.conditionName} (DC {p.dc} {p.ability.toUpperCase()}).
          </span>
          <span className="row">
            <button
              type="button"
              className="btn"
              onClick={() => {
                store.removeCondition(p.combatantId, p.conditionId);
                store.dismissSavePrompt(i);
              }}
            >
              Saved, remove it
            </button>
            <button type="button" className="btn" onClick={() => store.dismissSavePrompt(i)}>
              Failed
            </button>
          </span>
        </div>
      ))}

      <div className="combat-split">
        <div className="initiative-list" role="group" aria-label="Initiative order">
          {state.combatants.map((c, i) => {
            const isSelected = c.id === selectedId;
            const open = isSelected && drawerOpen;
            return (
              <div key={c.id} className="combatant-item">
                <CombatantRow
                  c={c}
                  active={i === state.turnIndex}
                  selected={isSelected}
                  open={open}
                  onMap={!!c.tokenId && mapTokenIds.has(c.tokenId)}
                  onToggle={() => {
                    if (isSelected) setDrawerOpen((v) => !v);
                    else store.select(c.id);
                  }}
                />
                {open && (
                  <CombatantDrawer
                    c={c}
                    onAssign={(amount, type) =>
                      setManual({ key: `manual-${Date.now()}`, amount, type, targetId: c.id })
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
        <div className="combat-inspector">
          <EncounterNotes open={notesOpen} onToggle={() => setNotesOpen((v) => !v)} />
          {!selected && <p className="muted">Select a combatant to see its stat block.</p>}
          {selected && record?.kind === 'monster' && (
            <StatBlock
              record={record}
              onOpenSpell={(key) => {
                void openByKey('spell', key).then(
                  (ok) => ok && openMajor('compendium', { avoid: 'encounters' }),
                );
              }}
              actions={{
                onAttack: (feature, attack, mode) =>
                  store.rollAttackFor(selected.id, feature, attack, mode),
                onRoll: (feature, button) => store.rollFeature(selected.id, feature, button),
                onSave: (feature, save) => store.callSave(selected.id, feature, save),
                onMultiattack: (feature, mode) => store.rollMultiattack(selected.id, feature, mode),
                // Its own saves and checks go to the roll log as the fight's; the DM applies
                // the outcome.
                onTest: (test, mode) =>
                  void logTestRoll(selected.name, test, mode, {
                    source: 'tracker',
                    ...(store.encounterId ? { encounterId: store.encounterId } : {}),
                  }),
              }}
            />
          )}
          {selected && selected.ref.kind === 'pc' && (
            <p className="muted">PC card: no stat block. Ask the player.</p>
          )}
        </div>
      </div>
      <div className="combat-log">
        <div className="row">
          <h2>Log</h2>
          <span className="spacer" />
          <button
            type="button"
            className="chrome-btn"
            aria-label={showLog ? 'Hide log' : 'Show log'}
            aria-expanded={showLog}
            title={showLog ? 'Hide the log' : 'Show the log'}
            onClick={() => setShowLog((v) => !v)}
          >
            <Icon name={showLog ? 'eyeOff' : 'eye'} />
          </button>
        </div>
        {showLog && (
          <ol aria-label="Combat log">
            {[...state.log].reverse().map((e) => (
              <li key={e.id} className={`log-${e.kind}`}>
                <span className="muted">R{e.round}</span> {e.text}
              </li>
            ))}
          </ol>
        )}
      </div>

      {request && (
        <div className="damage-anchor">
          <DamagePopup key={request.key} request={request} queued={queued} />
        </div>
      )}
    </section>
  );
}

/** The running encounter's DM notes, above the stat block: read at a glance, edit in place. */
function EncounterNotes({ open, onToggle }: { open: boolean; onToggle(): void }) {
  const encounterId = useCombatStore((s) => s.encounterId);
  const saved = useCampaignStore(
    (s) => s.current?.encounters.find((e) => e.id === encounterId)?.notes ?? '',
  );
  const setNotes = useCombatStore((s) => s.setNotes);
  const [draft, setDraft] = useState(saved);
  // Take outside changes (another fight, a reload) unless an edit is still waiting to save.
  useEffect(() => {
    if (!hasPendingSave(COMBAT_NOTES_SLOT)) setDraft(saved);
  }, [saved]);

  // Collapsing or leaving the tracker lets a waiting edit land; ending the fight writes it first.
  const edit = (text: string) => {
    setDraft(text);
    scheduleSave(COMBAT_NOTES_SLOT, () => setNotes(text), 400);
  };

  return (
    <div className="encounter-notes-block" data-testid="encounter-notes">
      <div className="row">
        <h2>Notes</h2>
        {!open && draft.trim() && <span className="muted small notes-peek">{draft}</span>}
        <span className="spacer" />
        <button
          type="button"
          className="chrome-btn xs"
          aria-label={open ? 'Collapse notes' : 'Expand notes'}
          aria-expanded={open}
          title={open ? 'Collapse the notes' : 'Show the notes'}
          onClick={onToggle}
        >
          <Icon name={open ? 'up' : 'down'} />
        </button>
      </div>
      {open && (
        <textarea
          aria-label="Encounter notes"
          className="encounter-notes"
          rows={4}
          placeholder="Notes for this encounter"
          value={draft}
          onChange={(e) => edit(e.target.value)}
        />
      )}
    </div>
  );
}

function ordinal(n: number): string {
  const suffix = n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}
