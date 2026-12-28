import { strFromU8, unzip } from 'fflate';
import { escapeXml } from './components/homebrew/xmlBuilder.js';
import { importedFileName, isImportedPath, safeContentSourceId } from './transport/contentStorage.js';

export const MAX_IMPORT_ROWS = 100;

export const CONTENT_IMPORT_LIMITS = Object.freeze({
  maxFiles: 2000,
  maxFileBytes: 10 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
  maxIndexDepth: 10,
});

const CONTENT_EXTENSIONS = new Set(['.xml', '.index']);
const ZIP_EXTENSIONS = new Set(['.zip']);
const GITHUB_API_RESPONSE_LIMIT = 10 * 1024 * 1024;
const GITHUB_DOWNLOAD_CONCURRENCY = 8;

export class ContentImportError extends Error {
  constructor(message, code = 'content-import-error') {
    super(message);
    this.name = 'ContentImportError';
    this.code = code;
  }
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('The import was cancelled.', 'AbortError');
  }
}

function extensionOf(path) {
  const clean = path.split(/[?#]/, 1)[0];
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot).toLocaleLowerCase() : '';
}

function basename(path) {
  return path.split('/').filter(Boolean).pop() || 'content';
}

function dirname(path) {
  const segments = path.split('/').filter(Boolean);
  segments.pop();
  return segments.join('/');
}

function joinPath(...parts) {
  return parts.filter(Boolean).join('/');
}

export function normalizeImportPath(path) {
  const normalized = String(path ?? '')
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/\/+/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  if (
    normalized.startsWith('/') ||
    segments.some((segment) => segment === '..' || segment.includes('\0'))
  ) {
    throw new ContentImportError(`Unsafe content path: ${path}`, 'unsafe-path');
  }
  const safe = segments.filter((segment) => segment !== '.').join('/');
  if (!safe) {
    throw new ContentImportError('Content path is empty.', 'empty-path');
  }
  return safe;
}

function stripSharedRoot(paths) {
  const roots = paths.map((path) => path.split('/')[0]);
  if (!roots.length || !roots.every((root) => root === roots[0])) return paths;
  if (!paths.every((path) => path.includes('/'))) return paths;
  return paths.map((path) => path.slice(roots[0].length + 1));
}

function rootElementName(xml) {
  const source = xml
    .replace(/^\uFEFF/, '')
    .replace(/^\s*<\?xml[\s\S]*?\?>/i, '')
    .replace(/^\s*<!--([\s\S]*?)-->/, '')
    .trimStart();
  return source.match(/^<([A-Za-z][\w:.-]*)\b/)?.[1]?.toLocaleLowerCase();
}

function decodeXmlAttribute(value) {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function readAttribute(source, name) {
  const match = source.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
  );
  return match ? decodeXmlAttribute(match[1] ?? match[2] ?? '') : '';
}

export function parseIndexEntries(xml) {
  if (rootElementName(xml) !== 'index') {
    throw new ContentImportError(
      'Index files must use an <index> root element.',
      'invalid-index'
    );
  }
  // Legacy manifests commonly comment out entries that should no longer be
  // downloaded. Parse the active XML only; matching tags in comments caused
  // the supplements index to chase deliberately disabled 404 URLs.
  const activeXml = xml.replace(/<!--[\s\S]*?-->/g, '');
  const filesBlock = activeXml.match(/<files\b[^>]*>([\s\S]*?)<\/files>/i)?.[1];
  if (!filesBlock) return [];
  return Array.from(
    filesBlock.matchAll(/<(file|obsolete)\b([^>]*)\/?\s*>/gi),
    (match) => ({
      obsolete: match[1].toLocaleLowerCase() === 'obsolete',
      name: readAttribute(match[2], 'name'),
      url: readAttribute(match[2], 'url'),
    })
  ).filter((entry) => entry.name);
}

function contentKind(path, text) {
  const extension = extensionOf(path);
  const root = rootElementName(text);
  if (extension === '.xml' && root === 'elements') return 'xml';
  if (extension === '.index' && root === 'index') return 'index';
  return null;
}

function describeSize(bytes) {
  return `${Math.ceil(bytes / (1024 * 1024))} MiB`;
}

function enforceFileLimit(path, bytes) {
  if (bytes.length > CONTENT_IMPORT_LIMITS.maxFileBytes) {
    throw new ContentImportError(
      `${path} is ${describeSize(bytes.length)}; individual files must be 10 MiB or smaller.`,
      'file-too-large'
    );
  }
}

function enforceCollectionLimits(files) {
  if (!files.length) {
    throw new ContentImportError(
      'No DM Forge XML or index files were found.',
      'no-content'
    );
  }
  if (files.length > CONTENT_IMPORT_LIMITS.maxFiles) {
    throw new ContentImportError(
      `This source contains more than ${CONTENT_IMPORT_LIMITS.maxFiles} supported files.`,
      'too-many-files'
    );
  }
  const totalBytes = files.reduce(
    (total, file) => total + file.bytes.length,
    0
  );
  if (totalBytes > CONTENT_IMPORT_LIMITS.maxTotalBytes) {
    throw new ContentImportError(
      `Supported content totals ${describeSize(totalBytes)}; the limit is 50 MiB.`,
      'content-too-large'
    );
  }
}

async function fileToCandidate(file, relativePath, signal) {
  throwIfAborted(signal);
  const path = normalizeImportPath(relativePath || file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  throwIfAborted(signal);
  enforceFileLimit(path, bytes);
  return { name: basename(path), relativePath: path, bytes, originUrl: null };
}

function validateCandidate(candidate, { required = false } = {}) {
  const text = strFromU8(candidate.bytes);
  const kind = contentKind(candidate.relativePath, text);
  if (!kind && required) {
    throw new ContentImportError(
      `${candidate.name} is not a valid DM Forge XML or index file.`,
      'invalid-content'
    );
  }
  return kind ? { ...candidate, kind, text } : null;
}

function createSourceId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `source-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * @typedef {{
 *   existingSource?: { id?: string, label?: string } | null,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 *   onProgress?: (progress: { stage: string, message: string }) => void,
 *   pageOrigin?: string,
 * }} ResolveSourceOptions
 */

// `revision` is optional: the root tree sha of the GitHub branch that was imported, and `branch` its
// name. Sources imported before it existed, and every non-GitHub source, simply lack both.
/**
 * @param {{ existingSource?: { id?: string } | null, kind: string, label: string, location: string | null, branch?: string, revision?: string }} options
 */
function sourceDescriptor({ existingSource, kind, label, location, branch, revision }) {
  return {
    id: existingSource?.id ?? createSourceId(),
    kind,
    label,
    location,
    importedAt: Date.now(),
    fileCount: 0,
    ...(branch && revision ? { branch, revision } : {}),
  };
}

function notify(onProgress, stage, message) {
  onProgress?.({ stage, message });
}

async function readResponseBytes(response, limit, signal) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    throw new ContentImportError(
      `The download is larger than ${describeSize(limit)}.`,
      'download-too-large'
    );
  }
  if (!response.body?.getReader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > limit) {
      throw new ContentImportError(
        `The download is larger than ${describeSize(limit)}.`,
        'download-too-large'
      );
    }
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    throwIfAborted(signal);
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      throw new ContentImportError(
        `The download is larger than ${describeSize(limit)}.`,
        'download-too-large'
      );
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

async function fetchBytes(url, { fetchImpl, signal, limit }) {
  throwIfAborted(signal);
  let response;
  try {
    response = await fetchImpl(url, { signal, redirect: 'follow' });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ContentImportError(
      `DM Forge could not download ${url}. The host may block browser access (CORS).`,
      'download-failed'
    );
  }
  if (!response.ok) {
    const suffix =
      response.status === 429 ? ' The provider rate limit was reached.' : '';
    throw new ContentImportError(
      `Download of ${url} failed with HTTP ${response.status}.${suffix}`,
      'download-failed'
    );
  }
  return {
    bytes: await readResponseBytes(response, limit, signal),
    contentType: response.headers.get('content-type') ?? '',
    finalUrl: response.url || url,
  };
}

function unzipBytes(bytes, signal) {
  return new Promise((resolve, reject) => {
    const oversized = [];
    let relevantCount = 0;
    let declaredTotal = 0;
    let collectionLimitError = null;
    unzip(
      bytes,
      {
        filter(file) {
          const extension = extensionOf(file.name);
          if (!CONTENT_EXTENSIONS.has(extension)) return false;
          relevantCount += 1;
          declaredTotal += file.originalSize ?? 0;
          if (relevantCount > CONTENT_IMPORT_LIMITS.maxFiles) {
            collectionLimitError = new ContentImportError(
              `This source contains more than ${CONTENT_IMPORT_LIMITS.maxFiles} supported files.`,
              'too-many-files'
            );
            return false;
          }
          if (declaredTotal > CONTENT_IMPORT_LIMITS.maxTotalBytes) {
            collectionLimitError = new ContentImportError(
              'Supported archive content is larger than 50 MiB.',
              'content-too-large'
            );
            return false;
          }
          if (file.originalSize > CONTENT_IMPORT_LIMITS.maxFileBytes) {
            oversized.push(file.name);
            return false;
          }
          return true;
        },
      },
      (error, files) => {
        if (error) {
          reject(
            new ContentImportError(
              `The ZIP archive could not be read: ${error.message}`,
              'invalid-archive'
            )
          );
          return;
        }
        try {
          throwIfAborted(signal);
          if (collectionLimitError) throw collectionLimitError;
          if (oversized.length) {
            throw new ContentImportError(
              `${oversized[0]} is larger than the 10 MiB per-file limit.`,
              'file-too-large'
            );
          }
          const entries = Object.entries(files);
          const safePaths = entries.map(([path]) => normalizeImportPath(path));
          const stripped = stripSharedRoot(safePaths);
          resolve(
            entries.map(([, fileBytes], index) => ({
              name: basename(stripped[index]),
              relativePath: normalizeImportPath(stripped[index]),
              bytes: fileBytes,
              originUrl: null,
            }))
          );
        } catch (caught) {
          reject(caught);
        }
      }
    );
  });
}

function isZip(bytes, contentType, url) {
  return (
    ZIP_EXTENSIONS.has(extensionOf(url)) ||
    /application\/(?:x-)?zip/i.test(contentType) ||
    (bytes[0] === 0x50 && bytes[1] === 0x4b)
  );
}

// The origin the builder itself is served from, or null where there is none (tests, `file:`).
export function currentPageOrigin() {
  try {
    const origin = globalThis.location?.origin;
    return origin && origin !== 'null' ? origin : null;
  } catch {
    return null;
  }
}

// HTTPS everywhere, plain HTTP only for loopback hosts and for the page's own origin (a builder
// self-hosted on a home network over HTTP can read the content files it serves beside itself).
// `pageOrigin` defaults to the real page origin; tests pass one in, or null for none.
function ensureAllowedRemoteUrl(rawUrl, pageOrigin = currentPageOrigin()) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ContentImportError('Enter a complete HTTPS URL.', 'invalid-url');
  }
  const local = new Set(['localhost', '127.0.0.1', '[::1]']).has(url.hostname);
  const sameOrigin =
    Boolean(pageOrigin) &&
    url.protocol === 'http:' &&
    url.origin === pageOrigin;
  if (
    url.protocol !== 'https:' &&
    !(local && url.protocol === 'http:') &&
    !sameOrigin
  ) {
    throw new ContentImportError(
      'Remote imports must use HTTPS.',
      'insecure-url'
    );
  }
  return url;
}

function describeRawGitHubLocation(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.hostname !== 'raw.githubusercontent.com') return null;
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 4) return null;
  try {
    return {
      owner: decodeURIComponent(segments[0]),
      repo: decodeURIComponent(segments[1]),
      relativePath: normalizeImportPath(
        segments.slice(3).map(decodeURIComponent).join('/')
      ),
    };
  } catch {
    return null;
  }
}

/**
 * @param {string} rawUrl
 * @param {{ pageOrigin?: string }} [options]
 */
export function describeWebLocation(rawUrl, { pageOrigin } = {}) {
  const url = ensureAllowedRemoteUrl(rawUrl.trim(), pageOrigin);
  const github =
    url.hostname === 'github.com'
      ? url.pathname.match(/^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/)
      : null;
  if (github) {
    const [, owner, repo] = github;
    return {
      kind: 'github',
      label: `${owner}/${repo}`,
      location: url.href,
      owner,
      repo,
      downloadUrl: null,
    };
  }
  if (url.hostname === 'gitlab.com' && !url.pathname.includes('/-/')) {
    const project = url.pathname
      .replace(/^\/+|\/+$/g, '')
      .replace(/\.git$/, '');
    if (project.split('/').length >= 2) {
      return {
        kind: 'gitlab',
        label: project,
        location: url.href,
        downloadUrl: `https://gitlab.com/api/v4/projects/${encodeURIComponent(project)}/repository/archive.zip?include_lfs_blobs=false`,
      };
    }
  }
  return {
    kind: 'url',
    label: basename(url.pathname) || url.hostname,
    location: url.href,
    downloadUrl: url.href,
  };
}

