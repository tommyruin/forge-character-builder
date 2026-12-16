/**
 * Content offered by the server the builder is served from.
 *
 * A self-hosted deployment may place `server-content/catalog.json` beside the
 * builder. It lists content on the same server that each browser can install
 * with one click: an entry is either an explicit list of `.xml` / `.index`
 * files, read from the server exactly as listed, or one `.zip`. Addresses
 * written inside index files are never followed for these installs. An
 * installed entry is stored as a normal `kind: "url"` source whose location is
 * the catalogue address plus `#<entry id>`, so Refresh re-reads the catalogue.
 * Without a valid catalogue (the usual case, including the public site) the
 * feature stays hidden: every failure in reading it reads as "no catalogue".
 */

import {
  CONTENT_IMPORT_LIMITS,
  ContentImportError,
  currentPageOrigin,
  resolveServerContentSource,
  resolveWebSource,
} from './contentImport.js';

export const SERVER_CATALOG_LIMITS = Object.freeze({
  maxBytes: 2 * 1024 * 1024,
  maxSources: 100,
  maxIdLength: 100,
  maxLabelLength: 80,
  maxDescriptionLength: 300,
  maxFilesPerSource: CONTENT_IMPORT_LIMITS.maxFiles,
  maxPathLength: 1024,
});

const SERVER_FILE_EXTENSIONS = new Set(['.index', '.xml']);

/** Where this deployment's catalogue would live: `<BASE_URL>server-content/catalog.json`. */
export function serverCatalogUrl(
  baseUrl = import.meta.env?.BASE_URL ?? '/',
  pageHref = globalThis.location?.href
) {
  try {
    return new URL(`${baseUrl}server-content/catalog.json`, pageHref).href;
  } catch {
    return null;
  }
}

