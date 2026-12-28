#!/usr/bin/env node
/**
 * Writes the plain text of both System Reference Documents, which the content
 * checks compare the built-in content with (scripts/lib/srd-text.mjs):
 *
 *   node scripts/extract-srd-text.mjs
 *
 * The PDFs are pinned by their provenance records and downloaded into
 * node_modules/.cache on first use. A manual step, like the inventories: the
 * build and test gates read the committed text and never fetch the documents.
 *
 * Columns are read in order and the page footers left out. Each page is then
 * written once more line by line across both columns, for the tables that run
 * the width of a page. The licence and contents pages before the first chapter
 * are left out too: they name things the documents do not otherwise carry.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { createPdfHelpers, openPinnedPdf } from "./lib/srd-pdf.mjs";
import { SRD_TEXTS } from "./lib/srd-text.mjs";

const FOOTER = /Not for resale\.|System Reference Document 5\.|^\d{1,3}$/;
/** The first page of each document's rules. */
const FIRST_PAGE = { "System Reference Document 5.1": 3, "System Reference Document 5.2.1": 5 };

for (const { title, path } of SRD_TEXTS) {
  const provenancePath = path.replace(/\.txt\.gz$/, ".provenance.json");
  const provenance = JSON.parse(await readFile(provenancePath, "utf8"));
  const doc = await openPinnedPdf(provenance);
  const { pageLines, spacedText } = createPdfHelpers(doc);
  const inOrder = [];
  const across = [];
  for (let page = FIRST_PAGE[title]; page <= doc.numPages; page += 1) {
    const { columns, whole } = await pageLines(page);
    inOrder.push(...columns.map(spacedText).filter((line) => !FOOTER.test(line)));
    // A line with words on one side only is in the first pass already.
    across.push(...whole.filter((line) => new Set(line.items.map((item) => item.x < 300)).size > 1).map(spacedText).filter((line) => !FOOTER.test(line)));
  }
  const text = `${inOrder.join("\n")}\n\n${across.join("\n")}\n`;
  await writeFile(path, gzipSync(text, { level: 9 }));
  provenance.text = { file: path.split("/").pop(), characters: text.length, sha256: createHash("sha256").update(text).digest("hex") };
  await writeFile(provenancePath, `${JSON.stringify(provenance, null, 2)}\n`);
  console.log(`${title}: ${text.length} characters`);
}
