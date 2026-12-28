/**
 * Every 2014 class builds to level 20 with each of its subclasses, on the
 * bundled library and after an import: nothing throws, every choice has
 * something to choose and stays chosen, and no text is left half filled in.
 * Classes made for both editions are built here too.
 */

import { expect, it } from "vitest";
import { sweepClass } from "../testing/build-sweep.js";
import { importedLibrary, shippedLibrary } from "../testing/player-library.js";
import type { ElementLibrary } from "./library.js";

/** Everything wrong with the 2014 classes, once for each thing that is wrong. */
async function faults(library: ElementLibrary): Promise<string[]> {
  const found = new Set<string>();
  for (const { identity } of library.byType.get("Class") ?? []) {
    if (library.ruleset.get(identity.id) === "2024") continue;
    for (const lines of (await sweepClass(library, identity.id)).values()) for (const line of lines) found.add(line);
  }
  return [...found].sort();
}

it("builds them all from the bundled content", async () => {
  expect(await faults(await shippedLibrary())).toEqual([]);
}, 120_000);

it("builds them all after an import", async () => {
  expect(await faults(await importedLibrary())).toEqual([]);
}, 300_000);
