import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { CONTENT_IMPORT_LIMITS } from '../contentImport.js';
import {
  SERVER_CATALOG_LIMITS,
  fetchServerCatalog,
  findInstalledServerSource,
  loadServerCatalog,
  parseServerCatalog,
  resolveServerFilePath,
  resolveServerSource,
  resolveWebOrServerSource,
  serverCatalogUrl,
  serverEntryIdFromLocation,
  serverEntryLocation,
} from '../serverContent.js';

const pageOrigin = 'http://192.168.1.20:8080';
const catalogUrl = `${pageOrigin}/tools/character-builder/server-content/catalog.json`;
const folder = `${pageOrigin}/tools/character-builder/server-content/`;

const catalogJson = (sources, version = 1) => JSON.stringify({ version, sources });

function response(body, { status = 200, contentType = 'application/json' } = {}) {
  return new Response(body, { status, headers: { 'content-type': contentType } });
}

const parse = (text) => parseServerCatalog(text, { catalogUrl, pageOrigin });

const elementsXml = (id) =>
  `<?xml version="1.0"?><elements><element name="${id}" type="Feat" source="Test" id="ID_${id.toUpperCase()}" /></elements>`;
const indexXml = (entries) =>
  `<?xml version="1.0"?><index><info><name>Test</name></info><files>${entries}</files></index>`;

