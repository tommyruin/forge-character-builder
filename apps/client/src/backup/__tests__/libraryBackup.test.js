import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BACKUP_FORMAT,
  backupFileName,
  createBackup,
  parseBackup,
  restoreBackup,
  settingStoresFor,
} from '../libraryBackup.js';
import { contentStoragePath } from '../../transport/contentStorage.js';
import { packStoredPath } from '../../transport/packBundle.js';

// Synthetic documents only: a BOM, CRLF line endings, tabs, an empty pair and
// a self-closing node, with no trailing newline.
const characterXml = (name, note = '') =>
  `\uFEFF<?xml version="1.0" encoding="utf-8"?>\r\n<character version="0.1">\r\n\t<display-properties>\r\n\t\t<name>${name}</name>\r\n\t</display-properties>\r\n\t<notes>${note}</notes>\r\n\t<empty></empty>\r\n\t<closed />\r\n</character>`;

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const bytesB64 = (bytes) => Buffer.from(bytes).toString('base64');

function fakeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    values,
  };
}

// A hand-stubbed localStore: the methods the backup reads and writes.
function memoryStore() {
  const characters = new Map();
  const content = new Map();
  const homebrew = new Map();
  const meta = new Map();
  let sources = [];
  return {
    characters,
    content,
    homebrew,
    meta,
    get sources() {
      return sources;
    },
    set sources(value) {
      sources = value;
    },
    listCharacters: async () => [...characters.values()],
    getCharacter: async (id) => characters.get(id),
    putCharacter: async (record) => {
      characters.set(record.id, { ...record, updatedAt: Date.now() });
    },
    listContent: async () => [...content.values()],
    listContentSources: async () => sources,
    listHomebrew: async () => [...homebrew.values()],
    getHomebrew: async (id) => homebrew.get(id),
    putHomebrew: async (record) => {
      homebrew.set(record.id, { ...record, updatedAt: Date.now() });
    },
    getMeta: async (key) => meta.get(key),
    putMeta: async (key, value) => {
      meta.set(key, value);
    },
  };
}

// The transport calls restore drives, writing into the same store.
function fakeApi(store) {
  let next = 0;
  const write = (sourceId, inputs) => {
    for (const input of inputs) {
      const path = contentStoragePath(sourceId, input.relativePath);
      store.content.set(path, { path, base64: bytesB64(input.bytes), sourceId, relativePath: input.relativePath });
    }
  };
  return {
    content: {
      replaceSource: vi.fn(async (inputs, source) => {
        write(source.id, inputs);
        store.sources = [...store.sources, { ...source, fileCount: inputs.length }];
        return { status: 'succeeded', source };
      }),
      upload: vi.fn(async (inputs, category, options = {}) => {
        const sourceId = options.sourceId ?? `uploaded-${++next}`;
        write(sourceId, inputs);
        if (category !== 'homebrew') store.sources = [...store.sources, { id: sourceId, kind: 'files', label: 'files' }];
        return { status: 'succeeded' };
      }),
    },
    characters: {
      // Like the real import: reads the file as text (which drops a BOM) and
      // takes the first free name.
      import: vi.fn(async (file) => {
        const text = await file.text();
        const requested = file.name.replace(/\.dnd5e$/, '');
        let id = requested;
        let suffix = 2;
        while (store.characters.has(id)) id = `${requested} (${suffix++})`;
        await store.putCharacter({ id, xml: text, summary: { id, name: requested } });
        return { id };
      }),
    },
  };
}

