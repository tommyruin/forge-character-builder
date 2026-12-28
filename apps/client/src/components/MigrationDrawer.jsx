import { useRef, useState } from 'react';
import { api } from '../api';
import { useWorkspace } from './WorkspaceContext';
import Icon from './Icon';
import useDismissableOverlay from '../hooks/useDismissableOverlay';
import useSelectionOptions from '../hooks/useSelectionOptions';
import { choiceOf } from '../hooks/useMigrationIssues';
import { humanizeElementIdentifier } from './requirementPresentation';
import { sourceLabel } from './sourceLabel';

// One choice whose pick is missing, with the options to replace it.
function MissingChoice({ rule, slot }) {
  const { id, busy, run } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const numbered = (rule.selectionCount ?? 1) > 1;
  const { options, error, retry } = useSelectionOptions(id, rule.identifier, numbered ? slot : null, open);
  const needle = filter.trim().toLowerCase();
  const name = rule.name || rule.type;

  const pick = async (option) => {
    try {
      // The choice leaves the list once the character has the new pick.
      await run(() => api.characters.setSelection(id, rule.identifier, option.id, slot));
    } catch {
      /* The workspace reports the failed edit. */
    }
  };

  return (
    <div data-testid="migration-item" className="fcb-card p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="fcb-strong-text font-semibold">{name}</div>
          <p className="fcb-warning-note mt-1 text-xs">
            Previously: {humanizeElementIdentifier(rule.selectedElementIds[slot - 1])}
          </p>
        </div>
        <button
          data-testid="migration-fix"
          className="fcb-button shrink-0"
          disabled={busy}
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          type="button"
        >
          {open ? 'Hide' : 'Pick another'}
        </button>
      </div>

      {open && (
        <div className="mt-3 border-t border-[var(--fcb-border-soft)] pt-3">
          {error && (
            <p className="fcb-alert mb-2" role="alert">
              {error}{' '}
              <button type="button" className="fcb-button" onClick={retry}>Retry</button>
            </p>
          )}
          {!options && !error && <p className="fcb-empty-copy">Loading options…</p>}
          {options?.length === 0 && <p className="fcb-empty-copy">No options available.</p>}
          {options?.length > 8 && (
            <input
              className="fcb-input mb-2"
              type="search"
              aria-label={`Filter ${name} options`}
              placeholder="Filter…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          )}
          <div className="max-h-56 space-y-1 overflow-y-auto">
            {options
              ?.filter((option) => option.name.toLowerCase().includes(needle))
              .map((option) => (
                <button
                  key={option.id}
                  data-testid="migration-option"
                  disabled={busy}
                  onClick={() => pick(option)}
                  className="block w-full rounded border border-[var(--fcb-border-soft)] fcb-inset-panel px-3 py-1.5 text-left hover:border-[var(--fcb-warning-border)] disabled:opacity-50"
                  type="button"
                >
                  <span className="block">{option.name}</span>
                  {option.source && (
                    <span className="block text-xs text-[var(--fcb-text-faint)]">
                      {sourceLabel(option.source)}
                    </span>
                  )}
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Lists the picks and items whose content is not in the library
// (useMigrationIssues). A pick can be replaced here; an entry leaves the list
// when it is, or when its content is imported.
export default function MigrationDrawer({ onClose, onDismissAll }) {
  const { detail, busy, pendingMigration, libraryRevision } = useWorkspace();
  const pending = pendingMigration ?? [];
  const panelRef = useRef(null);
  const closeButtonRef = useRef(null);

  useDismissableOverlay({
    panelRef,
    initialFocusRef: closeButtonRef,
    onDismiss: onClose,
  });

  const choices = [];
  const items = [];
  for (const issue of pending) {
    const choice = choiceOf(issue, detail?.selectionRules);
    if (choice) choices.push(choice);
    else items.push(issue);
  }

  return (
    <div
      className="fcb-scrim-overlay fcb-side-drawer-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-testid="migration-drawer"
        aria-labelledby="fcb-migration-drawer-title"
        aria-modal="true"
        className="fcb-side-drawer"
        ref={panelRef}
        role="dialog"
      >
        <div className="fcb-side-drawer-header">
          <h3 className="fcb-panel-title" id="fcb-migration-drawer-title">
            Missing content
          </h3>
          <button
            onClick={onClose}
            className="fcb-icon-button"
            aria-label="Close"
            ref={closeButtonRef}
            type="button"
          >
            <Icon name="close" />
          </button>
        </div>

        <div className="fcb-side-drawer-body">
          <p className="fcb-muted-copy mb-4">
            This character uses content that isn’t in your library. Import it on the Content page
            to get everything back, or pick something else.
          </p>

          <div className="space-y-5 text-sm">
            {choices.length > 0 && (
              <section className="space-y-2">
                <h4 className="fcb-card-title text-sm">Choices</h4>
                {choices.map(({ rule, slot }) => (
                  <MissingChoice key={`${rule.identifier}:${slot}:${libraryRevision}`} rule={rule} slot={slot} />
                ))}
              </section>
            )}

            {items.length > 0 && (
              <section className="space-y-2">
                <h4 className="fcb-card-title text-sm">Items</h4>
                {items.map((issue) => (
                  <div
                    key={`${issue.ruleName}:${issue.previousElementId}`}
                    data-testid="migration-item"
                    className="fcb-card fcb-strong-text p-3 font-semibold"
                  >
                    {issue.ruleName || humanizeElementIdentifier(issue.previousElementId)}
                  </div>
                ))}
              </section>
            )}

            {pending.length === 0 && (
              <p className="fcb-empty-copy">Nothing is missing.</p>
            )}
          </div>

          <div className="mt-6 flex items-center justify-between gap-2 border-t border-[var(--fcb-border-soft)] pt-4">
            <button
              data-testid="migration-dismiss-all"
              className="fcb-button"
              disabled={busy || pending.length === 0}
              onClick={onDismissAll}
              title="Don’t show this list again for this character"
              type="button"
            >
              Dismiss all
            </button>
            <button className="fcb-button" onClick={onClose} type="button">
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
