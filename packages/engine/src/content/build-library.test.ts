/** The Node-side builder of docs/integration.md, over folders of its own. */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildLibrary } from "./library.js";

const element = (id: string, name: string) => `<elements><element name="${name}" type="Feat" source="Test" id="${id}" /></elements>`;

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "fcb-library-"));
  const files = {
    "repository/system/engine.xml": element("ID_TEST_ENGINE", "Engine"),
    "repository/testdata/core/feats.xml": element("ID_TEST_FEAT", "Repository feat"),
    "repository/testdata/other/feats.xml": element("ID_TEST_OTHER", "Other feat"),
    "repository/testdata/readme.txt": "not content",
    "own/engine.xml": element("ID_TEST_OWN", "Own engine"),
  };
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), text);
  }
});

afterAll(() => rm(root, { force: true, recursive: true }));

describe("buildLibrary", () => {
  it("reads the system files first, then every content file below testdata", async () => {
    const library = await buildLibrary(join(root, "repository"));
    expect(library.fileOrder).toEqual(["system/engine.xml", "testdata/core/feats.xml", "testdata/other/feats.xml"]);
    expect(library.byId.get("ID_TEST_FEAT")?.identity.name).toBe("Repository feat");
  });

  it("takes the files the filter admits, and the system files from where they are kept", async () => {
    const library = await buildLibrary(join(root, "repository"), (path) => !path.startsWith("testdata/other/"), join(root, "own"));
    expect(library.fileOrder).toEqual(["system/engine.xml", "testdata/core/feats.xml"]);
    expect(["ID_TEST_OWN", "ID_TEST_ENGINE", "ID_TEST_OTHER"].map((id) => library.byId.has(id))).toEqual([true, false, false]);
  });
});