describe('server content catalogue', () => {
  it('lives beside the builder under its base path', () => {
    expect(serverCatalogUrl('/tools/character-builder/', `${pageOrigin}/tools/character-builder/`)).toBe(
      catalogUrl,
    );
    expect(serverCatalogUrl('/', 'https://builder.test/')).toBe(
      'https://builder.test/server-content/catalog.json',
    );
  });

  it('resolves file lists and archives relative to the catalogue', () => {
    expect(
      parse(
        catalogJson([
          {
            id: 'core',
            label: 'Core rules',
            description: 'Everything at the table',
            files: ['core.index', 'core/feats/feats one.xml', 'core/sub.INDEX'],
          },
          { id: 'extras', label: 'Extras', url: 'packs/extras%20pack.zip' },
          { id: 'single', label: 'Single file', files: ['one.XML'] },
        ]),
      ),
    ).toEqual({
      sources: [
        {
          id: 'core',
          label: 'Core rules',
          description: 'Everything at the table',
          location: `${catalogUrl}#core`,
          files: [
            { relativePath: 'core.index', url: `${folder}core.index` },
            { relativePath: 'core/feats/feats one.xml', url: `${folder}core/feats/feats%20one.xml` },
            { relativePath: 'core/sub.INDEX', url: `${folder}core/sub.INDEX` },
          ],
        },
        {
          id: 'extras',
          label: 'Extras',
          location: `${catalogUrl}#extras`,
          url: `${folder}packs/extras%20pack.zip`,
        },
        {
          id: 'single',
          label: 'Single file',
          location: `${catalogUrl}#single`,
          files: [{ relativePath: 'one.XML', url: `${folder}one.XML` }],
        },
      ],
    });
  });

  it('accepts only plain relative content paths under the catalogue folder', () => {
    const resolvePath = (path) => resolveServerFilePath(path, { catalogUrl, pageOrigin });
    expect(resolvePath('a/b.xml')).toEqual({ relativePath: 'a/b.xml', url: `${folder}a/b.xml` });
    // Characters that mean something in a URL stay part of the file name.
    expect(resolvePath('odd #1?.xml').url).toBe(`${folder}odd%20%231%3F.xml`);
    for (const bad of [
      '',
      '/core/a.xml',
      '../a.xml',
      'core/../../a.xml',
      'core/./a.xml',
      './a.xml',
      'core//a.xml',
      'core/',
      'core\\a.xml',
      'a.zip',
      'a.txt',
      'core/.xml',
      'https://elsewhere.test/a.xml',
      '//elsewhere.test/a.xml',
      'a\u0000.xml',
      `${'a/'.repeat(SERVER_CATALOG_LIMITS.maxPathLength)}a.xml`,
      5,
      null,
    ]) {
      expect(resolvePath(bad), String(bad)).toBeNull();
    }
  });

  it('treats non-JSON, a wrong version, a wrong shape or no usable entries as no catalogue', () => {
    expect(parse('<!doctype html><html><body>Builder</body></html>')).toBeNull();
    expect(parse('')).toBeNull();
    expect(parse(catalogJson([{ id: 'a', label: 'A', files: ['a.xml'] }], 2))).toBeNull();
    expect(parse(JSON.stringify({ version: 1 }))).toBeNull();
    expect(parse(JSON.stringify({ version: 1, sources: {} }))).toBeNull();
    expect(parse(JSON.stringify([{ id: 'a', label: 'A', files: ['a.xml'] }]))).toBeNull();
    expect(parse(catalogJson([]))).toBeNull();
    expect(parse(catalogJson([{ id: 'a', label: 'A', files: ['notes.txt'] }]))).toBeNull();
    expect(
      parseServerCatalog(catalogJson([{ id: 'a', label: 'A', files: ['a.xml'] }]), {
        catalogUrl,
        pageOrigin: null,
      }),
    ).toBeNull();
  });

  it('drops bad entries one by one', () => {
    const catalog = parse(
      catalogJson([
        { id: 'keep', label: 'Keep', files: ['keep.xml'] },
        { id: 'keep-zip', label: 'Keep ZIP', url: 'keep.zip' },
        // An index or XML is no longer a `url` entry: it becomes a one-file `files` list.
        { id: 'url-index', label: 'URL index', url: 'core.index' },
        { id: 'url-xml', label: 'URL XML', url: 'core.xml' },
        { id: 'other-host', label: 'Other host', url: 'http://192.168.1.21:8080/x.zip' },
        { id: 'other-port', label: 'Other port', url: 'http://192.168.1.20:9090/x.zip' },
        { id: 'protocol-relative', label: 'Protocol relative', url: '//elsewhere.test/x.zip' },
        { id: 'script', label: 'Script', url: 'javascript:alert(1)//x.zip' },
        { id: 'credentials', label: 'Credentials', url: 'http://user:pass@192.168.1.20:8080/x.zip' },
        { id: 'both', label: 'Both', url: 'both.zip', files: ['both.xml'] },
        { id: 'neither', label: 'Neither' },
        { id: 'empty-files', label: 'Empty files', files: [] },
        { id: 'files-not-list', label: 'Files not a list', files: 'a.xml' },
        { id: 'one-bad-path', label: 'One bad path', files: ['fine.xml', '../escape.xml'] },
        { id: 'repeated-path', label: 'Repeated path', files: ['twice.xml', 'twice.xml'] },
        {
          id: 'too-many',
          label: 'Too many',
          files: Array.from({ length: CONTENT_IMPORT_LIMITS.maxFiles + 1 }, (_, n) => `f${n}.xml`),
        },
        { id: 'no-label', files: ['a.xml'] },
        { id: '', label: 'No id', files: ['b.xml'] },
        { id: 'bad-description', label: 'Bad description', description: 5, files: ['c.xml'] },
        { id: 'keep', label: 'Same id', files: ['d.xml'] },
        { id: 'same-zip', label: 'Same ZIP', url: './keep.zip#top' },
        null,
        'core.index',
      ]),
    );
    expect(catalog.sources.map((entry) => entry.id)).toEqual(['keep', 'keep-zip']);
  });

  it('allows a file list up to the import limit', () => {
    const files = Array.from({ length: SERVER_CATALOG_LIMITS.maxFilesPerSource }, (_, n) => `pack/f${n}.xml`);
    expect(SERVER_CATALOG_LIMITS.maxFilesPerSource).toBe(CONTENT_IMPORT_LIMITS.maxFiles);
    const [entry] = parse(catalogJson([{ id: 'big', label: 'Big', files }])).sources;
    expect(entry.files).toHaveLength(files.length);
  });

  it('caps the entry count and the label and description lengths', () => {
    const many = Array.from({ length: SERVER_CATALOG_LIMITS.maxSources + 5 }, (_, index) => ({
      id: `pack-${index}`,
      label: `Pack ${index}`,
      url: `pack-${index}.zip`,
    }));
    expect(parse(catalogJson(many)).sources).toHaveLength(SERVER_CATALOG_LIMITS.maxSources);

    const [entry] = parse(
      catalogJson([{ id: 'long', label: 'L'.repeat(500), description: 'D'.repeat(5000), files: ['long.xml'] }]),
    ).sources;
    expect(entry.label.length).toBeLessThanOrEqual(SERVER_CATALOG_LIMITS.maxLabelLength);
    expect(entry.description.length).toBeLessThanOrEqual(SERVER_CATALOG_LIMITS.maxDescriptionLength);
    expect(entry.label.endsWith('…')).toBe(true);

    expect(SERVER_CATALOG_LIMITS.maxBytes).toBe(2 * 1024 * 1024);
    expect(parse(' '.repeat(SERVER_CATALOG_LIMITS.maxBytes + 1))).toBeNull();
  });
});

