import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import CharacterImportPreview from "./CharacterImportPreview";
import Modal from "./Modal";
import { previewCharacterFile } from "../transport/engineTransport";
import ExportMenu from "./ExportMenu";
import PortraitControls from "./PortraitControls";
import { readDefaultRulesetMode } from "../rulesetPreferences";
import RulesVersion, { rulesLabel } from "./RulesVersion";
import Icon from './Icon';
import EmptyRoom from './EmptyRoom';

export default function CharacterList({
  active = true,
  libraryRevision = 0,
  beforeCreate = (proceed) => proceed(),
  onDeleted,
  onContentImported,
  onOpen,
  onPreloadWorkspace,
}) {
  const [characters, setCharacters] = useState(null);
  const [newName, setNewName] = useState("");
  const [defaultMode, setDefaultMode] = useState(null);
  const [selectedMode, setSelectedMode] = useState(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // Filename of a character file currently importing (null when idle). Import can take a
  // few seconds — reading the file, ingesting any bundled custom content, then building
  // the character — so we surface a progress bar instead of leaving it looking hung.
  const [importing, setImporting] = useState(null);

  const [preview, setPreview] = useState(null);
  const [importError, setImportError] = useState(null);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const latestList = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++latestList.current;
    try {
      // The collection reads stored summaries. A fast return from Build can
      // beat the debounced write, leaving the previous name, level or species.
      if (api.characters.getAutosaveEnabled?.()) {
        await api.characters.flushPendingSaves();
      }
      const items = await api.characters.list({ includeRules: true });
      if (request === latestList.current) setCharacters(items);
    } catch (error) {
      if (request === latestList.current) setError(error.message);
    }
  }, []);

  // The list stays mounted while hidden, and the workspace or another tab can change the stored
  // characters meanwhile, so it re-reads them whenever it is shown again.
  useEffect(() => {
    if (active) refresh();
  }, [active, libraryRevision, refresh]);

  useEffect(() => {
    if (!active) return undefined;
    let current = true;
    readDefaultRulesetMode()
      .then((mode) => { if (current) setDefaultMode(mode ?? "all"); })
      .catch(() => { if (current) setDefaultMode("all"); });
    return () => { current = false; };
  }, [active]);

  const locked = busy || reading || !!importing;
  const mode = selectedMode ?? defaultMode;
  const create = async () => {
    setBusy(true);
    setError(null);
    void onPreloadWorkspace?.();
    try {
      const created = await api.characters.create(newName.trim(), mode);
      setSelectedMode(null);
      setQuery("");
      setNewName("");
      onOpen(created.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id) => {
    if (!window.confirm(`Delete character "${id}"?`)) return;
    try {
      await api.characters.remove(id);
      onDeleted?.(id);
      refresh();
    } catch (e) {
      setError(e.message);
    }
  };

  // File-based sharing (local engine): export a character to a file (plain .dnd5e
  // or the content-bundling .dnd5e-pkg) and import either back.
  const portable =
    typeof api.characters.export === "function" &&
    typeof api.characters.import === "function";
  const importRef = useRef(null);

  const review = async (files) => {
    if (!portable || locked || preview || !files?.length) return;
    if (files.length !== 1) {
      setError("Import one character at a time.");
      return;
    }
    setReading(true);
    setError(null);
    const file = files[0];
    try {
      const info = await previewCharacterFile(file, await api.characters.list());
      setPreview({ file, ...info });
    } catch {
      setImportError("Could not read this character. Nothing was changed. Choose a .dnd5e character or a .dnd5e-pkg package.");
    } finally {
      setReading(false);
    }
  };

  const importCharacter = async ({ file, files, packs }) => {
    setError(null);
    setImporting(file.name);
    void onPreloadWorkspace?.();
    try {
      const { id, bundledContent, restoredPacks } = await api.characters.import(file);
      if (bundledContent || restoredPacks?.length) onContentImported?.();
      refresh();
      setQuery("");
      onOpen(id);
    } catch (e) {
      if (files.length || packs.length) onContentImported?.();
      setImportError(e.message);
    } finally {
      // Runs even after onOpen navigates away (before unmount) — harmless there, and
      // clears the bar if the import failed and we stay on the list.
      setImporting(null);
    }
  };

  const needle = query.trim().toLocaleLowerCase();
  const matches = characters?.filter((c) =>
    [c.name, c.id, c.class, c.race, c.background, rulesLabel(c.rulesetMode)]
      .join(" ").toLocaleLowerCase().includes(needle),
  );

  return (
    <div
      className={`fcb-character-list${dragging ? ' is-drop-target' : ''}`}
      onDragOver={(event) => {
        if (!portable || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        if (!locked && !preview) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }}
      onDrop={(event) => {
        if (!portable) return;
        event.preventDefault();
        setDragging(false);
        void review(event.dataTransfer.files);
      }}
    >
      {active && importError && (
        <Modal open title="Import failed" onClose={() => setImportError(null)}>
          <p role="alert" className="[overflow-wrap:anywhere]">{importError}</p>
        </Modal>
      )}
      {active && preview && (
        <CharacterImportPreview
          preview={preview}
          onCancel={() => setPreview(null)}
          onConfirm={() => {
            setPreview(null);
            beforeCreate(() => importCharacter(preview));
          }}
        />
      )}
      <div className="fcb-page-heading fcb-character-list-heading">
        <div className="fcb-collection-title">
          <h1>Your characters</h1>
          {characters && (
            <span className="fcb-stat-pill" role="status">
              <strong>{query ? `${matches.length} / ` : ''}{characters.length}</strong>
              <span className="sr-only">{query ? 'matching / saved characters' : 'saved characters'}</span>
            </span>
          )}
        </div>
        <form
          className="fcb-character-create-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!locked && mode && newName.trim()) beforeCreate(create);
          }}
        >
          <label className="fcb-field-label">
            Character name
            <input
              className="fcb-input"
              placeholder="New character name"
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                setError(null);
              }}
              required
              disabled={locked}
            />
          </label>
          <RulesVersion
            name="new-character-edition"
            value={mode}
            disabled={locked || !mode}
            onChange={setSelectedMode}
          />
          <button
            data-testid="character-create-and-open"
            type="submit"
            disabled={locked || !newName.trim() || !mode}
            className="fcb-button fcb-button-primary"
          >
            <Icon name="add" />
            {busy ? "Creating…" : "Create & Open"}
          </button>
          {portable && (
            <>
              <button
                type="button"
                onClick={() => importRef.current?.click()}
                disabled={locked}
                className="fcb-button"
              >
                <Icon name="import" />
                {reading ? "Reading…" : importing ? "Importing…" : "Import"}
              </button>
              <input
                ref={importRef}
                type="file"
                accept=".dnd5e,.dnd5e-pkg,application/xml,application/json"
                className="hidden"
                onChange={(event) => {
                  void review(event.target.files);
                  event.target.value = "";
                }}
              />
            </>
          )}
        </form>
      </div>

      {importing && (
        <div
          className="fcb-import-progress"
          role="status"
          aria-live="polite"
        >
          <div className="fcb-import-progress-label">
            <span className="fcb-boot-pill-spinner" aria-hidden="true" />
            Importing “{importing}”…
          </div>
          <div className="fcb-import-progress-track" />
        </div>
      )}

      {error && <p role="alert" className="fcb-alert mb-4">{error}</p>}
      {!characters && !error && <p className="fcb-empty-copy">Loading…</p>}
      {characters?.length === 0 && (
        <EmptyRoom glyph="helm" title="No characters yet" aria-label="Empty character collection">
          <p>
            {portable
              ? 'Enter a name above, or drop a .dnd5e or .dnd5e-pkg file here to preview it.'
              : 'Enter a name and choose your rules above.'}
          </p>
          <p>Saved in this browser. Export a copy for backup.</p>
        </EmptyRoom>
      )}

      {(characters?.length > 1 || query) && (
        <div className="fcb-toolbar mb-4">
          <input
            type="search"
            className="fcb-input fcb-character-search"
            aria-label="Find characters"
            placeholder="Find by name, class, species or edition…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {matches?.length === 0 && <span role="status">No matching characters</span>}
          {query && <button className="fcb-button fcb-reset" aria-label="Clear search" onClick={() => setQuery("")}><Icon name="close" />Clear</button>}
        </div>
      )}
      <div className="fcb-character-grid" inert={locked}>
        {matches?.map((c) => (
          <article key={c.id} aria-label={c.id} className="fcb-card fcb-character-card">
            <div className="fcb-character-card-main">
              <div>
                <h3 className="fcb-card-title">{c.name || c.id}</h3>
                {c.name && c.name !== c.id && (
                  <p className="fcb-muted-copy text-xs">Saved as {c.id}</p>
                )}
                <p className="fcb-card-subtitle">
                  Level {c.level} {c.race} {c.class}
                  {c.rulesetMode && ` · ${rulesLabel(c.rulesetMode)}`}
                </p>
                {c.background && (
                  <p className="mt-1 text-xs text-[var(--fcb-text-faint)]">
                    {c.background}
                  </p>
                )}
              </div>
              <PortraitControls
                characterId={c.id}
                characterName={c.name || c.id}
                portraitBase64={c.portraitBase64}
                onChanged={refresh}
                onError={setError}
              />
            </div>
            <div className="fcb-toolbar">
              <button
                onClick={() => onOpen(c.id)}
                onMouseEnter={() => {
                  void onPreloadWorkspace?.();
                }}
                onFocus={() => {
                  void onPreloadWorkspace?.();
                }}
                className="fcb-button fcb-button-primary"
              >
                <Icon name="learn" />
                Open
              </button>
              <ExportMenu
                id={c.id}
                includeSheet
                onError={setError}
                label="Export"
              />
              <button
                onClick={() => remove(c.id)}
                className="fcb-button fcb-button-danger ml-auto"
              >
                <Icon name="delete" />
                Delete
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
