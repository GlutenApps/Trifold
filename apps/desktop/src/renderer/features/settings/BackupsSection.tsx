import { InlineConfirm } from '../shell/InlineConfirm';
import { useCallback, useEffect, useState } from 'react';
import type {
  BackupCopyStatus,
  BackupFileInfo,
  BackupInfo,
  InterruptedRestore,
  LibraryInfo,
} from '@trifold/api';
import { useAppStore } from '../../stores/appStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { reloadForLibrary } from '../../stores/libraryChange';
import { flushPendingSaves } from '../../stores/pendingSaves';
import { Icon } from '../shell/icons';
import { formatWhen, plural } from '../../format';
import { done, failed, ResultMessage, type Result } from '../shell/ResultMessage';
import { SettingRow, SettingsSection } from './SettingsLayout';

/**
 * The Backups section of Library › Settings (DESIGN.md §4.2 and §10 M1 item 8, ADR 0015): the
 * daily backup switch and keep days, Back up now, the second copy location, the zips in the
 * Library and restore from one of them or from any file. Pending saves are flushed before a
 * backup or restore so the zip holds the last edit. `BackupsSection` below is the section; the
 * helpers above it format sizes, dates and a picked zip's manifest.
 */
function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const KIND_LABEL: Record<BackupInfo['kind'], string> = {
  daily: 'daily',
  manual: 'manual',
  quit: 'on close',
  preRestore: 'before restore',
};

/** A copy older than this is called out on the card (ADR 0015). */
const STALE_COPY_MS = 3 * 86_400_000;

/** What a picked zip holds, from its manifest, for the restore confirmation. */
function contents(file: BackupFileInfo): string {
  const m = file.manifest;
  if (!m) return file.name;
  return `${file.name}: ${plural(m.counts.campaigns, 'campaign')}, ${plural(
    m.counts.homebrew,
    'homebrew record',
  )}, ${plural(m.counts.sources, 'imported source')}${m.createdAt ? `, made ${formatWhen(m.createdAt)}` : ''}`;
}

function CopyStatusLine({ status }: { status: BackupCopyStatus }) {
  if (status.lastError) {
    return (
      <div className="banner error" role="alert" data-testid="backup-copy-status">
        <span>The last copy failed: {status.lastError}</span>
      </div>
    );
  }
  if (!status.lastCopyAt) {
    return (
      <p className="muted small" data-testid="backup-copy-status">
        Nothing copied yet. The next backup will be.
      </p>
    );
  }
  const stale = Date.now() - Date.parse(status.lastCopyAt) > STALE_COPY_MS;
  return (
    <p className={stale ? 'warn-text small' : 'muted small'} data-testid="backup-copy-status">
      Last copied {formatWhen(status.lastCopyAt)}
      {stale ? '. That is more than 3 days ago.' : ''}
    </p>
  );
}

/**
 * What a copy of a backup, or of a synced Library folder, lets someone else do
 * (docs/PLAYER-MODE.md, "Claims follow the Library"). One line per thing the Library holds that
 * is worth keeping to oneself; remote play adds its line here, not a second warning.
 */
export function sharingEffects(library: { joinedCampaigns: number }): string[] {
  const effects: string[] = [];
  if (library.joinedCampaigns > 0) {
    effects.push('play your characters in the campaigns you joined');
  }
  return effects;
}

/** The lines that apply to the open Library; empty when there is nothing to warn about. */
function useSharingEffects(): string[] {
  const joinedCampaigns = useJoinedStore((s) => s.joined.length);
  const loadJoined = useJoinedStore((s) => s.load);
  useEffect(() => {
    void loadJoined();
  }, [loadJoined]);
  return sharingEffects({ joinedCampaigns });
}

