import { useMemo, useState } from 'react';
import type { CreatureView, TableIntent } from '@trifold/api';
import { AddCompanion } from '../../../playerUi/AddCompanion';
import {
  removeCompanion,
  sendIntent,
  sendSummon,
  useReleasedUndo,
} from '../../../playerUi/connection';
import { creatureKey, orderMine } from '../../../playerUi/creatures';
import { useShellStore } from '../../stores/shellStore';
import { Icon } from '../shell/icons';
import { InlineConfirm } from '../shell/InlineConfirm';
import { CharacterLink, openSheet } from './CharacterLink';
import { CreatureStatus, TurnBadge } from './CreatureStatus';
import { lastSeenText, linkSentence, usePlayerTable } from './PlayerTable';
import { SyncNotices } from './SyncNotices';
import { AddCharacter, LeaveCampaign, LeavingNote, WaitingCharacters } from './WaitingCharacters';
import '../../../playerUi/web.css';

/**
 * My characters (docs/PLAYER-MODE.md, "My characters and Sheets"): the player console's quick
 * view of what the player has at this table, their character first, then each companion and
 * summon. A row is built like the GM's party rows (ADR 0055): HP is a button that opens the
 * Damage / Heal / Temp HP / Set editor under it, conditions add from a plus. Nothing is changed
 * here: every change is the request a phone would send, and the row shows what the GM's table
 * says back.
 */

export { conditionIntents, hpIntent } from './CreatureStatus';

/** A PC's name for its sheet's row, when the player holds more than one PC (ADR 0091). */
function named(mine: readonly CreatureView[], pc: CreatureView): string | undefined {
  return mine.filter((c) => c.kind === 'pc').length > 1 ? pc.name : undefined;
}

