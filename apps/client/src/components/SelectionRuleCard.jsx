import { useState } from 'react';
import useSelectionOptions from '../hooks/useSelectionOptions';
import {
  InformationButton,
  InspectableItemButton,
} from './InspectableItemControls';
import { useWorkspace } from './WorkspaceContext';
import { isSelectionIssue, issueMatchesRule, previousLabelFor } from '../hooks/useMigrationIssues';
import {
  getSelectionRulePresentation,
  suppressesIncompleteSelectionReminder,
  shouldShowSelectionOptionsLoading,
} from './selectionRulePresentation';
import { selectedElementLabel } from './selectionRuleLabels';
import Icon from './Icon';
import ChoiceEmblem from './ChoiceEmblem';
import { categoryEmblem, choiceEmblem } from './choiceArtwork';
import { sourceLabel } from './sourceLabel';

// Inspect control for an already-made pick, shown inside the card trigger (a real
// <button>), so it must be a role="button" span — nested <button>s are invalid —
// and swallow its events so activating it never toggles the card or slot.
function SelectedElementInfoButton({ elementId, label, onInspect }) {
  if (!elementId || !onInspect) return null;
  const activate = (event) => {
    event.stopPropagation();
    onInspect(elementId, event.currentTarget);
  };
  return (
    <span
      role="button"
      tabIndex={0}
      className="fcb-icon-button fcb-inline-icon"
      title="Read description"
      aria-label={`About ${label}`}
      onClick={activate}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activate(event);
        }
      }}
    >
      <Icon name="info" />
    </span>
  );
}

/**
 * @param {{
 *   characterId: string,
 *   rule: any,
 *   disabled?: boolean,
 *   initiallyOpen?: boolean,
 *   onSelect: (elementId: string, slot?: number) => unknown,
 *   onClear?: (slot?: number) => unknown,
 *   onInspect?: (elementId: string, source?: unknown) => void,
 *   sectionKey?: string,
 *   sectionLabel?: string,
 *   showRuleType?: boolean,
 * }} props
 */