function populatedLibrary() {
  const store = memoryStore();
  store.characters.set('Testa', { id: 'Testa', xml: characterXml('Testa'), summary: { id: 'Testa', name: 'Testa' }, updatedAt: 1 });
  store.characters.set('Probe', { id: 'Probe', xml: characterXml('Probe', 'ünïcode ✓'), summary: { id: 'Probe', name: 'Probe' }, updatedAt: 2 });
  store.sources = [{ id: 'source-one', kind: 'files', label: 'Synthetic pack', location: null, importedAt: 10, fileCount: 2 }];
  for (const relativePath of ['pack.index', 'folder/elements.xml']) {
    const path = contentStoragePath('source-one', relativePath);
    store.content.set(path, { path, base64: b64(`<elements name="${relativePath}" />`), sourceId: 'source-one', relativePath });
  }
  store.content.set('legacy/old.xml', { path: 'legacy/old.xml', base64: b64('<elements legacy="yes" />') });
  const packPath = packStoredPath('pack-one');
  store.content.set(packPath, { path: packPath, base64: b64('<elements pack="one" />'), sourceId: 'homebrew-pack-one', relativePath: 'collection.xml' });
  store.homebrew.set('pack-one', { id: 'pack-one', name: 'Synthetic homebrew', elements: [], version: 5, ingestedAt: 99 });
  store.meta.set('character-default-restricted-source-ids', { version: 1, restrictedSourceIds: ['SRC_ONE'] });
  store.meta.set('character-default-ruleset-mode', { version: 1, mode: '2024' });
  const storage = fakeStorage({
    'fcb-autosave': '0',
    'fcb-split-view': '1',
    'fcb-sheet-ability-emphasis': 'true',
    'fcb-sheet-pages': JSON.stringify({ notes: false }),
    'fcb-sheet-template': '2024',
    theme: 'light',
  });
  return { store, storage };
}

