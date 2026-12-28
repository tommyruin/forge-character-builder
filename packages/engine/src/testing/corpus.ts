/**
 * Where the Node-side tests find content: the fetched corpus under
 * third-party/elements (absent until `npm run corpus:fetch`) and the files the
 * client ships that are kept by hand, under content/core and content/system.
 */

import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createEmptyLibrary, replaceLibraryFiles, type ElementLibrary } from "../content/library.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const CONTENT_ROOT = join(REPO_ROOT, "apps", "client", "public", "content");

export const CORPUS_ROOT = join(REPO_ROOT, "third-party", "elements");
export const SYSTEM_ROOT = join(CONTENT_ROOT, "system");

/**
 * What the library built from the pinned copy holds, generated items included.
 * Refreshing the copy (docs/content.md) changes these, the per-type counts in
 * content/system-elements.test.ts and the sheet counts in
 * content/sheet-grammar.test.ts.
 */
export const CORPUS_COUNTS = { elements: 26930, sources: 138, files: 792 } as const;

/**
 * Every corpus file `includePath` admits, on top of the levels, conditions,
 * damage types and other elements the repository leaves to the app.
 */
export async function buildCorpusLibrary(includePath: (relativePath: string) => boolean = () => true): Promise<ElementLibrary> {
  const files = new Map<string, string>();
  for (const [root, folder] of [[CONTENT_ROOT, "core"], [CONTENT_ROOT, "system"], [CORPUS_ROOT, "testdata"]] as const) {
    const entries = await readdir(join(root, folder), { recursive: true, withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".xml")) continue;
      const file = join(entry.parentPath, entry.name);
      const path = relative(root, file).replaceAll("\\", "/");
      if (includePath(path)) files.set(path, await readFile(file, "utf8"));
    }
  }
  const library = createEmptyLibrary();
  replaceLibraryFiles(library, files, false);
  return library;
}