export default function SelectionRuleCard({
  characterId,
  rule,
  disabled,
  onSelect,
  onClear,
  onInspect,
  sectionKey,
  sectionLabel,
  showRuleType = true,
  initiallyOpen = false,
}) {
  const workspace = useWorkspace();
  const { count, isMulti, displayTitle, isPlaceholderTitle, metaParts } =
    getSelectionRulePresentation(rule, { sectionLabel, showRuleType });
  const [open, setOpen] = useState(initiallyOpen);
  const [activeSlot, setActiveSlot] = useState(null);
  const [filter, setFilter] = useState('');
  const { options, error, retry } = useSelectionOptions(
    characterId, rule.identifier, isMulti ? activeSlot : null,
    open && (!isMulti || activeSlot != null),
  );
  const selectedIds = rule.selectedElementIds ?? [];
  const selectedCount = selectedIds.filter(Boolean).length;
  const suppressIncompleteReminder =
    suppressesIncompleteSelectionReminder(rule, { sectionKey });
  // The chosen element name(s), surfaced in the collapsed header so you don't have to
  // expand and scroll the option grid to see what's picked. Populated by the engine DTO
  // (SelectedElementNames); absent on older engine builds, in which case nothing extra shows.
  const selectedNames = (rule.selectedElementNames ?? []).filter(Boolean);
  const selectedSummary = selectedNames.length
    ? (selectedNames.length > 2
        ? `${selectedNames.slice(0, 2).join(', ')} +${selectedNames.length - 2} more`
        : selectedNames.join(', '))
    : null;
  // A placeholder title is the instruction "Choose one", which the answer
  // replaces: once something is picked the card leads with the pick. A real
  // rule name stays — it says which choice this is, and the rail may not.
  const showTitle = isMulti || !isPlaceholderTitle || !selectedSummary;
  // Whatever the card leads with is also what the icon-only controls name.
  const controlLabel = showTitle ? displayTitle : selectedSummary;

  // A content update invalidated this rule's stored pick: the engine flags it as
  // `wasInvalidated` on the first load after the change; on later loads (after the
  // engine's autosave erased the record) the workspace's persisted migration set
  // is the only source, matched by rule name + type. (Single-pick rules only.)
  const pendingEntry = (workspace?.pendingMigration ?? []).find(
    (issue) => isSelectionIssue(issue) && issueMatchesRule(issue, rule),
  );
  const needsRepick = !isMulti && !rule.hasSelection && (Boolean(rule.wasInvalidated) || Boolean(pendingEntry));
  const previousLabel = rule.previousElementName ?? rule.previousElementId
    ?? previousLabelFor(pendingEntry);

  const toggle = () => {
    setOpen(!open);
    setActiveSlot(null);
    setFilter('');
  };

  const openSlot = (slot) => {
    setActiveSlot((current) => (current === slot ? null : slot));
    setFilter('');
  };

  const needle = filter.trim().toLowerCase();
  const filtered = !needle ? options : options?.filter((option) =>
    [option.name, option.detail, sourceLabel(option.source)].some((text) =>
      String(text ?? '').toLowerCase().includes(needle),
    ),
  );

  const selectOption = async (option, slot) => {
    const trigger = document.activeElement?.closest('.fcb-rule-card')?.querySelector('.fcb-rule-trigger');
    try {
      await onSelect(option.id, slot);
      if (isMulti) setActiveSlot((current) => current === slot ? null : current);
      else if (sectionKey) {
        setOpen(false);
        // Collapsing a tall list otherwise leaves a phone halfway down
        // the rules text, with both the choice and Next out of sight.
        if (trigger instanceof HTMLElement && trigger.isConnected && trigger.closest('.fcb-rule-card')?.contains(document.activeElement)) {
          trigger.focus({ preventScroll: true });
          if (trigger.getBoundingClientRect().top < 0) trigger.scrollIntoView({ block: 'center' });
        }
      }
      setFilter('');
    } catch {
      // The workspace reports the failed edit. Keep the picker open for a retry.
    }
  };

  const clearSlot = async (slot) => {
    try {
      await onClear?.(slot);
      if (isMulti) setActiveSlot((current) => current === slot ? null : current);
      else if (isPlaceholderTitle) setOpen(true);
    } catch {
      // The workspace reports the failed edit and retains the existing selection.
    }
  };

  const optionName = (elementId, slotIndex) =>
    selectedElementLabel({
      elementId,
      slotIndex,
      options,
      selectedElementNames: rule.selectedElementNames ?? [],
    });

  const category = !isMulti && categoryEmblem(rule.type);
  // When no visible choice has suitable artwork, show the category once.
  const motifs = category && open ? filtered?.map((option) => choiceEmblem(rule.type, option)) : null;
  const illustrated = motifs?.some(Boolean);
  const sharedEmblem = category && open && filtered?.length > 0 && !illustrated;
  // A single shared source belongs above the grid. Keep it in each button's
  // accessible name, and show individual labels for mixed books and editions.
  const firstSource = sourceLabel(filtered?.[0]?.source);
  const commonSource = !isMulti && open && showTitle && firstSource &&
    filtered.every((option) => sourceLabel(option.source) === firstSource)
    ? firstSource : null;

  const renderOptionGrid = (slot) => (
    <>
      {(options.length > 8 || filter !== '') && (
        <label className="fcb-option-search">
          <Icon name="search" />
          <input
            className="fcb-input"
            type="search"
            aria-label={`Filter ${isPlaceholderTitle ? sectionLabel : displayTitle} options`}
            placeholder="Filter by name, detail or source…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
      )}
      <div
        className="fcb-option-grid md:grid-cols-2"
        data-gallery={(illustrated && options.length <= 16) || undefined}
      >
        {filtered.map((option, index) => (
          <div
            key={option.id}
            className={`fcb-option-row ${selectedIds[slot - 1] === option.id ? 'is-selected' : ''}`}
          >
            <InspectableItemButton
              elementId={option.canInspect ? option.id : null}
              onInspect={onInspect}
              onActivate={() => selectOption(option, slot)}
              activationDisabled={disabled}
              aria-pressed={selectedIds[slot - 1] === option.id}
              className="fcb-option-main"
            >
              {illustrated && <ChoiceEmblem motif={motifs[index] ?? category} />}
              <div className="fcb-option-copy">
                <div className="fcb-option-title">{option.name}</div>
                {option.detail && <div className="fcb-option-subtitle">{option.detail}</div>}
                {sourceLabel(option.source) && (
                  <div className={commonSource ? 'sr-only' : 'fcb-option-subtitle'}>
                    {sourceLabel(option.source)}
                  </div>
                )}
              </div>
            </InspectableItemButton>
            {option.canInspect && onInspect && (
              <InformationButton
                elementId={option.id}
                label={option.name}
                onInspect={onInspect}
              />
            )}
          </div>
        ))}
        {filtered.length === 0 && (
          <p className="fcb-empty-copy">
            {options.length === 0 ? 'No options available.' : 'No options match.'}
          </p>
        )}
      </div>
    </>
  );

  return (
    <div
      className="fcb-rule-card"
      data-primary-picker={(!isMulti && isPlaceholderTitle && !rule.hasSelection) || undefined}
    >
      <button
        onClick={toggle}
        className="fcb-rule-trigger"
        aria-expanded={open}
      >
        {sharedEmblem && <ChoiceEmblem motif={category} />}
        <div className="fcb-rule-trigger-main">
          {showTitle && (
            <div className="fcb-rule-title">
              {displayTitle}
              {commonSource && <span className="fcb-common-source">{commonSource}</span>}
            </div>
          )}
          {metaParts.length > 0 && (
            <div className="fcb-rule-subtitle flex gap-2">
              {metaParts.join(' · ')}
              {isMulti && selectedSummary && (
                <span className="min-w-0 flex-1 truncate" title={selectedNames.join(', ')}>
                  · {selectedSummary}
                </span>
              )}
            </div>
          )}
          {!isMulti && selectedSummary && (
            <div className="fcb-rule-selected flex items-center" title={selectedNames.join(', ')}>
              <span>{selectedSummary}</span>
              <SelectedElementInfoButton
                elementId={selectedIds[0]}
                label={selectedNames[0] ?? selectedSummary}
                onInspect={onInspect}
              />
              {onClear && (
                <span
                  role="button"
                  tabIndex={disabled ? -1 : 0}
                  aria-disabled={disabled}
                  className="fcb-icon-button fcb-inline-icon fcb-button-danger"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (!disabled) clearSlot(1);
                  }}
                  onKeyDown={(event) => {
                    if (!disabled && (event.key === 'Enter' || event.key === ' ')) {
                      event.preventDefault();
                      event.stopPropagation();
                      clearSlot(1);
                    }
                  }}
                  title={`Clear ${controlLabel}`}
                  aria-label={`Clear ${controlLabel}`}
                >
                  <Icon name="clear" className="fcb-icon-sm" />
                </span>
              )}
            </div>
          )}
        </div>
        <div className="fcb-rule-trigger-actions">
          {needsRepick ? (
            <span
              data-testid="repick-badge"
              className="fcb-status-badge fcb-status-repick fcb-repick-badge"
            >
              Re-pick needed
            </span>
          ) : isMulti &&
            (!suppressIncompleteReminder || selectedCount >= count) ? (
            <span className={`fcb-status-badge ${selectedCount >= count ? 'fcb-status-complete' : 'fcb-status-needed'}`}>
              {selectedCount}/{count} selected
            </span>
          ) : !isMulti && rule.hasSelection ? (
            <span className="fcb-status-badge fcb-status-complete" role="img" aria-label="Selected" title="Selected">
              <Icon name="tick" className="fcb-icon-sm" />
            </span>
          ) : suppressIncompleteReminder ? null : open && options ? (
            <span className="fcb-muted-copy">
              {filtered.length} {filtered.length === 1 ? 'option' : 'options'}
            </span>
          ) : (
            <span className="fcb-status-badge fcb-status-needed">Choose</span>
          )}
          <Icon name="chevron-down" className="fcb-rule-chevron" />
        </div>
      </button>

      {open && (
        <div className="fcb-rule-options">
          {needsRepick && previousLabel && (
            <p className="fcb-warning-note mb-3 text-xs">Previously: {previousLabel}</p>
          )}
          {error && (
            <div role="alert" className="fcb-alert">
              {error} <button type="button" className="fcb-button" onClick={retry}>Retry</button>
            </div>
          )}
          {shouldShowSelectionOptionsLoading({ isMulti, options, error }) && (
            <p className="fcb-empty-copy">Loading options…</p>
          )}
          {options && !isMulti && renderOptionGrid(1)}
          {isMulti && (
            <div className="fcb-rule-slots fcb-divided-list">
              {Array.from({ length: count }, (_, i) => i + 1).map((slot) => {
                const filledId = selectedIds[slot - 1];
                const slotOpen = activeSlot === slot;
                return (
                  <div key={slot} className="fcb-rule-slot">
                    <button
                      className="fcb-rule-slot-trigger flex w-full items-center justify-between gap-2 py-1 text-left"
                      aria-expanded={slotOpen}
                      onClick={() => openSlot(slot)}
                    >
                      <span className="fcb-rule-slot-label text-sm">
                        <span className="fcb-muted-copy">Pick {slot}: </span>
                        <span className={filledId ? 'font-semibold' : 'fcb-muted-copy'}>
                          {filledId ? optionName(filledId, slot - 1) : 'Choose…'}
                        </span>
                      </span>
                      <span className="flex items-center">
                        {filledId && (
                          <SelectedElementInfoButton
                            elementId={filledId}
                            label={optionName(filledId, slot - 1)}
                            onInspect={onInspect}
                          />
                        )}
                        {filledId && onClear && (
                          <span
                            role="button"
                            tabIndex={disabled ? -1 : 0}
                            aria-disabled={disabled}
                            className="fcb-icon-button fcb-inline-icon fcb-button-danger"
                            aria-label={`Clear ${displayTitle} pick ${slot}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (!disabled) clearSlot(slot);
                            }}
                            onKeyDown={(event) => {
                              if (!disabled && (event.key === 'Enter' || event.key === ' ')) {
                                event.preventDefault();
                                event.stopPropagation();
                                clearSlot(slot);
                              }
                            }}
                            title={`Clear ${displayTitle} pick ${slot}`}
                          >
                            <Icon name="clear" className="fcb-icon-sm" />
                          </span>
                        )}
                        <Icon
                          name={slotOpen ? 'remove' : 'add'}
                          className="fcb-icon-sm fcb-muted-copy"
                        />
                      </span>
                    </button>
                    {slotOpen && (
                      <div className="pt-1 pb-3">
                        {!options && !error && <p className="fcb-empty-copy">Loading options…</p>}
                        {options && renderOptionGrid(slot)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
