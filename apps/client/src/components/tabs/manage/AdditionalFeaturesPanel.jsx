import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { api } from '../../../api';
import { useWorkspace } from '../../WorkspaceContext';
import ListScope from '../../ListScope';
import DescriptionPanel from '../../DescriptionPanel';
import useMobileDescriptionNavigation from '../../../hooks/useMobileDescriptionNavigation';
import {
  InformationButton,
  InspectableItemButton,
} from '../../InspectableItemControls';
import Icon from '../../Icon';
import CustomFeatureModal from '../../custom/CustomFeatureModal';
import AdditionalFeatureCategories from '../../homebrew/AdditionalFeatureCategories';
import { makeCustomServices } from '../../custom/customServices';
import { localStore } from '../../../transport/localStore';
import { sourceLabel } from '../../sourceLabel';

// A feature of the character's own, the same capability as Build's [+] Custom feature.
const canCustom = typeof api.characters.saveCustomDraft === 'function';

export const ALL_FEATURES_KEY = '__all';
export const ACTIVE_KEY = '__active';

/**
 * A feature counts as active when the character owns it or an inventory item
 * grants it: both are visible on the sheet, and both belong in the Active
 * view even though only an owned one can be removed.
 */
export function isFeatureActive(entry) {
  return entry.enabled || (entry.grantedBy ?? []).length > 0;
}

// Open directly on the available features, even for a new character.
// Only offer filters that would change the list.
export function featureCategories(entries) {
  const counts = new Map();
  for (const entry of entries) {
    counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1);
  }
  const active = entries.filter(isFeatureActive).length;
  const options = [
    { key: ALL_FEATURES_KEY, label: `All features (${entries.length})`, count: entries.length },
  ];
  if (active && active < entries.length) {
    options.push({ key: ACTIVE_KEY, label: `Active (${active})`, count: active });
  }
  if (counts.size > 1) {
    for (const [key, count] of counts) {
      options.push({ key, label: `${key} (${count})`, count });
    }
  }
  return options;
}

/**
 * Explain imports and custom features when the library offers no adjustments.
 */
export function UploadedFeaturesHint({ offersCustomFeature }) {
  return (
    <div className="space-y-2" data-testid="additional-features-hint">
      <p className="fcb-muted-copy text-xs">
        An uploaded Item or Magic Item shows here when its category is one of
        the values below.
        {offersCustomFeature &&
          ' To add a feature without writing XML, use Custom feature.'}
      </p>
      <AdditionalFeatureCategories />
    </div>
  );
}

/** Search all features or narrow the search to the current filter. */
export function filterFeatures(entries, categoryKey, query) {
  const needle = query.trim().toLocaleLowerCase();
  return entries.filter((entry) => {
    const inCategory = categoryKey === ALL_FEATURES_KEY ||
      (categoryKey === ACTIVE_KEY ? isFeatureActive(entry) : entry.category === categoryKey);
    if (!inCategory) return false;
    if (!needle) return true;
    return `${entry.name} ${entry.category} ${sourceLabel(entry.source)}`
      .toLocaleLowerCase()
      .includes(needle);
  });
}

