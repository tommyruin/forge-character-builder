/**
 * Content offered by the server the builder is served from.
 *
 * A self-hosted deployment may place `server-content/catalog.json` beside the
 * builder. It lists content files on the same server that each browser can
 * install with one click; installing goes through the ordinary web import, so
 * an installed entry is stored as a normal `kind: "url"` source. Without a
 * valid catalogue (the usual case, including the public site) the feature
 * stays hidden: every failure here reads as "no catalogue" and never throws.
 */

import { currentPageOrigin } from './contentImport.js';

export const SERVER_CATALOG_LIMITS = Object.freeze({
  maxBytes: 256 * 1024,
  maxSources: 100,
  maxIdLength: 100,
  maxLabelLength: 80,
  maxDescriptionLength: 300,
});

const SERVER_CONTENT_EXTENSIONS = new Set(['.index', '.xml', '.zip']);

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

function capText(value, limit) {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

function extensionOf(pathname) {
  const name = pathname.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

function resolveEntryUrl(rawUrl, catalogUrl, pageOrigin) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  let url;
  try {
    url = new URL(rawUrl.trim(), catalogUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.origin !== pageOrigin || url.username || url.password) return null;
  if (!SERVER_CONTENT_EXTENSIONS.has(extensionOf(url.pathname))) return null;
  url.hash = '';
  return url.href;
}

/**
 * Validates a catalogue body. Returns `{sources: [{id, label, description, url}]}` with every
 * `url` absolute and on `pageOrigin`, or null when the body is not a usable version 1 catalogue
 * (not JSON, wrong version or shape, or no usable entries). Bad entries are dropped one by one.
 */
export function parseServerCatalog(text, { catalogUrl, pageOrigin }) {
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
    const url = resolveEntryUrl(entry.url, base.href, pageOrigin);
    if (!url || seenIds.has(id) || seenUrls.has(url)) continue;
    seenIds.add(id);
    seenUrls.add(url);
    const cappedDescription = description
      ? capText(description, SERVER_CATALOG_LIMITS.maxDescriptionLength)
      : '';
    sources.push({
      id,
      label: capText(label, SERVER_CATALOG_LIMITS.maxLabelLength),
      ...(cappedDescription ? { description: cappedDescription } : {}),
      url,
    });
  }
  return sources.length ? { sources } : null;
}

/**
 * Fetches and validates the catalogue. A missing file, an error status, an HTML page (a static
 * host's fallback answers unknown paths with index.html and a 200), an oversized or invalid body,
 * a redirect to another origin, and being offline all resolve to null.
 */
export async function fetchServerCatalog({
  fetchImpl = globalThis.fetch,
  catalogUrl = serverCatalogUrl(),
  pageOrigin = currentPageOrigin(),
} = {}) {
  if (!catalogUrl || !pageOrigin || typeof fetchImpl !== 'function') return null;
  try {
    const response = await fetchImpl(catalogUrl, {
      cache: 'no-cache',
      credentials: 'same-origin',
      redirect: 'follow',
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
    });
  } catch {
    return null;
  }
}

const sessionCatalogs = new Map();

/** The catalogue, fetched at most once per page load (the answer, including "none", is kept). */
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

/** The stored source an entry was installed as, matched on its absolute location. */
export function findInstalledServerSource(entry, sources) {
  if (!entry?.url) return null;
  return (sources ?? []).find((source) => source?.location === entry.url) ?? null;
}