function parseJsonResponse(bytes, label) {
  try {
    return JSON.parse(strFromU8(bytes));
  } catch {
    throw new ContentImportError(
      `GitHub returned an invalid ${label} response.`,
      'invalid-github-response'
    );
  }
}

function encodeUrlPath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

async function resolveGitHubRepository(
  location,
  { fetchImpl, signal, onProgress }
) {
  const repositoryApi = `https://api.github.com/repos/${encodeURIComponent(location.owner)}/${encodeURIComponent(location.repo)}`;
  notify(onProgress, 'download', `Reading ${location.label} repository…`);
  const repositoryResponse = await fetchBytes(repositoryApi, {
    fetchImpl,
    signal,
    limit: GITHUB_API_RESPONSE_LIMIT,
  });
  const repository = parseJsonResponse(
    repositoryResponse.bytes,
    'repository'
  );
  if (!repository.default_branch) {
    throw new ContentImportError(
      'GitHub did not report a default branch for this repository.',
      'invalid-github-response'
    );
  }

  const treeApi = `${repositoryApi}/git/trees/${encodeURIComponent(repository.default_branch)}?recursive=1`;
  const treeResponse = await fetchBytes(treeApi, {
    fetchImpl,
    signal,
    limit: GITHUB_API_RESPONSE_LIMIT,
  });
  const tree = parseJsonResponse(treeResponse.bytes, 'repository tree');
  if (tree.truncated) {
    throw new ContentImportError(
      'This GitHub repository is too large to list safely in the browser.',
      'github-tree-truncated'
    );
  }

  const entries = (tree.tree ?? []).filter(
    (entry) =>
      entry.type === 'blob' && CONTENT_EXTENSIONS.has(extensionOf(entry.path))
  );
  if (entries.length > CONTENT_IMPORT_LIMITS.maxFiles) {
    throw new ContentImportError(
      `This source contains more than ${CONTENT_IMPORT_LIMITS.maxFiles} supported files.`,
      'too-many-files'
    );
  }
  const declaredBytes = entries.reduce(
    (total, entry) => total + (Number(entry.size) || 0),
    0
  );
  const oversized = entries.find(
    (entry) => Number(entry.size) > CONTENT_IMPORT_LIMITS.maxFileBytes
  );
  if (oversized) {
    throw new ContentImportError(
      `${oversized.path} is larger than the 10 MiB per-file limit.`,
      'file-too-large'
    );
  }
  if (declaredBytes > CONTENT_IMPORT_LIMITS.maxTotalBytes) {
    throw new ContentImportError(
      'Supported repository content is larger than 50 MiB.',
      'content-too-large'
    );
  }
  if (!entries.length) {
    throw new ContentImportError(
      'No DM Forge XML or index files were found.',
      'no-content'
    );
  }

  const candidates = new Array(entries.length);
  let nextIndex = 0;
  let completed = 0;
  const downloadWorker = async () => {
    while (nextIndex < entries.length) {
      throwIfAborted(signal);
      const index = nextIndex;
      nextIndex += 1;
      const entry = entries[index];
      const relativePath = normalizeImportPath(entry.path);
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(location.owner)}/${encodeURIComponent(location.repo)}/${tree.sha}/${encodeUrlPath(entry.path)}`;
      const download = await fetchBytes(rawUrl, {
        fetchImpl,
        signal,
        limit: CONTENT_IMPORT_LIMITS.maxFileBytes,
      });
      candidates[index] = {
        name: basename(relativePath),
        relativePath,
        bytes: download.bytes,
        originUrl: download.finalUrl,
      };
      completed += 1;
      if (completed === entries.length || completed % 25 === 0) {
        notify(
          onProgress,
          'download',
          `Downloading ${location.label}: ${completed} of ${entries.length} files…`
        );
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(GITHUB_DOWNLOAD_CONCURRENCY, entries.length) },
      downloadWorker
    )
  );
  enforceCollectionLimits(candidates);
  return { candidates, branch: repository.default_branch, revision: tree.sha };
}

/** Where in a GitHub repository an index's address for an entry points, if it does. */
function rawGitHubLocationOf(entry, file) {
  if (!entry.url) return null;
  try {
    return describeRawGitHubLocation(
      new URL(entry.url, file.originUrl || undefined).href
    );
  } catch {
    return null;
  }
}

async function resolveIndexReferences(
  initialFiles,
  {
    fetchImpl,
    signal,
    onProgress,
    repository = null,
    flatSelection = false,
    pageOrigin,
    // False for content read from the builder's own server: an entry that is not among the files
    // already read is skipped instead of downloaded from the `url` the index names.
    followRemote = true,
  }
) {
  const resolved = new Map();
  const queue = [];
  const seenUrls = new Map();
  // The files an index still lists, and those one has withdrawn. A whole
  // repository or folder is read before its indexes are, so the withdrawn
  // files arrive with the rest.
  const listed = new Set();
  const withdrawn = new Set();
  for (const candidate of initialFiles) {
    enforceFileLimit(candidate.relativePath, candidate.bytes);
    const validated = validateCandidate(candidate);
    if (!validated) continue;
    if (resolved.has(validated.relativePath)) {
      throw new ContentImportError(
        `More than one file resolves to ${validated.relativePath}.`,
        'path-conflict'
      );
    }
    resolved.set(validated.relativePath, validated);
    if (validated.kind === 'index') queue.push({ file: validated, depth: 0 });
  }

  while (queue.length) {
    throwIfAborted(signal);
    const { file, depth } = queue.shift();
    if (depth >= CONTENT_IMPORT_LIMITS.maxIndexDepth) {
      throw new ContentImportError(
        `Index nesting exceeds ${CONTENT_IMPORT_LIMITS.maxIndexDepth} levels.`,
        'index-too-deep'
      );
    }
    const folder = joinPath(
      dirname(file.relativePath),
      basename(file.relativePath).replace(/\.index$/i, '')
    );
    /** The entry's file is `found`, which was read already. */
    const takeKnownFile = (found) => {
      listed.add(found.relativePath);
      if (found.kind === 'index') queue.push({ file: found, depth: depth + 1 });
    };
    for (const entry of parseIndexEntries(file.text)) {
      const targetPath = normalizeImportPath(joinPath(folder, entry.name));
      const rawGitHubLocation = rawGitHubLocationOf(entry, file);
      // A raw GitHub address still names a path; when that path was read, it is the entry.
      const fileAtAddress = rawGitHubLocation
        ? resolved.get(rawGitHubLocation.relativePath)
        : undefined;
      if (entry.obsolete) {
        const old = fileAtAddress ?? resolved.get(targetPath);
        if (old) withdrawn.add(old.relativePath);
        continue;
      }
      if (resolved.has(targetPath)) {
        takeKnownFile(resolved.get(targetPath));
        continue;
      }
      // A hand-picked selection is flat: the files that satisfy an index sit
      // beside it rather than inside the folder it names, so a top-level pick
      // with the entry's name is the entry.
      const flatMatch = flatSelection
        ? resolved.get(normalizeImportPath(entry.name))
        : null;
      if (flatMatch) {
        takeKnownFile(flatMatch);
        continue;
      }
      // Published packs nest files in subfolders the index does not spell out
      // (players-handbook.index lists race-dragonborn.xml, stored under
      // players-handbook/races/). A unique already-loaded file under the
      // index's folder satisfies the entry without re-downloading content that
      // is already on disk — which also keeps local folder imports offline.
      const entrySuffix = `/${entry.name.toLocaleLowerCase()}`;
      const folderPrefix = `${folder.toLocaleLowerCase()}/`;
      const localMatches = [];
      for (const [path, candidate] of resolved) {
        const lower = path.toLocaleLowerCase();
        if (!lower.startsWith(folderPrefix)) continue;
        if (lower.endsWith(entrySuffix)) localMatches.push(candidate);
      }
      if (localMatches.length === 1) {
        takeKnownFile(localMatches[0]);
        continue;
      }
      if (!followRemote) {
        // Nothing is ever downloaded from the address itself.
        if (fileAtAddress) {
          takeKnownFile(fileAtAddress);
          continue;
        }
        notify(
          onProgress,
          'resolve',
          `Skipping ${entry.name}, which is not among the files offered…`
        );
        continue;
      }
      if (!entry.url) {
        throw new ContentImportError(
          `${file.name} references missing file ${entry.name}.`,
          'missing-index-file'
        );
      }
      let remoteUrl;
      try {
        remoteUrl = new URL(entry.url, file.originUrl || undefined).href;
      } catch {
        throw new ContentImportError(
          `${file.name} contains an invalid URL for ${entry.name}.`,
          'invalid-index-url'
        );
      }
      ensureAllowedRemoteUrl(remoteUrl, pageOrigin);
      if (fileAtAddress) {
        takeKnownFile(fileAtAddress);
        continue;
      }
      const belongsToRepository =
        repository &&
        rawGitHubLocation?.owner.toLocaleLowerCase() ===
          repository.owner.toLocaleLowerCase() &&
        rawGitHubLocation.repo.toLocaleLowerCase() ===
          repository.repo.toLocaleLowerCase();
      if (belongsToRepository) {
        notify(
          onProgress,
          'resolve',
          `Skipping unavailable repository file ${entry.name}…`
        );
        continue;
      }
      notify(onProgress, 'download', `Downloading ${entry.name}…`);
      let remote = seenUrls.get(remoteUrl);
      if (!remote) {
        remote = fetchBytes(remoteUrl, {
          fetchImpl,
          signal,
          limit: CONTENT_IMPORT_LIMITS.maxFileBytes,
        });
        seenUrls.set(remoteUrl, remote);
      }
      let download;
      try {
        download = await remote;
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        if (error instanceof ContentImportError) {
          throw new ContentImportError(
            `Could not download ${entry.name}: ${error.message} Referenced by ${file.relativePath}.`,
            error.code
          );
        }
        throw error;
      }
      const { bytes, finalUrl } = download;
      const validated = validateCandidate(
        {
          name: basename(targetPath),
          relativePath: targetPath,
          bytes,
          originUrl: finalUrl,
        },
        { required: true }
      );
      resolved.set(targetPath, validated);
      takeKnownFile(validated);
      enforceCollectionLimits(Array.from(resolved.values()));
    }
  }
  // A withdrawn file would put its old entries back over the current ones. One
  // that another entry lists is in use whatever the first says.
  for (const path of withdrawn) if (!listed.has(path)) resolved.delete(path);
  const files = Array.from(resolved.values()).map((file) => ({
    name: file.name,
    relativePath: file.relativePath,
    bytes: file.bytes,
    originUrl: file.originUrl,
  }));
  enforceCollectionLimits(files);
  return files;
}

async function readCandidates(files, relativePaths, signal) {
  const candidates = [];
  for (let index = 0; index < files.length; index += 1) {
    candidates.push(await fileToCandidate(files[index], relativePaths[index], signal));
  }
  return candidates;
}

/**
 * Individually chosen files. Index manifests resolve exactly as they do for a
 * folder import — an index alone would otherwise store a file the rules engine
 * deliberately ignores, importing nothing. Files that are not DM Forge content
 * (a ZIP bundle, or XML the engine should report on itself) pass through
 * untouched so this route stays as permissive as it was.
 */
/**
 * @param {Iterable<File> | ArrayLike<File>} files
 * @param {ResolveSourceOptions} [options]
 */
export async function resolveFilesSource(
  files,
  {
    existingSource = null,
    fetchImpl = globalThis.fetch,
    signal,
    onProgress,
    pageOrigin,
  } = {}
) {
  throwIfAborted(signal);
  const selected = Array.from(files);
  if (!selected.length) {
    throw new ContentImportError('No files were selected.', 'no-content');
  }
  notify(
    onProgress,
    'read',
    `Reading ${selected.length} selected ${selected.length === 1 ? 'file' : 'files'}…`
  );
  const candidates = await readCandidates(
    selected,
    selected.map((file) =>
      normalizeImportPath(file.webkitRelativePath || file.name)
    ),
    signal
  );
  enforceCollectionLimits(candidates);

  const content = [];
  const passthrough = [];
  for (const candidate of candidates) {
    (validateCandidate(candidate) ? content : passthrough).push(candidate);
  }
  const resolved = content.length
    ? await resolveIndexReferences(content, {
        fetchImpl,
        signal,
        onProgress,
        flatSelection: true,
        pageOrigin,
      })
    : [];
  const resolvedPaths = new Set(resolved.map((file) => file.relativePath));
  const imported = [
    ...resolved,
    ...passthrough.filter((file) => !resolvedPaths.has(file.relativePath)),
  ];
  enforceCollectionLimits(imported);
  const source = sourceDescriptor({
    existingSource,
    kind: 'files',
    label:
      existingSource?.label ??
      (imported.length === 1 ? imported[0].relativePath : `${imported.length} files`),
    location: null,
  });
  source.fileCount = imported.length;
  return { source, files: imported, skippedCount: 0 };
}

/**
 * @param {File[]} files
 * @param {ResolveSourceOptions} [options]
 */
export async function resolveFolderSource(
  files,
  {
    existingSource = null,
    fetchImpl = globalThis.fetch,
    signal,
    onProgress,
    pageOrigin,
  } = {}
) {
  throwIfAborted(signal);
  const selected = Array.from(files).filter((file) =>
    CONTENT_EXTENSIONS.has(extensionOf(file.name))
  );
  const originalPaths = selected.map((file) =>
    normalizeImportPath(file.webkitRelativePath || file.name)
  );
  const relativePaths = stripSharedRoot(originalPaths);
  notify(onProgress, 'read', `Reading ${selected.length} supported files…`);
  const candidates = await readCandidates(selected, relativePaths, signal);
  enforceCollectionLimits(candidates);
  const resolved = await resolveIndexReferences(candidates, {
    fetchImpl,
    signal,
    onProgress,
    pageOrigin,
  });
  const rootLabel = originalPaths[0]?.split('/')[0] || 'Selected folder';
  const source = sourceDescriptor({
    existingSource,
    kind: 'folder',
    label: existingSource?.label ?? rootLabel,
    location: null,
  });
  source.fileCount = resolved.length;
  return {
    source,
    files: resolved,
    skippedCount: files.length - selected.length,
  };
}

/**
 * @param {string} rawUrl
 * @param {ResolveSourceOptions} [options]
 */
export async function resolveWebSource(
  rawUrl,
  {
    existingSource = null,
    fetchImpl = globalThis.fetch,
    signal,
    onProgress,
    pageOrigin,
  } = {}
) {
  const location = describeWebLocation(rawUrl, { pageOrigin });
  let candidates;
  let repository = null;
  let revision = null;
  if (location.kind === 'github') {
    const github = await resolveGitHubRepository(location, {
      fetchImpl,
      signal,
      onProgress,
    });
    candidates = github.candidates;
    revision = { branch: github.branch, revision: github.revision };
    repository = { owner: location.owner, repo: location.repo };
  } else {
    notify(onProgress, 'download', `Downloading ${location.label}…`);
    const download = await fetchBytes(location.downloadUrl, {
      fetchImpl,
      signal,
      limit: CONTENT_IMPORT_LIMITS.maxTotalBytes,
    });
    if (isZip(download.bytes, download.contentType, download.finalUrl)) {
      notify(onProgress, 'extract', 'Reading repository or ZIP contents…');
      candidates = await unzipBytes(download.bytes, signal);
    } else {
      const finalName = basename(new URL(download.finalUrl).pathname);
      if (!CONTENT_EXTENSIONS.has(extensionOf(finalName))) {
        throw new ContentImportError(
          'That web location is not an XML, index, ZIP, GitHub, or GitLab source.',
          'unsupported-web-source'
        );
      }
      candidates = [
        {
          name: finalName,
          relativePath: finalName,
          bytes: download.bytes,
          originUrl: download.finalUrl,
        },
      ];
    }
  }
  enforceCollectionLimits(candidates);
  notify(onProgress, 'resolve', 'Resolving related content files…');
  const resolved = await resolveIndexReferences(candidates, {
    fetchImpl,
    signal,
    onProgress,
    repository,
    pageOrigin,
  });
  const source = sourceDescriptor({
    existingSource,
    kind: location.kind,
    label: existingSource?.label ?? location.label,
    location: location.location,
    ...revision,
  });
  source.fileCount = resolved.length;
  return {
    source,
    files: resolved,
    skippedCount: candidates.filter(
      (candidate) => !validateCandidate(candidate)
    ).length,
  };
}

function ensureSameOrigin(rawUrl, pageOrigin) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    url = null;
  }
  if (
    !pageOrigin ||
    !url ||
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.origin !== pageOrigin
  ) {
    throw new ContentImportError(
      'Server content must come from the server this builder runs on.',
      'off-origin'
    );
  }
  return url.href;
}

async function fetchSameOrigin(url, { fetchImpl, signal, limit, pageOrigin }) {
  const download = await fetchBytes(ensureSameOrigin(url, pageOrigin), {
    fetchImpl,
    signal,
    limit,
  });
  // A redirect off the server would read content from somewhere else.
  ensureSameOrigin(download.finalUrl, pageOrigin);
  return download;
}

/**
 * Content offered by the builder's own server: either `files`, a list of `{relativePath, url}`
 * read exactly as listed, or `archiveUrl`, one ZIP. Everything is read from `pageOrigin` only, and
 * `<file url>` addresses inside index files are never followed: an index entry is satisfied by a
 * file that was read, or skipped. Stored as an ordinary `url` source at `location`.
 */
/**
 * @param {{ files?: { relativePath: string, url: string }[] | null, archiveUrl?: string | null, label: string, location: string }} entry
 * @param {ResolveSourceOptions} [options]
 */
export async function resolveServerContentSource(
  { files = null, archiveUrl = null, label, location },
  {
    existingSource = null,
    fetchImpl = globalThis.fetch,
    signal,
    onProgress,
    pageOrigin = currentPageOrigin(),
  } = {}
) {
  throwIfAborted(signal);
  let candidates;
  if (archiveUrl) {
    notify(onProgress, 'download', `Downloading ${label}…`);
    const download = await fetchSameOrigin(archiveUrl, {
      fetchImpl,
      signal,
      limit: CONTENT_IMPORT_LIMITS.maxTotalBytes,
      pageOrigin,
    });
    if (!isZip(download.bytes, download.contentType, download.finalUrl)) {
      throw new ContentImportError(
        `${label} is not a ZIP archive.`,
        'invalid-archive'
      );
    }
    notify(onProgress, 'extract', 'Reading ZIP contents…');
    candidates = await unzipBytes(download.bytes, signal);
  } else {
    const listed = Array.from(files ?? []);
    if (listed.length > CONTENT_IMPORT_LIMITS.maxFiles) {
      throw new ContentImportError(
        `This source contains more than ${CONTENT_IMPORT_LIMITS.maxFiles} supported files.`,
        'too-many-files'
      );
    }
    const paths = listed.map((file) => normalizeImportPath(file.relativePath));
    for (const url of listed.map((file) => file.url)) {
      ensureSameOrigin(url, pageOrigin);
    }
    candidates = new Array(listed.length);
    let nextIndex = 0;
    let completed = 0;
    let totalBytes = 0;
    let failed = false;
    const downloadWorker = async () => {
      while (nextIndex < listed.length && !failed) {
        throwIfAborted(signal);
        const index = nextIndex;
        nextIndex += 1;
        let download;
        try {
          download = await fetchSameOrigin(listed[index].url, {
            fetchImpl,
            signal,
            limit: CONTENT_IMPORT_LIMITS.maxFileBytes,
            pageOrigin,
          });
        } catch (error) {
          // One failure ends the import; the other workers stop taking files.
          failed = true;
          throw error;
        }
        totalBytes += download.bytes.length;
        if (totalBytes > CONTENT_IMPORT_LIMITS.maxTotalBytes) {
          failed = true;
          throw new ContentImportError(
            'Supported content is larger than 50 MiB.',
            'content-too-large'
          );
        }
        candidates[index] = {
          name: basename(paths[index]),
          relativePath: paths[index],
          bytes: download.bytes,
          // Never a base for index addresses: nothing they name is fetched.
          originUrl: null,
        };
        completed += 1;
        if (completed === listed.length || completed % 25 === 0) {
          notify(
            onProgress,
            'download',
            `Downloading ${label}: ${completed} of ${listed.length} files…`
          );
        }
      }
    };
    notify(onProgress, 'download', `Downloading ${label}…`);
    await Promise.all(
      Array.from(
        { length: Math.min(GITHUB_DOWNLOAD_CONCURRENCY, listed.length) },
        downloadWorker
      )
    );
  }
  enforceCollectionLimits(candidates);
  notify(onProgress, 'resolve', 'Resolving related content files…');
  const resolved = await resolveIndexReferences(candidates, {
    fetchImpl,
    signal,
    onProgress,
    pageOrigin,
    followRemote: false,
  });
  const source = sourceDescriptor({
    existingSource,
    kind: 'url',
    label: existingSource?.label ?? label,
    location,
  });
  source.fileCount = resolved.length;
  return {
    source,
    files: resolved,
    skippedCount: candidates.filter(
      (candidate) => !validateCandidate(candidate)
    ).length,
  };
}

const headChecks = new Map();

/**
 * Which GitHub-linked sources have a newer branch head than the one imported. One small
 * `branches/{branch}` request per repository and branch, shared by every source that points at it
 * and made at most once per page load (the answer, including "unknown", is remembered in `cache`).
 * It only ever answers a yes/no hint, so every failure (offline, rate limit, private or deleted
 * repository, odd response) reads as "no update" and never throws. Sources without a stored
 * revision are skipped: they gain one on their next refresh.
 * @returns {Promise<string[]>} ids of sources with an update available
 */
export async function findGitHubUpdates(
  sources,
  { fetchImpl = globalThis.fetch, cache = headChecks } = {}
) {
  const tracked = [];
  for (const source of sources ?? []) {
    if (source?.kind !== 'github' || !source.revision || !source.branch) continue;
    try {
      const { owner, repo } = describeWebLocation(source.location);
      if (owner && repo) tracked.push({ source, owner, repo });
    } catch {
      // A location that no longer parses cannot be checked.
    }
  }
  const headOf = ({ owner, repo, source }) => {
    const key = `${owner}/${repo}@${source.branch}`.toLowerCase();
    if (!cache.has(key)) {
      cache.set(key, fetchBranchHead(owner, repo, source.branch, fetchImpl));
    }
    return cache.get(key);
  };
  const heads = await Promise.all(tracked.map(headOf));
  return tracked
    .filter((entry, index) => heads[index] && heads[index] !== entry.source.revision)
    .map((entry) => entry.source.id);
}

async function fetchBranchHead(owner, repo, branch, fetchImpl) {
  try {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(branch)}`;
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!response.ok) return null;
    const sha = (await response.json())?.commit?.commit?.tree?.sha;
    return typeof sha === 'string' && sha ? sha : null;
  } catch {
    return null;
  }
}

