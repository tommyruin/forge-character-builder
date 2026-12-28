import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from '../api';
import {
  MAX_IMPORT_ROWS,
  findGitHubUpdates,
  resolveFilesSource,
  resolveFolderSource,
  resolveWebSource,
  summariseRulesImport,
} from '../contentImport';
import { driveSyncService } from '../cloud/driveSyncService';
import { loadServerCatalog, resolveWebOrServerSource } from '../serverContent';
import { findDuplicateContentGroups } from '../transport/contentDuplicates';
import { importedFileName } from '../transport/contentStorage';
import { localStore } from '../transport/localStore';
import CustomSpellModal from './custom/CustomSpellModal';
import { makePackSpellServices } from './custom/customServices';
import { spellDraftFromMissing } from './custom/draftModel';
import PackImportPanel from './homebrew/PackImportPanel';
import { sniffPackFile } from './homebrew/packFile';
import { convertFindingInPack, findingText, importReport, isPackFilePath } from './homebrew/packHealth';
import usePackImport from './homebrew/usePackImport';
import { collectionStoragePath } from './homebrew/xmlBuilder';
import ContentImportControls from './ContentImportControls';
import ContentImportReview from './ContentImportReview';
import DescriptionPanel from './DescriptionPanel';
import FilterSelect from './FilterSelect';
import RulesVersion from './RulesVersion';
import { InformationButton } from './InspectableItemControls';
import LocalPerformanceCacheControl from './LocalPerformanceCacheControl';
import MatchingPathsDisclosure from './MatchingPathsDisclosure';
import Icon from './Icon';
import { moveDialogFocus } from './dialogFocus';
import {
  describeContentRecord,
  filterUploadedFiles,
  retainVisibleSelection,
} from './contentBrowserState';
import { sourceLabel } from './sourceLabel';

const ACTIVE_IMPORT_STATUSES = new Set(['queued', 'running']);

// Type-filter sentinel: browse every element type at once. The engine already
// treats an omitted `type` as unfiltered, so this never reaches the wire.
export const ALL_TYPES = '*';
// Keep common filters in reach even in a library with dozens of imported types.
const TYPE_PRIORITY = new Map([['Spell', 0], ['Item', 1], ['Feat', 2]]);
const typePriority = (type) => TYPE_PRIORITY.get(type) ?? TYPE_PRIORITY.size;
const PAGE_SIZE = 25;

export function contentSourceOption(source) {
  // The builder's own rules can still be filtered to, under a name that is not a book's.
  if (typeof source === 'string') {
    return { key: source, value: source, label: sourceLabel(source, 'Built in') };
  }
  return {
    key: source.id,
    value: source.name,
    label: sourceLabel(source.name, 'Built in'),
  };
}

export function ContentSourceOption({ source }) {
  const option = contentSourceOption(source);
  return (
    <option key={option.key} value={option.value}>
      {option.label}
    </option>
  );
}

// What the engine found in the files just imported. "Accepted" only says that a file was stored;
// what is wrong inside it, down to a file with nothing in it, shows up here alone.
export function UploadDiagnostics({ diagnostics, onCreateSpell, onConvertFeature, convertingKey = null }) {
  const { groups, replaced } = importReport(diagnostics);
  if (groups.length === 0 && replaced === 0) return null;
  return (
    <div className="fcb-upload-findings" data-testid="cm-upload-diagnostics">
      {groups.length > 0 && (
        <>
          <p className="fcb-warning-note">Content warnings</p>
          <div className="fcb-upload-findings-list" role="group" aria-label="Content warnings" tabIndex={0}>
            {groups.map(({ title, findings }) => (
              <section key={title}>
                <h4>
                  {title} · {findings.length.toLocaleString()}
                </h4>
                <ul className="fcb-upload-list">
                  {findings.slice(0, MAX_IMPORT_ROWS).map((diag, index) => (
                    <li key={index}>
                      {findingText(diag)}
                      {diag.file && <span className="fcb-upload-finding-file">{importedFileName(diag.file)}</span>}
                      {/* A grant to a spell nothing defines can be fixed by making the spell. */}
                      {onCreateSpell &&
                        diag.kind === 'missing-grant' &&
                        diag.missingType === 'Spell' && (
                          <button
                            type="button"
                            className="fcb-button"
                            onClick={() => onCreateSpell(diag)}
                          >
                            Create spell
                          </button>
                        )}
                      {/* A Background Feature nothing attaches is fixed in the pack that wrote it, the
                          way Pack health does; a file that is not a pack has only the advice above. */}
                      {onConvertFeature &&
                        diag.kind === 'unattachable' &&
                        isPackFilePath(diag.file) && (
                          <button
                            type="button"
                            className="fcb-button"
                            disabled={convertingKey !== null}
                            onClick={() => onConvertFeature(diag)}
                          >
                            Convert to feature
                          </button>
                        )}
                    </li>
                  ))}
                </ul>
                {findings.length > MAX_IMPORT_ROWS && (
                  <p className="fcb-import-help">
                    {(findings.length - MAX_IMPORT_ROWS).toLocaleString()} more are not listed.
                  </p>
                )}
              </section>
            ))}
          </div>
        </>
      )}
      {replaced > 0 && (
        <p className="fcb-import-help" data-testid="cm-upload-replaced">
          {replaced === 1
            ? '1 built-in entry was replaced by the imported one.'
            : `${replaced.toLocaleString()} built-in entries were replaced by the imported ones.`}
        </p>
      )}
    </div>
  );
}

function UploadFileResults({ files }) {
  const rejected = files.filter((file) => !file.accepted);
  const accepted = files.filter((file) => file.accepted);
  const rows = (
    <ul className="fcb-upload-list">
      {[...rejected, ...accepted].map((file, index) => (
        <li
          key={`${file.fileName}-${index}`}
          className={file.accepted ? 'is-accepted' : 'is-rejected'}
        >
          {file.accepted ? 'Accepted' : 'Rejected'}: {file.fileName}
          {file.error && <span> — {file.error}</span>}
        </li>
      ))}
    </ul>
  );
  if (files.length <= 5) return rows;
  return (
    <details open={rejected.length > 0}>
      <summary>{accepted.length} accepted · {rejected.length} rejected</summary>
      {rows}
    </details>
  );
}