export function FeatureList({
  features,
  busy,
  pendingKey,
  inspected,
  onInspect,
  onToggle,
  emptyCopy,
  emptyHint = null,
}) {
  if (!features.length) {
    return (
      <>
        <p className="fcb-empty-copy">{emptyCopy}</p>
        {emptyHint}
      </>
    );
  }
  return (
    <ul className="fcb-divided-list">
      {features.map((entry) => {
        const grantedBy = entry.grantedBy ?? [];
        return (
          <li
            key={entry.key}
            className={`flex flex-wrap items-center gap-3 py-3 px-1${
              inspected === entry.elementId ? ' fcb-row-inspected' : ''
            }`}
          >
            <InformationButton
              elementId={entry.elementId}
              label={entry.name}
              onInspect={onInspect}
            />
            <InspectableItemButton
              elementId={entry.elementId}
              onInspect={onInspect}
              className="min-w-0 flex-1 text-left"
            >
              <div className="font-semibold">{entry.name}</div>
              <div className="fcb-muted-copy text-xs">
                {[entry.category, sourceLabel(entry.source)].filter(Boolean).join(' · ')}
              </div>
              {grantedBy.length > 0 && (
                <div className="fcb-muted-copy text-xs">
                  Granted by {grantedBy.join(', ')}
                </div>
              )}
            </InspectableItemButton>
            {/* Only a registration of the character's own can be taken back,
                so an item-granted copy is offered as an addition instead. */}
            {entry.enabled ? (
              <button
                type="button"
                className="fcb-button fcb-button-danger"
                aria-label={`Remove ${entry.name}`}
                disabled={busy || pendingKey === entry.key}
                onClick={() => onToggle(entry, false)}
              >
                <Icon name="delete" />
                Remove
              </button>
            ) : (
              <button
                type="button"
                className="fcb-button fcb-button-primary"
                aria-label={`Add ${entry.name}`}
                disabled={busy || pendingKey === entry.key}
                onClick={() => onToggle(entry, true)}
              >
                <Icon name="add" />
                Add
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// MANAGE / Additional features: the browsing surface for Supernatural Gifts
// and the other character adjustments. The offering is small enough to arrive
// whole, so the category and the search box narrow it here rather than through the
// engine.
export default function AdditionalFeaturesPanel() {
  const {
    id,
    busy,
    run,
    mutationTick,
    registerPrimaryScroll,
    resetPrimaryScroll,
    registerDetailsScroll,
    detail,
    notify,
  } = useWorkspace();
  const [customOpen, setCustomOpen] = useState(false);
  const rulesetMode = detail?.rulesetMode;
  const customServices = useMemo(
    () => (canCustom ? makeCustomServices({ api, store: localStore, id, run, ruleset: rulesetMode }) : null),
    [id, run, rulesetMode],
  );
  const [features, setFeatures] = useState(null);
  const [error, setError] = useState(null);
  const [pendingKey, setPendingKey] = useState(null);
  const [categoryKey, setCategoryKey] = useState(ALL_FEATURES_KEY);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [inspected, setInspected] = useState(null);
  const { inspect: inspectItem, descriptionPanelProps } =
    useMobileDescriptionNavigation({
      onInspect: setInspected,
      registerDetailsScroll,
    });

  const refresh = useCallback(() => {
    return api.characters
      .adjustments(id)
      .then((result) => {
        setFeatures(result);
        setError(null);
      })
      .catch((caught) => setError(caught.message));
  }, [id]);

  useEffect(() => {
    void refresh();
  }, [refresh, mutationTick]);

  const rows = useMemo(() => features ?? [], [features]);
  const categories = useMemo(() => featureCategories(rows), [rows]);
  // An imported category can disappear when the player changes sources.
  const selectedKey = categories.some((entry) => entry.key === categoryKey)
    ? categoryKey
    : ALL_FEATURES_KEY;
  const visible = useMemo(
    () => filterFeatures(rows, selectedKey, deferredSearch),
    [rows, selectedKey, deferredSearch],
  );

  const setEnabled = async (entry, enabled) => {
    setPendingKey(entry.key);
    try {
      await run(() =>
        api.characters.setCharacterControl(id, entry.key, enabled),
      );
      await refresh();
    } catch {
      // The workspace banner owns mutation errors; the row stays truthful.
    } finally {
      setPendingKey(null);
    }
  };

  const emptyCopy = rows.length ? 'No features match this search.' : 'No features available.';

  return (
    <div className="fcb-two-panel-grid fcb-additional-features-grid">
      <div className="fcb-additional-features-primary space-y-4">
        {error && <p className="fcb-alert">{error}</p>}
        {/* The panel clips to its radius and only the list inside it scrolls,
            so the search and the category filter stay in reach: a scrollbar is
            painted on the border box, so a rounded panel that scrolls itself
            loses the radius down its scrollbar edge. */}
        <section className="fcb-panel fcb-additional-features-panel">
          <header className="fcb-panel-header">
            <div>
              <h2 className="fcb-panel-title">Additional features</h2>
              <p className="fcb-panel-subtitle">
                Supernatural gifts, extra features and the other adjustments
                this character can take on.
              </p>
            </div>
            {customServices && (
              <div className="fcb-panel-actions">
                <button
                  type="button"
                  className="fcb-button fcb-add-action"
                  disabled={busy}
                  onClick={() => setCustomOpen(true)}
                  title="Make a feature of your own (a boon, a trait, a gift) without writing XML"
                >
                  <Icon name="add" />
                  Custom feature
                </button>
              </div>
            )}
          </header>
          <div className="fcb-panel-body fcb-additional-features-body space-y-3">
            {rows.length > 0 && (
              <div className="fcb-scoped-search">
                <label className="fcb-library-search">
                  <Icon name="search" />
                  <input
                    type="search"
                    className="fcb-input"
                    aria-label="Search features and adjustments"
                    placeholder="Search…"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>
                <ListScope
                  label="Feature category"
                  items={categories}
                  value={selectedKey}
                  onChange={(key) => {
                    setCategoryKey(key);
                    resetPrimaryScroll();
                  }}
                />
              </div>
            )}
            {/* The scroll region is inset by the body's padding, so its
                scrollbar never reaches the panel's rounded corners. */}
            <div
              className="fcb-additional-features-scroll space-y-3"
              ref={registerPrimaryScroll}
            >
              {!features && !error && (
                <p className="fcb-empty-copy">Loading features…</p>
              )}
              {features && (
                <FeatureList
                  features={visible}
                  busy={busy}
                  pendingKey={pendingKey}
                  inspected={inspected}
                  onInspect={inspectItem}
                  onToggle={setEnabled}
                  emptyCopy={emptyCopy}
                  emptyHint={
                    rows.length === 0 ? (
                      <UploadedFeaturesHint offersCustomFeature={Boolean(customServices)} />
                    ) : null
                  }
                />
              )}
            </div>
          </div>
        </section>
      </div>
      {customOpen && customServices && (
        <CustomFeatureModal
          services={customServices}
          characterName={detail?.name || 'your character'}
          initialShowsUnder="other"
          onClose={() => setCustomOpen(false)}
          onSaved={(saved) => {
            void refresh();
            if (saved) {
              notify(
                <>
                  Added <strong>{saved.draft.name}</strong>
                </>,
              );
            }
          }}
        />
      )}
      <DescriptionPanel
        {...descriptionPanelProps}
        elementId={inspected}
        hideEmptyOnMobile
        placeholder="Select a feature to read its description."
        returnLabel="Back to features"
        detailsLabel="Feature details"
      />
    </div>
  );
}
