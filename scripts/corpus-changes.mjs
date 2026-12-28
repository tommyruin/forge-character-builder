#!/usr/bin/env node
// corpus-changes.mjs — what the public elements repository changed since the pinned copy.
//
// Players import the repository as it is on the day; the tests and the generated
// SRD files use the pinned copy. Run this before a release to see how far apart
// the two are, and move the pin when the list holds content players will use.
//
// Usage:
//   node scripts/corpus-changes.mjs                 list the commits and content files changed
//   node scripts/corpus-changes.mjs --pin <commit>  move the pin, fetching only the files that differ
//
// Every file of a new pin is checked against the hash its commit records. The
// GitHub API answers a few dozen anonymous calls an hour, which is plenty here;
// set GITHUB_TOKEN to use an account's allowance instead.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTENT_DIR, EDITIONS } from "./build-srd-content.mjs";

const ELEMENTS = join(dirname(fileURLToPath(import.meta.url)), "..", "third-party", "elements");
const TARGET = join(ELEMENTS, "testdata");
const MANIFEST = join(ELEMENTS, "testdata.manifest.sha256");
const PROVENANCE = join(ELEMENTS, "testdata.provenance.json");
const PROVENANCE_NOTES = join(ELEMENTS, "provenance.md");
const DOWNLOADS_AT_ONCE = 6;

const pinned = JSON.parse(await readFile(PROVENANCE, "utf8"));
const repository = pinned.repository.replace("https://github.com/", "");
const accepted = new Set(pinned.acceptedExtensions);

async function get(url) {
  const headers = process.env.GITHUB_TOKEN && url.startsWith("https://api.github.com/")
    ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
    : {};
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}
const api = async (path) => (await get(`https://api.github.com/repos/${repository}/${path}`)).json();

/** The hash git records for a file's bytes. */
const blobHash = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
const day = (commit) => commit.commit.committer.date.slice(0, 10);

/** The commit's content files, as path to git hash. */
async function contentFiles(sha) {
  const { tree, truncated } = await api(`git/trees/${sha}?recursive=1`);
  if (truncated) throw new Error("the repository is too large to list in one call");
  return new Map(tree
    .filter((entry) => entry.type === "blob" && accepted.has(extname(entry.path)))
    .map((entry) => [entry.path, entry.sha]));
}

/** Whether the generated SRD files hold anything from a repository file. */
function isBundled(path) {
  const file = join(TARGET, path);
  return Object.values(EDITIONS).some(({ sourceDirs, dependencyFiles, outputDir }) =>
    Object.values(dependencyFiles).includes(file) ||
    sourceDirs.some(({ dir, prefix }) =>
      file.startsWith(`${dir}/`) && existsSync(join(CONTENT_DIR, outputDir, prefix, file.slice(dir.length + 1)))));
}

async function list() {
  const newest = await api("commits/HEAD");
  if (newest.sha === pinned.commit) {
    console.log(`[corpus] the pin is the newest commit (${pinned.commit.slice(0, 8)}, ${day(newest)})`);
    return;
  }
  const { commits, base_commit: base } = await api(`compare/${pinned.commit}...${newest.sha}`);
  const [before, after] = [await contentFiles(pinned.commit), await contentFiles(newest.sha)];
  const changes = [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((path) => {
    if (before.get(path) === after.get(path)) return [];
    const what = !before.has(path) ? "added  " : !after.has(path) ? "removed" : "changed";
    return [`  ${what}  ${path}${isBundled(path) ? "  (also in the bundled SRD content)" : ""}`];
  });
  console.log(`[corpus] pinned at ${pinned.commit.slice(0, 8)} (${day(base)}), newest is ${newest.sha} (${day(newest)})`);
  console.log(`\n${commits.length} commits since:`);
  for (const commit of commits) console.log(`  ${day(commit)}  ${commit.commit.message.split("\n")[0]}`);
  console.log(`\n${changes.length} content files differ:`);
  for (const change of changes) console.log(change);
}

async function pin(ref) {
  const commit = await api(`commits/${ref}`);
  const files = await contentFiles(commit.sha);
  const staging = await mkdtemp(`${TARGET}-`);
  const manifest = new Map();
  let fetched = 0;
  const queue = [...files];
  const work = async () => {
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      const [path, hash] = next;
      let bytes = await readFile(join(TARGET, path)).catch(() => undefined);
      if (bytes === undefined || blobHash(bytes) !== hash) {
        const url = `https://raw.githubusercontent.com/${repository}/${commit.sha}/${path.split("/").map(encodeURIComponent).join("/")}`;
        bytes = Buffer.from(await (await get(url)).arrayBuffer());
        if (blobHash(bytes) !== hash) throw new Error(`${path} does not match the hash its commit records`);
        fetched += 1;
      }
      await mkdir(dirname(join(staging, path)), { recursive: true });
      await writeFile(join(staging, path), bytes);
      manifest.set(path, createHash("sha256").update(bytes).digest("hex"));
    }
  };
  try {
    await Promise.all(Array.from({ length: DOWNLOADS_AT_ONCE }, work));
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }

  const record = { ...pinned, commit: commit.sha, acceptedFileCount: files.size };
  await writeFile(join(staging, "AuroraLegacy.provenance.json"), JSON.stringify({ ...record, fetchedAt: new Date().toISOString() }, null, 2));
  await rm(TARGET, { recursive: true, force: true });
  await rename(staging, TARGET);
  await writeFile(PROVENANCE, `${JSON.stringify(record, null, 2)}\n`);
  await writeFile(MANIFEST, [...manifest].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, hash]) => `${hash}  ${path}\n`).join(""));
  const notes = await readFile(PROVENANCE_NOTES, "utf8");
  await writeFile(PROVENANCE_NOTES, notes
    .replace(/(\*\*Pinned commit\*\*: )`[0-9a-f]{40}` \([^)]*\)/, `$1\`${commit.sha}\` (${day(commit)})`)
    .replace(/(accepted file count \()\d+(\))/, `$1${files.size}$2`));
  console.log(`[corpus] pinned ${commit.sha} (${day(commit)}): ${files.size} files, ${fetched} fetched`);
  console.log("Next: npm run content:build-srd, and the steps after it in docs/content.md.");
}

const at = process.argv.indexOf("--pin");
const ref = at === -1 ? undefined : process.argv[at + 1];
if (at !== -1 && ref === undefined) {
  console.error("usage: node scripts/corpus-changes.mjs [--pin <commit>]");
  process.exit(2);
}
await (ref === undefined ? list() : pin(ref)).catch((error) => {
  console.error(`[corpus] ERROR: ${error.message}`);
  process.exit(1);
});