function withoutHash(href) {
  try {
    const url = new URL(href);
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/** The stored location of an installed entry: the catalogue address plus `#<encoded id>`. */
export function serverEntryLocation(catalogUrl, id) {
  const base = withoutHash(catalogUrl);
  return base ? `${base}#${encodeURIComponent(id)}` : null;
}

/** The entry id a stored location names, or null when it is not an entry of `catalogUrl`. */
export function serverEntryIdFromLocation(location, catalogUrl = serverCatalogUrl()) {
  if (typeof location !== 'string' || !catalogUrl) return null;
  const hashAt = location.indexOf('#');
  if (hashAt < 0) return null;
  const base = withoutHash(location.slice(0, hashAt));
  if (!base || base !== withoutHash(catalogUrl)) return null;
  try {
    const id = decodeURIComponent(location.slice(hashAt + 1));
    return id || null;
  } catch {
    return null;
  }
}

function capText(value, limit) {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

function extensionOf(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

/**
 * A listed file: a plain relative path (not URL-encoded) under the catalogue's folder, with
 * forward slashes, no empty, `.` or `..` segments and an `.xml` or `.index` extension. Returns
 * `{relativePath, url}` with an absolute same-origin URL, or null.
 */
export function resolveServerFilePath(path, { catalogUrl, pageOrigin }) {
  if (typeof path !== 'string' || !path) return null;
  if (path.length > SERVER_CATALOG_LIMITS.maxPathLength) return null;
  if (path.includes('\\') || /[\u0000-\u001f\u007f]/.test(path)) return null;
  const segments = path.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    return null;
  }
  if (!SERVER_FILE_EXTENSIONS.has(extensionOf(segments.at(-1)))) return null;
  let url;
  let folder;
  try {
    folder = new URL('./', catalogUrl);
    url = new URL(segments.map(encodeURIComponent).join('/'), folder);
  } catch {
    return null;
  }
  if (url.origin !== pageOrigin || !url.href.startsWith(folder.href)) return null;
  return { relativePath: path, url: url.href };
}

function resolveArchiveUrl(rawUrl, catalogUrl, pageOrigin) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  let url;
  try {
    url = new URL(rawUrl.trim(), catalogUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.origin !== pageOrigin || url.username || url.password) return null;
  if (extensionOf(url.pathname.split('/').pop() ?? '') !== '.zip') return null;
  url.hash = '';
  return url.href;
}

function resolveEntryFiles(paths, catalogUrl, pageOrigin) {
  if (!Array.isArray(paths) || !paths.length) return null;
  if (paths.length > SERVER_CATALOG_LIMITS.maxFilesPerSource) return null;
  const files = [];
  const seen = new Set();
  for (const path of paths) {
    const file = resolveServerFilePath(path, { catalogUrl, pageOrigin });
    if (!file || seen.has(file.relativePath)) return null;
    seen.add(file.relativePath);
    files.push(file);
  }
  return files;
}

/**
 * Validates a catalogue body. Each entry comes back as `{id, label, description?, location}` plus
 * either `files: [{relativePath, url}]` or `url` (a ZIP), every address absolute and on
 * `pageOrigin`. `catalogUrl` is where the body was read from (relative paths resolve against it);
 * `locationBase` is the catalogue address that stored locations use (default `catalogUrl`).
 * Returns null when the body is not a usable version 1 catalogue; bad entries are dropped one by one.
 *
 * @param {unknown} text
 * @param {{ catalogUrl: string, pageOrigin: string, locationBase?: string }} options
 * @returns {ServerCatalog | null}
 */
export function parseServerCatalog(text, { catalogUrl, pageOrigin, locationBase = catalogUrl }) {
  if (typeof text !== 'string' || !pageOrigin || !catalogUrl) return null;
  if (text.length > SERVER_CATALOG_LIMITS.maxBytes) return null;
  let base;
  try {
    base = new URL(catalogUrl);
  } catch {
    return null;
  }
  if (base.origin !== pageOrigin) return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.version !== 1 || !Array.isArray(data.sources)) return null;

  const sources = [];
  const seenIds = new Set();
  const seenUrls = new Set();
  for (const entry of data.sources) {
    if (sources.length >= SERVER_CATALOG_LIMITS.maxSources) break;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const { id, label, description } = entry;
    if (typeof id !== 'string' || !id.trim()) continue;
    if (id.length > SERVER_CATALOG_LIMITS.maxIdLength) continue;
    if (typeof label !== 'string' || !label.trim()) continue;
    if (description !== undefined && typeof description !== 'string') continue;
    if (seenIds.has(id)) continue;
    const hasFiles = entry.files !== undefined;
    if (hasFiles === (entry.url !== undefined)) continue;
    const location = serverEntryLocation(locationBase, id);
    if (!location) continue;
    let content;
    if (hasFiles) {
      const files = resolveEntryFiles(entry.files, base.href, pageOrigin);
      if (!files) continue;
      content = { files };
    } else {
      const url = resolveArchiveUrl(entry.url, base.href, pageOrigin);
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);
      content = { url };
    }
    seenIds.add(id);
    const cappedDescription = description
      ? capText(description, SERVER_CATALOG_LIMITS.maxDescriptionLength)
      : '';
    sources.push({
      id,
      label: capText(label, SERVER_CATALOG_LIMITS.maxLabelLength),
      ...(cappedDescription ? { description: cappedDescription } : {}),
      location,
      ...content,
    });
  }
  return sources.length ? { sources } : null;
}

/**
 * Fetches and validates the catalogue. A missing file, an error status, an HTML page (a static
 * host's fallback answers unknown paths with index.html and a 200), an oversized or invalid body,
 * a redirect to another origin, and being offline all resolve to null.
 *
 * @param {{ fetchImpl?: typeof fetch, catalogUrl?: string, pageOrigin?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<ServerCatalog | null>}
 */
export async function fetchServerCatalog({
  fetchImpl = globalThis.fetch,
  catalogUrl = serverCatalogUrl(),
  pageOrigin = currentPageOrigin(),
  signal,
} = {}) {
  if (!catalogUrl || !pageOrigin || typeof fetchImpl !== 'function') return null;
  try {
    const response = await fetchImpl(catalogUrl, {
      cache: 'no-cache',
      credentials: 'same-origin',
      redirect: 'follow',
      ...(signal ? { signal } : {}),
    });
    if (!response?.ok) return null;
    const contentType = response.headers?.get?.('content-type') ?? '';
    if (/html/i.test(contentType)) return null;
    const declared = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > SERVER_CATALOG_LIMITS.maxBytes) {
      return null;
    }
    const text = await response.text();
    return parseServerCatalog(text, {
      catalogUrl: response.url || catalogUrl,
      pageOrigin,
      locationBase: catalogUrl,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return null;
  }
}

/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   description?: string,
 *   location: string,
 *   files?: { relativePath: string, url: string }[],
 *   url?: string,
 * }} ServerCatalogEntry
 * @typedef {{ sources: ServerCatalogEntry[] }} ServerCatalog
 * @typedef {import('./contentImport.js').ResolveSourceOptions & { catalogUrl?: string }} ServerSourceOptions
 */

