import { describe, expect, it, vi } from 'vitest';
import {
  SERVER_CATALOG_LIMITS,
  fetchServerCatalog,
  findInstalledServerSource,
  loadServerCatalog,
  parseServerCatalog,
  serverCatalogUrl,
} from '../serverContent.js';

const pageOrigin = 'http://192.168.1.20:8080';
const catalogUrl = `${pageOrigin}/tools/character-builder/server-content/catalog.json`;
const folder = `${pageOrigin}/tools/character-builder/server-content/`;

const catalogJson = (sources, version = 1) => JSON.stringify({ version, sources });

function response(body, { status = 200, contentType = 'application/json' } = {}) {
  return new Response(body, { status, headers: { 'content-type': contentType } });
}

const parse = (text) => parseServerCatalog(text, { catalogUrl, pageOrigin });

describe('server content catalogue', () => {
  it('lives beside the builder under its base path', () => {
    expect(serverCatalogUrl('/tools/character-builder/', `${pageOrigin}/tools/character-builder/`)).toBe(
      catalogUrl,
    );
    expect(serverCatalogUrl('/', 'https://builder.test/')).toBe(
      'https://builder.test/server-content/catalog.json',
    );
  });

  it('resolves entries relative to the catalogue', () => {
    expect(
      parse(
        catalogJson([
          { id: 'core', label: 'Core rules', description: 'Everything at the table', url: 'core.index' },
          { id: 'extras', label: 'Extras', url: 'packs/extras%20pack.zip' },
          { id: 'single', label: 'Single file', url: '/tools/character-builder/server-content/one.XML' },
        ]),
      ),
    ).toEqual({
      sources: [
        { id: 'core', label: 'Core rules', description: 'Everything at the table', url: `${folder}core.index` },
        { id: 'extras', label: 'Extras', url: `${folder}packs/extras%20pack.zip` },
        { id: 'single', label: 'Single file', url: `${folder}one.XML` },
      ],
    });
  });

  it('treats non-JSON, a wrong version, a wrong shape or no usable entries as no catalogue', () => {
    expect(parse('<!doctype html><html><body>Builder</body></html>')).toBeNull();
    expect(parse('')).toBeNull();
    expect(parse(catalogJson([{ id: 'a', label: 'A', url: 'a.index' }], 2))).toBeNull();
    expect(parse(JSON.stringify({ version: 1 }))).toBeNull();
    expect(parse(JSON.stringify({ version: 1, sources: {} }))).toBeNull();
    expect(parse(JSON.stringify([{ id: 'a', label: 'A', url: 'a.index' }]))).toBeNull();
    expect(parse(catalogJson([]))).toBeNull();
    expect(parse(catalogJson([{ id: 'a', label: 'A', url: 'notes.txt' }]))).toBeNull();
    expect(parseServerCatalog(catalogJson([{ id: 'a', label: 'A', url: 'a.index' }]), { catalogUrl, pageOrigin: null })).toBeNull();
  });

  it('drops entries that are off-origin, malformed, unsupported or repeated', () => {
    const catalog = parse(
      catalogJson([
        { id: 'keep', label: 'Keep', url: 'keep.index' },
        { id: 'other-host', label: 'Other host', url: 'http://192.168.1.21:8080/x.index' },
        { id: 'other-port', label: 'Other port', url: 'http://192.168.1.20:9090/x.index' },
        { id: 'protocol-relative', label: 'Protocol relative', url: '//elsewhere.test/x.index' },
        { id: 'https-elsewhere', label: 'HTTPS elsewhere', url: 'https://elsewhere.test/x.index' },
        { id: 'script', label: 'Script', url: 'javascript:alert(1)//x.index' },
        { id: 'data', label: 'Data', url: 'data:text/xml,<elements/>.xml' },
        { id: 'credentials', label: 'Credentials', url: 'http://user:pass@192.168.1.20:8080/x.index' },
        { id: 'page', label: 'Page', url: 'index.html' },
        { id: 'no-label', url: 'a.index' },
        { id: '', label: 'No id', url: 'b.index' },
        { id: 'bad-description', label: 'Bad description', description: 5, url: 'c.index' },
        { id: 'no-url', label: 'No URL' },
        { id: 'keep', label: 'Same id', url: 'd.index' },
        { id: 'same-url', label: 'Same URL', url: './keep.index#top' },
        null,
        'core.index',
      ]),
    );
    expect(catalog.sources.map((entry) => entry.id)).toEqual(['keep']);
  });

  it('caps the entry count and the label and description lengths', () => {
    const many = Array.from({ length: SERVER_CATALOG_LIMITS.maxSources + 5 }, (_, index) => ({
      id: `pack-${index}`,
      label: `Pack ${index}`,
      url: `pack-${index}.zip`,
    }));
    expect(parse(catalogJson(many)).sources).toHaveLength(SERVER_CATALOG_LIMITS.maxSources);

    const [entry] = parse(
      catalogJson([{ id: 'long', label: 'L'.repeat(500), description: 'D'.repeat(5000), url: 'long.index' }]),
    ).sources;
    expect(entry.label.length).toBeLessThanOrEqual(SERVER_CATALOG_LIMITS.maxLabelLength);
    expect(entry.description.length).toBeLessThanOrEqual(SERVER_CATALOG_LIMITS.maxDescriptionLength);
    expect(entry.label.endsWith('…')).toBe(true);

    expect(parse(' '.repeat(SERVER_CATALOG_LIMITS.maxBytes + 1))).toBeNull();
  });
});

describe('fetching the server content catalogue', () => {
  const fetchWith = (reply) => fetchServerCatalog({ fetchImpl: vi.fn(async () => reply()), catalogUrl, pageOrigin });

  it('reads a valid catalogue', async () => {
    const catalog = await fetchWith(() => response(catalogJson([{ id: 'core', label: 'Core', url: 'core.index' }])));
    expect(catalog.sources).toEqual([{ id: 'core', label: 'Core', url: `${folder}core.index` }]);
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

describe('installed server content', () => {
  it('matches a stored source on its absolute location', () => {
    const entry = { id: 'core', label: 'Core', url: `${folder}core.index` };
    const installed = { id: 's1', kind: 'url', label: 'Core', location: `${folder}core.index` };
    const sources = [
      { id: 's0', kind: 'url', label: 'Core', location: `${folder}core.zip` },
      { id: 'f1', kind: 'folder', label: 'core', location: null },
      installed,
    ];
    expect(findInstalledServerSource(entry, sources)).toBe(installed);
    expect(findInstalledServerSource({ ...entry, url: `${folder}other.index` }, sources)).toBeNull();
    expect(findInstalledServerSource(entry, [])).toBeNull();
  });
});
