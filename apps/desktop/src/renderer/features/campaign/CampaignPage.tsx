import { useEffect, useState } from 'react';
import { nowIso, type Character, type NPC, type PCCard, errorMessage } from '@trifold/schema';
import { landOn, navKey, useNavTarget } from '../../navigate';
import { useCampaignStore } from '../../stores/campaignStore';
import { CampaignErrorBanner } from './CampaignErrorBanner';
import { editedOnto } from './editedOnto';
import { useCompendiumStore } from '../../stores/compendiumStore';
import { useShellStore } from '../../stores/shellStore';
import { StatBlock } from '../compendium/StatBlock';
import { signed } from '../compendium/formatting';
import { SheetView } from '../character/SheetView';
import { mediaUrl } from '@trifold/api';
import { ArtThumb } from '../shell/ArtThumb';
import { tokenArtUrl } from '../presenter/tokenArt';
import { useArtStore } from '../../stores/artStore';
import { Icon } from '../shell/icons';
import { CampaignDetails } from './CampaignDetails';
import { CampaignNotes } from './CampaignNotes';
import { SessionsTab } from './SessionsTab';
import { SharedTab, sharedCount } from '../players/SharedTab';
import { SummonsTab } from '../players/SummonsTab';
import { InlineConfirm } from '../shell/InlineConfirm';
import { SubTabs, type SubTab } from '../shell/SubTabs';
import { useSourcesStore } from '../../stores/sourcesStore';
import { AddMenu } from './AddMenu';
import { HeldConditions } from './HeldConditions';
import { HpChip, HpEditor } from './HpBetweenFights';
import {
  FILTER_FROM,
  NO_NPC_FILTER,
  afterLongRest,
  groupNpcs,
  isCampaignSource,
  matchesNpcFilter,
  npcFilterIsOn,
  reviewFindings,
  withAnswer,
} from '@trifold/rules';
import { npcFilterOf, useNpcFilterStore } from '../../stores/npcFilterStore';
import { NO_VALUE, NpcFilterRow } from './NpcFilters';
import { useClassCheck } from '../character/classCheck';
import { AddNpcPanel, type AddNpcMode } from './AddNpcPanel';
import { blankNpc, blankPc, CopyFromCampaign, NpcEditor, PcEditor } from './CharacterEditors';
import { describePlan } from '../encounters/replaceReferences';
import { planNpcRemoval, removeNpcEverywhere } from './npcRemoval';
import { partyOf } from './party';
import { bringBack, pcLeaves } from './pcLeaving';
import { editsInPlace, refreshNpcRows, saveStatBlock } from './npcStatBlock';
import { formatDate, formatTime, isToday } from '../../format';
import { useCompendiumRecord } from '../compendium/useCompendiumRecord';

/** A PC card's HP as the tracker counts it: what it carries, else full. */
function pcHp(pc: PCCard) {
  return { current: pc.currentHp ?? pc.maxHp, max: pc.maxHp, temp: pc.tempHp ?? 0 };
}

/**
 * The NPC delete confirm (ADR 0037): where it is used, which it leaves, and whether its stat
 * block goes with it.
 */