// All files in a source share an imports/<source>/ prefix. The engine
// compares the remaining path one segment at a time, with the last id winning.
function compareFiles(left, right) {
  const a = left.relativePath.split('/');
  const b = right.relativePath.split('/');
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = a[i].localeCompare(b[i]);
    if (order) return order;
  }
  return a.length - b.length;
}

// Check the distinct ids in one worker call, without asking it to send the
// entire library (including every description and rule) to the page.
async function countReplacements(entries, sourceId, checkPack) {
  if (!checkPack || !entries.size) return 0;
  const ids = Array.from(entries.keys(), (id) => `<element id="${escapeXml(id)}"/>`);
  const findings = await checkPack({ path: '', xml: `<elements>${ids.join('')}</elements>` });
  const source = safeContentSourceId(sourceId);
  let replaced = 0;
  for (const { kind, elementId, otherFile } of findings) {
    if (kind !== 'duplicate-id' || !otherFile) continue;
    if (isImportedPath(otherFile) && otherFile.split('/')[1].localeCompare(source) > 0) {
      entries.get(elementId).used = `${importedFileName(otherFile)}, already in your library`;
    } else {
      replaced++;
    }
  }
  return replaced;
}

export async function summariseRulesImport(files, signal, sourceId, checkPack) {
  const parser = new DOMParser();
  const counts = new Map();
  const unreadable = new Set();
  const entries = new Map();
  const conflicts = [];
  let duplicates = 0;
  let total = 0;
  let lastYield = performance.now();
  for (const file of [...files].sort(compareFiles).reverse()) {
    if (performance.now() - lastYield > 16) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
    throwIfAborted(signal);
    const { relativePath } = file;
    if (extensionOf(relativePath) === '.index') continue;
    const text = strFromU8(file.bytes);
    const xml = parser.parseFromString(text, 'application/xml');
    if (xml.documentElement?.localName !== 'elements' || xml.querySelector('parsererror')) {
      unreadable.add(relativePath);
      continue;
    }
    const inFile = new Set();
    for (const element of Array.from(xml.documentElement.children).reverse()) {
      if (element.localName !== 'element') continue;
      const type = element.getAttribute('type')?.trim();
      if (type) {
        counts.set(type, (counts.get(type) ?? 0) + 1);
        total += 1;
      }
      const id = element.getAttribute('id');
      if (!id || inFile.has(id)) continue;
      inFile.add(id);
      const winner = entries.get(id);
      const definition = element.outerHTML;
      if (!winner) {
        entries.set(id, { id, type, name: element.getAttribute('name') || id, definition, relativePath, used: relativePath });
      } else if (winner.definition === definition || winner.others?.has(definition)) {
        duplicates++;
      } else {
        if (!winner.others) {
          winner.others = new Map();
          conflicts.push(winner);
        }
        winner.others.set(definition, relativePath);
      }
    }
  }
  const replaced = await countReplacements(entries, sourceId, checkPack);
  throwIfAborted(signal);
  return {
    counts: [...counts].sort((a, b) => b[1] - a[1]), total, unreadable, duplicates, replaced,
    conflictCount: conflicts.length,
    conflicts: conflicts.sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_IMPORT_ROWS).map(({ id, type, name, relativePath, others, used }) => ({
      id, type, name, files: [relativePath, ...others.values()], used,
    })),
  };
}
