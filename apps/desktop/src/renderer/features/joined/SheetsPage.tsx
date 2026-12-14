import { useEffect, useMemo, useState } from 'react';
import type { CreatureView, TableIntent } from '@trifold/api';
import { itemOnOffer, messageItemFromSheet, statBlockRecordId } from '@trifold/rules';
import type { CompendiumRecord } from '@trifold/schema';
import { RecordBody } from '../compendium/RecordDetail';
import { useCharacterStore } from '../../stores/characterStore';
import { Icon } from '../shell/icons';
import { SheetView } from '../character/SheetView';
import { DeathPips } from '../character/AwayStatus';
import { SheetEditor } from '../character/SheetEditor';
import { CharacterPicture } from '../character/CharacterPicture';
import { BuildingCharacter } from '../character/BuildingCharacter';
import { ExternalEditor } from '../character/ExternalEditor';
import { CharacterSaveError } from '../character/CharacterSaveError';
import { SheetSetup } from './SheetSetup';
import { FormSheet } from '../character/Forms';
import { useJoinedStore } from '../../stores/joinedStore';
import { useMessagesStore } from '../../stores/messagesStore';
import { usePairedCharacter } from './CharacterLink';
import { CreatureStatus, TurnBadge } from './CreatureStatus';
import { sendIntent } from '../../../playerUi/connection';
import { creatureKey, orderMine } from '../../../playerUi/creatures';
import { usePlayerTable } from './PlayerTable';
import { SyncNotices } from './SyncNotices';

/**
 * Sheets (docs/PLAYER-MODE.md, "My characters and Sheets"; ADR 0069): the player console's
 * stage tab for the creature picked in My characters, in full. A switcher along the top mirrors
 * the dock's rows. The player's own character shows the linked character's sheet, with the
 * table's live HP and conditions above it while connected, and Edit on the sheet itself; a
 * companion or summon shows its stat block, read only, with the table's live HP and conditions
 * above it. The stat block is the GM's shared copy or the bundled SRD's; without one, what the
 * table sends of it.
 */

/**
 * The table's HP and conditions for one creature: the same controls and requests as its row. At
 * 0 HP in a fight, the death saves the GM's tracker keeps, read only (PLAYER-CONNECTOR.md, "Death saves").
 */