describe('server entry locations', () => {
  it('names an entry by the catalogue address and its encoded id', () => {
    expect(serverEntryLocation(catalogUrl, 'core rules/2')).toBe(`${catalogUrl}#core%20rules%2F2`);
    expect(serverEntryIdFromLocation(`${catalogUrl}#core%20rules%2F2`, catalogUrl)).toBe('core rules/2');
  });

  it('recognises only this deployment catalogue with a fragment', () => {
    expect(serverEntryIdFromLocation(catalogUrl, catalogUrl)).toBeNull();
    expect(serverEntryIdFromLocation(`${catalogUrl}#`, catalogUrl)).toBeNull();
    expect(serverEntryIdFromLocation(`${folder}core.index#core`, catalogUrl)).toBeNull();
    expect(serverEntryIdFromLocation('https://elsewhere.test/server-content/catalog.json#core', catalogUrl)).toBeNull();
    expect(serverEntryIdFromLocation(`${catalogUrl}#core`, null)).toBeNull();
    expect(serverEntryIdFromLocation(null, catalogUrl)).toBeNull();
  });
});

describe('fetching the server content catalogue', () => {
  const fetchWith = (reply) => fetchServerCatalog({ fetchImpl: vi.fn(async () => reply()), catalogUrl, pageOrigin });

  it('reads a valid catalogue', async () => {
    const catalog = await fetchWith(() => response(catalogJson([{ id: 'core', label: 'Core', url: 'core.zip' }])));
    expect(catalog.sources).toEqual([
      { id: 'core', label: 'Core', location: `${catalogUrl}#core`, url: `${folder}core.zip` },
    ]);
  });

  it('treats a missing file, an HTML fallback, an error or being offline as no catalogue', async () => {
    expect(await fetchWith(() => response('Not found', { status: 404, contentType: 'text/plain' }))).toBeNull();
    // A static host answering every unknown path with the app's index.html and a 200.
    const page = '<!doctype html><html><head><title>Builder</title></head></html>';
    expect(await fetchWith(() => response(page, { contentType: 'text/html; charset=utf-8' }))).toBeNull();
    expect(await fetchWith(() => response(page, { contentType: 'application/octet-stream' }))).toBeNull();
    expect(await fetchWith(() => response('{}', { status: 500 }))).toBeNull();
    expect(
      await fetchWith(() => {
        throw new TypeError('Failed to fetch');
      }),
    ).toBeNull();
  });

  it('asks once per page load and remembers "none" too', async () => {
    const fetchImpl = vi.fn(async () => response('missing', { status: 404 }));
    const cache = new Map();
    expect(await loadServerCatalog({ fetchImpl, catalogUrl, pageOrigin, cache })).toBeNull();
    expect(await loadServerCatalog({ fetchImpl, catalogUrl, pageOrigin, cache })).toBeNull();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('never asks without a page origin', async () => {
    const fetchImpl = vi.fn();
    expect(await fetchServerCatalog({ fetchImpl, catalogUrl, pageOrigin: null })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('installing server content', () => {
  const offSite = 'https://raw.example-host.test/owner/repo/main/core/elsewhere.xml';

  function serverFetch(files, { catalog } = {}) {
    return vi.fn(async (url) => {
      if (url === catalogUrl) {
        return response(
          catalog ??
            catalogJson([
              { id: 'core', label: 'Core rules', files: ['core.index', 'core/feats.xml', 'core/nested/more.index', 'core/nested/spells.xml'] },
            ]),
        );
      }
      if (url.startsWith(folder) && files.has(url.slice(folder.length))) {
        return new Response(files.get(url.slice(folder.length)), {
          status: 200,
          headers: { 'content-type': 'application/xml' },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
  }

  const serverFiles = () =>
    new Map([
      [
        'core.index',
        indexXml(
          // Real indexes name absolute addresses on a code host; none of them may be fetched.
          '<file name="feats.xml" url="https://raw.example-host.test/owner/repo/main/core/feats.xml" />' +
            '<file name="more.index" url="https://raw.example-host.test/owner/repo/main/core/nested/more.index" />' +
            `<file name="elsewhere.xml" url="${offSite}" />`,
        ),
      ],
      ['core/feats.xml', elementsXml('feat')],
      ['core/nested/more.index', indexXml('<file name="spells.xml" url="http://plain.example-host.test/spells.xml" />')],
      ['core/nested/spells.xml', elementsXml('spell')],
    ]);

  it('reads the listed files from the server and never follows index addresses', async () => {
    const fetchImpl = serverFetch(serverFiles());
    const progress = [];
    const result = await resolveServerSource(`${catalogUrl}#core`, {
      fetchImpl,
      catalogUrl,
      pageOrigin,
      onProgress: (update) => progress.push(update),
    });

    const fetched = fetchImpl.mock.calls.map(([url]) => url);
    expect(fetched).toContain(catalogUrl);
    expect(fetched.every((url) => url.startsWith(folder))).toBe(true);
    expect(fetched).not.toContain(offSite);
    expect(fetched.filter((url) => url !== catalogUrl).sort()).toEqual(
      ['core.index', 'core/feats.xml', 'core/nested/more.index', 'core/nested/spells.xml'].map((path) => `${folder}${path}`),
    );
    expect(result.source).toMatchObject({ kind: 'url', label: 'Core rules', location: `${catalogUrl}#core`, fileCount: 4 });
    expect(result.files.map((file) => file.relativePath).sort()).toEqual([
      'core.index',
      'core/feats.xml',
      'core/nested/more.index',
      'core/nested/spells.xml',
    ]);
    expect(progress.some((update) => /elsewhere\.xml/.test(update.message))).toBe(true);
  });

  it('honours the abort signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = serverFetch(serverFiles());
    await expect(
      resolveServerSource(`${catalogUrl}#core`, { fetchImpl, catalogUrl, pageOrigin, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects a listed file the server redirects elsewhere', async () => {
    const files = serverFiles();
    const fetchImpl = vi.fn(async (url) => {
      if (url === catalogUrl) return response(catalogJson([{ id: 'one', label: 'One', files: ['core/feats.xml'] }]));
      const moved = new Response(files.get('core/feats.xml'), { status: 200 });
      Object.defineProperty(moved, 'url', { value: 'https://elsewhere.test/feats.xml' });
      return moved;
    });
    await expect(
      resolveServerSource(`${catalogUrl}#one`, { fetchImpl, catalogUrl, pageOrigin }),
    ).rejects.toMatchObject({ code: 'off-origin' });
  });

  it('enforces the per-file size limit', async () => {
    const big = new Uint8Array(CONTENT_IMPORT_LIMITS.maxFileBytes + 1);
    const fetchImpl = serverFetch(new Map([['big.xml', big]]), {
      catalog: catalogJson([{ id: 'big', label: 'Big', files: ['big.xml'] }]),
    });
    await expect(
      resolveServerSource(`${catalogUrl}#big`, { fetchImpl, catalogUrl, pageOrigin }),
    ).rejects.toMatchObject({ code: 'download-too-large' });
  });

  it('installs a ZIP entry from the server without following its index addresses', async () => {
    const archive = zipSync({
      'pack/pack.index': strToU8(indexXml(`<file name="elsewhere.xml" url="${offSite}" />`)),
      'pack/pack/feats.xml': strToU8(elementsXml('feat')),
    });
    const fetchImpl = vi.fn(async (url) => {
      if (url === catalogUrl) return response(catalogJson([{ id: 'pack.zip', label: 'Pack', url: 'pack.zip' }]));
      if (url === `${folder}pack.zip`) {
        return new Response(archive, { status: 200, headers: { 'content-type': 'application/zip' } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    const result = await resolveServerSource(`${catalogUrl}#pack.zip`, { fetchImpl, catalogUrl, pageOrigin });
    expect(result.source).toMatchObject({ kind: 'url', label: 'Pack', location: `${catalogUrl}#pack.zip` });
    expect(result.files.map((file) => file.relativePath).sort()).toEqual(['pack.index', 'pack/feats.xml']);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([catalogUrl, `${folder}pack.zip`]);
  });

  it('fails clearly when the entry is no longer offered', async () => {
    const fetchImpl = serverFetch(serverFiles());
    await expect(
      resolveServerSource(`${catalogUrl}#gone`, {
        existingSource: { id: 's1', kind: 'url', label: 'Old pack', location: `${catalogUrl}#gone` },
        fetchImpl,
        catalogUrl,
        pageOrigin,
      }),
    ).rejects.toMatchObject({
      code: 'server-entry-missing',
      message: expect.stringContaining('Old pack is no longer offered by this server.'),
    });
  });

  it('fails clearly when the catalogue cannot be read', async () => {
    const fetchImpl = vi.fn(async () => response('missing', { status: 404, contentType: 'text/plain' }));
    await expect(
      resolveServerSource(`${catalogUrl}#core`, { fetchImpl, catalogUrl, pageOrigin }),
    ).rejects.toMatchObject({ code: 'server-catalog-unavailable' });
  });

  it('re-reads the catalogue on every call, and routes other locations to the web import', async () => {
    const fetchImpl = serverFetch(serverFiles());
    await resolveWebOrServerSource(`${catalogUrl}#core`, { fetchImpl, catalogUrl, pageOrigin });
    await resolveWebOrServerSource(`${catalogUrl}#core`, { fetchImpl, catalogUrl, pageOrigin });
    expect(fetchImpl.mock.calls.filter(([url]) => url === catalogUrl)).toHaveLength(2);

    const webFetch = vi.fn(async () => new Response(elementsXml('web'), { status: 200 }));
    const web = await resolveWebOrServerSource('https://rules.example.test/feats.xml', {
      fetchImpl: webFetch,
      catalogUrl,
      pageOrigin,
    });
    expect(web.source).toMatchObject({ kind: 'url', location: 'https://rules.example.test/feats.xml' });
    expect(webFetch.mock.calls.map(([url]) => url)).toEqual(['https://rules.example.test/feats.xml']);
  });
});

describe('installed server content', () => {
  it('matches a stored source on its catalogue location', () => {
    const entry = { id: 'core', label: 'Core', location: `${catalogUrl}#core`, files: [] };
    const installed = { id: 's1', kind: 'url', label: 'Core', location: `${catalogUrl}#core` };
    const sources = [
      { id: 's0', kind: 'url', label: 'Core', location: `${folder}core.index` },
      { id: 's2', kind: 'url', label: 'Core 2', location: `${catalogUrl}#core2` },
      { id: 'f1', kind: 'folder', label: 'core', location: null },
      installed,
    ];
    expect(findInstalledServerSource(entry, sources)).toBe(installed);
    expect(findInstalledServerSource({ ...entry, location: `${catalogUrl}#other` }, sources)).toBeNull();
    expect(findInstalledServerSource(entry, [])).toBeNull();
  });
});