export function MyCharactersTool() {
  const { conn, selected, select, last, setTaking } = usePlayerTable();
  const view = conn.link === 'open' ? conn.view : null;
  const [hpOpen, setHpOpen] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // The PC first, each followed by its companions and summons.
  const ordered = useMemo(() => orderMine(view?.mine ?? []), [view?.mine]);
  const me = ordered[0];

  // Undo for Switch character lasts a few seconds (PLAYER-CONNECTOR.md, "Releasing").
  const { released, undo: undoRelease } = useReleasedUndo(conn);

  const undo = released && (
    <div className="banner" role="status">
      <span>Released {released.names.join(', ')}</span>
      <button type="button" className="btn small" onClick={undoRelease}>
        Undo
      </button>
    </div>
  );

  // Not at the table: the characters as the table last showed them, with nothing to change.
  if (!view && last && last.view.mine.length > 0) {
    return (
      <div className="my-characters" data-testid="my-characters">
        {undo}
        <SyncNotices />
        <p className="muted small my-characters-empty" role="status">
          {linkSentence(conn.link)} These are your characters as you last saw them,{' '}
          {lastSeenText(last.at)}.
        </p>
        <ul className="my-characters-list" aria-label="My characters">
          {orderMine(last.view.mine).map((c) => (
            <li key={creatureKey(c)} className="entity-row my-character" data-testid="my-character">
              <div className="row">
                <strong className="my-character-last">{c.name}</strong>
                <span className="row-actions">
                  <button
                    type="button"
                    className="chrome-btn xs"
                    aria-label={`Open ${c.name}’s sheet`}
                    title="Open sheet"
                    onClick={() => {
                      select(creatureKey(c));
                      openSheet(false);
                    }}
                  >
                    <Icon name="card" />
                  </button>
                </span>
                <span className="muted small">
                  {c.summon ? `${c.summon.type} · ` : ''}AC {c.ac ?? '—'}
                </span>
                {c.kind === 'pc' && <LeavingNote pcId={c.id} />}
                <span className="spacer" />
                {c.kind === 'pc' && <LeaveCampaign pcId={c.id} />}
              </div>
              <CreatureStatus creature={c} />
              {c.kind === 'pc' && <CharacterLink pcId={c.id} pcName={named(last.view.mine, c)} />}
            </li>
          ))}
        </ul>
        <WaitingCharacters />
        <AddCharacter />
      </div>
    );
  }

  if (!view || !me) {
    return (
      <div className="my-characters">
        {undo}
        <SyncNotices />
        <p className="muted small my-characters-empty" role="status">
          {!view
            ? `${linkSentence(conn.link)} Your characters show here when you are at the table.`
            : 'Pick your character on the VTT tab.'}
        </p>
        <WaitingCharacters />
        <AddCharacter />
      </div>
    );
  }

  const send = (c: CreatureView, intent: TableIntent) => sendIntent(conn, c, intent);

  if (adding && me.kind !== 'summon') {
    const owner = { kind: me.kind, id: me.id };
    return (
      <div className="my-characters pc-host">
        <AddCompanion
          options={view.summoning?.options ?? []}
          onBack={() => setAdding(false)}
          onAdd={(option, chosen) => {
            sendSummon(conn, owner, option, chosen);
            setAdding(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="my-characters" data-testid="my-characters">
      {undo}
      <SyncNotices />
      <ul className="my-characters-list" aria-label="My characters">
        {ordered.map((c) => {
          const key = creatureKey(c);
          const companion = c !== me && (c.kind === 'summon' || !!c.companionOf);
          return (
            <li
              key={key}
              className={`entity-row my-character${selected === key ? ' selected' : ''}`}
              data-testid="my-character"
            >
              <div className="row">
                <button
                  type="button"
                  className="my-character-name"
                  aria-pressed={selected === key}
                  title="Select: the VTT tab follows. Double-click to open the sheet"
                  onClick={() => select(key)}
                  onDoubleClick={() => {
                    select(key);
                    openSheet(false);
                  }}
                >
                  {c.name}
                </button>
                {c.turn && <TurnBadge turn={c.turn} />}
                <span className="muted small">
                  {c.summon ? `${c.summon.type} · ` : ''}AC {c.ac ?? '—'}
                  {c.movementLocked ? ' · movement locked' : ''}
                </span>
                {c.kind === 'pc' && <LeavingNote pcId={c.id} />}
                <span className="spacer" />
                <span className="row-actions">
                  <button
                    type="button"
                    className="chrome-btn xs"
                    aria-label={`Open ${c.name}’s sheet`}
                    title="Open sheet"
                    onClick={() => {
                      select(key);
                      openSheet(false);
                    }}
                  >
                    <Icon name="card" />
                  </button>
                  {c.kind === 'pc' && (
                    <button
                      type="button"
                      className="chrome-btn xs"
                      aria-label={`Edit ${c.name}’s sheet`}
                      title="Edit your sheet"
                      onClick={() => {
                        select(key);
                        openSheet(true);
                      }}
                    >
                      <Icon name="pencil" />
                    </button>
                  )}
                </span>
                {companion &&
                  (removing === key ? (
                    <InlineConfirm
                      name={c.name}
                      verb="Remove"
                      onConfirm={() => {
                        setRemoving(null);
                        removeCompanion(conn, c);
                      }}
                      onKeep={() => setRemoving(null)}
                    />
                  ) : (
                    <span className="row-actions">
                      <button
                        type="button"
                        className="chrome-btn xs danger"
                        aria-label={`Remove ${c.name}`}
                        title={c.kind === 'summon' ? 'Take out of play' : 'Give back to your GM'}
                        onClick={() => setRemoving(key)}
                      >
                        <Icon name="trash" />
                      </button>
                    </span>
                  ))}
                {c.kind === 'pc' && <LeaveCampaign pcId={c.id} />}
              </div>
              <CreatureStatus
                creature={c}
                live={{
                  hpOpen: hpOpen === key,
                  onToggleHp: () => setHpOpen((k) => (k === key ? null : key)),
                  onCloseHp: () => setHpOpen(null),
                  send: (intent) => send(c, intent),
                }}
              />
              {c.kind === 'pc' && <CharacterLink pcId={c.id} pcName={named(view.mine, c)} />}
              {c.summon?.concentrationLost && (
                <div className="banner warn" role="alert">
                  <span>Your concentration broke. Take {c.name} out of play?</span>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => conn.send({ type: 'keepSummon', tokenId: c.id })}
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={() => conn.send({ type: 'dismiss', tokenId: c.id })}
                  >
                    Remove
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <WaitingCharacters />
      <AddCharacter />
      <div className="row my-characters-actions">
        {view.summoning && view.summoning.mode !== 'off' && me.kind !== 'summon' && (
          <button type="button" className="btn small" onClick={() => setAdding(true)}>
            <Icon name="plus" />
            Add a companion
          </button>
        )}
        <span className="spacer" />
        <button
          type="button"
          className="btn small"
          title="Keep your character and pick or bring another"
          onClick={() => {
            // The picker is on the VTT tab (ADR 0091).
            setTaking(true);
            useShellStore.getState().openMajor('table');
          }}
        >
          Take another character
        </button>
        <button
          type="button"
          className="btn small"
          title="Give your character back and pick another"
          onClick={() => conn.send({ type: 'switch' })}
        >
          Switch character
        </button>
      </div>
    </div>
  );
}
