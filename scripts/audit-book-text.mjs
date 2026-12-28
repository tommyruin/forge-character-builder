#!/usr/bin/env node
/**
 * Fails when a tracked file holds text of the books: wording the public
 * elements repository has and neither System Reference Document does. A player
 * may import that repository; nothing of it is published here.
 *
 *   node scripts/audit-book-text.mjs [--root <folder of another repository>]
 *
 * The shipped content has a closer check of its own, which compares it with
 * the documents alone (apps/client/config/srdContentIntegrity.test.mjs). This
 * one reads everything, comments too: code, tests, documents, maps, samples. It
 * needs the fetched copy (npm run corpus:fetch).
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NAMES, Wording, passages, reviewedWording, srdTexts } from "./lib/srd-text.mjs";

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CORPUS = join(HERE, "third-party", "elements", "testdata");
/** Letters in a row, about six words. Fewer are as likely to be plain English. */
const MINIMUM = 30;
/** Ids, file names and paths: a program's own words. */
const NOT_WORDING = /[\w$.-]*[A-Z0-9]_[\w$.-]*|[\w$.@-]+(?:\/[\w$.@*-]+)+/g;
/** What stands between two of these is read on its own: markup, code, and what a colon sets off. */
const PIECE = /[^"<>{}[\]=;:|`]+/g;

/** What the content files below a folder say, and what they call things. */
export function corpusTexts(folder = CORPUS) {
  const wording = [];
  const names = [];
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".xml")) continue;
    for (const { part, text } of passages(readFileSync(join(entry.parentPath, entry.name), "utf8"))) (NAMES.has(part) ? names : wording).push(text);
  }
  return { wording, names };
}

/** Each stretch of a text that `books` have and `publishable` does not, with its line. */
export function bookText(text, books, publishable) {
  const plain = text.replace(NOT_WORDING, (token) => "|".repeat(token.length));
  const pieces = [...plain.matchAll(PIECE)].filter(([piece]) => piece.length >= MINIMUM);
  return pieces.flatMap((piece) =>
    books
      .sharedWith(piece[0], publishable)
      .filter(({ letters }) => letters.length >= MINIMUM)
      .map(({ start, text: words }) => ({ line: plain.slice(0, piece.index + start).split("\n").length, words: words.replace(/\s+/g, " ") })));
}

function trackedTexts(root) {
  const names = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\0");
  return names.filter((name) => name !== "").flatMap((name) => {
    const path = join(root, name);
    if (!existsSync(path) || !statSync(path).isFile()) return [];
    const bytes = readFileSync(path);
    return bytes.subarray(0, 8000).includes(0) ? [] : [{ name, text: bytes.toString("utf8") }];
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf("--root");
  const root = at === -1 ? HERE : resolve(process.argv[at + 1]);
  if (!existsSync(CORPUS)) throw new Error("book text: the elements repository is not here to compare with (npm run corpus:fetch)");
  const { wording, names } = corpusTexts();
  const books = new Wording(wording);
  const publishable = new Wording([...srdTexts(), ...names, ...reviewedWording().flatMap((group) => group.wording)]);
  const files = trackedTexts(root);
  const findings = files.flatMap(({ name, text }) => bookText(text, books, publishable).map(({ line, words }) => `${name}:${line}: "${words}"`));
  for (const finding of findings) console.log(finding);
  if (findings.length === 0) console.log(`book text: none in ${files.length} files`);
  else {
    console.log(`book text: ${findings.length} places in ${files.length} files. Say it in other words, or in the System Reference Document's.`);
    process.exitCode = 1;
  }
}