function LiveStatus({ creature }: { creature: CreatureView }) {
  const { conn } = usePlayerTable();
  const [open, setOpen] = useState(false);
  const send = (intent: TableIntent) => sendIntent(conn, creature, intent);
  return (
    <div className="sheet-live" data-testid="sheet-live">
      <CreatureStatus
        creature={creature}
        live={{
          hpOpen: open,
          onToggleHp: () => setOpen((v) => !v),
          onCloseHp: () => setOpen(false),
          send,
        }}
      >
        {creature.turn && <TurnBadge turn={creature.turn} />}
      </CreatureStatus>
      {(creature.deathSaves || creature.dead) && (
        <div className="tb-conc tb-death" role="group" aria-label="Death saves">
          <span className="tb-conc-name">Death saves</span>
          {creature.deathSaves && (
            <>
              <DeathPips label="Success" count={creature.deathSaves.successes} onSet={null} />
              <DeathPips label="Failure" count={creature.deathSaves.failures} onSet={null} />
            </>
          )}
          {creature.dead && (
            <span
              className="badge warn"
              role="status"
              title={`The GM’s tracker has ${creature.name} dead`}
            >
              Dead
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A creature's stat block as this Trifold has it: the shared copy the GM sent, or the bundled
 * SRD's, by record id; then any version by key. `'reading'` until it is known; null for none.
 */
function useStatBlock(creature: CreatureView): CompendiumRecord | null | 'reading' {
  const campaignId = useJoinedStore((s) => s.current?.campaignId ?? null);
  const [record, setRecord] = useState<CompendiumRecord | null | 'reading'>('reading');
  const recordId = creature.statBlock?.recordId;
  const key = creature.statBlock?.key;
  useEffect(() => {
    if (!recordId || !key || !campaignId) {
      setRecord(null);
      return;
    }
    setRecord('reading');
    let live = true;
    const id = statBlockRecordId(campaignId, { recordId, key });
    void (async () => {
      const exact = await window.trifold.compendium.get(id).catch(() => null);
      const found =
        exact ??
        (await window.trifold.compendium.findByKey('monster', key).catch(() => []))[0] ??
        null;
      if (live) setRecord(found?.kind === 'monster' ? found : null);
    })();
    return () => {
      live = false;
    };
  }, [campaignId, recordId, key]);
  return record;
}

/** A companion or summon: its stat block, read only, under the table's live numbers. */
function CompanionSheet({ creature, live }: { creature: CreatureView; live: boolean }) {
  const record = useStatBlock(creature);
  return (
    <div className="sheet-view" data-testid="companion-sheet">
      <div className="sheet-view-head">
        <h2 className="sheet-view-name">{creature.name}</h2>
        <span className="muted small">
          {creature.summon ? `${creature.summon.type} · ` : ''}AC {creature.ac ?? '—'}
        </span>
      </div>
      {live ? (
        <LiveStatus creature={creature} />
      ) : (
        <p className="muted small">
          {creature.hp ? `HP ${creature.hp.current}/${creature.hp.max}` : 'HP not tracked'}
        </p>
      )}
      {record === 'reading' ? null : record ? (
        <div className="sheet-view-section" data-testid="companion-statblock">
          <RecordBody record={record} onOpenSpell={() => undefined} />
        </div>
      ) : (
        creature.statBlock && (
          <p className="muted small">
            Its stat block is not on this computer yet. It arrives with what your GM shares when you
            are at the table.
          </p>
        )
      )}
    </div>
  );
}

export function SheetsPage() {
  const { conn, selected, select, last } = usePlayerTable();
  const editing = useCharacterStore((s) => s.editingSheet);
  const setEditing = useCharacterStore((s) => s.setEditingSheet);
  const change = useCharacterStore((s) => s.change);
  const flush = useCharacterStore((s) => s.flush);
  const building = useCharacterStore((s) => s.building);
  const linkCharacter = useJoinedStore((s) => s.linkCharacter);
  const view = conn.link === 'open' ? conn.view : null;
  const mine = useMemo(
    () => orderMine(view?.mine ?? last?.view.mine ?? []),
    [view?.mine, last?.view.mine],
  );
  const shown = mine.find((c) => creatureKey(c) === selected) ?? mine[0];
  // The PC whose sheet shows (ADR 0091): the one picked, else the first held. Holding none, the
  // character for the next PC held.
  const me = shown?.kind === 'pc' ? shown : mine.find((c) => c.kind === 'pc');
  const { character, characterId, loaded } = usePairedCharacter(me?.id ?? null);
  /** A form picked on the switcher (by key); a creature's tab puts it away. */
  const [formKey, setFormKey] = useState<string | null>(null);
  const forms = character?.forms ?? [];
  const form = forms.find((f) => f.key === formKey) ?? null;
  const ownShown = !shown || shown === me || (!me && shown === mine[0]);

  // Leaving the tab, or another character, writes what is pending.
  useEffect(() => {
    if (!characterId) return;
    return () => void flush(characterId);
  }, [flush, characterId]);

  // Import from PDF (ADR 0073) or the guided builder (docs/BUILDER.md), opened from My
  // characters: Create or Finish links what it made.
  if (building?.forJoined) {
    return (
      <div className="sheets-page" data-testid="sheets-page">
        <BuildingCharacter
          building={building}
          onMade={(made) => void linkCharacter(building.forJoined?.pcId ?? null, made.id)}
        />
      </div>
    );
  }

  return (
    <div className="sheets-page" data-testid="sheets-page">
      <CharacterSaveError />
      {me && <SyncNotices pcId={me.id} />}
      {(mine.length > 1 || forms.length > 0) && (
        <div className="subtablist" role="tablist" aria-label="Whose sheet">
          {mine.map((c) => {
            const key = creatureKey(c);
            const on = !form && c === shown;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                className={`subtab${on ? ' active' : ''}`}
                aria-selected={on}
                onClick={() => {
                  setFormKey(null);
                  select(key);
                }}
              >
                {c.name}
              </button>
            );
          })}
          {mine.length === 0 && character && (
            <button
              type="button"
              role="tab"
              className={`subtab${form ? '' : ' active'}`}
              aria-selected={!form}
              onClick={() => setFormKey(null)}
            >
              {character.name}
            </button>
          )}
          {/* Forms (reference only) follow the creatures. */}
          {forms.map((f) => (
            <button
              key={`form:${f.key}`}
              type="button"
              role="tab"
              className={`subtab${form === f ? ' active' : ''}`}
              aria-selected={form === f}
              title={`${f.name}: a form of ${character?.name ?? 'your character'}`}
              onClick={() => setFormKey(f.key)}
            >
              <Icon name="paw" />
              {f.name}
            </button>
          ))}
        </div>
      )}

      {form && character ? (
        <FormSheet
          key={`${character.id}:${form.key}`}
          form={form}
          character={character}
          live={view && me ? <LiveStatus creature={me} /> : undefined}
        />
      ) : !ownShown && shown ? (
        <CompanionSheet creature={shown} live={!!view} />
      ) : character ? (
        editing && character.kind === 'trifold' && character.sheet ? (
          <SheetEditor
            key={character.id}
            character={character}
            picture={<CharacterPicture character={character} size="head" />}
            onDone={() => {
              setEditing(false);
              void flush(character.id);
            }}
          />
        ) : editing ? (
          <div className="sheets-editing" data-testid="sheet-editing">
            <ExternalEditor
              key={character.id}
              character={character}
              picture={<CharacterPicture character={character} size="head" />}
              headClass="row character-head"
              rules
              onDone={() => {
                setEditing(false);
                void flush(character.id);
              }}
            />
          </div>
        ) : (
          <SheetView
            key={character.id}
            character={character}
            picture={<CharacterPicture character={character} size="head" />}
            onEdit={() => setEditing(true)}
            live={view && me ? <LiveStatus creature={me} /> : undefined}
            tableHp={
              view && me?.hp
                ? { max: me.hp.max, choosing: !!me.pending?.includes('maxHp') }
                : undefined
            }
            // The GM's answers to the rules check (ADR 0086) come with the PC the player holds.
            approvals={me?.approvals}
            // Give to… (ADR 0103): into one of this PC's conversations, at a table that keeps them.
            // A row gives only what is not on offer already in one of its conversations.
            {...(view && me && conn.messages
              ? {
                  giveLeft: (item) =>
                    item.quantity - itemOnOffer(conn.talk?.list ?? [], character.id, item.id),
                  onGive: (item) =>
                    useMessagesStore.getState().give({
                      name: item.name || 'Item',
                      quantity: 1,
                      max: Math.max(
                        1,
                        item.quantity - itemOnOffer(conn.talk?.list ?? [], character.id, item.id),
                      ),
                      sheet: { item: messageItemFromSheet(item, 1, character.id), as: me.id },
                    }),
                }
              : {})}
            // Rolling (ADR 0075): an initiative roll while the fight waits for it is entered there.
            rolls={{
              actor: me?.name ?? character.name,
              actorId: character.id,
              // Named for this PC at the table, when the player holds more than one (ADR 0091).
              ...(view && me ? { as: { creatureKind: me.kind, creatureId: me.id } } : {}),
              ...(view && me?.needsInitiative
                ? {
                    initiative: { creatureKind: me.kind, creatureId: me.id },
                    onInitiative: (value: number) =>
                      sendIntent(conn, me, { kind: 'initiative', value }),
                  }
                : {}),
            }}
            // Resources (ADR 0074): a hit die's healing goes to the table as an HP change.
            resources={{
              onChange: (next) => change(character.id, { sheet: next }),
              ...(view && me
                ? {
                    onHeal: (amount: number) => sendIntent(conn, me, { kind: 'hp', delta: amount }),
                  }
                : {}),
            }}
          />
        )
      ) : (
        <div className="sheets-empty">
          {!loaded ? (
            <p className="muted" role="status">
              Reading your characters…
            </p>
          ) : (
            // The same choices as above the map (ADR 0078), for the PC held if there is one.
            <SheetSetup key={me?.id ?? ''} pcId={me?.id ?? null} pcName={me?.name} />
          )}
        </div>
      )}
    </div>
  );
}
