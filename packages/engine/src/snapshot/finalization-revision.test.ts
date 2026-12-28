/**
 * Fast Start snapshots persist the FINALIZED library, so any change to what
 * the library build produces (parsing, proxies, normalization, generated
 * elements, ruleset classification) is invisible to users with a stored
 * snapshot unless the version is bumped alongside it.
 *
 * This pin fails whenever the finalized output changes without a version
 * bump. On failure: bump SNAPSHOT_PARSER_VERSION in packages/api/src/identities.ts,
 * which the engine and the client both read, then re-pin both values here. The
 * public elements repository is in the digest too, so a newer copy of it
 * changes the digest alone.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { type ElementLibrary } from "../content/library.js";
import { serializeContentLibrary, contentLibraryDigest } from "./content-graph.js";
import { PARSER_VERSION } from "./codec.js";
import { buildCorpusLibrary } from "../testing/corpus.js";


let library: ElementLibrary;

beforeAll(async () => {
  library = await buildCorpusLibrary();
}, 120_000);

describe("finalization revision tripwire", () => {
  it("pins the finalized-library digest to the snapshot parser version", async () => {
    const digest = await contentLibraryDigest(serializeContentLibrary(library));
    expect(`${PARSER_VERSION}:${digest}`).toBe(
      "14:67cacbef9d724bb2ad0c883b762b57fe343a1c051c774271d107c891cdf02579",
    );
  });
});