/** The one warning about sharing backups, beside where a backup is sent somewhere else. */
function SharingWarning({ effects }: { effects: readonly string[] }) {
  return (
    <div className="banner warn wraps" role="note" aria-label="Sharing backups">
      <span>
        <strong>Keep your backups to yourself.</strong> Anyone with a copy of a backup, or of your
        Library folder if it is synced, could:
        <ul className="backup-sharing-effects">
          {effects.map((effect) => (
            <li key={effect}>{effect}</li>
          ))}
        </ul>
      </span>
    </div>
  );
}

/**
 * A restore that stopped part-way (ADR 0015): the Library may be part old, part backup. It stays
 * until its leftover folders are deleted, offering the pre-restore backup that undoes it.
 */
function InterruptedBanner({
  stopped,
  asking,
  busy,
  onAsk,
  onRestore,
  onDelete,
}: {
  stopped: InterruptedRestore;
  asking: 'restore' | 'delete' | null;
  busy: boolean;
  onAsk(what: 'restore' | 'delete' | null): void;
  onRestore(name: string): void;
  onDelete(): void;
}) {
  const folders = stopped.folders.join(' and ');
  return (
    <div className="banner error wraps" role="alert" data-testid="restore-interrupted">
      <span>
        <strong>A restore stopped part-way</strong> ({formatWhen(stopped.startedAt)}). The Library
        may be part old, part backup.{' '}
        {stopped.safety
          ? `Restoring ${stopped.safety}, saved just before it, brings the Library back as it was.`
          : `No backup from just before it was found. What it replaced is in ${stopped.folders[0]} in the Library folder.`}{' '}
        Once the Library is as you want it, delete the restore’s leftover folders.
      </span>
      {asking === 'restore' && stopped.safety ? (
        <InlineConfirm
          name={stopped.safety}
          verb="Restore"
          question={`Replace the Library with ${stopped.safety}?`}
          onConfirm={() => onRestore(stopped.safety!)}
          onKeep={() => onAsk(null)}
        />
      ) : asking === 'delete' ? (
        <InlineConfirm
          name={folders}
          question={`Delete ${folders}? They hold the only copy of what the restore replaced.`}
          onConfirm={onDelete}
          onKeep={() => onAsk(null)}
        />
      ) : (
        <span className="row">
          {stopped.safety && (
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => onAsk('restore')}
            >
              Restore the pre-restore backup
            </button>
          )}
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => onAsk('delete')}
          >
            Delete leftover folders
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * Settings › Backups (DESIGN.md §4.2 and §10 M1 item 8, ADR 0015; layout ADR 0054): the schedule,
 * back up now, the second location, and restore from a file or the list.
 */
export function BackupsSection() {
  const library = useAppStore((s) => s.library);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const refreshLibrary = useAppStore((s) => s.load);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [copy, setCopy] = useState<BackupCopyStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [picked, setPicked] = useState<BackupFileInfo | null>(null);
  const [message, setMessage] = useState<Result | null>(null);
  const [interrupted, setInterrupted] = useState<InterruptedRestore[]>([]);
  const [asking, setAsking] = useState<{ id: string; what: 'restore' | 'delete' } | null>(null);
  const settings = library?.settings?.backups ?? null;
  const hasLibrary = library?.ok === true;
  const sharing = useSharingEffects();

  const refresh = useCallback(async () => {
    try {
      setBackups(await window.trifold.backups.list());
    } catch {
      setBackups([]);
    }
    try {
      setInterrupted(await window.trifold.backups.interrupted());
    } catch {
      setInterrupted([]);
    }
  }, []);

  useEffect(() => {
    if (hasLibrary) void refresh();
  }, [hasLibrary, library?.path, refresh]);

  useEffect(() => {
    void window.trifold.backups
      .copyStatus()
      .then(setCopy)
      .catch(() => setCopy(null));
    return window.trifold.on('backupCopy', setCopy);
  }, [library?.path]);

  const run = async (key: string, work: () => Promise<void>) => {
    setBusy(key);
    setMessage(null);
    try {
      await work();
    } catch (err) {
      setMessage(failed(err));
    } finally {
      setBusy(null);
    }
  };

  const backUpNow = () =>
    run('create', async () => {
      await flushPendingSaves();
      const info = await window.trifold.backups.create();
      setMessage(done(info ? `Wrote ${info.name}` : 'A backup is already running'));
      await refresh();
    });

  /**
   * Main reopens the Library after a restore, and after one that stopped part-way: layouts,
   * campaigns and the rest are read again (the shell first, so the layouts the backup brought
   * back are not written over).
   */
  const reloadLibrary = async () => {
    await refreshLibrary();
    const library = useAppStore.getState().library;
    if (library) await reloadForLibrary(library);
    await refresh();
  };

  const restoreWith = async (label: string, restoring: () => Promise<LibraryInfo>) => {
    await flushPendingSaves();
    let info: LibraryInfo;
    try {
      info = await restoring();
    } catch (err) {
      // Main opens the Library again only when the restore had begun changing it; a restore
      // it refused outright leaves the open campaign, and anything running in it, alone.
      const reopened = !(await window.trifold.campaigns.current().catch(() => null));
      if (reopened) await reloadLibrary();
      throw err;
    }
    await reloadLibrary();
    setMessage(
      info.ok
        ? done(`Restored ${label}. A copy of the previous state was saved first.`)
        : {
            text: `Restored, but the Library could not be reopened: ${info.error ?? 'unknown'}`,
            failed: true,
          },
    );
  };

  const restore = (name: string) =>
    run(name, async () => {
      setConfirm(null);
      await restoreWith(name, () => window.trifold.backups.restore(name));
    });

  const deleteLeftovers = (id: string) =>
    run(`leftovers-${id}`, async () => {
      setAsking(null);
      setInterrupted(await window.trifold.backups.removeInterrupted(id));
    });

  const pickFile = () =>
    run('pick', async () => {
      setPicked(await window.trifold.backups.chooseFile());
    });

  const restoreFile = (file: BackupFileInfo) =>
    run('file', async () => {
      setPicked(null);
      await restoreWith(file.name, () => window.trifold.backups.restoreFile(file.path));
    });

  const chooseCopyFolder = () =>
    run('copy', async () => {
      setCopy(await window.trifold.backups.chooseCopyFolder());
    });

  const stopCopying = () =>
    run('copy', async () => {
      setCopy(await window.trifold.backups.stopCopying());
    });

  return (
    <SettingsSection id="backups" icon="shield" title="Backups" testId="backups-card">
      {interrupted.map((stopped) => (
        <InterruptedBanner
          key={stopped.id}
          stopped={stopped}
          asking={asking?.id === stopped.id ? asking.what : null}
          busy={busy !== null}
          onAsk={(what) => setAsking(what ? { id: stopped.id, what } : null)}
          onRestore={(name) => {
            setAsking(null);
            void restore(name);
          }}
          onDelete={() => void deleteLeftovers(stopped.id)}
        />
      ))}
      <SettingRow
        label="Daily backup"
        htmlFor="backup-daily"
        hint="A zip of the Library once a day, and on close if anything changed."
      >
        <input
          id="backup-daily"
          type="checkbox"
          disabled={!hasLibrary}
          checked={settings?.enabled ?? true}
          onChange={(e) =>
            void updateSettings({
              backups: { ...(settings ?? { keepDays: 14 }), enabled: e.target.checked },
            })
          }
        />
        <label className="field inline">
          Keep
          <input
            type="number"
            className="narrow"
            min={1}
            max={365}
            disabled={!hasLibrary}
            value={settings?.keepDays ?? 14}
            onChange={(e) =>
              void updateSettings({
                backups: {
                  ...(settings ?? { enabled: true }),
                  keepDays: Math.min(365, Math.max(1, Number(e.target.value) || 14)),
                },
              })
            }
          />
          days
        </label>
      </SettingRow>

      <SettingRow label="Back up now" hint="Into the Library's backups folder.">
        <button
          type="button"
          className="btn primary"
          disabled={!hasLibrary || busy !== null}
          onClick={() => void backUpNow()}
        >
          {busy === 'create' ? 'Backing up…' : 'Back up now'}
        </button>
        <button
          type="button"
          className="btn"
          disabled={!hasLibrary}
          onClick={() => {
            setMessage(null);
            void window.trifold.backups
              .openFolder()
              .catch((err) => setMessage(failed(err, 'Could not open the backups folder: ')));
          }}
        >
          Open backups folder
        </button>
      </SettingRow>

      <SettingRow
        label="Second copy"
        hint="Also copy every backup to another drive or a synced folder."
        below={sharing.length > 0 ? <SharingWarning effects={sharing} /> : undefined}
        status={
          copy?.folder ? (
            <>
              <p className="small">
                <code className="backup-copy-target" data-testid="backup-copy-target">
                  {copy.target ?? copy.folder}
                </code>
              </p>
              <CopyStatusLine status={copy} />
            </>
          ) : null
        }
      >
        {copy?.folder ? (
          <>
            <button
              type="button"
              className="btn"
              disabled={!hasLibrary || busy !== null}
              onClick={() => void chooseCopyFolder()}
            >
              Change copy folder…
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy !== null}
              onClick={() => void stopCopying()}
            >
              Stop copying
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={!hasLibrary || busy !== null}
            onClick={() => void chooseCopyFolder()}
          >
            Choose folder…
          </button>
        )}
      </SettingRow>

      <SettingRow
        label="Restore"
        hint="Replaces the Library with a backup; the current state is saved first."
        below={
          <>
            {picked &&
              (picked.problem ? (
                <div className="banner error wraps" role="alert" data-testid="backup-file-picked">
                  <span>
                    {picked.name}: {picked.problem}
                  </span>
                  <button type="button" className="btn small" onClick={() => setPicked(null)}>
                    Dismiss
                  </button>
                </div>
              ) : (
                <div className="row" data-testid="backup-file-picked">
                  <InlineConfirm
                    name={picked.name}
                    verb="Restore"
                    question={`Replace the Library with ${contents(picked)}?`}
                    onConfirm={() => void restoreFile(picked)}
                    onKeep={() => setPicked(null)}
                  />
                </div>
              ))}
            {backups.length > 0 && (
              <details className="settings-fold">
                <summary>Backups in this Library ({backups.length})</summary>
                <p className="muted small" data-testid="backup-utc-note">
                  The date and time in a backup’s name are in UTC, not your local time. UTC never
                  repeats when the clock changes for a time zone or daylight saving, so one backup
                  can never be written over another. Hover a name for your local time.
                </p>
                <table className="track-table">
                  <thead>
                    <tr>
                      <th>Backup</th>
                      <th>Kind</th>
                      <th>Size</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {backups.map((b) => (
                      <tr key={b.name} className="backup-row" data-testid="backup-row">
                        <td title={`Made ${formatWhen(b.createdAt)}`}>{b.name}</td>
                        <td className="muted small">{KIND_LABEL[b.kind]}</td>
                        <td className="muted small">{size(b.sizeBytes)}</td>
                        <td>
                          {confirm === b.name ? (
                            <InlineConfirm
                              name={b.name}
                              verb="Restore"
                              question="Replace the Library with this backup?"
                              onConfirm={() => void restore(b.name)}
                              onKeep={() => setConfirm(null)}
                            />
                          ) : (
                            <span className="row-actions">
                              <button
                                type="button"
                                className="chrome-btn xs"
                                title="Restore this backup"
                                aria-label={`Restore ${b.name}`}
                                disabled={busy !== null}
                                onClick={() => setConfirm(b.name)}
                              >
                                <Icon name="undo" />
                              </button>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            )}
          </>
        }
      >
        <button
          type="button"
          className="btn"
          disabled={!hasLibrary || busy !== null}
          onClick={() => void pickFile()}
        >
          Restore from file…
        </button>
      </SettingRow>
      <ResultMessage
        result={message}
        onDismiss={() => setMessage(null)}
        className="muted small settings-message"
      />
    </SettingsSection>
  );
}
