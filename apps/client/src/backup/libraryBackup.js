// One-file backup of everything this browser holds for the builder: characters,
// homebrew drafts, settings and (optionally) imported content, as a `.zip`.
//
// The format is new and additive (see docs/contract.md, "Library backup"). It
// changes no stored name or existing format: storage keys are resolved through
// storageNames.js and the setting stores, and settings travel under logical
// names so a backup moves between hosts that store them under other keys.
//
// Restoring merges and never deletes or replaces anything on this device: a
// character already here is kept, a clash is imported under a new name through
// the ordinary import path, content goes through the content API, a homebrew
// draft is replaced only by a newer copy, and settings are written through
// their stores.

import { unzipSync, zipSync } from 'fflate';
import { shell } from '@shell';
import { AUTOSAVE_STORAGE_KEY, SPLIT_VIEW_STORAGE_KEY } from '../storageNames.js';
import { createSheetAbilitySettingStore } from '../sheetAbilitySetting.js';
import { createSheetColoursSettingStore } from '../sheetColoursSetting.js';
import { createSheetFontsSettingStore } from '../sheetFontsSetting.js';
import { createSheetLayoutOptionsSettingStore } from '../sheetLayoutOptionsSetting.js';
import { createSheetPagesSettingStore } from '../sheetPagesSetting.js';
import { createSheetTemplateSettingStore } from '../sheetTemplateSetting.js';
import {
  DEFAULT_SOURCE_PREFERENCE_KEY,
  normalizeRestrictedSourceIds,
  writeDefaultRestrictedSourceIds,
} from '../sourcePreferences.js';
import { DEFAULT_RULESET_PREFERENCE_KEY, normalizeRulesetMode, writeDefaultRulesetMode } from '../rulesetPreferences.js';
import { packVersion } from '../components/homebrew/portablePack.js';
import { packStoredPath } from '../transport/packBundle.js';

export const BACKUP_FORMAT = 'character-builder-backup';
export const BACKUP_VERSION = 1;

export const BACKUP_LIMITS = Object.freeze({
  maxEntries: 10000,
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
});

const MANIFEST_ENTRY = 'backup.json';
const HOMEBREW_ENTRY = 'homebrew.json';
const SETTINGS_ENTRY = 'settings.json';
const CONTENT_SOURCES_ENTRY = 'content-sources.json';
const CHARACTER_ENTRY = /^characters\/\d+\.dnd5e$/;
const CONTENT_PREFIX = 'content/';

/** The settings a backup carries in `settings.json` → `local`, by logical name. */
export const LOCAL_SETTING_NAMES = Object.freeze([
  'autosave',
  'splitView',
  'sheetAbilityEmphasis',
  'sheetColours',
  'sheetFonts',
  'sheetLayoutOptions',
  'sheetPages',
  'sheetTemplate',
  'theme',
  'effects',
]);