export function deleteNpcQuestion(npc: NPC): string {
  const planned = planNpcRemoval(npc);
  if (!planned) return `Delete ${npc.name}?`;
  const { plan, fate } = planned;
  const used = describePlan(plan);
  const what = fate.creatureId ? `${npc.name} and its stat block` : npc.name;
  return [
    used ? `${npc.name} is in ${used}.` : '',
    `Delete ${what}${used ? ' and take it out of them' : ''}?`,
    fate.sharedWith ? `Its stat block stays: ${fate.sharedWith} uses it.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Where an NPC's stat block lives, in ADR 0037's words: this campaign only, the DM's homebrew
 * for all campaigns, or the book or file it came from.
 */
export function statBlockHome(sourceId: string, sourceNames: ReadonlyMap<string, string>): string {
  if (isCampaignSource(sourceId)) return 'This campaign';
  if (sourceId === 'homebrew') return 'Homebrew';
  return sourceNames.get(sourceId) ?? 'Compendium';
}

/**
 * The Campaign major (DESIGN.md §6.3). `CampaignPage` at the end of the file is the tab;
 * before it come the Party and NPCs sub-tabs, which show the HP carried between fights with
 * Long rest and Restore (ADR 0012). The PC card and NPC editors live in CharacterEditors.tsx,
 * the Notes sub-tab in CampaignNotes.tsx (ADR 0010), Sessions in SessionsTab.tsx, and
 * Companions and Shared sources in ../players.
 */

type CampaignTab = 'party' | 'npcs' | 'summons' | 'shared' | 'notes' | 'sessions';

/** What the Party and NPCs tabs show: their list, a form in its place, or the copy picker. */
type TabView<T> =
  | { kind: 'list' }
  | {
      kind: 'edit';
      item: T;
      key: number;
      /**
       * Just added from the compendium (ADR 0037): Cancel removes the NPC and the stat block copy
       * made for it, then returns to that search.
       */
      added?: { creatureId: string | null; query: string };
    }
  | { kind: 'copy'; mode?: AddNpcMode; query?: string }
  /** A player's sheet, shared from their Trifold (ADR 0078), to read. */
  | { kind: 'sheet'; id: string };

/**
 * A player's sheet as their Trifold shared it (ADR 0078), read-only: the player owns it, and
 * only its table numbers reach the card, through Accept (ADR 0071).
 */
function PlayerSheetView({ pc, onBack }: { pc: PCCard; onBack(): void }) {
  const shared = pc.playerSheet!;
  const character: Character = { ...shared.character, notes: '' };
  // Checked against this campaign's Player Character Content, the one it plays in (ADR 0086).
  const campaignId = useCampaignStore((s) => s.current?.campaign.id ?? null);
  const savePc = useCampaignStore((s) => s.savePc);
  // The GM's answers to the rules check (ADR 0086) live on the card, read fresh at each press.
  const answer = (id: string, value: 'approved' | 'declined') => {
    const now = useCampaignStore.getState().current?.pcs.find((p) => p.id === pc.id) ?? pc;
    void savePc({ ...now, approvals: withAnswer(now.approvals, id, value, nowIso()) });
  };
  return (
    <div className="card player-sheet-view" data-testid="player-sheet">
      <div className="row">
        <button
          type="button"
          className="chrome-btn"
          aria-label="Back to the party"
          title="Back to the party"
          onClick={onBack}
        >
          <Icon name="left" />
        </button>
        <h2 className="grow">{pc.name}</h2>
      </div>
      <p className="muted small" role="status">
        Shared from {shared.from ? `${shared.from}’s` : 'the player’s'} Trifold,{' '}
        {sharedWhen(shared.sharedAt)}. The player keeps it up to date; you can read it here.
      </p>
      <SheetView
        character={character}
        contentFor={campaignId}
        approvals={pc.approvals}
        onAnswer={(f, value) => answer(f.id, value)}
        sharedBy={shared.from || 'the player'}
      />
    </div>
  );
}

/**
 * How many of a shared sheet's rules check findings wait for the GM (ADR 0086): a badge on the PC
 * card that opens the sheet, where each is approved or declined. Nothing when none wait.
 */
function ToApprove({ pc, onOpen }: { pc: PCCard; onOpen(): void }) {
  const campaignId = useCampaignStore((s) => s.current?.campaign.id ?? null);
  const shared = pc.playerSheet!;
  const findings = useClassCheck(shared.character, campaignId, shared.from || 'the player');
  const { pending } = reviewFindings(findings, { approvals: pc.approvals, inCampaign: true });
  if (pending.length === 0) return null;
  return (
    <button
      type="button"
      className="badge warn clickable"
      data-testid="pc-to-approve"
      aria-label={`${pending.length} on ${pc.name}’s sheet to approve`}
      title="Outside of class rules: read the sheet to approve or decline"
      onClick={onOpen}
    >
      {pending.length} to approve
    </button>
  );
}

/** "today at 7:40 PM" or the date, for when a sheet was shared. */
function sharedWhen(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'some time ago';
  return `${isToday(at) ? 'today' : formatDate(iso)} at ${formatTime(at)}`;
}

function PartyTab() {
  const current = useCampaignStore((s) => s.current);
  const savePc = useCampaignStore((s) => s.savePc);
  const copyPc = useCampaignStore((s) => s.copyPc);
  const removePc = useCampaignStore((s) => s.removePc);
  const [view, setView] = useState<TabView<PCCard>>({ kind: 'list' });
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [leavingId, setLeavingId] = useState<string | null>(null);
  const [hpOpen, setHpOpen] = useState<string | null>(null);
  if (!current) return null;
  const party = partyOf(current.pcs);
  const left = current.pcs.filter((pc) => pc.left);
  const toList = (landId?: string) => {
    setView({ kind: 'list' });
    if (landId) landOn(navKey('pc', landId));
  };

  if (view.kind === 'edit') {
    return (
      <PcEditor
        key={view.key}
        pc={view.item}
        onCancel={() => toList()}
        onSave={(edited, another) => {
          // Only what the form changed goes onto the card as it is now: HP, conditions and
          // approvals a fight or a phone wrote while the form was open stay, and so does the
          // player's sheet, which is theirs (ADR 0078).
          const latest = useCampaignStore.getState().current?.pcs.find((p) => p.id === edited.id);
          void savePc(editedOnto(view.item, edited, latest)).then((saved) => {
            if (!saved) return;
            if (another) setView({ kind: 'edit', item: blankPc(), key: view.key + 1 });
            else toList(saved.id);
          });
        }}
      />
    );
  }
  if (view.kind === 'sheet') {
    const pc = current.pcs.find((p) => p.id === view.id);
    return pc?.playerSheet ? (
      <PlayerSheetView pc={pc} onBack={() => toList(pc.id)} />
    ) : (
      <div className="card">
        <p className="muted">This player’s sheet is no longer shared.</p>
        <button type="button" className="btn" onClick={() => toList()}>
          Back to the party
        </button>
      </div>
    );
  }
  if (view.kind === 'copy') {
    return (
      <CopyFromCampaign
        currentCampaignId={current.campaign.id}
        onBack={() => toList()}
        onCopy={(campaignId, id) => {
          void copyPc(campaignId, id).then((copied) => {
            if (copied) toList(copied.id);
          });
        }}
      />
    );
  }

  const exhausted = (pc: PCCard) => (pc.conditions ?? []).some((c) => c.name === 'Exhaustion');
  const wounded = party.filter(
    (pc) =>
      (pc.currentHp !== undefined && pc.currentHp < pc.maxHp) ||
      (pc.tempHp ?? 0) > 0 ||
      exhausted(pc),
  );
  // A long rest (2024 rules): full HP, temp HP gone, Exhaustion down a level (ADR 0049).
  const longRest = async () => {
    for (const pc of wounded) {
      const { currentHp: _spent, ...rested } = pc;
      await savePc({
        ...rested,
        tempHp: 0,
        ...(pc.conditions ? { conditions: afterLongRest(pc.conditions) } : {}),
      });
    }
  };
  return (
    <div className="card">
      <div className="row">
        <h2>Party</h2>
        <span className="spacer" />
        <button
          type="button"
          className="btn"
          disabled={wounded.length === 0}
          title="Everyone back to full HP, temp HP gone, Exhaustion down a level"
          onClick={() => void longRest()}
        >
          Long rest
        </button>
        <AddMenu
          label="Add PC"
          choices={[
            {
              label: 'Start blank',
              icon: 'pencil',
              run: () => setView({ kind: 'edit', item: blankPc(), key: 0 }),
            },
            {
              label: 'Import from another campaign…',
              icon: 'campaign',
              run: () => setView({ kind: 'copy' }),
            },
          ]}
        />
      </div>
      {party.length === 0 && <p className="muted">No PC cards yet.</p>}
      {party.map((pc) => {
        const hp = pcHp(pc);
        return (
          <div
            key={pc.id}
            className="entity-row pc-row"
            data-testid="pc-row"
            data-nav={navKey('pc', pc.id)}
          >
            <div className="row entity-head">
              <ArtThumb
                url={pc.portrait ? mediaUrl(current.campaign.slug, pc.portrait) : undefined}
              />
              <strong>{pc.name}</strong>
              <span className="muted">
                {pc.playerName ? `${pc.playerName} · ` : ''}
                {pc.classText ? `${pc.classText} ${pc.level} · ` : ''}
                AC {pc.ac} · Init {signed(pc.initiativeBonus)} · PP {pc.passives.perception}
              </span>
              {pc.playerSheet && (
                <ToApprove pc={pc} onOpen={() => setView({ kind: 'sheet', id: pc.id })} />
              )}
              <span className="spacer" />
              {confirmId === pc.id ? (
                <InlineConfirm
                  name={pc.name}
                  onConfirm={() => {
                    setConfirmId(null);
                    void removePc(pc.id);
                  }}
                  onKeep={() => setConfirmId(null)}
                />
              ) : leavingId === pc.id ? (
                <InlineConfirm
                  name={pc.name}
                  verb="Remove"
                  question={`Take ${pc.name} out of the campaign? ${pc.playerSheet?.from || 'Their player'} is told, and the card waits under Left the campaign.`}
                  onConfirm={() => {
                    setLeavingId(null);
                    void pcLeaves(pc.id, 'gm');
                  }}
                  onKeep={() => setLeavingId(null)}
                />
              ) : (
                <span className="row-actions">
                  {pc.playerSheet && (
                    <button
                      type="button"
                      className="chrome-btn xs"
                      aria-label={`Read ${pc.name}’s sheet`}
                      title={`Read the sheet ${pc.playerSheet.from || 'the player'} shared`}
                      onClick={() => setView({ kind: 'sheet', id: pc.id })}
                    >
                      <Icon name="card" />
                    </button>
                  )}
                  {pc.sheetUrl && (
                    <button
                      type="button"
                      className="chrome-btn xs"
                      aria-label={`Open ${pc.name}’s character sheet`}
                      title="Open the character sheet in a web tab"
                      onClick={() =>
                        useShellStore
                          .getState()
                          .addWebTab({ url: pc.sheetUrl!, title: `${pc.name}’s sheet` })
                      }
                    >
                      <Icon name="external" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="chrome-btn xs"
                    aria-label={`Edit ${pc.name}`}
                    title="Edit"
                    onClick={() => setView({ kind: 'edit', item: pc, key: 0 })}
                  >
                    <Icon name="pencil" />
                  </button>
                  {pc.character && (
                    <button
                      type="button"
                      className="chrome-btn xs danger"
                      aria-label={`Remove ${pc.name} from the campaign`}
                      title="Remove from the campaign: their player is told, and the card is kept"
                      onClick={() => setLeavingId(pc.id)}
                    >
                      <Icon name="door" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="chrome-btn xs danger"
                    aria-label={`Delete ${pc.name}`}
                    title="Delete"
                    onClick={() => setConfirmId(pc.id)}
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              )}
            </div>
            <div className="status-line">
              <HpChip
                name={pc.name}
                hp={hp}
                open={hpOpen === pc.id}
                onToggle={() => setHpOpen((id) => (id === pc.id ? null : pc.id))}
              />
              <HeldConditions
                name={pc.name}
                conditions={pc.conditions}
                onChange={(conditions) => void savePc({ ...pc, conditions })}
              />
            </div>
            {hpOpen === pc.id && (
              <HpEditor
                name={pc.name}
                hp={hp}
                onApply={(next) =>
                  void savePc({ ...pc, currentHp: next.current, tempHp: next.temp })
                }
                onClose={() => setHpOpen(null)}
              />
            )}
          </div>
        );
      })}
      {left.length > 0 && (
        <section className="party-left" aria-label="Left the campaign" data-testid="party-left">
          <h3>Left the campaign</h3>
          {left.map((pc) => (
            <div
              key={pc.id}
              className="entity-row pc-row"
              data-testid="left-pc-row"
              data-nav={navKey('pc', pc.id)}
            >
              <div className="row entity-head">
                <strong>{pc.name}</strong>
                <span className="muted">
                  {pc.left?.by === 'gm' ? 'Removed by you' : 'Taken out by their player'},{' '}
                  {formatDate(pc.left!.at)}
                </span>
                <span className="spacer" />
                {confirmId === pc.id ? (
                  <InlineConfirm
                    name={pc.name}
                    onConfirm={() => {
                      setConfirmId(null);
                      void removePc(pc.id);
                    }}
                    onKeep={() => setConfirmId(null)}
                  />
                ) : (
                  <span className="row-actions">
                    <button
                      type="button"
                      className="chrome-btn xs"
                      aria-label={`Bring ${pc.name} back`}
                      title="Bring back to the party"
                      onClick={() => void bringBack(pc)}
                    >
                      <Icon name="undo" />
                    </button>
                    <button
                      type="button"
                      className="chrome-btn xs danger"
                      aria-label={`Delete ${pc.name}`}
                      title="Delete"
                      onClick={() => setConfirmId(pc.id)}
                    >
                      <Icon name="trash" />
                    </button>
                  </span>
                )}
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

/**
 * An NPC's HP editor (ADR 0055). An NPC carries HP only once it has fought; before that it is at
 * its stat block's average, read when the editor opens.
 */
function NpcHpEditor({
  npc,
  onApply,
  onClose,
}: {
  npc: NPC;
  onApply(hp: { current: number; max: number; temp: number }): void;
  onClose(): void;
}) {
  const recordId = npc.hp ? undefined : npc.recordRef?.recordId;
  const record = useCompendiumRecord(recordId);
  const max =
    record === undefined ? null : record?.kind === 'monster' ? (record.data.hp?.average ?? 0) : 0;
  const hp = npc.hp ?? (max !== null ? { current: max, max, temp: 0 } : null);
  if (!hp) return <p className="muted small">Reading the stat block…</p>;
  return <HpEditor name={npc.name} hp={hp} onApply={onApply} onClose={onClose} />;
}

/**
 * An NPC's linked stat block, shown under its row. Fetched when opened, so a long NPC list costs
 * nothing until the DM asks.
 */
function NpcStatBlock({ npc }: { npc: NPC }) {
  const recordId = npc.recordRef?.recordId;
  const found = useCompendiumRecord(recordId);
  const record = found === undefined ? undefined : found?.kind === 'monster' ? found : null;
  const openRecord = useCompendiumStore((s) => s.openRecord);
  const openByKey = useCompendiumStore((s) => s.openByKey);
  const openMajor = useShellStore((s) => s.openMajor);
  if (!recordId) return null;
  if (record === undefined) return <p className="muted npc-statblock">Loading stat block…</p>;
  if (record === null) {
    return (
      <p className="muted npc-statblock">
        The linked stat block is not in the compendium any more ({npc.recordRef?.key}).
      </p>
    );
  }
  return (
    <div className="npc-statblock">
      <div className="row">
        <span className="spacer" />
        <button
          type="button"
          className="btn"
          onClick={() => {
            void openRecord(record.id).then(
              (ok) => ok && openMajor('compendium', { avoid: 'campaign' }),
            );
          }}
        >
          <Icon name="external" />
          Open in compendium
        </button>
      </div>
      <StatBlock
        record={record}
        onOpenSpell={(key) => {
          void openByKey('spell', key).then(
            (ok) => ok && openMajor('compendium', { avoid: 'campaign' }),
          );
        }}
      />
    </div>
  );
}

function NpcsTab() {
  const current = useCampaignStore((s) => s.current);
  const removeNpc = useCampaignStore((s) => s.removeNpc);
  const saveNpc = useCampaignStore((s) => s.saveNpc);
  const copyNpc = useCampaignStore((s) => s.copyNpc);
  const npcFromRecord = useCampaignStore((s) => s.npcFromRecord);
  // An NPC without a portrait shows its stat block's art; redraw when that changes (ADR 0033).
  useArtStore((s) => s.byKey);
  const sources = useSourcesStore((s) => s.sources);
  const loadSources = useSourcesStore((s) => s.load);
  const [view, setView] = useState<TabView<NPC>>({ kind: 'list' });
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [shownId, setShownId] = useState<string | null>(null);
  const [hpOpen, setHpOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const campaignId = current?.campaign.id ?? '';
  const chosen = useNpcFilterStore((s) => npcFilterOf(s, campaignId));
  const setFilter = useNpcFilterStore((s) => s.set);
  const clearFilter = useNpcFilterStore((s) => s.clear);
  const hasSources = sources.length > 0;
  useEffect(() => {
    if (!hasSources) void loadSources();
  }, [hasSources, loadSources]);
  const sourceNames = new Map(sources.map((s) => [s.id, s.name]));
  if (!current) return null;
  /** A failure outside the form goes to the campaign's banner at the top of the page. */
  const showError = (err: unknown) => useCampaignStore.setState({ error: errorMessage(err) });
  const toList = (landId?: string) => {
    setSaveError(null);
    setView({ kind: 'list' });
    if (landId) landOnNpc(landId);
  };

  if (view.kind === 'edit') {
    return (
      <NpcEditor
        key={view.key}
        npc={view.item}
        onCancel={() => {
          const added = view.added;
          if (!added) return toList();
          // Not saved after all: the NPC and its stat block copy go, back to the search.
          void (async () => {
            await removeNpc(view.item.id);
            if (added.creatureId) {
              await window.trifold.homebrew.remove(added.creatureId).catch(showError);
            }
            setView({ kind: 'copy', mode: 'compendium', query: added.query });
          })();
        }}
        saving={saving}
        error={saveError}
        inPlace={editsInPlace(view.item, { slug: current.campaign.slug, npcs: current.npcs })}
        onSave={(npc, another, statBlock) => {
          // A changed stat block is written first; the NPC follows, linked to it (ADR 0039).
          void (async () => {
            setSaving(true);
            setSaveError(null);
            try {
              // Only what the form changed, onto the NPC as it is now (HP and conditions a
              // fight or a phone wrote while the form was open stay).
              const latest = useCampaignStore.getState().current?.npcs.find((n) => n.id === npc.id);
              const edited = editedOnto(view.item, npc, latest);
              let next = edited;
              let record = null;
              if (statBlock) {
                ({ npc: next, record } = await saveStatBlock(edited, statBlock, {
                  draft: (id) => window.trifold.homebrew.draft(id, 'campaign'),
                  save: (r) => window.trifold.homebrew.save(r),
                }));
              }
              const saved = await saveNpc(next);
              if (!saved) return;
              if (record) await refreshNpcRows(saved, record);
              else if (saved.recordRef?.recordId !== view.item.recordRef?.recordId) {
                // Another stat block picked, or none now: the encounter rows take its numbers.
                const linked = saved.recordRef
                  ? await window.trifold.compendium.get(saved.recordRef.recordId).catch(() => null)
                  : null;
                await refreshNpcRows(saved, linked?.kind === 'monster' ? linked : null);
              }
              if (another) setView({ kind: 'edit', item: blankNpc(), key: view.key + 1 });
              else toList(saved.id);
            } catch (err) {
              setSaveError(errorMessage(err));
            } finally {
              setSaving(false);
            }
          })();
        }}
      />
    );
  }
  if (view.kind === 'copy') {
    return (
      <AddNpcPanel
        currentCampaignId={current.campaign.id}
        mode={view.mode ?? 'campaigns'}
        initialQuery={view.query}
        onBack={() => toList()}
        onCopy={(campaignId, id) => {
          void copyNpc(campaignId, id).then((copied) => {
            if (copied) toList(copied.id);
          });
        }}
        onFromRecord={(recordId, query) => {
          // Straight to its form: name, role and notes are what the DM changes first. A stat
          // block copy was made unless the creature was already this campaign's own.
          void npcFromRecord(recordId).then((made) => {
            if (!made) return;
            const copied = made.recordRef && made.recordRef.recordId !== recordId;
            setView({
              kind: 'edit',
              item: made,
              key: 0,
              added: { creatureId: copied ? made.recordRef!.recordId : null, query },
            });
          });
        }}
      />
    );
  }

  // The filter row shows once there are enough NPCs to need it; below that nothing is hidden.
  const filterable = current.npcs.length > FILTER_FROM;
  const filter = filterable ? chosen : NO_NPC_FILTER;
  const filtering = npcFilterIsOn(filter);
  const shown = current.npcs.filter((n) => matchesNpcFilter(n, filter));

  const npcRow = (n: NPC) => (
    <div key={n.id} className="entity-row" data-testid="npc-row" data-nav={navKey('npc', n.id)}>
      <div className="row">
        <ArtThumb
          url={tokenArtUrl(
            { ref: { kind: 'npc', npcId: n.id, name: n.name } },
            current.campaign.slug,
          )}
        />
        <strong>{n.name}</strong>
        {n.role && <span className="muted">{n.role}</span>}
        {n.location && <span className="muted">· {n.location}</span>}
        {!n.isAlive && <span className="badge">dead</span>}
        {n.recordRef && (
          <span
            className="badge source-pill npc-home"
            data-testid="npc-statblock-home"
            title={`Stat block: ${statBlockHome(n.recordRef.sourceId, sourceNames)}`}
          >
            {statBlockHome(n.recordRef.sourceId, sourceNames)}
          </span>
        )}
        <span className="spacer" />
        {confirmId === n.id ? (
          <InlineConfirm
            name={n.name}
            question={deleteNpcQuestion(n)}
            onConfirm={() => {
              setConfirmId(null);
              // The NPC may be gone and its stat block left: said in the page's banner.
              void removeNpcEverywhere(n).catch(showError);
            }}
            onKeep={() => setConfirmId(null)}
          />
        ) : (
          <span className="row-actions">
            {n.recordRef && (
              <button
                type="button"
                className="chrome-btn xs"
                aria-label={`Stat block for ${n.name}`}
                aria-pressed={shownId === n.id}
                title={shownId === n.id ? 'Hide stat block' : 'Show stat block'}
                onClick={() => setShownId((id) => (id === n.id ? null : n.id))}
              >
                <Icon name="tome" />
              </button>
            )}
            {n.hp && (n.hp.current < n.hp.max || n.hp.temp > 0 || !n.isAlive) && (
              <button
                type="button"
                className="chrome-btn xs"
                aria-label={`Restore ${n.name}`}
                title="Restore: back to full HP and alive"
                onClick={() =>
                  void saveNpc({
                    ...n,
                    hp: { current: n.hp!.max, max: n.hp!.max, temp: 0 },
                    isAlive: true,
                  })
                }
              >
                <Icon name="refresh" />
              </button>
            )}
            <button
              type="button"
              className="chrome-btn xs"
              aria-label={`Edit ${n.name}`}
              title="Edit"
              onClick={() => setView({ kind: 'edit', item: n, key: 0 })}
            >
              <Icon name="pencil" />
            </button>
            <button
              type="button"
              className="chrome-btn xs danger"
              aria-label={`Delete ${n.name}`}
              title="Delete"
              onClick={() => setConfirmId(n.id)}
            >
              <Icon name="trash" />
            </button>
          </span>
        )}
      </div>
      {(n.recordRef || n.hp || (n.conditions?.length ?? 0) > 0) && (
        <div className="status-line">
          {(n.recordRef || n.hp) && (
            <HpChip
              name={n.name}
              hp={n.hp ?? null}
              open={hpOpen === n.id}
              onToggle={() => setHpOpen((id) => (id === n.id ? null : n.id))}
            />
          )}
          <HeldConditions
            name={n.name}
            conditions={n.conditions}
            onChange={(conditions) => void saveNpc({ ...n, conditions })}
          />
        </div>
      )}
      {hpOpen === n.id && (
        <NpcHpEditor
          npc={n}
          onApply={(hp) => void saveNpc({ ...n, hp })}
          onClose={() => setHpOpen(null)}
        />
      )}
      {n.notes && <p className="muted">{n.notes}</p>}
      {shownId === n.id && <NpcStatBlock npc={n} />}
    </div>
  );

  return (
    <div className="card">
      <div className="row">
        <h2>NPCs</h2>
        <span className="spacer" />
        <AddMenu
          label="Add NPC"
          choices={[
            {
              label: 'Start blank',
              icon: 'pencil',
              run: () => setView({ kind: 'edit', item: blankNpc(), key: 0 }),
            },
            {
              label: 'Import from another campaign…',
              icon: 'campaign',
              run: () => setView({ kind: 'copy', mode: 'campaigns' }),
            },
            {
              label: 'Copy from the compendium…',
              icon: 'compendium',
              run: () => setView({ kind: 'copy', mode: 'compendium' }),
            },
          ]}
        />
      </div>
      {filterable && (
        <NpcFilterRow
          npcs={current.npcs}
          filter={filter}
          shown={shown.length}
          on={filtering}
          onChange={(patch) => setFilter(campaignId, patch)}
          onClear={() => clearFilter(campaignId)}
        />
      )}
      {current.npcs.length === 0 && <p className="muted">No NPCs yet.</p>}
      {current.npcs.length > 0 && shown.length === 0 && <p className="muted">No NPCs match.</p>}
      {filter.groupBy === 'none'
        ? shown.map(npcRow)
        : groupNpcs(shown, filter.groupBy, NO_VALUE[filter.groupBy]).map((g) => (
            <section key={g.key} className="npc-group" aria-label={g.label}>
              <h3>
                {g.label} <span className="muted">{g.npcs.length}</span>
              </h3>
              {g.npcs.map(npcRow)}
            </section>
          ))}
    </div>
  );
}

/**
 * Lands on an NPC row (ADR 0017), first clearing the NPCs tab's filters if they would hide it
 * (ADR 0092).
 */
function landOnNpc(id: string): void {
  const current = useCampaignStore.getState().current;
  const npc = current?.npcs.find((n) => n.id === id);
  if (current && npc) useNpcFilterStore.getState().reveal(current.campaign.id, npc);
  landOn(navKey('npc', id));
}

/**
 * The Campaign major (DESIGN.md §6.3): the open campaign's header, then Party, NPCs, Companions,
 * Shared sources, Notes and Sessions as sub-tabs. Notes fills the panel (ADR 0010); adventures
 * are folders in that tree now.
 */
export function CampaignPage() {
  const current = useCampaignStore((s) => s.current);
  const load = useCampaignStore((s) => s.load);
  const importXml = useCampaignStore((s) => s.importXml);
  const importing = useCampaignStore((s) => s.importing);
  const lastImport = useCampaignStore((s) => s.lastImport);
  const [tab, setTab] = useState<CampaignTab>('party');
  const [details, setDetails] = useState(false);

  useEffect(() => {
    void load();
  }, [load]);

  // Deep links (ADR 0017): pick the sub-tab. NPC and PC rows land here; a note or folder is
  // landed by the Notes sub-tab once it is showing.
  useNavTarget(['note', 'folder', 'npc', 'pc'], (target) => {
    setTab(target.type === 'npc' ? 'npcs' : target.type === 'pc' ? 'party' : 'notes');
    if (target.type === 'npc') {
      landOnNpc(target.id);
      return true;
    }
    if (target.type === 'pc') {
      landOn(navKey(target.type, target.id));
      return true;
    }
    return false;
  });

  const tabs: SubTab<CampaignTab>[] = current
    ? [
        { id: 'party', label: `Party (${partyOf(current.pcs).length})` },
        { id: 'npcs', label: `NPCs (${current.npcs.length})` },
        {
          id: 'summons',
          label: `Companions (${(current.campaign.settings.summonable ?? []).length})`,
        },
        { id: 'shared', label: `Shared sources (${sharedCount(current.campaign.settings)})` },
        {
          id: 'notes',
          label: `Notes (${current.notes.filter((n) => n.kind !== 'folder').length})`,
        },
        { id: 'sessions', label: `Sessions (${current.sessions.length})` },
      ]
    : [];

  return (
    <section className={`campaign${current && tab === 'notes' ? ' fill' : ''}`}>
      <CampaignErrorBanner />

      {lastImport && (
        <p className="muted" data-testid="campaign-import-report">
          {lastImport.mode === 'new' ? 'Imported' : 'Merged'} {lastImport.name}:{' '}
          {lastImport.counts.pcs} PCs, {lastImport.counts.npcs} NPCs, {lastImport.counts.notes}{' '}
          notes, {lastImport.counts.adventures} adventure folders, {lastImport.counts.encounters}{' '}
          encounters
          {lastImport.counts.statBlocks
            ? `, ${lastImport.counts.statBlocks} inline stat blocks`
            : ''}
          {lastImport.warnings.length
            ? ` · ${lastImport.warnings.length} warnings: ${lastImport.warnings.join('; ')}`
            : ''}
        </p>
      )}

      {!current ? (
        <p className="muted">Open a campaign from the Library.</p>
      ) : (
        <>
          <div className="row">
            <h2 className="campaign-title">{current.campaign.name}</h2>
            <span className="badge">{current.campaign.preferredEdition} rules</span>
            <span className="spacer" />
            <button
              type="button"
              className="btn"
              aria-expanded={details}
              onClick={() => setDetails((v) => !v)}
            >
              <Icon name="pencil" />
              Edit details
            </button>
            <button
              type="button"
              className="btn"
              disabled={importing}
              title="Merge a Game Master campaign XML, or a Fight Club GM export, into this campaign"
              onClick={() => void importXml('merge')}
            >
              Import Game Master XML…
            </button>
          </div>

          {details && (
            <CampaignDetails
              campaign={current.campaign}
              onClose={() => setDetails(false)}
              onChangeSharing={() => {
                setDetails(false);
                setTab('shared');
              }}
            />
          )}

          <SubTabs label="Campaign view" tabs={tabs} active={tab} onSelect={(id) => setTab(id)} />

          {tab === 'party' && <PartyTab />}
          {tab === 'npcs' && <NpcsTab />}
          {tab === 'summons' && <SummonsTab />}
          {tab === 'shared' && <SharedTab />}
          {tab === 'notes' && <CampaignNotes notes={current.notes} />}
          {tab === 'sessions' && <SessionsTab />}
        </>
      )}
    </section>
  );
}