describe('library backup', () => {
  afterEach(() => {
    vi.doUnmock('@shell');
    vi.resetModules();
  });

  it('names the file by day', () => {
    expect(backupFileName(new Date(2026, 0, 5))).toBe('character-builder-backup-2026-01-05.zip');
  });

  it('round-trips characters, homebrew, content and settings into an empty device', async () => {
    const source = populatedLibrary();
    const bytes = await createBackup({ store: source.store, storage: source.storage, now: new Date('2026-12-07T10:00:00Z') });
    const parsed = parseBackup(bytes);
    expect(parsed).toMatchObject({ format: BACKUP_FORMAT, version: 1, createdAt: '2026-12-07T10:00:00.000Z', includesContent: true });
    expect(parsed.characters.map((character) => character.id)).toEqual(['Probe', 'Testa']);

    const target = memoryStore();
    const storage = fakeStorage();
    const api = fakeApi(target);
    const summary = await restoreBackup(parsed, { api, store: target, storage });

    expect(summary).toEqual({
      charactersAdded: 2,
      charactersSkipped: 0,
      charactersRenamed: 0,
      contentSources: 2,
      contentSourcesSkipped: 0,
      homebrew: 1,
      homebrewSkipped: 0,
      settingsApplied: 11,
    });
    expect(api.characters.import).not.toHaveBeenCalled();
    expect(target.characters.get('Testa').summary).toEqual({ id: 'Testa', name: 'Testa' });

    // The tracked source comes back under its own id with its descriptor.
    expect(api.content.replaceSource).toHaveBeenCalledTimes(1);
    const [inputs, descriptor] = api.content.replaceSource.mock.calls[0];
    expect(descriptor).toMatchObject({ id: 'source-one', label: 'Synthetic pack' });
    expect(descriptor.fileCount).toBeUndefined();
    expect(inputs.map((input) => input.relativePath).sort()).toEqual(['folder/elements.xml', 'pack.index']);
    for (const path of [contentStoragePath('source-one', 'pack.index'), contentStoragePath('source-one', 'folder/elements.xml')]) {
      expect(target.content.get(path).base64).toBe(source.store.content.get(path).base64);
    }
    // The pack's file goes back with its draft; the untracked file as a new upload.
    expect(api.content.upload).toHaveBeenCalledWith([expect.objectContaining({ relativePath: 'collection.xml' })], 'homebrew', {
      sourceId: 'homebrew-pack-one',
    });
    expect(api.content.upload).toHaveBeenCalledWith([expect.objectContaining({ relativePath: 'legacy/old.xml' })]);
    expect(target.content.get(packStoredPath('pack-one')).base64).toBe(b64('<elements pack="one" />'));
    expect(target.homebrew.get('pack-one')).toMatchObject({ name: 'Synthetic homebrew', version: 5, hasUnloadedChanges: false });
    expect(target.homebrew.get('pack-one').ingestedAt).toEqual(expect.any(Number));

    expect(storage.values.get('fcb-autosave')).toBe('0');
    expect(storage.values.get('fcb-split-view')).toBe('1');
    expect(storage.values.get('fcb-sheet-ability-emphasis')).toBe('true');
    expect(JSON.parse(storage.values.get('fcb-sheet-pages'))).toMatchObject({ notes: false, background: true });
    expect(storage.values.get('fcb-sheet-template')).toBe('2024');
    expect(storage.values.get('theme')).toBe('light');
    expect(target.meta.get('character-default-restricted-source-ids')).toEqual({ version: 1, restrictedSourceIds: ['SRC_ONE'] });
    expect(target.meta.get('character-default-ruleset-mode')).toEqual({ version: 1, mode: '2024' });
  });

  it('keeps character XML byte for byte in the archive and on restore', async () => {
    const { store, storage } = populatedLibrary();
    const bytes = await createBackup({ store, storage });
    const entries = unzipSync(bytes);
    const manifest = JSON.parse(Buffer.from(entries['backup.json']).toString('utf8'));
    for (const entry of manifest.characters) {
      expect(Buffer.from(entries[entry.file]).equals(Buffer.from(store.characters.get(entry.id).xml, 'utf8'))).toBe(true);
    }
    expect(entries['characters/1.dnd5e'][0]).toBe(0xef); // the BOM survives

    const target = memoryStore();
    await restoreBackup(parseBackup(bytes), { api: fakeApi(target), store: target, storage: fakeStorage() });
    for (const id of ['Testa', 'Probe']) expect(target.characters.get(id).xml).toBe(store.characters.get(id).xml);
  });

  it('adds nothing when the same backup is restored twice', async () => {
    const { store, storage } = populatedLibrary();
    const parsed = parseBackup(await createBackup({ store, storage }));
    const target = memoryStore();
    target.characters.set('Testa', { id: 'Testa', xml: characterXml('Testa', 'edited here'), updatedAt: 5 });
    const api = fakeApi(target);
    await restoreBackup(parsed, { api, store: target, storage: fakeStorage() });
    const counts = () => [target.characters.size, target.content.size, target.sources.length, target.homebrew.size];
    const before = counts();

    const second = await restoreBackup(parsed, { api, store: target, storage: fakeStorage() });
    expect(counts()).toEqual(before);
    expect(second).toMatchObject({ charactersAdded: 0, charactersRenamed: 0, contentSources: 0, homebrew: 0 });
    expect(second.charactersSkipped).toBe(2);
    expect(second.contentSourcesSkipped).toBe(2);
    expect(second.homebrewSkipped).toBe(1);
    expect(api.characters.import).toHaveBeenCalledTimes(1);
  });

  it('imports a different character with a taken name under a new name instead of overwriting', async () => {
    const { store, storage } = populatedLibrary();
    const parsed = parseBackup(await createBackup({ store, storage }));
    const target = memoryStore();
    const local = characterXml('Testa', 'local edits');
    target.characters.set('Testa', { id: 'Testa', xml: local, updatedAt: 5 });
    const api = fakeApi(target);

    const summary = await restoreBackup(parsed, { api, store: target, storage: fakeStorage() });
    expect(summary).toMatchObject({ charactersAdded: 2, charactersRenamed: 1, charactersSkipped: 0 });
    expect(api.characters.import).toHaveBeenCalledTimes(1);
    expect(target.characters.get('Testa').xml).toBe(local);
    expect(target.characters.get('Testa (2)').xml).toContain('<name>Testa</name>');
  });

  it('never replaces a homebrew draft with an older copy, or a local content source', async () => {
    const { store, storage } = populatedLibrary();
    const parsed = parseBackup(await createBackup({ store, storage }));
    const target = memoryStore();
    target.homebrew.set('pack-one', { id: 'pack-one', name: 'Newer here', elements: [], version: 9 });
    target.sources = [{ id: 'source-one', kind: 'files', label: 'Local copy' }];
    const api = fakeApi(target);

    const summary = await restoreBackup(parsed, { api, store: target, storage: fakeStorage() });
    expect(target.homebrew.get('pack-one').name).toBe('Newer here');
    expect(summary).toMatchObject({ homebrewSkipped: 1, contentSourcesSkipped: 1 });
    expect(api.content.replaceSource).not.toHaveBeenCalled();
    expect(api.content.upload).not.toHaveBeenCalledWith(expect.anything(), 'homebrew', expect.anything());
  });

  it('leaves content out when asked, and marks a loaded pack as not loaded on restore', async () => {
    const { store, storage } = populatedLibrary();
    const bytes = await createBackup({ store, storage, includeContent: false });
    const names = Object.keys(unzipSync(bytes));
    expect(names.some((name) => name.startsWith('content/'))).toBe(false);
    expect(names).not.toContain('content-sources.json');
    const manifest = JSON.parse(Buffer.from(unzipSync(bytes)['backup.json']).toString('utf8'));
    expect(manifest).toMatchObject({ includesContent: false, counts: { contentSources: 0, contentFiles: 0, homebrew: 1, characters: 2 } });

    const parsed = parseBackup(bytes);
    expect(parsed.content.files).toEqual([]);
    const target = memoryStore();
    const api = fakeApi(target);
    await restoreBackup(parsed, { api, store: target, storage: fakeStorage() });
    expect(api.content.replaceSource).not.toHaveBeenCalled();
    expect(api.content.upload).not.toHaveBeenCalled();
    expect(target.homebrew.get('pack-one')).toMatchObject({ ingestedAt: null, hasUnloadedChanges: true });
  });

  it('stores settings under logical names, whatever keys the host uses', async () => {
    vi.resetModules();
    vi.doMock('@shell', async () => {
      const actual = await vi.importActual('../../shell/default/index.jsx');
      return {
        ...actual,
        shell: { ...actual.shell, storage: { keys: { autosave: 'host-autosave', splitView: 'host-split' } } },
      };
    });
    const hosted = await import('../libraryBackup.js');
    const hostStorage = fakeStorage({ 'host-autosave': '0', 'host-split': '1', 'fcb-autosave': '1' });
    const bytes = await hosted.createBackup({ store: memoryStore(), storage: hostStorage });
    const settings = JSON.parse(Buffer.from(unzipSync(bytes)['settings.json']).toString('utf8'));
    expect(settings.local).toMatchObject({ autosave: false, splitView: true });
    expect(JSON.stringify(settings)).not.toContain('host-');

    // Restored by a build with the default names, the same settings land under its keys.
    vi.doUnmock('@shell');
    vi.resetModules();
    const plain = await import('../libraryBackup.js');
    const storage = fakeStorage();
    await plain.restoreBackup(plain.parseBackup(bytes), { api: fakeApi(memoryStore()), store: memoryStore(), storage });
    expect(storage.values.get('fcb-autosave')).toBe('0');
    expect(storage.values.get('fcb-split-view')).toBe('1');
    expect([...storage.values.keys()].some((key) => key.startsWith('host-'))).toBe(false);
  });

  it('writes settings through the stores it is given and skips values of the wrong shape', async () => {
    const set = vi.fn();
    const stores = settingStoresFor(fakeStorage(), { autosave: { get: () => true, set } });
    const parsed = parseBackup(
      zipSync({
        'backup.json': strToU8(JSON.stringify({ format: BACKUP_FORMAT, version: 1, characters: [] })),
        'settings.json': strToU8(JSON.stringify({ local: { autosave: false, theme: 42, unknownSetting: true }, meta: {} })),
      }),
    );
    const summary = await restoreBackup(parsed, { api: fakeApi(memoryStore()), store: memoryStore(), settingStores: stores });
    expect(set).toHaveBeenCalledWith(false);
    expect(summary.settingsApplied).toBe(1);
  });
});

