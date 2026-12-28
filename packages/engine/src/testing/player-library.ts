/**
 * The content a player's library holds: the files the app loads at start, and
 * those files with the whole public elements repository imported on top.
 *
 * Most corpus-backed tests read the repository on its own, which is a library
 * nobody plays with. An import replaces bundled elements that share its ids,
 * and what that changes shows up only in the combination built here.
 */

import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createEmptyLibrary, replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import { CORPUS_ROOT } from "./corpus.js";

const CLIENT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "apps", "client");

/** Where the client serves the bundled content from. */
export const BUNDLED_ROOT = join(CLIENT_ROOT, "public", "content");

/** The folder an import of the repository lands in, as an uploaded source's files do. */
export const IMPORT_PREFIX = "imports/elements/";

interface ServedFile {
  path: string;
  bytes: Uint8Array;
}

/** The files the app serves, chosen by the same profile that writes its content manifest. */
export async function shippedFiles(): Promise<Map<string, string>> {
  const { collectCorpusXml } = (await import(join(CLIENT_ROOT, "config", "contentManifest.mjs"))) as {
    collectCorpusXml: (root: string) => Promise<ServedFile[]>;
  };
  const decoder = new TextDecoder();
  return new Map((await collectCorpusXml(BUNDLED_ROOT)).map((file) => [file.path, decoder.decode(file.bytes)]));
}

/** Every file of the fetched repository, at the path an import gives it. */
export async function repositoryFiles(): Promise<Map<string, string>> {
  const root = join(CORPUS_ROOT, "testdata");
  const names = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".xml"))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .sort();
  const files = new Map<string, string>();
  for (const name of names) {
    files.set(`${IMPORT_PREFIX}${name}`, (await readFile(join(root, name), "utf8")).replace(/^\uFEFF/, ""));
  }
  return files;
}

function libraryOf(files: ReadonlyMap<string, string>): ElementLibrary {
  const library = createEmptyLibrary();
  replaceLibraryFiles(library, files);
  return library;
}

/** A library of the bundled files alone, a new one each time so a test may change it. */
export async function buildShippedLibrary(): Promise<ElementLibrary> {
  return libraryOf(await shippedFiles());
}

let shipped: Promise<ElementLibrary> | undefined;
let imported: Promise<ElementLibrary> | undefined;

/** The bundled library, built once per process; not to be changed. */
export function shippedLibrary(): Promise<ElementLibrary> {
  shipped ??= buildShippedLibrary();
  return shipped;
}

/** The bundled library with the repository imported over it, built once per process; not to be changed. */
export function importedLibrary(): Promise<ElementLibrary> {
  imported ??= Promise.all([shippedFiles(), repositoryFiles()]).then(([base, repository]) =>
    libraryOf(new Map([...base, ...repository])));
  return imported;
}
