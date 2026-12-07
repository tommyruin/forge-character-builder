#!/usr/bin/env node
/**
 * Writes `catalog.json` for a folder of content files a self-hosted builder offers from
 * `<site>/…/server-content/` (see docs/content.md, "Content offered by the server").
 *
 *   node scripts/make-server-catalog.mjs <folder>
 *
 * Lists the folder's top-level `.index` and `.zip` files; top-level `.xml` files are listed only
 * when the folder has no index files (an index already pulls in the XML it names). Sub-folders are
 * not scanned, so files an index refers to can sit in them. Labels come from the file names; edit
 * `catalog.json` afterwards to change a label or add a description.
 */

import { readdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CATALOG_NAME = "catalog.json";

/** "players-guide_2024.index" → "Players guide 2024". */
export function labelFromFileName(fileName) {
  const words = fileName
    .slice(0, fileName.length - extname(fileName).length)
    .replace(/[-_.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const label = words || fileName;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** The catalogue object for `folder`, without writing it. */
export function buildServerCatalog(folder) {
  const root = resolve(folder);
  const files = readdirSync(root)
    .filter((name) => !name.startsWith(".") && name !== CATALOG_NAME)
    .filter((name) => statSync(join(root, name)).isFile())
    .sort((left, right) => left.localeCompare(right));
  const byExtension = (extension) => files.filter((name) => extname(name).toLowerCase() === extension);
  const indexes = byExtension(".index");
  const listed = [...indexes, ...byExtension(".zip"), ...(indexes.length ? [] : byExtension(".xml"))];

  const labelCounts = new Map();
  for (const name of listed) {
    const label = labelFromFileName(name);
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  }
  return {
    version: 1,
    sources: listed.map((name) => {
      const label = labelFromFileName(name);
      return {
        id: name,
        label: labelCounts.get(label) > 1 ? `${label} (${extname(name).slice(1).toLowerCase()})` : label,
        url: encodeURIComponent(name),
      };
    }),
  };
}

/** Writes `<folder>/catalog.json` and returns the catalogue written. */
export function writeServerCatalog(folder) {
  const catalog = buildServerCatalog(folder);
  writeFileSync(join(resolve(folder), CATALOG_NAME), `${JSON.stringify(catalog, null, 2)}\n`);
  return catalog;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const folder = process.argv[2];
  if (!folder) {
    console.error("Usage: node scripts/make-server-catalog.mjs <folder>");
    process.exit(1);
  }
  let catalog;
  try {
    if (buildServerCatalog(folder).sources.length === 0) {
      console.error(`No .index, .zip or .xml files at the top level of ${resolve(folder)}; nothing written.`);
      process.exit(1);
    }
    catalog = writeServerCatalog(folder);
  } catch (error) {
    console.error(`Could not write the catalogue: ${error.message}`);
    process.exit(1);
  }
  console.log(`Wrote ${join(resolve(folder), CATALOG_NAME)} with ${catalog.sources.length} entries.`);
}