describe('parseBackup guards', () => {
  const manifest = (extra = {}) => strToU8(JSON.stringify({ format: BACKUP_FORMAT, version: 1, characters: [], ...extra }));
  const reason = (fn) => {
    try {
      fn();
    } catch (error) {
      return error.code;
    }
    return 'accepted';
  };

  it('rejects files that are not zip archives or are damaged', () => {
    expect(reason(() => parseBackup(strToU8('just some text')))).toBe('wrong-format');
    expect(reason(() => parseBackup(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0])))).toBe('invalid-archive');
    expect(reason(() => parseBackup('not bytes'))).toBe('wrong-format');
  });

  it('rejects archives that are not this format or version', () => {
    expect(reason(() => parseBackup(zipSync({ 'other.json': strToU8('{}') })))).toBe('wrong-format');
    expect(reason(() => parseBackup(zipSync({ 'backup.json': strToU8('{not json') })))).toBe('invalid-backup');
    expect(reason(() => parseBackup(zipSync({ 'backup.json': manifest({ format: 'something-else' }) })))).toBe('wrong-format');
    expect(reason(() => parseBackup(zipSync({ 'backup.json': manifest({ version: 2 }) })))).toBe('newer-version');
    expect(reason(() => parseBackup(zipSync({ 'backup.json': manifest({ version: '1' }) })))).toBe('wrong-format');
  });

  it('rejects path traversal and absolute paths anywhere in the archive', () => {
    for (const name of ['../escape.xml', 'content/../../escape.xml', '/etc/escape', 'content\\escape.xml', 'C:/escape.xml', 'content//x.xml']) {
      expect(reason(() => parseBackup(zipSync({ 'backup.json': manifest(), [name]: strToU8('x') })))).toBe('unsafe-path');
    }
  });

  it('rejects archives over the entry-count and size limits', () => {
    const many = { 'backup.json': manifest() };
    for (let index = 0; index < 5; index += 1) many[`notes/${index}.txt`] = strToU8('x');
    const limits = { maxEntries: 4, maxEntryBytes: 1024, maxTotalBytes: 4096 };
    expect(reason(() => parseBackup(zipSync(many), { limits }))).toBe('too-many-entries');

    const big = zipSync({ 'backup.json': manifest(), 'characters/1.dnd5e': new Uint8Array(5000) });
    expect(reason(() => parseBackup(big, { limits }))).toBe('too-large');
    expect(reason(() => parseBackup(big, { limits: { ...limits, maxEntryBytes: 8000 } }))).toBe('too-large');
  });

  it('rejects a manifest that names a missing character file', () => {
    const archive = zipSync({ 'backup.json': manifest({ characters: [{ id: 'Gone', file: 'characters/1.dnd5e' }] }) });
    expect(reason(() => parseBackup(archive))).toBe('invalid-backup');
  });

  it('ignores entries it does not know', () => {
    const parsed = parseBackup(
      zipSync({
        'backup.json': manifest({ characters: [{ id: 'Kept', file: 'characters/1.dnd5e' }] }),
        'characters/1.dnd5e': strToU8(characterXml('Kept')),
        'characters/readme.txt': strToU8('not a character'),
        'notes/extra.bin': new Uint8Array([1, 2, 3]),
      }),
    );
    expect(parsed.characters.map((character) => character.id)).toEqual(['Kept']);
    expect(parsed.content.files).toEqual([]);
  });
});
