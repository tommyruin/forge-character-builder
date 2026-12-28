export function safeContentSourceId(sourceId) {
  return String(sourceId || 'source').replace(/[^a-zA-Z0-9_-]/g, '-');
}

export function contentStoragePath(sourceId, relativePath) {
  const safePath = String(relativePath || '')
    .replaceAll('\\', '/')
    .replace(/^\/+/, '');
  return `imports/${safeContentSourceId(sourceId)}/${safePath}`;
}

/** Whether a stored file was imported on this device; the others are the builder's own. */
export const isImportedPath = (path) => path.startsWith('imports/');

/** An imported file's path as its source has it, without the folder the builder keeps it in. */
export const importedFileName = (path) => path.replace(/^imports\/[^/]+\//, '');

export function createContentSourceId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `source-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