export class BackupError extends Error {
  constructor(message, code = 'invalid-backup') {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

// --- Encoding helpers -------------------------------------------------------

const encoder = new TextEncoder();
// `ignoreBOM` keeps a leading byte-order mark, so a character's XML comes back
// exactly as it went in.
const decodeUtf8 = (bytes) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);

function base64ToBytes(base64) {
  const binary = atob(String(base64));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

const jsonBytes = (value) => encoder.encode(JSON.stringify(value, null, 2));
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const stripBom = (text) => (text.startsWith('\uFEFF') ? text.slice(1) : text);

/** A relative path with no traversal, drive letter, backslash or empty segment. */
export function isSafeRelativePath(path) {
  if (typeof path !== 'string' || path === '' || path.length > 1024) return false;
  if (path.includes('\\') || path.includes('\0') || path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

// A directory entry ("characters/") is safe when the path before its slash is.
const isSafeEntryName = (name) => isSafeRelativePath(name.endsWith('/') ? name.slice(0, -1) : name);

function relativePathOf(record) {
  if (typeof record.relativePath === 'string' && record.relativePath !== '') return record.relativePath;
  const segments = String(record.path).split('/');
  return segments[0] === 'imports' && segments.length > 2 ? segments.slice(2).join('/') : segments.join('/');
}

// --- Settings ---------------------------------------------------------------

function storeAdapter(store) {
  return { get: () => store.getSnapshot(), set: (value) => store.set(value) };
}

function readKey(storage, key) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeKey(storage, key, value) {
  try {
    storage?.setItem(key, value);
  } catch {
    // Storage can be unavailable (private windows, locked-down browsers).
  }
}

// Theme and "Reduce effects" belong to the host shell and have no setting
// store; the open app follows them through a storage event, which a write in
// this tab does not fire by itself.
function announce(key) {
  try {
    if (typeof globalThis.dispatchEvent === 'function' && typeof globalThis.StorageEvent === 'function') {
      globalThis.dispatchEvent(new globalThis.StorageEvent('storage', { key }));
    }
  } catch {
    // Live update is best effort; the stored value applies on the next load.
  }
}

/**
 * Every setting a backup covers, as `{ get, set }` by logical name, read from
 * and written to `storage` under the keys this build uses. `get` returns
 * undefined for a setting that is not stored. `overrides` replaces entries
 * (the open app passes its live stores so the UI updates at once).
 */
export function settingStoresFor(storage = globalThis.localStorage, overrides = {}, { announceChanges = false } = {}) {
  const template = createSheetTemplateSettingStore({ storage });
  const theme = shell.theme;
  const effects = shell.effects;
  const stores = {
    autosave: {
      get: () => readKey(storage, AUTOSAVE_STORAGE_KEY) !== '0',
      set: (value) => writeKey(storage, AUTOSAVE_STORAGE_KEY, value ? '1' : '0'),
    },
    splitView: {
      get: () => {
        const stored = readKey(storage, SPLIT_VIEW_STORAGE_KEY);
        return stored === '1' ? true : stored === '0' ? false : undefined;
      },
      set: (value) => writeKey(storage, SPLIT_VIEW_STORAGE_KEY, value ? '1' : '0'),
    },
    sheetAbilityEmphasis: storeAdapter(createSheetAbilitySettingStore({ storage })),
    sheetColours: storeAdapter(createSheetColoursSettingStore({ storage })),
    sheetFonts: storeAdapter(createSheetFontsSettingStore({ storage })),
    sheetLayoutOptions: storeAdapter(createSheetLayoutOptionsSettingStore({ storage })),
    sheetPages: storeAdapter(createSheetPagesSettingStore({ storage })),
    // Only a set the reader chose travels; an unset one follows each character's ruleset.
    sheetTemplate: {
      get: () => (template.getExplicitSnapshot() ? template.getSnapshot() : undefined),
      set: (value) => template.set(value),
    },
    theme: {
      get: () => theme.readStoredTheme(storage),
      set: (value) => {
        if (!theme.normalizeTheme(value)) return;
        theme.storeTheme(value, storage);
        if (announceChanges) announce('theme');
      },
    },
  };
  if (effects) {
    stores.effects = {
      get: () => effects.read(storage),
      set: (value) => {
        effects.store(value, storage);
        if (announceChanges) announce(effects.storageKey);
      },
    };
  }
  return { ...stores, ...overrides };
}

const SETTING_SHAPES = {
  autosave: 'boolean',
  splitView: 'boolean',
  sheetAbilityEmphasis: 'boolean',
  effects: 'boolean',
  theme: 'string',
  sheetTemplate: 'string',
  sheetColours: 'object',
  sheetFonts: 'object',
  sheetLayoutOptions: 'object',
  sheetPages: 'object',
};

const fitsShape = (name, value) =>
  SETTING_SHAPES[name] === 'object' ? isRecord(value) : typeof value === SETTING_SHAPES[name];

async function readSettings(store, settingStores) {
  const local = {};
  for (const name of LOCAL_SETTING_NAMES) {
    const adapter = settingStores[name];
    if (!adapter) continue;
    try {
      const value = adapter.get();
      if (value !== undefined && fitsShape(name, value)) local[name] = value;
    } catch {
      // A setting that cannot be read is left out.
    }
  }
  const meta = {};
  if (typeof store?.getMeta === 'function') {
    const sources = await store.getMeta(DEFAULT_SOURCE_PREFERENCE_KEY);
    if (sources !== undefined && sources !== null) {
      meta.defaultRestrictedSourceIds = normalizeRestrictedSourceIds(sources);
    }
    const mode = normalizeRulesetMode(await store.getMeta(DEFAULT_RULESET_PREFERENCE_KEY));
    if (mode) meta.defaultRulesetMode = mode;
  }
  return { local, meta };
}

// --- Create -----------------------------------------------------------------

/** `character-builder-backup-YYYY-MM-DD.zip` for the given day (local time). */
export function backupFileName(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `character-builder-backup-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.zip`;
}

/**
 * The whole library as backup `.zip` bytes. `store` is the localStore API;
 * `settingStores` defaults to stores over `storage`.
 *
 * @param {{ store?: any, storage?: Storage, includeContent?: boolean, settingStores?: ReturnType<typeof settingStoresFor>, appVersion?: string, now?: Date }} [options]
 */
export async function createBackup({
  store,
  storage = globalThis.localStorage,
  includeContent = true,
  settingStores = settingStoresFor(storage),
  appVersion = import.meta.env?.VITE_FCB_VERSION || 'dev',
  now = new Date(),
} = {}) {
  const files = {};
  const characters = ((await store.listCharacters()) ?? [])
    .filter((record) => typeof record?.id === 'string' && record.id !== '' && typeof record.xml === 'string')
    .sort((left, right) => left.id.localeCompare(right.id));
  const characterEntries = characters.map((record, index) => {
    const file = `characters/${index + 1}.dnd5e`;
    files[file] = encoder.encode(record.xml);
    return {
      id: record.id,
      file,
      updatedAt: Number.isFinite(record.updatedAt) ? record.updatedAt : null,
      ...(isRecord(record.summary) ? { summary: record.summary } : {}),
    };
  });

  const drafts = ((typeof store.listHomebrew === 'function' ? await store.listHomebrew() : []) ?? []).filter(
    (record) => isRecord(record) && typeof record.id === 'string' && record.id !== '',
  );
  files[HOMEBREW_ENTRY] = jsonBytes({ drafts });

  let contentSources = [];
  let contentFiles = [];
  if (includeContent) {
    contentSources = ((await store.listContentSources?.()) ?? []).filter(
      (source) => isRecord(source) && typeof source.id === 'string',
    );
    const records = (await store.listContent()) ?? [];
    for (const record of records) {
      if (typeof record?.path !== 'string' || typeof record.base64 !== 'string') continue;
      if (!isSafeRelativePath(record.path)) continue;
      files[`${CONTENT_PREFIX}${record.path}`] = base64ToBytes(record.base64);
      contentFiles.push({
        path: record.path,
        sourceId: typeof record.sourceId === 'string' ? record.sourceId : null,
        relativePath: relativePathOf(record),
      });
    }
    files[CONTENT_SOURCES_ENTRY] = jsonBytes({ sources: contentSources, files: contentFiles });
  }

  const settings = await readSettings(store, settingStores);
  files[SETTINGS_ENTRY] = jsonBytes(settings);

  const manifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: now.toISOString(),
    appVersion,
    includesContent: Boolean(includeContent),
    characters: characterEntries,
    counts: {
      characters: characterEntries.length,
      homebrew: drafts.length,
      contentSources: contentSources.length,
      contentFiles: contentFiles.length,
      settings: Object.keys(settings.local).length + Object.keys(settings.meta).length,
    },
  };
  return zipSync({ [MANIFEST_ENTRY]: jsonBytes(manifest), ...files }, { level: 6 });
}

// --- Parse ------------------------------------------------------------------

const notABackup = () => new BackupError("This file isn't a character builder backup. Choose a backup .zip made by this builder.", 'wrong-format');

function readJsonEntry(entries, name, { required = false } = {}) {
  const bytes = entries[name];
  if (!bytes) {
    if (required) throw notABackup();
    return undefined;
  }
  try {
    return JSON.parse(decodeUtf8(bytes));
  } catch {
    throw new BackupError(`The backup's ${name} could not be read. The file may be damaged.`, 'invalid-backup');
  }
}

const isKnownEntry = (name) =>
  name === MANIFEST_ENTRY ||
  name === HOMEBREW_ENTRY ||
  name === SETTINGS_ENTRY ||
  name === CONTENT_SOURCES_ENTRY ||
  CHARACTER_ENTRY.test(name) ||
  (name.startsWith(CONTENT_PREFIX) && name.length > CONTENT_PREFIX.length && !name.endsWith('/'));

/**
 * Reads and checks backup bytes. Throws a BackupError with a user-safe message
 * for anything that is not a well-formed backup this build can restore.
 */
export function parseBackup(input, { limits = BACKUP_LIMITS } = {}) {
  const bytes = input instanceof Uint8Array ? input : input instanceof ArrayBuffer ? new Uint8Array(input) : null;
  if (!bytes || bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw notABackup();

  let entryCount = 0;
  let declaredTotal = 0;
  let problem = null;
  let entries;
  try {
    entries = unzipSync(bytes, {
      filter(file) {
        if (problem) return false;
        entryCount += 1;
        if (entryCount > limits.maxEntries) {
          problem = new BackupError(`This backup has more than ${limits.maxEntries} files.`, 'too-many-entries');
          return false;
        }
        if (!isSafeEntryName(file.name)) {
          problem = new BackupError('This backup contains a file path that is not allowed, so it was not restored.', 'unsafe-path');
          return false;
        }
        if (!isKnownEntry(file.name)) return false;
        const size = Number(file.originalSize) || 0;
        declaredTotal += size;
        if (size > limits.maxEntryBytes || declaredTotal > limits.maxTotalBytes) {
          problem = new BackupError('This backup is larger than this builder can restore.', 'too-large');
          return false;
        }
        return true;
      },
    });
  } catch {
    throw new BackupError("The backup couldn't be opened. The file may be damaged.", 'invalid-archive');
  }
  if (problem) throw problem;
  let actualTotal = 0;
  for (const data of Object.values(entries)) actualTotal += data.length;
  if (actualTotal > limits.maxTotalBytes) {
    throw new BackupError('This backup is larger than this builder can restore.', 'too-large');
  }

  const manifest = readJsonEntry(entries, MANIFEST_ENTRY, { required: true });
  if (!isRecord(manifest) || manifest.format !== BACKUP_FORMAT) throw notABackup();
  if (!Number.isInteger(manifest.version) || manifest.version < 1) throw notABackup();
  if (manifest.version > BACKUP_VERSION) {
    throw new BackupError('This backup was made by a newer version of the builder. Update the builder, then try again.', 'newer-version');
  }

  const characters = [];
  for (const entry of Array.isArray(manifest.characters) ? manifest.characters : []) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id.trim() === '') continue;
    if (typeof entry.file !== 'string' || !CHARACTER_ENTRY.test(entry.file) || !entries[entry.file]) {
      throw new BackupError(`The backup is missing the file for “${entry.id}”. The file may be damaged.`, 'invalid-backup');
    }
    let xml;
    try {
      xml = decodeUtf8(entries[entry.file]);
    } catch {
      throw new BackupError(`The file for “${entry.id}” could not be read. The file may be damaged.`, 'invalid-backup');
    }
    characters.push({
      id: entry.id,
      xml,
      summary: isRecord(entry.summary) ? entry.summary : null,
      updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : null,
    });
  }

  const homebrewJson = readJsonEntry(entries, HOMEBREW_ENTRY);
  const homebrew = (Array.isArray(homebrewJson?.drafts) ? homebrewJson.drafts : []).filter(
    (draft) => isRecord(draft) && typeof draft.id === 'string' && draft.id !== '',
  );

  const content = { sources: [], files: [] };
  const contentJson = manifest.includesContent === false ? undefined : readJsonEntry(entries, CONTENT_SOURCES_ENTRY);
  if (isRecord(contentJson)) {
    content.sources = (Array.isArray(contentJson.sources) ? contentJson.sources : []).filter(
      (source) => isRecord(source) && typeof source.id === 'string' && source.id !== '',
    );
    for (const file of Array.isArray(contentJson.files) ? contentJson.files : []) {
      if (!isRecord(file) || !isSafeRelativePath(file.path)) continue;
      const data = entries[`${CONTENT_PREFIX}${file.path}`];
      if (!data) continue;
      const relativePath = isSafeRelativePath(file.relativePath) ? file.relativePath : relativePathOf({ path: file.path });
      content.files.push({
        path: file.path,
        sourceId: typeof file.sourceId === 'string' && file.sourceId !== '' ? file.sourceId : null,
        relativePath,
        bytes: data,
      });
    }
  }

  const settingsJson = readJsonEntry(entries, SETTINGS_ENTRY);
  const settings = {
    local: isRecord(settingsJson?.local) ? settingsJson.local : {},
    meta: isRecord(settingsJson?.meta) ? settingsJson.meta : {},
  };

  return {
    format: BACKUP_FORMAT,
    version: manifest.version,
    createdAt: typeof manifest.createdAt === 'string' ? manifest.createdAt : null,
    appVersion: typeof manifest.appVersion === 'string' ? manifest.appVersion : null,
    includesContent: content.files.length > 0,
    characters,
    homebrew,
    content,
    settings,
  };
}

// --- Restore ----------------------------------------------------------------

const settled = (result) => result?.status !== 'duplicate' && result?.status !== 'unchanged';

async function restoreContent(parsed, { api, store }, summary) {
  const files = parsed.content.files;
  if (files.length === 0) return;
  const localRecords = ((await store.listContent()) ?? []).filter((record) => typeof record?.path === 'string');
  const localPaths = new Set(localRecords.map((record) => record.path));
  const localBytes = new Set(localRecords.map((record) => record.base64));
  const localSources = new Set(((await store.listContentSources?.()) ?? []).map((source) => source?.id));
  const tracked = new Set(parsed.content.sources.map((source) => source.id));
  const packIds = new Set(parsed.homebrew.map((draft) => draft.id));

  // Tracked sources: a source this device already holds is kept as it is.
  for (const source of parsed.content.sources) {
    const own = files.filter((file) => file.sourceId === source.id);
    if (own.length === 0) continue;
    if (localSources.has(source.id)) {
      summary.contentSourcesSkipped += 1;
      continue;
    }
    // replaceSource counts the files itself.
    const descriptor = { ...source };
    delete descriptor.fileCount;
    const result = await api.content.replaceSource(
      own.map((file) => ({ relativePath: file.relativePath, bytes: file.bytes })),
      descriptor,
    );
    if (settled(result)) summary.contentSources += 1;
    else summary.contentSourcesSkipped += 1;
  }

  // Files with no tracked source: only files this device does not hold yet,
  // by path or by bytes (an earlier restore stores them under a new path).
  // A homebrew pack's own file is restored with its draft instead.
  const groups = new Map();
  for (const file of files) {
    if (file.sourceId !== null && tracked.has(file.sourceId)) continue;
    if (file.sourceId?.startsWith('homebrew-') && packIds.has(file.sourceId.slice('homebrew-'.length))) continue;
    const key = file.sourceId ?? '';
    groups.set(key, [...(groups.get(key) ?? []), file]);
  }
  for (const [sourceId, group] of groups) {
    const missing = group.filter((file) => !localPaths.has(file.path) && !localBytes.has(bytesToBase64(file.bytes)));
    if (missing.length === 0) {
      summary.contentSourcesSkipped += 1;
      continue;
    }
    const inputs = missing.map((file) => ({ relativePath: file.relativePath, bytes: file.bytes }));
    const result = sourceId.startsWith('homebrew-')
      ? await api.content.upload(inputs, 'homebrew', { sourceId })
      : await api.content.upload(inputs);
    if (settled(result)) summary.contentSources += 1;
    else summary.contentSourcesSkipped += 1;
  }
}

async function restoreHomebrew(parsed, { api, store }, summary) {
  if (typeof store.putHomebrew !== 'function') return;
  const files = new Map(parsed.content.files.map((file) => [file.path, file]));
  for (const draft of parsed.homebrew) {
    const existing = typeof store.getHomebrew === 'function' ? await store.getHomebrew(draft.id) : undefined;
    if (existing && packVersion(existing) >= packVersion(draft)) {
      summary.homebrewSkipped += 1;
      continue;
    }
    const file = files.get(packStoredPath(draft.id));
    const wasLoaded = Boolean(draft.ingestedAt);
    const hasFile = wasLoaded && Boolean(file);
    await store.putHomebrew({
      ...draft,
      ingestedAt: hasFile ? Date.now() : null,
      hasUnloadedChanges: draft.hasUnloadedChanges === true || (wasLoaded && !hasFile),
    });
    if (hasFile) {
      await api.content.upload([{ relativePath: file.relativePath, bytes: file.bytes }], 'homebrew', {
        sourceId: `homebrew-${draft.id}`,
      });
    }
    summary.homebrew += 1;
  }
}

async function restoreCharacters(parsed, { api, store }, summary) {
  const existing = (await store.listCharacters()) ?? [];
  const ids = new Set(existing.map((record) => String(record.id)));
  // Compared without a leading byte-order mark, which a file import drops.
  const documents = new Set(existing.filter((record) => typeof record.xml === 'string').map((record) => stripBom(record.xml)));
  for (const character of parsed.characters) {
    const document = stripBom(character.xml);
    if (documents.has(document)) {
      summary.charactersSkipped += 1;
      continue;
    }
    if (!ids.has(character.id)) {
      // Stored exactly as it was backed up.
      await store.putCharacter({
        id: character.id,
        xml: character.xml,
        ...(character.summary ? { summary: character.summary } : {}),
      });
      ids.add(character.id);
    } else {
      // A different character under the same name: the ordinary import gives it a free one.
      const file = new File([character.xml], `${character.id}.dnd5e`, { type: 'application/xml' });
      const result = await api.characters.import(file);
      ids.add(String(result?.id ?? character.id));
      summary.charactersRenamed += 1;
    }
    documents.add(document);
    summary.charactersAdded += 1;
  }
}

async function restoreSettings(parsed, { store, settingStores }, summary) {
  for (const [name, value] of Object.entries(parsed.settings.local)) {
    const adapter = settingStores[name];
    if (!adapter || !LOCAL_SETTING_NAMES.includes(name) || !fitsShape(name, value)) continue;
    try {
      adapter.set(value);
      summary.settingsApplied += 1;
    } catch {
      // One setting that cannot be written does not stop the rest.
    }
  }
  const meta = parsed.settings.meta;
  if (Array.isArray(meta.defaultRestrictedSourceIds)) {
    try {
      await writeDefaultRestrictedSourceIds(meta.defaultRestrictedSourceIds, store);
      summary.settingsApplied += 1;
    } catch {
      // As above.
    }
  }
  if (normalizeRulesetMode(meta.defaultRulesetMode)) {
    try {
      await writeDefaultRulesetMode(meta.defaultRulesetMode, store);
      summary.settingsApplied += 1;
    } catch {
      // As above.
    }
  }
}

/**
 * Merges a parsed backup into this device. Content first (so restored
 * characters resolve against it), then homebrew, characters and settings.
 * Nothing already here is deleted or replaced, except a homebrew draft by a
 * newer copy of itself.
 *
 * @param {any} parsed
 * @param {{ api?: any, store?: any, storage?: Storage, settingStores?: ReturnType<typeof settingStoresFor> }} [options]
 */
export async function restoreBackup(parsed, { api, store, storage = globalThis.localStorage, settingStores = settingStoresFor(storage) } = {}) {
  const summary = {
    charactersAdded: 0,
    charactersSkipped: 0,
    charactersRenamed: 0,
    contentSources: 0,
    contentSourcesSkipped: 0,
    homebrew: 0,
    homebrewSkipped: 0,
    settingsApplied: 0,
  };
  await restoreContent(parsed, { api, store }, summary);
  await restoreHomebrew(parsed, { api, store }, summary);
  await restoreCharacters(parsed, { api, store }, summary);
  await restoreSettings(parsed, { store, settingStores }, summary);
  return summary;
}
