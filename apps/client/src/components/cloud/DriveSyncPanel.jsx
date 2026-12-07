import { useId, useRef, useState } from 'react';
import { api } from '../../api.js';
import {
  backupFileName,
  createBackup,
  parseBackup,
  restoreBackup,
} from '../../backup/libraryBackup.js';
import { liveSettingStores } from '../../backup/liveSettingStores.js';
import { useDriveSyncState } from '../../hooks/useDriveSyncState.js';
import { localStore } from '../../transport/localStore.js';
import { downloadBlob } from '../../vtt/download.js';

function syncTimeLabel(value) {
  if (!value) return 'Not synced yet';
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  } catch {
    return 'Previously synced';
  }
}

function statusCopy(state) {
  if (state.busy) {
    if (state.status === 'connecting') return 'Connecting to Google…';
    if (state.status === 'disconnecting') return 'Disconnecting…';
    return 'Syncing library…';
  }
  if (state.connected) return 'Connected';
  if (state.status === 'reconnect') return 'Reconnect required';
  if (!state.configured) return 'Not configured';
  return 'Not connected';
}

function count(value) {
  return Number.isFinite(value) ? value : 0;
}

function plural(value, one, many = `${one}s`) {
  return `${value} ${value === 1 ? one : many}`;
}

function listPhrase(parts) {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** What a parsed backup holds, for the restore confirmation. */
export function backupContentsCopy(parsed) {
  const sources = new Set(parsed.content.files.map((file) => file.sourceId ?? file.path));
  return listPhrase([
    plural(parsed.characters.length, 'character'),
    plural(parsed.homebrew.length, 'homebrew draft'),
    ...(sources.size > 0 ? [plural(sources.size, 'content source')] : []),
  ]);
}

/** The result line after a restore. */
export function restoreSummaryCopy(summary) {
  const added = [];
  if (summary.charactersAdded > 0) {
    const renamed =
      summary.charactersRenamed > 0
        ? ` (${summary.charactersRenamed} under a new name, as the name was taken)`
        : '';
    added.push(`${plural(summary.charactersAdded, 'character')}${renamed}`);
  }
  if (summary.contentSources > 0) {
    added.push(plural(summary.contentSources, 'content source'));
  }
  if (summary.homebrew > 0) {
    added.push(plural(summary.homebrew, 'homebrew draft'));
  }
  const skipped =
    summary.charactersSkipped +
    summary.contentSourcesSkipped +
    summary.homebrewSkipped;
  const sentences = [
    added.length > 0
      ? `Backup restored. Added ${listPhrase(added)}.`
      : 'Backup restored. Nothing new to add.',
  ];
  if (summary.settingsApplied > 0) {
    sentences.push(`Applied ${plural(summary.settingsApplied, 'setting')}.`);
  }
  if (skipped > 0) {
    sentences.push(
      `Kept ${plural(skipped, 'item')} already on this device as ${skipped === 1 ? 'it was' : 'they were'}.`,
    );
  }
  return sentences.join(' ');
}

function backupErrorCopy(error, fallback) {
  return error?.name === 'BackupError' ? error.message : fallback;
}

export function LocalBackupSection({
  beforeSync,
  onLibraryChanged,
  onSyncFinished,
}) {
  const [includeContent, setIncludeContent] = useState(true);
  const [busy, setBusy] = useState(null);
  const [pending, setPending] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const fileInput = useRef(null);
  const ids = useId();
  const titleId = `${ids}-title`;
  const switchLabelId = `${ids}-content`;

  const download = async () => {
    setBusy('download');
    setError(null);
    setResult(null);
    let flushed = false;
    try {
      await beforeSync?.();
      flushed = true;
      const bytes = await createBackup({
        store: localStore,
        includeContent,
        settingStores: liveSettingStores(),
      });
      downloadBlob(
        backupFileName(),
        new Blob([bytes], { type: 'application/zip' }),
      );
    } catch {
      setError(
        "The backup couldn't be made. Try again; nothing on this device was changed.",
      );
    } finally {
      if (flushed) onSyncFinished?.();
      setBusy(null);
    }
  };

  const chooseFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    setResult(null);
    setPending(null);
    try {
      const parsed = parseBackup(new Uint8Array(await file.arrayBuffer()));
      setPending({ name: file.name, parsed });
    } catch (caught) {
      setError(
        backupErrorCopy(
          caught,
          "That file couldn't be read as a backup. Choose a backup .zip made by this builder.",
        ),
      );
    }
  };

  const restore = async () => {
    if (!pending) return;
    setBusy('restore');
    setError(null);
    let started = false;
    try {
      await beforeSync?.();
      started = true;
      const summary = await restoreBackup(pending.parsed, {
        api,
        store: localStore,
        settingStores: liveSettingStores(),
      });
      setPending(null);
      setResult(restoreSummaryCopy(summary));
      await onLibraryChanged?.({
        source: 'content',
        message: 'Your backup was added to this device.',
      });
    } catch (caught) {
      setError(
        backupErrorCopy(
          caught,
          "The backup couldn't be fully restored. Anything added so far stays; nothing on this device was removed. Try again.",
        ),
      );
    } finally {
      if (started) onSyncFinished?.();
      setBusy(null);
    }
  };

  return (
    <section
      className="fcb-card fcb-cloud-card"
      aria-labelledby={titleId}
    >
      <h2 className="fcb-card-title" id={titleId}>
        Backup on this device
      </h2>
      <p className="fcb-cloud-card-copy">
        Save your characters, homebrew and settings to one file, or add them
        back from one.
      </p>

      <div className="fcb-cloud-switch-row">
        <button
          type="button"
          role="switch"
          aria-checked={includeContent}
          aria-labelledby={switchLabelId}
          className={`fcb-switch is-compact${includeContent ? ' is-on' : ''}`}
          disabled={busy !== null}
          onClick={() => setIncludeContent((value) => !value)}
        >
          <span className="fcb-switch-knob" />
        </button>
        <span id={switchLabelId}>Include imported content</span>
      </div>

      <div className="fcb-cloud-actions">
        <button
          type="button"
          className={`fcb-button${pending ? '' : ' fcb-button-primary'}`}
          disabled={busy !== null}
          onClick={() => void download()}
        >
          {busy === 'download' ? 'Preparing backup…' : 'Download backup'}
        </button>
        <button
          type="button"
          className="fcb-button"
          disabled={busy !== null}
          onClick={() => fileInput.current?.click()}
        >
          Restore from backup…
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(event) => void chooseFile(event)}
        />
      </div>

      {pending && (
        <div
          className="fcb-cloud-confirm"
          role="group"
          aria-label="Confirm restore"
        >
          <p>
            Restore “{pending.name}”? It holds{' '}
            {backupContentsCopy(pending.parsed)}. Nothing on this device is
            deleted. Settings in the backup replace your current ones.
          </p>
          <div className="fcb-cloud-actions">
            <button
              type="button"
              className="fcb-button fcb-button-primary"
              disabled={busy !== null}
              onClick={() => void restore()}
            >
              {busy === 'restore' ? 'Restoring…' : 'Restore'}
            </button>
            <button
              type="button"
              className="fcb-button"
              disabled={busy !== null}
              onClick={() => setPending(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {result && (
        <p className="fcb-cloud-result" role="status">
          {result}
        </p>
      )}

      {error && (
        <p className="fcb-alert" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export default function DriveSyncPanel({
  beforeSync,
  compact = false,
  onLibraryChanged,
  onReviewDuplicates,
  onSyncFinished,
}) {
  const drive = useDriveSyncState();
  const summary = drive.summary ?? {};
  const run = (action, { syncsLibrary = false } = {}) => {
    void (async () => {
      try {
        if (syncsLibrary) await beforeSync?.();
        await action();
        if (syncsLibrary) {
          await onLibraryChanged?.({
            source: 'cloud',
            message: 'Drive sync updated your local library.',
          });
        }
      } catch {
        // The service already exposes the user-safe error through observable state.
      } finally {
        if (syncsLibrary) onSyncFinished?.();
      }
    })();
  };
  const statusClass = drive.busy
    ? 'is-busy'
    : drive.connected
      ? 'is-connected'
      : '';

  return (
    <div className="fcb-cloud-sync">
      <div className={`fcb-cloud-heading ${compact ? 'is-compact' : ''}`}>
        <div>
          {!compact && <h1>Storage & sync</h1>}
          <p>Manage your local library and optional Google Drive sync.</p>
        </div>
        <span
          className={`fcb-cloud-status ${statusClass}`}
          role="status"
          aria-live="polite"
        >
          <span className="fcb-cloud-status-dot" aria-hidden="true" />
          {statusCopy(drive)}
        </span>
      </div>

      {drive.error && (
        <p className="fcb-alert" role="alert">
          {drive.error}
        </p>
      )}

      {count(summary.duplicateGroups) > 0 && (
        <div className="fcb-alert fcb-cloud-duplicate-alert" role="alert">
          <p>
            Drive sync found {count(summary.duplicateSources)} sources in{' '}
            {count(summary.duplicateGroups)} exact duplicate{' '}
            {count(summary.duplicateGroups) === 1 ? 'group' : 'groups'}.
            Nothing was removed.
          </p>
          <button
            type="button"
            className="fcb-button"
            onClick={onReviewDuplicates}
          >
            Review duplicates
          </button>
        </div>
      )}

      <div className="fcb-cloud-layout">
        <section className="fcb-card fcb-cloud-card">
          <h2 className="fcb-card-title">Your library</h2>

          <div
            className="fcb-cloud-summary-grid"
            aria-label="Library summary"
          >
            <div className="fcb-cloud-summary-item">
              <strong>{count(summary.characters)}</strong>
              <span>Characters</span>
            </div>
            <div className="fcb-cloud-summary-item">
              <strong>{count(summary.content)}</strong>
              <span>Content files</span>
            </div>
            <div className="fcb-cloud-summary-item">
              <strong>{count(summary.homebrew)}</strong>
              <span>Homebrew drafts</span>
            </div>
          </div>

          {!drive.configured && (
            <p className="fcb-cloud-card-copy">
              Google Drive is unavailable in this build.
            </p>
          )}

          {drive.connected && (
            <dl className="fcb-cloud-detail-list">
              <div>
                <dt>Google account</dt>
                <dd>
                  {drive.account?.emailAddress ||
                    drive.account?.displayName ||
                    'Connected account'}
                </dd>
              </div>
              <div>
                <dt>Last sync</dt>
                <dd>{syncTimeLabel(drive.lastSyncedAt)}</dd>
              </div>
              <div>
                <dt>Merge conflicts</dt>
                <dd>
                  {count(summary.conflicts) === 0
                    ? 'None'
                    : `${count(summary.conflicts)} safely retained in history`}
                </dd>
              </div>
            </dl>
          )}

          <div className="fcb-cloud-actions">
            {drive.configured && !drive.connected && (
              <button
                type="button"
                className="fcb-button fcb-button-primary"
                disabled={drive.busy}
                onClick={() =>
                  run(drive.connect, { syncsLibrary: true })
                }
              >
                {drive.status === 'reconnect'
                  ? 'Reconnect Google Drive'
                  : 'Connect Google Drive'}
              </button>
            )}
            {drive.connected && (
              <>
                <button
                  type="button"
                  className="fcb-button fcb-button-primary"
                  disabled={drive.busy}
                  onClick={() =>
                    run(drive.sync, { syncsLibrary: true })
                  }
                >
                  {drive.busy ? 'Syncing…' : 'Sync now'}
                </button>
                <button
                  type="button"
                  className="fcb-button"
                  disabled={drive.busy}
                  onClick={() => run(drive.disconnect)}
                >
                  Disconnect
                </button>
              </>
            )}
          </div>

          <details className="fcb-cloud-info">
            <summary>How Google Drive sync works</summary>
            <div>
              <p>
                Connect the same Google account on each device. DM Forge finds
                its library document, merges changes, and keeps a local offline
                copy.
              </p>
              <p>
                Your files travel directly between this browser and Google
                Drive. The temporary access token is not stored in your
                library.
              </p>
              <p>
                Google may occasionally ask you to reconnect. Your local work
                remains available while disconnected.
              </p>
              {!drive.configured && (
                <p>
                  This deployment needs a public Google OAuth client ID before
                  Drive can be connected. No client secret is required.
                </p>
              )}
            </div>
          </details>
        </section>

        <LocalBackupSection
          beforeSync={beforeSync}
          onLibraryChanged={onLibraryChanged}
          onSyncFinished={onSyncFinished}
        />
      </div>
    </div>
  );
}
