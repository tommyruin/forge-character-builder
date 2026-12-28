// The packs a `.dnd5e-pkg` carries. The package already bundles the content files stored on the
// device, which is what lets another device load a character's custom content. This adds the packs
// behind the files that the character uses, as the editor keeps them (drafts and details), so the
// other device gets them as packs it can edit and not only as loaded XML. A package without this
// part is read exactly as before, and a build that does not know the part ignores it.

import { packElementIds, packVersion, portablePack } from '../components/homebrew/portablePack.js';
import { contentStoragePath } from './contentStorage.js';

// The file name a pack is always stored under (see `collectionStoragePath`).
const PACK_STORED_FILE = 'collection.xml';

const ELEMENT_IDS = /\bID_[A-Za-z0-9_]+\b/g;

/** The packs whose elements the character's document names. */
export function packsUsedBy(records, characterXml) {
  const named = new Set(String(characterXml ?? '').match(ELEMENT_IDS) ?? []);
  return (records ?? []).filter((pack) => {
    for (const id of packElementIds(pack)) if (named.has(id)) return true;
    return false;
  });
}

/** The package's `packs` part for those packs; empty (so the part is left out) when none apply. */
export function bundledPacks(records, characterXml) {
  return packsUsedBy(records, characterXml).map((pack) => ({
    pack: portablePack(pack, { keepLoaded: true }),
    loaded: Boolean(pack.ingestedAt),
    unloadedChanges: pack.hasUnloadedChanges === true,
  }));
}

/** Where a pack's loaded file is stored, which is the same on every device. */
export const packStoredPath = (packId) => contentStoragePath(`homebrew-${packId}`, PACK_STORED_FILE);

const isPack = (value) =>
  value && typeof value === 'object' && typeof value.id === 'string' && value.id !== '' && typeof value.name === 'string' && Array.isArray(value.elements);

function packAction(existing, pack) {
  if (!existing) return 'add';
  return packVersion(existing) >= packVersion(pack) ? 'keep' : 'replace';
}

export async function previewBundledPacks(store, entries) {
  const packs = [];
  for (const entry of entries) {
    const pack = entry?.pack;
    if (!isPack(pack)) continue;
    packs.push({ name: pack.name, action: packAction(await store.getHomebrew(pack.id), pack) });
  }
  return packs;
}

// Stage only the files that will be stored. A newer local pack keeps both
// its draft and its file, even when the package includes an older copy.
export async function prepareBundledPacks(store, pkg) {
  const drafts = [];
  const files = [];
  const owned = new Set();
  const bundled = new Map(pkg.content.map((entry) => [entry.path, entry]));
  for (const entry of pkg.packs) {
    const pack = entry?.pack;
    if (!isPack(pack)) continue;
    const path = packStoredPath(pack.id);
    owned.add(path);
    const previous = await store.getHomebrew(pack.id);
    if (packAction(previous, pack) === 'keep') continue;
    const loaded = entry.loaded === true && bundled.has(path);
    drafts.push({
      previous,
      pack: {
        ...pack,
        ingestedAt: loaded ? Date.now() : null,
        hasUnloadedChanges: entry.unloadedChanges === true || (entry.loaded === true && !loaded),
      },
    });
    if (loaded) {
      files.push({ ...bundled.get(path), relativePath: PACK_STORED_FILE, sourceId: `homebrew-${pack.id}` });
    }
  }
  const loose = pkg.content.filter((entry) => !owned.has(entry.path))
    .map(({ path, base64 }) => ({ relativePath: path, base64 }));
  return { files, drafts, loose };
}