function DuplicateImportPrompt({ duplicate, onImportAnother, onUseExisting }) {
  return (
    <section
      className="fcb-alert fcb-duplicate-import-prompt"
      role="alertdialog"
      aria-labelledby="duplicate-import-title"
      aria-describedby="duplicate-import-description"
    >
      <h3 id="duplicate-import-title">This content may already be imported</h3>
      <p id="duplicate-import-description">
        The same filenames, folder paths, and exact file contents already exist
        in {duplicate.matches.length}{' '}
        {duplicate.matches.length === 1 ? 'source' : 'sources'}. Nothing new has
        been stored yet.
      </p>
      <ul>
        {duplicate.matches.map((source) => (
          <li key={source.id}>{source.label}</li>
        ))}
      </ul>
      <MatchingPathsDisclosure paths={duplicate.relativePaths} />
      <div className="fcb-import-actions">
        <button
          type="button"
          className="fcb-button fcb-button-primary"
          onClick={onUseExisting}
        >
          Use existing copy
        </button>
        <button
          type="button"
          className="fcb-button"
          onClick={onImportAnother}
        >
          Import another copy
        </button>
      </div>
    </section>
  );
}

function ContentFilesDrawer({
  open,
  onClose,
  returnFocusRef,
  fileInput,
  folderInput,
  upload,
  chooseFolder,
  importFolder,
  importWeb,
  webUrl,
  setWebUrl,
  serverEntries,
  installServerEntry,
  uploading,
  importProgress,
  contentProgress,
  cancelImport,
  importSources,
  updatableSourceIds,
  refreshSource,
  removeSource,
  removingSourceId,
  importJob,
  uploadResult,
  error,
  uploadedFiles,
  visibleFiles,
  fileFilter,
  setFileFilter,
  canRemoveFiles,
  removingPath,
  removeUploaded,
  review,
  pendingDuplicate,
  useExistingDuplicate,
  importDuplicateAnyway,
  duplicateGroups,
  resolvingDuplicateFingerprint,
  keepDuplicateSource,
  keepAllDuplicates,
  onCreateSpell,
  onConvertFeature,
  convertingKey,
  importNeed,
  packImport,
}) {
  const drawerRef = useRef(null);
  const closeButtonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const previousOverflow = document.body.style.overflow;
    const returnFocusTarget = returnFocusRef.current;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    const onKeyDown = (event) => {
      const active = document.activeElement;
      if (event.defaultPrevented || (active !== document.body && !drawerRef.current?.contains(active))) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      moveDialogFocus(drawerRef.current, event);
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      returnFocusTarget?.focus();
    };
  }, [onClose, open, returnFocusRef]);

  if (!open) return null;

  const fileCount = uploadedFiles?.length ?? 0;
  const activeImport =
    importJob && ACTIVE_IMPORT_STATUSES.has(importJob.status);

  return (
    <div
      className="fcb-file-drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="content-files-title"
        aria-describedby="content-files-description"
        className="fcb-file-drawer"
        data-testid="cm-file-drawer"
      >
        <header className="fcb-file-drawer-header">
          <div>
            <h2 id="content-files-title" className="fcb-panel-title">
              Manage files
            </h2>
            <p id="content-files-description" className="fcb-panel-subtitle">
              {uploadedFiles
                ? `${fileCount} ${
                    fileCount === 1 ? 'file' : 'files'
                  } stored on this device`
                : 'Loading files stored on this device…'}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="fcb-icon-button"
            aria-label="Close file manager"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>

        {review && <div className="fcb-file-drawer-body">{review}</div>}
        <div className="fcb-file-drawer-body" hidden={Boolean(review)}>
          {error && (
            <p className="fcb-alert" role="alert">
              {error}
            </p>
          )}

          {importNeed && (
            <section className="fcb-warning-note space-y-1" role="status" data-testid="cm-import-need">
              <p className="font-semibold">Looking for a source</p>
              <p className="text-sm">
                {importNeed.neededBy ? `${importNeed.neededBy} needs ` : 'A pack needs '}
                <strong data-testid="cm-import-need-label">{importNeed.label}</strong>
                {importNeed.type ? ` (${importNeed.type})` : ''}, which nothing in your library defines. Import the file that defines it below;
                this note goes away once the library has it.
              </p>
            </section>
          )}

          <PackImportPanel
            plan={packImport.plan}
            outcome={packImport.outcome}
            busy={packImport.busy}
            onApply={packImport.apply}
            onCancel={packImport.cancel}
            onDismiss={packImport.dismiss}
          />

          {pendingDuplicate && (
            <DuplicateImportPrompt
              duplicate={pendingDuplicate.duplicate}
              onUseExisting={useExistingDuplicate}
              onImportAnother={importDuplicateAnyway}
            />
          )}

          <ContentImportControls
            fileInput={fileInput}
            folderInput={folderInput}
            upload={upload}
            chooseFolder={chooseFolder}
            importFolder={importFolder}
            importWeb={importWeb}
            webUrl={webUrl}
            setWebUrl={setWebUrl}
            serverEntries={serverEntries}
            installServerEntry={installServerEntry}
            uploading={uploading}
            importProgress={importProgress}
            contentProgress={contentProgress}
            cancelImport={cancelImport}
            sources={importSources}
            updatableSourceIds={updatableSourceIds}
            refreshSource={refreshSource}
            removeSource={removeSource}
            removingSourceId={removingSourceId}
            duplicateGroups={duplicateGroups}
            resolvingDuplicateFingerprint={resolvingDuplicateFingerprint}
            onKeepDuplicateSource={keepDuplicateSource}
            onKeepAllDuplicates={keepAllDuplicates}
          />

          {(importJob || uploadResult) && (
            <section
              className="fcb-file-manager-section"
              aria-label="Latest import result"
            >
              {importJob && (
                <div
                  className="text-sm"
                  role="status"
                  aria-live="polite"
                >
                  <p className="mb-2 text-[var(--fcb-text)]">
                    Import job {importJob.status}
                    {importJob.elementCountAfterReload != null && (
                      <>
                        {' '}
                        — library now holds {
                          importJob.elementCountAfterReload
                        }{' '}
                        elements
                      </>
                    )}
                  </p>
                  {activeImport && (
                    <p className="mb-2 text-xs text-[var(--fcb-text-faint)]">
                      DM Forge is reloading content in the background. You can
                      keep using the library.
                    </p>
                  )}
                  {importJob.error && (
                    <p className="fcb-danger-note mb-2">{importJob.error}</p>
                  )}
                  <UploadFileResults files={importJob.files} />
                  <UploadDiagnostics
                    diagnostics={importJob.diagnostics}
                    onCreateSpell={onCreateSpell}
                    onConvertFeature={onConvertFeature}
                    convertingKey={convertingKey}
                  />
                </div>
              )}

              {uploadResult && !importJob && (
                <div
                  className="text-sm"
                  role="status"
                  aria-live="polite"
                >
                  {uploadResult.removedNote && (
                    <p className="mb-2 text-[var(--fcb-text)]">
                      {uploadResult.removedNote}
                    </p>
                  )}
                  <p className="mb-2 text-[var(--fcb-text)]">
                    Library now holds {uploadResult.elementCountAfterReload}{' '}
                    elements.
                  </p>
                  <UploadFileResults files={uploadResult.files} />
                  <UploadDiagnostics
                    diagnostics={uploadResult.diagnostics}
                    onCreateSpell={onCreateSpell}
                    onConvertFeature={onConvertFeature}
                    convertingKey={convertingKey}
                  />
                </div>
              )}
            </section>
          )}

          <section
            className="fcb-file-manager-section"
            aria-labelledby="uploaded-files-title"
          >
            <div className="fcb-file-list-heading">
              <div>
                <h3 id="uploaded-files-title" className="fcb-card-title">
                  Uploaded files
                </h3>
                <p className="fcb-card-subtitle">
                  Custom content available to the rules engine
                </p>
              </div>
              {uploadedFiles && (
                <span className="fcb-stat-pill">
                  <strong>{visibleFiles.length}</strong> shown
                </span>
              )}
            </div>

            {uploadedFiles?.length > 0 && (
              <label className="fcb-field-label">
                Filter files
                <input
                  className="fcb-input"
                  type="search"
                  placeholder="Filter uploaded files…"
                  value={fileFilter}
                  onChange={(event) => setFileFilter(event.target.value)}
                />
              </label>
            )}

            {!uploadedFiles && <p className="fcb-empty-copy">Loading…</p>}
            {uploadedFiles?.length === 0 && (
              <p className="fcb-empty-copy">
                No uploaded content files on this device.
              </p>
            )}
            {uploadedFiles?.length > 0 && visibleFiles.length === 0 && (
              <p className="fcb-empty-copy">
                No uploaded files match this filter.
              </p>
            )}
            {visibleFiles.length > 0 && (
              <ul className="fcb-file-list" data-testid="cm-uploaded-list">
                {visibleFiles.map((file) => {
                  const { path, fileName, logicalPath, sourceLabel } = file;
                  return (
                    <li key={path} className="fcb-file-row">
                      <span className="fcb-file-row-copy" title={path}>
                        <strong>{fileName}</strong>
                        <span>
                          {sourceLabel} · {logicalPath}
                        </span>
                      </span>
                      {canRemoveFiles && (
                        <button
                          type="button"
                          data-testid="cm-remove-file"
                          className="fcb-button fcb-button-danger shrink-0"
                          disabled={uploading || removingPath !== null}
                          onClick={() => removeUploaded(path)}
                          aria-label={`Remove ${path}`}
                        >
                          {removingPath === path ? 'Removing…' : 'Remove'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {!canRemoveFiles && uploadedFiles?.length > 0 && (
              <p className="text-xs text-[var(--fcb-text-faint)]">
                Removing files requires the in-browser engine.
              </p>
            )}
          </section>

          <LocalPerformanceCacheControl />
        </div>
      </aside>
    </div>
  );
}

export default function ContentManager({
  active = true,
  beforeLibraryMutation,
  duplicateReviewRequested = false,
  libraryRevision = 0,
  onLibraryChanged,
  onLibraryMutationFinished,
  onDuplicateReviewHandled,
  importNeed = null,
  onDismissNeed,
  registerSectionDeactivate,
}) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [contentProgress, setContentProgress] = useState(
    () => api.content.getLoadState?.() ?? null,
  );
  const [uploadResult, setUploadResult] = useState(null);
  const [importJob, setImportJob] = useState(null);
  // The latest result shows from a finished import job or from uploadResult, and the job card
  // wins, so every new result (or null to clear) goes through here: it drops a finished job and
  // keeps one that is still running.
  const showResult = useCallback((result) => {
    setImportJob((job) => (job && ACTIVE_IMPORT_STATUSES.has(job.status) ? job : null));
    setUploadResult(result);
  }, []);
  const [sources, setSources] = useState(/** @type {import('@forge-cb/api').WireList} */ ([]));
  const [browseType, setBrowseType] = useState(ALL_TYPES);
  const [edition, setEdition] = useState('all');
  const [browseError, setBrowseError] = useState(null);
  const [retry, setRetry] = useState(0);
  const previewDialog = useRef(null);
  const [inDialog, setInDialog] = useState(false);
  const resultsRef = useRef(null);
  const [sourceFilter, setSourceFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(null);
  // Per-type counts for the current source/search scope (the engine computes
  // them ignoring the type filter itself). Falls back to the library-wide
  // counts until the first scoped page arrives.
  const [scopedTypeCounts, setScopedTypeCounts] = useState(null);
  const [selectedElementId, setPreviewId] = useState(null);
  const [skip, setSkip] = useState(0);
  const [uploadedFiles, setUploadedFiles] = useState(null);
  const [removingPath, setRemovingPath] = useState(null);
  const [importSources, setImportSources] = useState([]);
  const [updatableSourceIds, setUpdatableSourceIds] = useState([]);
  const [webUrl, setWebUrl] = useState('');
  // Content this deployment offers from `server-content/catalog.json`; null when it offers none.
  const [serverCatalog, setServerCatalog] = useState(null);
  const [importProgress, setImportProgress] = useState(null);
  const [removingSourceId, setRemovingSourceId] = useState(null);
  const [pendingFolderSource, setPendingFolderSource] = useState(null);
  const [fileManagerOpen, setFileManagerOpen] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const [duplicateGroups, setDuplicateGroups] = useState([]);
  const [pendingReview, setPendingReview] = useState(null);
  const [pendingDuplicate, setPendingDuplicate] = useState(null);
  // A spell being made for a pack that granted it without defining it: the warning it answers,
  // and the collection of the builder that wrote it (null when the file is not one of those).
  const [spellFix, setSpellFix] = useState(null);
  // The unattachable finding being converted to a feature in its pack, while that runs.
  const [convertingKey, setConvertingKey] = useState(null);
  const [resolvingDuplicateFingerprint, setResolvingDuplicateFingerprint] =
    useState(null);
  const fileInput = useRef(null);
  const folderInput = useRef(null);
  const importAbortController = useRef(null);
  const manageFilesButton = useRef(null);
  const observedLibraryRevision = useRef(libraryRevision);

  const deferredFileFilter = useDeferredValue(fileFilter);
  // In-browser engine only: the remote backend has no per-file remove.
  const canRemoveFiles = typeof api.content.remove === 'function';
  const canManageSources = typeof api.content.replaceSource === 'function';

  // A new library can remove the source or type the user was browsing.
  const effectiveBrowseType = status
    ? (Object.hasOwn(status.elementTypes ?? {}, browseType) ? browseType : ALL_TYPES)
    : '';
  const effectiveSource = sources.some((source) => contentSourceOption(source).value === sourceFilter)
    ? sourceFilter : '';
  const hasFilters = search || effectiveSource || edition !== 'all' || effectiveBrowseType !== ALL_TYPES;
  const changeFilter = (setValue, value) => {
    setValue(value);
    setSkip(0);
    setPreviewId(null);
    setPage(null);
    setBrowseError(null);
  };
  const resetFilters = () => {
    changeFilter(setSearch, '');
    setEdition('all');
    setBrowseType(ALL_TYPES);
    setSourceFilter('');
  };
  const movePage = (offset) => {
    setSkip(offset);
    setPage(null);
    setPreviewId(null);
    resultsRef.current?.focus({ preventScroll: true });
    resultsRef.current?.scrollIntoView({ block: 'start' });
  };
  const setSelectedElementId = (id) => {
    setPreviewId(id);
    // The same container breakpoint that hides the desktop preview.
    if (resultsRef.current.closest('.fcb-content-grid').clientWidth <= 1080) {
      setInDialog(true);
      previewDialog.current.showModal();
    }
  };
  const visibleFiles = useMemo(
    () => filterUploadedFiles(uploadedFiles ?? [], deferredFileFilter),
    [deferredFileFilter, uploadedFiles],
  );
  const effectiveFileManagerOpen = fileManagerOpen || duplicateReviewRequested || importNeed !== null;
  const importUiOpen = active && effectiveFileManagerOpen;

  // The server's catalogue is asked for the first time the import controls open (once per page
  // load; loadServerCatalog keeps the answer). Installing needs tracked sources, so a transport
  // without them never asks.
  useEffect(() => {
    if (!importUiOpen || !canManageSources) return undefined;
    let alive = true;
    loadServerCatalog().then((catalog) => {
      if (alive) setServerCatalog(catalog);
    });
    return () => {
      alive = false;
    };
  }, [canManageSources, importUiOpen]);
  const dismissFileManager = useCallback(() => {
    importAbortController.current?.abort();
    setPendingReview(null);
    setFileManagerOpen(false);
  }, []);
  const closeFileManager = useCallback(() => {
    dismissFileManager();
    onDuplicateReviewHandled?.();
    onDismissNeed?.();
  }, [dismissFileManager, onDuplicateReviewHandled, onDismissNeed]);

  // A pack file shared from the Homebrew page opens as a pack, editable, wherever it is added.
  const packImport = usePackImport({
    api,
    store: localStore,
    beforeLibraryMutation,
    onLibraryChanged,
    onLibraryMutationFinished,
  });

  // The note about what to import goes away once the library defines it.
  useEffect(() => {
    if (!importNeed || !/^ID_[A-Z0-9_]+$/.test(importNeed.label)) return undefined;
    let alive = true;
    Promise.resolve(api.content.element(importNeed.label))
      .then((found) => {
        if (alive && found) onDismissNeed?.();
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [importNeed, libraryRevision, onDismissNeed]);

  const startSpellFix = useCallback(async (diag) => {
    const records = await localStore.listHomebrew();
    const collection = records.find((record) => collectionStoragePath(record) === diag.file) ?? null;
    setSpellFix({ diag, collection, pack: collection?.name ?? 'My homebrew' });
  }, []);

  // The pack was saved again with the spell in it, so the warning it answered is done with and the
  // library holds one more element.
  const finishSpellFix = useCallback(
    (saved) => {
      if (!saved) return;
      const { diag } = spellFix;
      const resolved = (entry) => entry.file === diag.file && entry.missingId === diag.missingId;
      const clean = (diagnostics) => (diagnostics ?? []).filter((entry) => !resolved(entry));
      setImportJob((job) => (job ? { ...job, diagnostics: clean(job.diagnostics) } : job));
      setUploadResult((result) => (result ? { ...result, diagnostics: clean(result.diagnostics) } : result));
      api.content.clearCache?.();
      void onLibraryChanged?.({ source: 'homebrew', result: saved.result });
    },
    [onLibraryChanged, spellFix],
  );

  // Convert to feature on a Background Feature no background attaches: the pack that wrote the file
  // gets the same conversion as its Pack health card, and is saved again, so the warning is done
  // with once the file reloads.
  const convertFeature = useCallback(
    async (diag) => {
      setConvertingKey(`${diag.file}:${diag.elementId}`);
      try {
        await beforeLibraryMutation?.();
        const outcome = await convertFindingInPack({ api, store: localStore, finding: diag });
        if (!outcome) {
          setError(
            `${diag.elementName ?? 'That element'} is no longer in a pack on this device, so it can't be converted here. Open the pack on the Homebrew page and check its Pack health.`,
          );
          return;
        }
        const resolved = (entry) =>
          entry.kind === 'unattachable' && entry.file === diag.file && entry.elementId === diag.elementId;
        const clean = (diagnostics) => (diagnostics ?? []).filter((entry) => !resolved(entry));
        setImportJob((job) => (job ? { ...job, diagnostics: clean(job.diagnostics) } : job));
        setUploadResult((result) => (result ? { ...result, diagnostics: clean(result.diagnostics) } : result));
        void onLibraryChanged?.({ source: 'homebrew', result: outcome.saved.result });
        if (!outcome.clean) {
          setError(
            `${outcome.pack.name} was converted and saved, but its file still has problems. Open it on the Homebrew page to see them in Pack health.`,
          );
        }
      } catch (caught) {
        setError(caught.message);
      } finally {
        setConvertingKey(null);
        onLibraryMutationFinished?.();
      }
    },
    [beforeLibraryMutation, onLibraryChanged, onLibraryMutationFinished],
  );

  const refresh = useCallback(() => {
    api.content
      .status()
      .then((next) => {
        setError(null);
        setStatus(next);
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => api.content.onLoadProgress?.(setContentProgress), []);

  useEffect(() => {
    api.content
      .sources()
      .then(setSources)
      .catch(() => setSources([]));
  }, []);

  // Device-cached uploaded content files (IndexedDB). Under the HTTP transport the store is
  // simply empty, so the panel degrades to its empty message.
  const refreshUploadedFiles = useCallback(() => {
    Promise.all([localStore.listContent(), localStore.listContentSources()])
      .then(async ([records, contentSources]) => {
        const sourcesById = new Map(
          contentSources.map((source) => [source.id, source]),
        );
        setUploadedFiles(
          records
            .map((record) => describeContentRecord(record, sourcesById))
            .sort((left, right) =>
              left.logicalPath.localeCompare(right.logicalPath),
            ),
        );
        setDuplicateGroups(
          await findDuplicateContentGroups(contentSources, records),
        );
      })
      .catch(() => {
        setUploadedFiles([]);
        setDuplicateGroups([]);
      });
  }, []);

  useEffect(() => {
    refreshUploadedFiles();
  }, [refreshUploadedFiles]);

  const refreshImportSources = useCallback(() => {
    if (!canManageSources) return Promise.resolve();
    return api.content
      .listSources()
      .then((list) => {
        setImportSources(list);
        // A hint only, and quiet on any failure. Repeat opens reuse the session's answers.
        findGitHubUpdates(list).then(setUpdatableSourceIds, () => {});
      })
      .catch(() => setImportSources([]));
  }, [canManageSources]);

  useEffect(() => {
    refreshImportSources();
  }, [refreshImportSources]);

  const refreshContentAfterImport = useCallback(() => {
    api.content.clearCache();
    refresh();
    refreshUploadedFiles();
    refreshImportSources();
    api.content
      .sources()
      .then(setSources)
      .catch(() => {});
  }, [refresh, refreshImportSources, refreshUploadedFiles]);

  useEffect(() => {
    if (observedLibraryRevision.current === libraryRevision) return;
    observedLibraryRevision.current = libraryRevision;
    setPage(null);
    setSkip(0);
    setScopedTypeCounts(null);
    setPreviewId(null);
    previewDialog.current?.close();
    refreshContentAfterImport();
  }, [libraryRevision, refreshContentAfterImport]);

  useEffect(
    () => registerSectionDeactivate?.(dismissFileManager),
    [registerSectionDeactivate, dismissFileManager],
  );

  useEffect(() => {
    if (!importJob || !ACTIVE_IMPORT_STATUSES.has(importJob.status))
      return undefined;

    const handle = window.setTimeout(async () => {
      try {
        // The worker settles every import in the upload call; a job reports only its status.
        /** @type {{ status: string, files?: unknown[], elementCountAfterReload?: number, diagnostics?: unknown[] }} */
        const next = await api.content.importStatus();
        setImportJob(next);
        if (!ACTIVE_IMPORT_STATUSES.has(next.status)) {
          api.content.clearCache();
          refresh();
          refreshUploadedFiles();
          api.content
            .sources()
            .then(setSources)
            .catch(() => {});
          if (next.status === 'succeeded') {
            // The job just set is this result, so it stays alongside it.
            setUploadResult({
              files: next.files,
              elementCountAfterReload: next.elementCountAfterReload,
              diagnostics: next.diagnostics ?? [],
            });
            await onLibraryChanged?.({ source: 'content' });
          }
          onLibraryMutationFinished?.();
        }
      } catch (e) {
        setError(e.message);
      }
    }, 1000);

    return () => window.clearTimeout(handle);
  }, [
    importJob,
    onLibraryChanged,
    onLibraryMutationFinished,
    refresh,
    refreshUploadedFiles,
  ]);

  const uploadUntrackedFiles = async (files, options = {}) => {
    if (!files.length) return;
    setUploading(true);
    setError(null);
    showResult(null);
    setImportProgress(null);
    let pendingImport = false;
    try {
      await beforeLibraryMutation?.();
      const result = await api.content.upload(files, null, options);
      if (result.status === 'duplicate') {
        setPendingDuplicate({
          duplicate: result.duplicate,
          retry: () => uploadUntrackedFiles(files, { allowDuplicate: true }),
        });
        return;
      }
      setImportJob(result);
      pendingImport = ACTIVE_IMPORT_STATUSES.has(result.status);
      if (!pendingImport) {
        refreshContentAfterImport();
        if (result.status === 'succeeded') {
          // The job just set is this result, so it stays alongside it.
          setUploadResult({
            files: result.files,
            elementCountAfterReload: result.elementCountAfterReload,
            diagnostics: result.diagnostics ?? [],
          });
          await onLibraryChanged?.({ source: 'content' });
        }
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setUploading(false);
      if (!pendingImport) onLibraryMutationFinished?.();
    }
  };

  const useExistingDuplicate = () => {
    const matchCount = pendingDuplicate?.duplicate.matches.length ?? 0;
    setPendingDuplicate(null);
    showResult({
      files: [],
      removedNote: `Used the existing ${
        matchCount === 1 ? 'source' : 'sources'
      }; no duplicate was imported.`,
      diagnostics: [],
    });
  };

  const importDuplicateAnyway = () => {
    const retry = pendingDuplicate?.retry;
    setPendingDuplicate(null);
    void retry?.();
  };

  const runTrackedImport = async (resolveSource) => {
    if (!canManageSources) return;
    const controller = new AbortController();
    importAbortController.current = controller;
    setUploading(true);
    setError(null);
    showResult(null);
    setPendingDuplicate(null);
    try {
      const resolved = await resolveSource({
        signal: controller.signal,
        onProgress: setImportProgress,
      });
      setImportProgress({ stage: 'preview', message: 'Checking rules…' });
      const summary = await summariseRulesImport(resolved.files, controller.signal, resolved.source.id, api.content.checkPack);
      if (!controller.signal.aborted) {
        setPendingReview({
          resolved,
          summary,
          replacing: importSources.find((source) => source.id === resolved.source.id),
        });
        setImportProgress(null);
      }
    } catch (caught) {
      if (caught.name === 'AbortError') {
        setImportProgress({
          stage: 'cancelled',
          message: 'Import cancelled. Existing content was not changed.',
        });
      } else {
        setImportProgress(null);
        setError(caught.message);
      }
    } finally {
      if (importAbortController.current === controller) {
        importAbortController.current = null;
        setUploading(false);
      }
    }
  };

  const installReviewedImport = async (resolved, options = {}) => {
    const fileCount = `${resolved.files.length} ${resolved.files.length === 1 ? 'file' : 'files'}`;
    setPendingReview(null);
    setUploading(true);
    setError(null);
    try {
      setImportProgress({
        stage: 'ingest',
        message: `Adding ${fileCount} to the rules library…`,
      });
      await beforeLibraryMutation?.();
      const result = await api.content.replaceSource(
        resolved.files,
        resolved.source,
        options,
      );
      if (result.status === 'duplicate') {
        setPendingDuplicate({
          duplicate: result.duplicate,
          retry: () =>
            installReviewedImport(resolved, { allowDuplicate: true }),
        });
        setImportProgress(null);
        return;
      }
      showResult({
        files: result.files,
        elementCountAfterReload: result.elementCountAfterReload,
        diagnostics: result.diagnostics ?? [],
        ...(result.status === 'unchanged'
          ? {
              removedNote: `${resolved.source.label} is already up to date.`,
            }
          : {}),
      });
      if (result.status === 'unchanged') {
        // The files match, but the source descriptor still took the new revision, so the list
        // must re-read it or "Update available" would stay on a source that is current.
        refreshImportSources();
        setImportProgress({
          stage: 'complete',
          message: `${resolved.source.label} is already up to date.`,
        });
        return;
      }
      refreshContentAfterImport();
      setImportProgress({
        stage: 'complete',
        message: `Imported ${fileCount} from ${resolved.source.label}.`,
      });
      await onLibraryChanged?.({ source: 'content' });
    } catch (caught) {
      setImportProgress(null);
      setError(caught.message);
    } finally {
      setUploading(false);
      onLibraryMutationFinished?.();
    }
  };

  const upload = async (event) => {
    event.preventDefault();
    const picked = Array.from(fileInput.current?.files ?? []);
    if (!picked.length) return;
    fileInput.current.value = '';
    // Pack files the builder wrote go to the pack importer; everything else is content as before.
    const files = [];
    for (const file of picked) {
      if (await sniffPackFile(file)) await packImport.start(file).catch((e) => setError(e.message));
      else files.push(file);
    }
    if (!files.length) return;
    if (!canManageSources) {
      void uploadUntrackedFiles(files);
      return;
    }
    void runTrackedImport(({ signal, onProgress }) =>
      resolveFilesSource(files, { signal, onProgress }),
    );
  };

  const importFolder = (event) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length) {
      setPendingFolderSource(null);
      return;
    }
    if (!canManageSources) {
      void uploadUntrackedFiles(files);
      return;
    }
    const existingSource = pendingFolderSource;
    setPendingFolderSource(null);
    void runTrackedImport(({ signal, onProgress }) =>
      resolveFolderSource(files, {
        existingSource,
        signal,
        onProgress,
      }),
    );
  };

  const chooseFolder = () => {
    setPendingFolderSource(null);
    folderInput.current?.click();
  };

  const importWeb = (event) => {
    event.preventDefault();
    const location = webUrl.trim();
    if (!location) return;
    void runTrackedImport(({ signal, onProgress }) =>
      resolveWebSource(location, {
        signal,
        onProgress,
      }),
    );
  };

  // A catalogue entry installs from the server itself (never from addresses inside its index
  // files), stored as a `url` source at `<catalogue>#<id>` under the catalogue's label. Refresh
  // recognises that location and re-reads the catalogue, so Update works like any web source.
  const installServerEntry = (entry) => {
    void runTrackedImport(({ signal, onProgress }) =>
      resolveWebOrServerSource(entry.location, { signal, onProgress }),
    );
  };

  const refreshSource = (source) => {
    if (source.kind === 'folder') {
      setPendingFolderSource(source);
      folderInput.current?.click();
      return;
    }
    void runTrackedImport(({ signal, onProgress }) =>
      resolveWebOrServerSource(source.location, {
        existingSource: source,
        signal,
        onProgress,
      }),
    );
  };

  const cancelImport = () => importAbortController.current?.abort();

  const keepDuplicateSource = async (group, keepSourceId) => {
    setResolvingDuplicateFingerprint(group.fingerprint);
    setError(null);
    let removedLocally = false;
    try {
      await beforeLibraryMutation?.();
      const result = await api.content.resolveDuplicates({
        keepSourceId,
        sourceIds: group.sourceIds,
      });
      removedLocally = true;
      refreshContentAfterImport();
      // A stale group: another tab or a Drive sync already removed the other
      // copies, so there is nothing to report as removed or to sync. The library still
      // changed, so the last result (and its warnings) no longer describes it.
      if (result.removedSourceIds.length === 0) {
        showResult(null);
        await onLibraryChanged?.({
          source: 'content',
          message: 'The other copies were already removed.',
        });
        return;
      }
      await onLibraryChanged?.({
        source: 'content',
        message: `Removed ${result.removedSourceIds.length} duplicate ${
          result.removedSourceIds.length === 1 ? 'source' : 'sources'
        }.`,
      });
      if (driveSyncService.getSnapshot().connected) {
        await driveSyncService.sync();
      }
      showResult({
        files: [],
        removedNote: `Kept ${
          group.sources.find((source) => source.id === keepSourceId)?.label ??
          'the selected source'
        } and removed the redundant copies${
          driveSyncService.getSnapshot().connected
            ? ' from this device and Drive'
            : ' from this device'
        }.`,
        diagnostics: result.diagnostics ?? [],
        elementCountAfterReload: result.elementCountAfterReload,
      });
    } catch (caught) {
      setError(
        removedLocally
          ? `The duplicate was removed locally, but Drive could not be updated: ${caught.message}`
          : caught.message,
      );
    } finally {
      setResolvingDuplicateFingerprint(null);
      onLibraryMutationFinished?.();
    }
  };

  const keepAllDuplicates = async (group) => {
    setResolvingDuplicateFingerprint(group.fingerprint);
    setError(null);
    try {
      await beforeLibraryMutation?.();
      await api.content.acknowledgeDuplicates({
        fingerprint: group.fingerprint,
        sourceIds: group.sourceIds,
      });
      refreshContentAfterImport();
      if (driveSyncService.getSnapshot().connected) {
        await driveSyncService.sync();
      }
      showResult({
        files: [],
        removedNote:
          'Kept every copy and remembered this decision across synced devices.',
        diagnostics: [],
      });
    } catch (caught) {
      setError(caught.message);
    } finally {
      setResolvingDuplicateFingerprint(null);
      onLibraryMutationFinished?.();
    }
  };

  const removeSource = async (source) => {
    if (
      !window.confirm(
        `Remove every file imported from "${source.label}" and reload the library? Characters using its elements will lose those picks.`,
      )
    )
      return;
    setRemovingSourceId(source.id);
    setError(null);
    try {
      await beforeLibraryMutation?.();
      const result = await api.content.removeSource(source.id);
      refreshContentAfterImport();
      showResult({
        files: [],
        elementCountAfterReload: result.elementCountAfterReload,
        diagnostics: result.diagnostics ?? [],
        removedNote: `Removed ${source.label}.`,
      });
      setImportProgress(null);
      await onLibraryChanged?.({ source: 'content' });
    } catch (caught) {
      setError(caught.message);
    } finally {
      setRemovingSourceId(null);
      onLibraryMutationFinished?.();
    }
  };

  // Remove one previously uploaded file: delete the IndexedDB copy + the engine's staged
  // copy and re-ingest without it (in-browser engine only; feature-detected above).
  const removeUploaded = async (path) => {
    if (!canRemoveFiles) return;
    if (
      !window.confirm(
        `Remove "${path}" and reload the library without it? Characters using its elements will lose those picks.`,
      )
    )
      return;
    setRemovingPath(path);
    setError(null);
    try {
      await beforeLibraryMutation?.();
      const result = await api.content.remove([path]);
      refreshContentAfterImport();
      showResult({
        files: [],
        elementCountAfterReload: result.elementCountAfterReload,
        diagnostics: result.diagnostics ?? [],
        removedNote: `Removed ${path}.`,
      });
      await onLibraryChanged?.({ source: 'content' });
    } catch (e) {
      setError(e.message);
    } finally {
      setRemovingPath(null);
      onLibraryMutationFinished?.();
    }
  };

  useEffect(() => {
    if (!effectiveBrowseType) return undefined;
    const controller = new AbortController();
    const handle = window.setTimeout(() => {
      /** @type {import('../transport/engineTransport').ContentElementsParams} */
      const params = { skip, take: PAGE_SIZE };
      if (edition !== 'all') params.ruleset = edition;
      if (effectiveBrowseType !== ALL_TYPES) params.type = effectiveBrowseType;
      if (effectiveSource) params.source = effectiveSource;
      if (search.trim()) params.search = search.trim();
      api.content
        .elements(params, { signal: controller.signal })
        .then((next) => {
          if (controller.signal.aborted) return;
          setBrowseError(null);
          setPage(next);
          if (next.typeCounts) setScopedTypeCounts(next.typeCounts);
          // The side panel can preview the top hit without taking focus.
          // In the single-column layout the info button opens a dialog instead.
          const wide = resultsRef.current?.closest('.fcb-content-grid')?.clientWidth > 1080;
          const first = wide ? next.items[0]?.id : null;
          setPreviewId((current) => retainVisibleSelection(current, next.items) ?? first ?? null);
        })
        .catch((e) => {
          if (!controller.signal.aborted && e.name !== 'AbortError') {
            setBrowseError('Could not load the results.');
          }
        });
    }, search ? 150 : 0);

    return () => {
      controller.abort();
      window.clearTimeout(handle);
    };
  }, [effectiveBrowseType, search, skip, effectiveSource, edition, libraryRevision, retry]);

  // The dropdown always lists every library type (so the current pick can't
  // vanish under a narrow source), but the counts follow the active scope.
  const elementTypes = Object.entries(status?.elementTypes ?? {})
    .sort(([a], [b]) => typePriority(a) - typePriority(b) || a.localeCompare(b))
    .map(([type, count]) => [
      type,
      scopedTypeCounts ? (scopedTypeCounts[type] ?? 0) : count,
    ]);
  const totalElementCount = elementTypes.reduce((sum, [, count]) => sum + count, 0).toLocaleString();

  return (
    <div>
      <div className="fcb-page-heading fcb-content-heading">
        <div>
          <h1>Content library</h1>
        </div>
        <div className="fcb-content-heading-actions">
          <button
            ref={manageFilesButton}
            type="button"
            className="fcb-button fcb-button-primary"
            data-testid="cm-manage-files"
            aria-label="Manage files"
            onClick={() => setFileManagerOpen(true)}
          >
            <Icon name="folder" />
            <span><span className="fcb-files-verb">Manage </span>files</span>
            {uploadedFiles?.length > 0 && <strong>{uploadedFiles.length}</strong>}
          </button>
        </div>
      </div>

      {error && !fileManagerOpen && (
        <p className="fcb-alert mb-4" role="alert">
          {error}
        </p>
      )}
      {status?.currentImport &&
        ACTIVE_IMPORT_STATUSES.has(status.currentImport.status) && (
          <p
            className="fcb-content-reload-status"
            role="status"
            aria-live="polite"
          >
            Content reload {status.currentImport.status}
          </p>
        )}

      <div className="fcb-content-grid">
        <section className="fcb-panel">
          <div className="fcb-panel-body">
            <div className="fcb-content-filters">
              <label className="fcb-field-label fcb-library-search">
                <span className="sr-only">Search</span>
                <Icon name="search" />
                <input
                  type="search"
                  className="fcb-input"
                  placeholder="Search by name or ID…"
                  value={search}
                  onChange={(event) => changeFilter(setSearch, event.target.value)}
                />
              </label>
              <RulesVersion name="library-edition" value={edition}
                onChange={(value) => changeFilter(setEdition, value)} />
              <label className="fcb-field-label">
                Type
                <FilterSelect
                  testId="cm-type-filter"
                  value={effectiveBrowseType}
                  disabled={elementTypes.length === 0}
                  placeholder={status ? "All types" : "Loading types…"}
                  options={[
                    {
                      value: ALL_TYPES,
                      label: `All types (${totalElementCount})`,
                      shortLabel: 'All types',
                    },
                    ...elementTypes.map(([type, count]) => ({
                      value: type,
                      label: `${type} (${count.toLocaleString()})`,
                    })),
                  ]}
                  onChange={(type) => type !== effectiveBrowseType && changeFilter(setBrowseType, type)}
                />
              </label>
              <label className="fcb-field-label">
                Source
                <FilterSelect
                  testId="cm-source-filter"
                  value={effectiveSource}
                  placeholder="All sources"
                  options={[
                    { key: '', value: '', label: 'All sources' },
                    ...sources.map((source) => contentSourceOption(source)),
                  ]}
                  onChange={(source) => source !== effectiveSource && changeFilter(setSourceFilter, source)}
                />
              </label>
            </div>

            <div className="fcb-content-summary" ref={resultsRef} tabIndex={-1}>
              <span role="status">
                {browseError ?? (page ? (
                  <>
                    <strong>{page.total.toLocaleString()}</strong>
                    {status?.elementCount > page.total && ` of ${status.elementCount.toLocaleString()}`}
                    {' '}{status?.elementCount === 1 ? 'entry' : 'entries'}
                  </>
                ) : 'Searching…')}
              </span>
              {browseError && <button type="button" className="fcb-button"
                onClick={() => setRetry((count) => count + 1)}>Retry</button>}
              {hasFilters && (
                <button type="button" className="fcb-button fcb-reset" aria-label="Clear filters" onClick={resetFilters}>
                  <Icon name="close" />
                  Clear
                </button>
              )}
            </div>
            <div className="fcb-scroll-panel">
              <table className="fcb-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {page?.items.map((item) => (
                    <tr
                      key={item.id}
                      className={
                        selectedElementId === item.id
                          ? 'fcb-row-inspected'
                          : ''
                      }
                    >
                      <td>
                        <div className="fcb-content-result">
                          <span>
                            <strong>{item.name}</strong>
                            <span className="fcb-result-type" data-kind={item.type}>
                              {item.type}
                            </span>
                          </span>
                          <InformationButton
                            elementId={item.id}
                            label={item.name}
                            aria-pressed={selectedElementId === item.id}
                            onInspect={setSelectedElementId}
                          />
                        </div>
                      </td>
                      <td className="fcb-result-source">
                        {sourceLabel(item.source, 'Built in') || '—'}
                      </td>
                    </tr>
                  ))}
                  {page?.items.length === 0 && (
                    <tr>
                      <td
                        colSpan={2}
                        className="text-[var(--fcb-text-faint)]"
                      >
                        No matches. Try a shorter name or clear the filters.
                      </td>
                    </tr>
                  )}
                  {!page && !browseError && (
                    <tr>
                      <td
                        colSpan={2}
                        className="text-[var(--fcb-text-faint)]"
                      >
                        Searching the library…
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {page && page.total > PAGE_SIZE && (
              <div className="fcb-toolbar mt-3 text-sm text-[var(--fcb-text-muted)]">
                <button
                  disabled={skip === 0}
                  onClick={() => movePage(Math.max(0, skip - PAGE_SIZE))}
                  className="fcb-button"
                >
                  Previous
                </button>
                <span>
                  {skip + 1}-{Math.min(skip + PAGE_SIZE, page.total)} of {page.total}
                </span>
                <button
                  disabled={skip + PAGE_SIZE >= page.total}
                  onClick={() => movePage(skip + PAGE_SIZE)}
                  className="fcb-button"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </section>

        <DescriptionPanel
          elementId={inDialog ? null : selectedElementId}
          placeholder="Use the info button beside a result to read its description."
        />
      </div>
      <dialog
        ref={previewDialog}
        className="fcb-content-dialog"
        aria-label="Rule details"
        onClose={() => { setInDialog(false); setPreviewId(null); }}
      >
        <form method="dialog">
          <button type="submit" className="fcb-button">Back to results</button>
        </form>
        <DescriptionPanel elementId={inDialog ? selectedElementId : null} />
      </dialog>

      <ContentFilesDrawer
        open={importUiOpen}
        onClose={closeFileManager}
        returnFocusRef={manageFilesButton}
        fileInput={fileInput}
        folderInput={folderInput}
        upload={upload}
        chooseFolder={chooseFolder}
        importFolder={importFolder}
        importWeb={importWeb}
        webUrl={webUrl}
        setWebUrl={setWebUrl}
        serverEntries={serverCatalog?.sources ?? []}
        installServerEntry={installServerEntry}
        uploading={uploading}
        importProgress={importProgress}
        contentProgress={contentProgress}
        cancelImport={cancelImport}
        importSources={importSources}
        updatableSourceIds={updatableSourceIds}
        refreshSource={refreshSource}
        removeSource={removeSource}
        removingSourceId={removingSourceId}
        importJob={importJob}
        uploadResult={uploadResult}
        error={error}
        uploadedFiles={uploadedFiles}
        visibleFiles={visibleFiles}
        fileFilter={fileFilter}
        setFileFilter={setFileFilter}
        canRemoveFiles={canRemoveFiles}
        removingPath={removingPath}
        removeUploaded={removeUploaded}
        review={pendingReview && (
          <ContentImportReview
            review={pendingReview}
            onInstall={() => void installReviewedImport(pendingReview.resolved)}
            onCancel={() => {
              setPendingReview(null);
              requestAnimationFrame(() => {
                const control = fileInput.current ?? document.querySelector('.fcb-import-mode .is-active');
                control?.focus();
              });
            }}
          />
        )}
        pendingDuplicate={pendingDuplicate}
        useExistingDuplicate={useExistingDuplicate}
        importDuplicateAnyway={importDuplicateAnyway}
        duplicateGroups={duplicateGroups}
        resolvingDuplicateFingerprint={resolvingDuplicateFingerprint}
        keepDuplicateSource={keepDuplicateSource}
        keepAllDuplicates={keepAllDuplicates}
        onCreateSpell={startSpellFix}
        onConvertFeature={convertFeature}
        convertingKey={convertingKey}
        importNeed={importNeed}
        packImport={packImport}
      />

      {spellFix && (
        <CustomSpellModal
          key={spellFix.diag.missingId}
          services={makePackSpellServices({
            api,
            store: localStore,
            collection: spellFix.collection,
            beforeSave: beforeLibraryMutation,
          })}
          characterName={spellFix.pack}
          pack={{ name: spellFix.pack }}
          initialDraft={spellDraftFromMissing(spellFix.diag)}
          onClose={() => setSpellFix(null)}
          onSaved={finishSpellFix}
        />
      )}
    </div>
  );
}
