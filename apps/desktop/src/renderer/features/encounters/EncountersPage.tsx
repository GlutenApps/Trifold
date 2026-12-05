import { useEffect, useState } from 'react';
import { ulid } from 'ulid';
import type { CompendiumRow } from '@trifold/api';
import {
  CAMPAIGN_SCHEMA_VERSION,
  clampQuantity,
  MAX_QUANTITY,
  type CombatantTemplate,
  type Encounter,
  type NPC,
  type PCCard,
  errorMessage,
} from '@trifold/schema';
import { CampaignErrorBanner } from '../campaign/CampaignErrorBanner';
import { landOn, navKey, selectPhrase, useNavTarget } from '../../navigate';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { cancelSave, encounterSlot, scheduleSave } from '../../stores/pendingSaves';
import { InlineConfirm } from '../shell/InlineConfirm';
import { Icon } from '../shell/icons';
import { AddPanel } from './AddPanel';
import { CombatView } from './CombatView';
import { builderDraftFor, registerBuilderDraft } from './builderDraft';
import { DifficultyBar } from './DifficultyBar';
import { retargetScaled, scaleRows } from './quickScale';
import { CreatureEditor } from '../compendium/CreatureEditor';
import { editRow, retargetTokens, useCreatureEditStore } from './creatureEdits';
import { retargetToNpc, templateTokenIds } from './templates';
import { npcRowCache } from '../campaign/npcStatBlock';
import { isHorde, withParty } from './build';
import { crToNumber, HORDE_NOTE_FROM_CR, hordeCr, hordeXp } from '@trifold/rules';

/**
 * The Encounters major (DESIGN.md §6.4, ADR 0005): the encounter list and builder while no
 * fight runs, the combat tracker while one does. `EncountersPage` at the end of the file is the
 * tab; `Builder` and `TemplateRow` above it edit one encounter's templates, with the 2024 budget
 * band, Track as NPC (ADR 0012) and an autosave that writes only while it is safe to.
 */
const NO_NPCS: NPC[] = [];
const NO_PCS: PCCard[] = [];