/** @type {Map<string, Promise<ServerCatalog | null>>} */
const sessionCatalogs = new Map();

/**
 * The catalogue, fetched at most once per page load (the answer, including "none", is kept).
 *
 * @param {{ fetchImpl?: typeof fetch, catalogUrl?: string, pageOrigin?: string, cache?: Map<string, Promise<ServerCatalog | null>> }} [options]
 */
export function loadServerCatalog({
  fetchImpl = globalThis.fetch,
  catalogUrl = serverCatalogUrl(),
  pageOrigin = currentPageOrigin(),
  cache = sessionCatalogs,
} = {}) {
  const key = `${pageOrigin} ${catalogUrl}`;
  if (!cache.has(key)) {
    cache.set(key, fetchServerCatalog({ fetchImpl, catalogUrl, pageOrigin }));
  }
  return cache.get(key);
}

/** The stored source an entry was installed as, matched on its catalogue location. */
export function findInstalledServerSource(entry, sources) {
  if (!entry?.location) return null;
  return (sources ?? []).find((source) => source?.location === entry.location) ?? null;
}

/**
 * Installs or refreshes the catalogue entry a stored location names. The catalogue is read again
 * every time (never the per-page copy), so an Update sees the server's current list.
 *
 * @param {string} location
 * @param {ServerSourceOptions} [options]
 */
export async function resolveServerSource(
  location,
  {
    existingSource = null,
    fetchImpl = globalThis.fetch,
    signal,
    onProgress,
    catalogUrl = serverCatalogUrl(),
    pageOrigin = currentPageOrigin(),
  } = {}
) {
  const id = serverEntryIdFromLocation(location, catalogUrl);
  const name = existingSource?.label ?? 'This content';
  onProgress?.({ stage: 'download', message: "Reading the server's content list…" });
  const catalog = id
    ? await fetchServerCatalog({ fetchImpl, catalogUrl, pageOrigin, signal })
    : null;
  if (!catalog) {
    throw new ContentImportError(
      "The server's content list could not be read. Check the connection to the server and try again.",
      'server-catalog-unavailable'
    );
  }
  const entry = catalog.sources.find((source) => source.id === id);
  if (!entry) {
    throw new ContentImportError(
      `${name} is no longer offered by this server. Remove it under Imported sources if it is no longer needed.`,
      'server-entry-missing'
    );
  }
  return resolveServerContentSource(
    {
      files: entry.files ?? null,
      archiveUrl: entry.url ?? null,
      label: entry.label,
      location: entry.location,
    },
    { existingSource, fetchImpl, signal, onProgress, pageOrigin }
  );
}

/**
 * The resolution Install and Refresh use for a stored web location: a catalogue entry of this
 * deployment re-reads the catalogue, anything else is an ordinary web import.
 *
 * @param {string} location
 * @param {ServerSourceOptions} [options]
 */
export function resolveWebOrServerSource(location, options = {}) {
  const { catalogUrl = serverCatalogUrl(), ...rest } = options;
  if (serverEntryIdFromLocation(location, catalogUrl)) {
    return resolveServerSource(location, { ...rest, catalogUrl });
  }
  return resolveWebSource(location, rest);
}
