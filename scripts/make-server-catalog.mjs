#!/usr/bin/env node
/**
 * Writes `catalog.json` for a folder of content files a self-hosted builder offers from
 * `<site>/…/server-content/` (see docs/content.md, "Content offered by the server").
 *
 *   node scripts/make-server-catalog.mjs <folder>
 *
 * - Each top-level folder holding at least one `.xml` file becomes one entry listing every `.xml`
 *   and `.index` file under it (recursively), plus the top-level `<folder>.index` when there is one.
 * - Each top-level `.zip` file becomes an archive entry; each top-level `.xml` file a one-file entry.
 * - A top-level `.index` without a matching folder is skipped with a note: the builder never
 *   follows the addresses inside an index when installing from the server, so it would add nothing.
 * - Dot-files and dot-folders, names containing `:` (Windows `:Zone.Identifier` side files),
 *   `catalog.json` itself and anything that is not `.xml`, `.index` or `.zip` are ignored.
 * - It ends with a plain summary: each entry listed, each top-level item left out and why.
 *
 * Labels come from the names; edit `catalog.json` afterwards to change a label or add a
 * description. Node built-ins only.
 */

import { readdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CATALOG_NAME = "catalog.json";

// Keep in sync with CONTENT_IMPORT_LIMITS in apps/client/src/contentImport.js: an entry beyond
// these cannot be installed, so the script warns about it.
export const IMPORT_LIMITS = Object.freeze({
  maxFiles: 2000,
  maxFileBytes: 10 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
});

const MAX_DEPTH = 32;

const ignored = (name) => name.startsWith(".") || name.includes(":");
const extensionOf = (name) => extname(name).toLowerCase();
const byCodePoint = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const mebibytes = (bytes) => `${Math.ceil(bytes / (1024 * 1024))} MiB`;

function capitalise(words, fallback) {
  const label = words.replace(/[-_.]+/g, " ").replace(/\s+/g, " ").trim() || fallback;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** "players-guide_2024.index" → "Players guide 2024". */
export function labelFromFileName(fileName) {
  return capitalise(fileName.slice(0, fileName.length - extname(fileName).length), fileName);
}

/** "players-guide_2024" → "Players guide 2024" (a folder name keeps any dots as spaces). */
export function labelFromFolderName(folderName) {
  return capitalise(folderName, folderName);
}

function statOf(path) {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

/** Every `.xml` / `.index` file under `folder`, as `{path, bytes}` with forward-slash paths. */
function contentFilesUnder(root, prefix, depth = 0) {
  if (depth > MAX_DEPTH) return [];
  const found = [];
  for (const name of readdirSync(join(root, prefix))) {
    if (ignored(name)) continue;
    const path = `${prefix}/${name}`;
    const stat = statOf(join(root, path));
    if (!stat) continue;
    if (stat.isDirectory()) {
      found.push(...contentFilesUnder(root, path, depth + 1));
    } else if (stat.isFile() && [".xml", ".index"].includes(extensionOf(name))) {
      found.push({ path, bytes: stat.size });
    }
  }
  return found;
}

function checkLimits(label, files, warn) {
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  if (files.length > IMPORT_LIMITS.maxFiles) {
    warn(`${label}: ${files.length} files; the builder installs at most ${IMPORT_LIMITS.maxFiles} per entry.`);
  }
  if (total > IMPORT_LIMITS.maxTotalBytes) {
    warn(`${label}: ${mebibytes(total)} in total; the builder installs at most 50 MiB per entry.`);
  }
  const oversized = files.find((file) => file.bytes > IMPORT_LIMITS.maxFileBytes);
  if (oversized) {
    warn(`${label}: ${oversized.path} is larger than the 10 MiB per-file limit.`);
  }
}

export const SKIP_REASONS = Object.freeze({
  hidden: "hidden file or folder",
  sideFile: 'name contains ":" (a Windows side file)',
  loneIndex: "no folder of the same name holds its files",
  noXml: "no .xml files inside",
  otherFile: "not a .xml, .index or .zip file",
});

const MAX_LISTED_SKIPS = 20;

/**
 * The catalogue object for `folder`, without writing it. Notes about skipped files and entries
 * beyond the builder's import limits go to `warn`; each top-level item that produced no entry
 * goes to `skipped(name, reason)`, in name order.
 */
export function buildServerCatalog(folder, { warn = () => {}, skipped = () => {} } = {}) {
  const root = resolve(folder);
  const leftOut = [];
  const names = readdirSync(root).filter((name) => name !== CATALOG_NAME);
  for (const name of names) {
    if (name.startsWith(".")) leftOut.push({ name, reason: SKIP_REASONS.hidden });
    else if (name.includes(":")) leftOut.push({ name, reason: SKIP_REASONS.sideFile });
  }
  const top = names
    .filter((name) => !ignored(name))
    .map((name) => ({ name, stat: statOf(join(root, name)) }))
    .filter((item) => item.stat)
    .sort((left, right) => left.name.localeCompare(right.name));
  const topFiles = top.filter((item) => item.stat.isFile());
  const topIndexes = topFiles.filter((item) => extensionOf(item.name) === ".index");
  for (const item of topFiles) {
    if (![".xml", ".index", ".zip"].includes(extensionOf(item.name))) {
      leftOut.push({ name: item.name, reason: SKIP_REASONS.otherFile });
    }
  }

  const entries = [];
  const coveredIndexes = new Set();
  for (const { name } of top.filter((item) => item.stat.isDirectory())) {
    const files = contentFilesUnder(root, name).sort((left, right) => byCodePoint(left.path, right.path));
    if (!files.some((file) => extensionOf(file.path) === ".xml")) {
      leftOut.push({ name, reason: SKIP_REASONS.noXml });
      continue;
    }
    const ownIndex = topIndexes.find((item) => item.name.slice(0, -".index".length).toLowerCase() === name.toLowerCase());
    if (ownIndex) {
      coveredIndexes.add(ownIndex.name);
      files.unshift({ path: ownIndex.name, bytes: ownIndex.stat.size });
    }
    checkLimits(name, files, warn);
    entries.push({ id: name, label: labelFromFolderName(name), kind: "folder", files: files.map((file) => file.path) });
  }
  for (const item of topIndexes) {
    if (!coveredIndexes.has(item.name)) {
      warn(`Skipped ${item.name}: no folder of the same name holds its files.`);
      leftOut.push({ name: item.name, reason: SKIP_REASONS.loneIndex });
    }
  }
  leftOut.sort((left, right) => left.name.localeCompare(right.name));
  for (const item of leftOut) skipped(item.name, item.reason);
  for (const item of topFiles.filter((file) => extensionOf(file.name) === ".zip")) {
    if (item.stat.size > IMPORT_LIMITS.maxTotalBytes) {
      warn(`${item.name}: ${mebibytes(item.stat.size)}; the builder downloads at most 50 MiB per entry.`);
    }
    entries.push({ id: item.name, label: labelFromFileName(item.name), kind: "zip", url: encodeURIComponent(item.name) });
  }
  for (const item of topFiles.filter((file) => extensionOf(file.name) === ".xml")) {
    checkLimits(item.name, [{ path: item.name, bytes: item.stat.size }], warn);
    entries.push({ id: item.name, label: labelFromFileName(item.name), kind: "xml", files: [item.name] });
  }

  const labelCounts = new Map();
  for (const entry of entries) labelCounts.set(entry.label, (labelCounts.get(entry.label) ?? 0) + 1);
  const ids = new Set();
  return {
    version: 1,
    sources: entries.map(({ id, label, kind, ...content }) => {
      let uniqueId = id;
      for (let n = 2; ids.has(uniqueId); n += 1) uniqueId = `${id} (${n})`;
      ids.add(uniqueId);
      return {
        id: uniqueId,
        label: labelCounts.get(label) > 1 ? `${label} (${kind})` : label,
        ...content,
      };
    }),
  };
}

/** Writes `<folder>/catalog.json` and returns the catalogue written. */
export function writeServerCatalog(folder, options) {
  const catalog = buildServerCatalog(folder, options);
  writeFileSync(join(resolve(folder), CATALOG_NAME), `${JSON.stringify(catalog, null, 2)}\n`);
  return catalog;
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** "Left out:" and one indented line per skipped item, at most 20 then "…and N more". */
function leftOutLines(skipped) {
  if (skipped.length === 0) return [];
  const lines = ["Left out:", ...skipped.slice(0, MAX_LISTED_SKIPS).map(({ name, reason }) => `  ${name}: ${reason}`)];
  if (skipped.length > MAX_LISTED_SKIPS) lines.push(`  …and ${skipped.length - MAX_LISTED_SKIPS} more`);
  return lines;
}

/** The plain summary printed after writing: what was listed, what was left out and why, what to do next. */
export function formatCatalogSummary({ catalogPath, catalog, skipped = [] }) {
  const lines = [`Wrote ${catalogPath} with ${plural(catalog.sources.length, "entry", "entries")}:`];
  for (const source of catalog.sources) {
    const content = source.files
      ? plural(source.files.length, "file", "files")
      : `archive ${decodeURIComponent(source.url)}`;
    lines.push(`  ${source.label}: ${content}`);
  }
  lines.push(...leftOutLines(skipped));
  lines.push("Reload the builder to see the entries under Manage files, From this server.");
  lines.push("Run this script again after adding or removing files.");
  return lines.join("\n");
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const folder = process.argv[2];
  if (!folder) {
    console.error("Usage: node scripts/make-server-catalog.mjs <folder>");
    process.exit(1);
  }
  const catalogPath = join(resolve(folder), CATALOG_NAME);
  const skipped = [];
  let catalog;
  try {
    catalog = buildServerCatalog(folder, {
      warn: (note) => console.error(`Note: ${note}`),
      skipped: (name, reason) => skipped.push({ name, reason }),
    });
    if (catalog.sources.length === 0) {
      console.error(`No content folders, .zip or .xml files at the top level of ${resolve(folder)}; nothing written.`);
      for (const line of leftOutLines(skipped)) console.error(line);
      process.exit(1);
    }
    writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);
  } catch (error) {
    console.error(`Could not write the catalogue: ${error.message}`);
    process.exit(1);
  }
  console.log(formatCatalogSummary({ catalogPath, catalog, skipped }));
}