function newEncounter(name: string): Encounter {
  const now = new Date().toISOString();
  return {
    schemaVersion: CAMPAIGN_SCHEMA_VERSION,
    id: '',
    name,
    combatants: [],
    notes: '',
    state: null,
    results: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * One combatant in the builder: a single line, with the label behind a pencil (UI-GUIDELINES.md
 * §8, ADR 0013).
 */
function TemplateRow({
  t,
  onChange,
  onRemove,
  onTrackAsNpc,
  onEdit,
}: {
  t: CombatantTemplate;
  onChange(patch: Partial<CombatantTemplate>): void;
  onRemove(): void;
  onTrackAsNpc(): void;
  /** A compendium creature's row: opens the editor on a copy of it (ADR 0035). */
  onEdit(): void;
}) {
  const [editing, setEditing] = useState(false);
  const name = t.label || t.ref.name;
  const creature = t.ref.kind === 'record' || t.ref.kind === 'custom';
  // A horde shows the CR it fights like (ADR 0052), and counts that CR's XP.
  const horde = isHorde(t);
  const canHorde = t.ref.kind === 'record' && t.quantity > 1;
  const meta = [
    t.label ? t.ref.name : '',
    horde && t.cache
      ? `Horde of ${t.quantity} · CR ${hordeCr(t.cache.cr, t.quantity)} · ${hordeXp(t.cache.cr, t.quantity).toLocaleString()} XP`
      : t.cache && (t.cache.cr || t.cache.xp)
        ? `CR ${t.cache.cr} · ${t.cache.xp} XP`
        : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className={`template-row role-${t.role}`} data-testid="template-row">
      <div className="template-name">
        {editing ? (
          <input
            type="text"
            aria-label={`Label for ${t.ref.name}`}
            placeholder={t.ref.name}
            autoFocus
            defaultValue={t.label ?? ''}
            onBlur={(e) => {
              onChange({ label: e.target.value.trim() || undefined });
              setEditing(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                e.currentTarget.value = t.label ?? '';
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <>
            <span className="template-title">
              <strong>{name}</strong>
              {t.ref.kind === 'npc' && (
                <span className="badge" title="A named NPC: HP carries between fights">
                  NPC
                </span>
              )}
            </span>
            {meta && <span className="muted small">{meta}</span>}
            {horde && (crToNumber(t.cache?.cr ?? '') ?? 0) >= HORDE_NOTE_FROM_CR && (
              <span className="muted small" data-testid="horde-note">
                Hordes suit weaker creatures. With CR {HORDE_NOTE_FROM_CR} or higher members it hits
                very hard; the difficulty bar shows how hard.
              </span>
            )}
          </>
        )}
      </div>
      <span className="template-qty">
        {creature && (
          <input
            type="number"
            className="narrow"
            aria-label={`How many ${t.ref.name}`}
            title="How many"
            min={1}
            max={MAX_QUANTITY}
            value={t.quantity}
            onChange={(e) => onChange({ quantity: clampQuantity(e.target.value) })}
          />
        )}
      </span>
      <select
        aria-label={`Role of ${name}`}
        value={t.role}
        onChange={(e) => onChange({ role: e.target.value as CombatantTemplate['role'] })}
      >
        <option value="enemy">enemy</option>
        <option value="ally">ally</option>
        <option value="neutral">neutral</option>
      </select>
      <span className="icon-toolbar state-toolbar" role="group" aria-label={`${name} actions`}>
        {canHorde && (
          <button
            type="button"
            className={`chrome-btn${horde ? ' on' : ''}`}
            aria-label={horde ? `Fight ${name} as individuals` : `Fight ${name} as a horde`}
            aria-pressed={horde}
            title={
              horde
                ? 'A horde: one token, one turn and their hit points pooled; it attacks once for every three members standing, and an area effect hurts each member it catches. Click for individuals'
                : 'Individuals: each has its own token, turn and initiative. Click to make them a horde'
            }
            onClick={() => onChange({ horde: !horde })}
          >
            <Icon name="party" />
          </button>
        )}
        <button
          type="button"
          className={`chrome-btn${t.hidden ? ' on' : ''}`}
          aria-label={t.hidden ? `Show ${name} to players` : `Hide ${name} from players`}
          aria-pressed={t.hidden}
          title={
            t.hidden ? 'Starts hidden from the players. Show it' : 'Start hidden from the players'
          }
          onClick={() => onChange({ hidden: !t.hidden })}
        >
          <Icon name={t.hidden ? 'eyeOff' : 'eye'} />
        </button>
        {t.ref.kind === 'record' ? (
          <button
            type="button"
            className="chrome-btn"
            aria-label={`Edit ${name}`}
            title="Edit this creature: change anything, then Save asks where it lives and where to use it"
            onClick={onEdit}
          >
            <Icon name="pencil" />
          </button>
        ) : (
          <button
            type="button"
            className="chrome-btn"
            aria-label={`Label ${t.ref.name}`}
            title="Give it a label (players still see the masked name)"
            onClick={() => setEditing(true)}
          >
            <Icon name="pencil" />
          </button>
        )}
        {creature && (
          <button
            type="button"
            className="chrome-btn"
            aria-label={`Track ${name} as NPC`}
            title="Make this a named NPC whose HP carries to the next fight"
            onClick={onTrackAsNpc}
          >
            <Icon name="person" />
          </button>
        )}
        <button
          type="button"
          className="chrome-btn"
          aria-label={`Remove ${name}`}
          title="Remove from the encounter"
          onClick={onRemove}
        >
          <Icon name="close" />
        </button>
      </span>
    </div>
  );
}

function Builder({
  encounter,
  onChange,
  onEdit,
  onStart,
}: {
  encounter: Encounter;
  onChange(e: Encounter): void;
  /**
   * Changes the rows as they are when the change lands, not as they were at the click: what
   * an add or Track as NPC does after waiting on the compendium or a save.
   */
  onEdit(edit: (templates: CombatantTemplate[]) => CombatantTemplate[]): void;
  onStart(): void;
}) {
  const pcs = useCampaignStore((s) => s.current?.pcs ?? NO_PCS);
  const npcs = useCampaignStore((s) => s.current?.npcs ?? NO_NPCS);
  const saveNpc = useCampaignStore((s) => s.saveNpc);

  const set = (patch: Partial<Encounter>) => onChange({ ...encounter, ...patch });
  const setTemplate = (id: string, patch: Partial<CombatantTemplate>) =>
    set({ combatants: encounter.combatants.map((t) => (t.id === id ? { ...t, ...patch } : t)) });

  const presentPcs = new Set(
    encounter.combatants.flatMap((t) => (t.ref.kind === 'pc' ? [t.ref.pcId] : [])),
  );
  const presentNpcs = new Set(
    encounter.combatants.flatMap((t) => (t.ref.kind === 'npc' ? [t.ref.npcId] : [])),
  );

  const addPcs = (ids: string[]) => {
    const added: CombatantTemplate[] = pcs
      .filter((p) => ids.includes(p.id) && !presentPcs.has(p.id))
      .map((p) => ({
        id: ulid(),
        ref: { kind: 'pc', pcId: p.id, name: p.name },
        quantity: 1,
        role: 'ally',
        hidden: false,
      }));
    if (added.length) set({ combatants: [...encounter.combatants, ...added] });
  };

  /** NPCs that can fight (a stat block, or HP left over from a fight) and are not in yet. */
  const waitingNpcs = npcs.filter((n) => (n.recordRef || n.hp) && !presentNpcs.has(n.id));

  const addNpc = async (npc: NPC) => {
    if (presentNpcs.has(npc.id)) return;
    const record = npc.recordRef
      ? await window.trifold.compendium.get(npc.recordRef.recordId).catch(() => null)
      : null;
    const cache = npcRowCache(npc, record?.kind === 'monster' ? record : null);
    onEdit((templates) =>
      templates.some((t) => t.ref.kind === 'npc' && t.ref.npcId === npc.id)
        ? templates
        : [
            ...templates,
            {
              id: ulid(),
              ref: { kind: 'npc', npcId: npc.id, name: npc.name },
              quantity: 1,
              role: 'enemy',
              hidden: false,
              cache,
            },
          ],
    );
  };

  /** A creature becomes a named NPC whose HP carries between fights (ADR 0012). */
  const trackAsNpc = async (t: CombatantTemplate) => {
    const max = t.hpOverride ?? t.cache?.hp;
    const npc = await saveNpc({
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: '',
      name: t.label || t.ref.name,
      ...(t.ref.kind === 'record' ? { recordRef: t.ref.ref } : {}),
      role: '',
      location: '',
      notes: '',
      isAlive: true,
      ...(max ? { hp: { current: max, max, temp: 0 } } : {}),
      createdAt: '',
      updatedAt: '',
    });
    if (npc) onEdit((templates) => retargetToNpc(templates, t.id, npc));
  };

  const addCreature = async (row: CompendiumRow) => {
    const record = await window.trifold.compendium.get(row.id);
    const cache =
      record?.kind === 'monster'
        ? {
            xp: record.data.xp,
            cr: record.data.cr,
            type: record.data.type,
            hp: record.data.hp?.average ?? 0,
            ac: record.data.ac?.value ?? 10,
          }
        : { xp: 0, cr: row.cr ?? '', type: row.type ?? '', hp: 0, ac: 10 };
    onEdit((templates) => [
      ...templates,
      {
        id: ulid(),
        ref: {
          kind: 'record',
          ref: {
            recordId: row.id,
            sourceId: row.sourceId,
            key: row.key,
            edition: row.edition as 'unknown',
          },
          name: row.displayName,
        },
        quantity: 1,
        role: 'enemy',
        hidden: false,
        cache,
      },
    ]);
  };

  const partyLevels = encounter.combatants
    .filter((t) => t.ref.kind === 'pc')
    .map((t) => pcs.find((p) => t.ref.kind === 'pc' && p.id === t.ref.pcId)?.level ?? 1);

  // Quick scale (ADR 0038 §7): picks wait here, and the difficulty follows them, until Apply.
  const [scaling, setScaling] = useState(false);
  const [pending, setPending] = useState<Record<string, string>>({});
  const [scaleBusy, setScaleBusy] = useState(false);
  const [scaleError, setScaleError] = useState<string | null>(null);
  const stopScaling = () => {
    setScaling(false);
    setPending({});
    setScaleError(null);
  };
  const applyScale = async () => {
    const campaign = useCampaignStore.getState().current;
    if (!campaign) return;
    setScaleBusy(true);
    setScaleError(null);
    try {
      const { targets, unused } = await scaleRows(
        encounter.combatants,
        pending,
        {
          slug: campaign.campaign.slug,
          encounters: campaign.encounters,
          npcs: campaign.npcs,
          scenes: campaign.scenes,
        },
        encounter.id,
        {
          get: (id) => window.trifold.compendium.get(id),
          draft: (id) => window.trifold.homebrew.draft(id, 'campaign'),
          save: (record) => window.trifold.homebrew.save(record),
        },
      );
      const draft = builderDraftFor(encounter.id);
      if (draft) draft.editTemplates((ts) => retargetScaled(ts, targets));
      else set({ combatants: retargetScaled(encounter.combatants, targets) });
      // Tokens these rows placed follow them, as they do after Edit (ADR 0035).
      for (const t of encounter.combatants) {
        const target = targets.get(t.id);
        if (target) await retargetTokens(new Set(templateTokenIds(t)), target);
      }
      // A copy scaled back to its original and used nowhere else goes.
      for (const id of unused) await window.trifold.homebrew.remove(id);
      stopScaling();
    } catch (err) {
      setScaleError(errorMessage(err));
    } finally {
      setScaleBusy(false);
    }
  };

  return (
    <div className="card builder" data-nav={navKey('encounter', encounter.id)}>
      <div className="row">
        <input
          type="text"
          aria-label="Encounter name"
          value={encounter.name}
          onChange={(e) => set({ name: e.target.value })}
        />
        <span className="spacer" />
        <button
          type="button"
          className="btn primary"
          disabled={encounter.combatants.length === 0}
          onClick={onStart}
        >
          Start combat
        </button>
      </div>

      <DifficultyBar
        templates={encounter.combatants}
        partyLevels={partyLevels}
        pending={pending}
        scaling={scaling}
        busy={scaleBusy}
        error={scaleError}
        onToggleScale={() => (scaling ? stopScaling() : setScaling(true))}
        onPick={setPending}
        onApply={() => void applyScale()}
        onCancel={stopScaling}
      />

      <h2 className="mt">Combatants</h2>
      {encounter.combatants.length === 0 ? (
        <p className="muted">Add the party and some creatures below.</p>
      ) : (
        <div className="template-list">
          {encounter.combatants.map((t) => (
            <TemplateRow
              key={t.id}
              t={t}
              onChange={(patch) => setTemplate(t.id, patch)}
              onRemove={() =>
                set({ combatants: encounter.combatants.filter((x) => x.id !== t.id) })
              }
              onTrackAsNpc={() => void trackAsNpc(t)}
              onEdit={() => void editRow(encounter, t)}
            />
          ))}
        </div>
      )}
      <h2 className="mt">Add</h2>
      <AddPanel
        pcs={pcs.filter((p) => !presentPcs.has(p.id))}
        npcs={waitingNpcs}
        onAddPcs={addPcs}
        onAddNpc={(n) => void addNpc(n)}
        onAddCreature={addCreature}
      />

      <h2 className="mt">DM notes</h2>
      <textarea
        aria-label="DM notes"
        className="encounter-notes"
        rows={3}
        placeholder="Shown beside the stat block while the fight runs"
        value={encounter.notes}
        onChange={(e) => set({ notes: e.target.value })}
      />
    </div>
  );
}

/** The encounter with a name: a name box emptied on the way to a new name keeps the last one. */
function named(draft: Encounter, fallback: string): Encounter {
  return draft.name.trim() ? draft : { ...draft, name: fallback };
}

/**
 * The builder's autosave. It may land after the builder moved on, so it writes only while the
 * encounter is still in the open campaign and not in a fight: never into another campaign, never
 * bringing back a deleted encounter, never overwriting a running fight's state.
 */
function saveBuilderDraft(draft: Encounter) {
  const campaign = useCampaignStore.getState();
  const saved = campaign.current?.encounters.find((e) => e.id === draft.id);
  if (!saved || saved.state) return;
  return campaign.saveEncounter(named(draft, saved.name));
}

/**
 * Encounter list and builder (DESIGN.md §6.4). While a fight is loaded the tab is the combat
 * tracker instead (ADR 0005). Back pauses it: the encounter lists as in progress and any number
 * of fights can wait that way, so a split party can run two (ADR 0022). When a fight ends, the
 * result shows once.
 */
export function EncountersPage() {
  const current = useCampaignStore((s) => s.current);
  const load = useCampaignStore((s) => s.load);
  const saveEncounter = useCampaignStore((s) => s.saveEncounter);
  const removeEncounter = useCampaignStore((s) => s.removeEncounter);
  const begin = useCombatStore((s) => s.begin);
  const resume = useCombatStore((s) => s.resume);
  const fightId = useCombatStore((s) => s.encounterId);
  const creatureEdit = useCreatureEditStore((s) => s.edit);
  const creatureEditError = useCreatureEditStore((s) => s.error);
  const closeCreatureEdit = useCreatureEditStore((s) => s.close);
  const finished = useCombatStore((s) => s.finished);
  const dismissFinished = useCombatStore((s) => s.dismissFinished);
  const [draft, setDraft] = useState<Encounter | null>(null);
  /** The saved encounter whose delete is waiting on the inline confirm. */
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    if (!current) void load();
  }, [current, load]);

  // Deep links (ADR 0017): the running fight comes back, a paused one shows in the list, any
  // other opens in the builder, with its DM-notes phrase selected when the link names one.
  useNavTarget('encounter', (target) => {
    const encounter = useCampaignStore
      .getState()
      .current?.encounters.find((e) => e.id === target.id);
    if (!encounter) return true;
    const combat = useCombatStore.getState();
    if (combat.encounterId === target.id) return true;
    // Another fight is loaded: put it down (it stays in progress) to show this one.
    if (combat.encounterId) void combat.pause();
    if (encounter.state) {
      setDraft(null);
      landOn(navKey('encounter', target.id));
      return true;
    }
    setDraft(encounter);
    const anchor = target.anchor;
    landOn(navKey('encounter', target.id), (el) => {
      const field = el.querySelector<HTMLTextAreaElement>('.encounter-notes');
      if (anchor && field) selectPhrase(field, anchor.phrase, anchor.occurrence);
    });
    return true;
  });

  // Save to compendium and Replace references edit this copy while the builder shows the
  // encounter, so the autosave below keeps their switch rather than overwriting it.
  const draftId = draft?.id;
  useEffect(() => {
    if (!draftId) return;
    registerBuilderDraft({
      encounterId: draftId,
      editTemplates: (edit) =>
        setDraft((d) => (d && d.id === draftId ? { ...d, combatants: edit(d.combatants) } : d)),
    });
    return () => registerBuilderDraft(null);
  }, [draftId]);

  // Autosave the builder draft.
  useEffect(() => {
    if (!draft || !draft.id) return;
    // Opened and not changed: the draft is still the encounter the campaign holds, so there is
    // nothing to write. Every edit makes a new object.
    const held = useCampaignStore.getState().current?.encounters.find((e) => e.id === draft.id);
    if (held === draft) return;
    // Each encounter has its own slot, so switching encounters, Back or closing the panel lets
    // the last edit land rather than dropping it (ADR 0015).
    scheduleSave(encounterSlot(draft.id), () => saveBuilderDraft(draft), 400);
  }, [draft]);

  if (!current) {
    return (
      <section>
        <p className="muted">Open a campaign first (Campaign panel).</p>
      </section>
    );
  }

  // Edit on a row or a fighter (ADR 0035): the editor takes the panel until Cancel or Confirm;
  // the builder's copy and the fight stay as they were underneath.
  if (creatureEdit) {
    return (
      <section className="creature-edit">
        <CreatureEditor
          key={creatureEdit.record.id}
          record={creatureEdit.record}
          own={creatureEdit.own}
          original={creatureEdit.original}
          origin={creatureEdit.origin}
          title={creatureEdit.title}
          onCancel={closeCreatureEdit}
          onSaved={closeCreatureEdit}
        />
      </section>
    );
  }

  // A copy that could not be opened says why in this panel (CLAUDE.md: never a silent no-op).
  const editError = creatureEditError && (
    <div className="banner error" role="alert">
      <span>{creatureEditError}</span>
      <button type="button" className="btn small" onClick={closeCreatureEdit}>
        Dismiss
      </button>
    </div>
  );

  if (fightId) {
    return (
      <>
        <CampaignErrorBanner />
        {editError}
        <CombatView />
      </>
    );
  }

  const finishedEncounter = finished
    ? current.encounters.find((e) => e.id === finished.encounterId)
    : undefined;

  const startCombat = async () => {
    if (!draft) return;
    cancelSave(encounterSlot(draft.id));
    const before = current.encounters.find((e) => e.id === draft.id);
    const saved = await saveEncounter(named(draft, before?.name ?? 'Encounter'));
    if (!saved) return;
    // The party joins when the encounter names none of it (ADR 0044).
    await begin(withParty(saved, current.pcs, null), current.pcs);
    setDraft(null);
  };

  return (
    <section className="encounters">
      <CampaignErrorBanner />
      {editError}
      {finished && !fightId && (
        <div className="card" data-testid="fight-result">
          <div className="row">
            <h2>{finishedEncounter?.name ?? 'Encounter'} finished</h2>
            <span className="spacer" />
            <button
              type="button"
              className="chrome-btn xs"
              aria-label="Dismiss result"
              title="Dismiss"
              onClick={dismissFinished}
            >
              <Icon name="close" />
            </button>
          </div>
          <p className="muted">
            {finished.result.rounds} rounds · {finished.result.xpEarned} XP
            {finished.result.casualties.length
              ? ` · fallen: ${finished.result.casualties.join(', ')}`
              : ''}
          </p>
        </div>
      )}
      {draft ? (
        <>
          <div className="row">
            <button
              type="button"
              className="chrome-btn"
              aria-label="Back to list"
              title="Back to list"
              onClick={() => setDraft(null)}
            >
              <Icon name="left" />
            </button>
          </div>
          <Builder
            key={draft.id}
            encounter={draft}
            onChange={setDraft}
            onEdit={(edit) =>
              setDraft((d) =>
                d && d.id === draft.id ? { ...d, combatants: edit(d.combatants) } : d,
              )
            }
            onStart={() => void startCombat()}
          />
        </>
      ) : (
        <div className="card">
          <div className="row">
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                void saveEncounter(newEncounter('New encounter')).then(
                  (saved) => saved && setDraft(saved),
                );
              }}
            >
              New encounter
            </button>
          </div>
          {current.encounters.length === 0 && <p className="muted">No encounters yet.</p>}
          {current.encounters.map((e) => (
            <div
              key={e.id}
              className="row encounter-row"
              data-testid="encounter-row"
              data-nav={navKey('encounter', e.id)}
            >
              <div className="encounter-row-text">
                <strong>{e.name}</strong>
                <span className="muted">
                  {e.combatants.reduce((n, t) => n + t.quantity, 0)} combatants
                  {e.results.length ? ` · fought ${e.results.length}×` : ''}
                </span>
                {e.state && (
                  <span className="badge in-progress">
                    combat in progress · round {e.state.round}
                  </span>
                )}
              </div>
              {confirmDelete === e.id ? (
                <span className="encounter-row-actions">
                  <InlineConfirm
                    name={e.name}
                    onConfirm={() => {
                      setConfirmDelete(null);
                      void removeEncounter(e.id);
                    }}
                    onKeep={() => setConfirmDelete(null)}
                  />
                </span>
              ) : (
                <span className="encounter-row-actions">
                  <span className="row-actions">
                    {e.state ? (
                      <button
                        type="button"
                        className="chrome-btn xs"
                        aria-label={`Resume combat: ${e.name}`}
                        title="Resume combat"
                        onClick={() => void resume(e)}
                      >
                        <Icon name="play" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="chrome-btn xs"
                        aria-label={`Start combat: ${e.name}`}
                        title={e.combatants.length === 0 ? 'Add combatants first' : 'Start combat'}
                        disabled={e.combatants.length === 0}
                        onClick={() => void begin(withParty(e, current.pcs, null), current.pcs)}
                      >
                        <Icon name="play" />
                      </button>
                    )}
                    <button
                      type="button"
                      className="chrome-btn xs"
                      aria-label={`Edit ${e.name}`}
                      title={e.state ? 'End the fight to edit it' : 'Edit'}
                      disabled={!!e.state}
                      onClick={() => setDraft(e)}
                    >
                      <Icon name="pencil" />
                    </button>
                    <button
                      type="button"
                      className="chrome-btn xs danger"
                      aria-label={`Delete ${e.name}`}
                      title={e.id === fightId ? 'End the fight to delete it' : 'Delete'}
                      disabled={e.id === fightId}
                      onClick={() => setConfirmDelete(e.id)}
                    >
                      <Icon name="trash" />
                    </button>
                  </span>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
