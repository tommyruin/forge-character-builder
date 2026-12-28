import { useEffect, useRef } from 'react';

const TOP_TYPES = 6;

function DefinitionCounts({ counts }) {
  if (!counts.length) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {counts.map(([type, count]) => (
        <li key={type} className="fcb-stat-pill">{type} · {count.toLocaleString()}</li>
      ))}
    </ul>
  );
}

export default function ContentImportReview({ review, onInstall, onCancel }) {
  const title = useRef(null);
  useEffect(() => { title.current?.focus(); }, []);
  const { resolved, replacing, summary } = review;
  const { source, files, skippedCount } = resolved;
  const { counts, total, unreadable, duplicates, replaced, conflicts, conflictCount } = summary;
  return (
    <section
      className="fcb-file-manager-section text-sm"
      aria-labelledby="review-content-title"
    >
      <div>
        <h3 id="review-content-title" className="fcb-card-title" tabIndex={-1} ref={title}>
          Review import
        </h3>
        <p className="fcb-card-subtitle">{source.label}</p>
      </div>
      {replacing && (
        <p className="fcb-warning-note">
          This update replaces all files from <strong>{replacing.label}</strong>.
          Files missing from the update will be removed.
        </p>
      )}
      <div className="space-y-2">
        <strong>{total.toLocaleString()} {total === 1 ? 'definition' : 'definitions'} found</strong>
        <DefinitionCounts counts={counts.slice(0, TOP_TYPES)} />
        {counts.length > TOP_TYPES && (
          <details>
            <summary>Other rule types ({counts.length - TOP_TYPES})</summary>
            <DefinitionCounts counts={counts.slice(TOP_TYPES)} />
          </details>
        )}
        {duplicates > 0 && (
          <p>{duplicates.toLocaleString()} exact {duplicates === 1 ? 'duplicate' : 'duplicates'}.</p>
        )}
        {replaced > 0 && (
          <p>Replaces {replaced.toLocaleString()} {replaced === 1 ? 'entry' : 'entries'} in your library.</p>
        )}
        {skippedCount > 0 && (
          <p>{skippedCount} {skippedCount === 1 ? 'file' : 'files'} skipped.</p>
        )}
        {unreadable.size > 0 && (
          <p className="fcb-warning-note">
            Could not preview {unreadable.size} {unreadable.size === 1 ? 'file' : 'files'}.
            Check the file list before continuing.
          </p>
        )}
        <details>
          <summary>View {files.length} {files.length === 1 ? 'file' : 'files'}</summary>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs">
            {files.map(({ relativePath }) => (
              <li key={relativePath}>
                {relativePath}{unreadable.has(relativePath) && ' (no preview)'}
              </li>
            ))}
          </ul>
        </details>
      </div>
      <div className="fcb-import-actions">
        <button type="button" className="fcb-button fcb-button-primary" onClick={onInstall}>
          {replacing ? 'Replace source' : 'Install'}
        </button>
        <button type="button" className="fcb-button" onClick={onCancel}>Cancel</button>
      </div>
      {conflictCount > 0 && (
        <details>
          <summary>Rule conflicts ({conflictCount.toLocaleString()})</summary>
          <ul className="fcb-upload-list" tabIndex={0} aria-label="Rule conflicts">
            {conflicts.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.name}</strong> · {entry.type}
                <div>{entry.files.join(', ')}</div>
                <div>Uses {entry.used}</div>
              </li>
            ))}
          </ul>
          {conflictCount > conflicts.length && (
            <p className="fcb-import-help">{(conflictCount - conflicts.length).toLocaleString()} more not shown.</p>
          )}
        </details>
      )}
    </section>
  );
}
