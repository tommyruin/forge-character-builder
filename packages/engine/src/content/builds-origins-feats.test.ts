/**
 * Every species, background and feat can be taken, on the bundled library and
 * after an import: nothing throws, every choice they open has something to
 * choose and stays chosen, and no text is left half filled in.
 */

import { expect, it } from "vitest";
import { featItems, sweepBuild } from "../testing/build-sweep.js";
import { importedLibrary, shippedLibrary } from "../testing/player-library.js";
import type { ElementLibrary } from "./library.js";

function faults(library: ElementLibrary): string[] {
  const found = new Set<string>();
  const add = (lines: readonly string[]): void => lines.forEach((line) => found.add(line));
  for (const { identity } of library.byType.get("Race") ?? []) add(sweepBuild(library, { raceId: identity.id }));
  for (const { identity } of library.byType.get("Background") ?? []) add(sweepBuild(library, { backgroundId: identity.id }));
  const items = featItems(library);
  for (const { identity } of library.byType.get("Feat") ?? []) {
    const itemId = items.get(identity.id);
    if (itemId === undefined) found.add(`no "Additional Feat" item | ${identity.id}`);
    else add(sweepBuild(library, { itemId }));
  }
  return [...found].sort();
}

it("takes them all from the bundled content", async () => {
  expect(faults(await shippedLibrary())).toEqual([]);
}, 60_000);

it("takes them all after an import", async () => {
  expect(faults(await importedLibrary())).toEqual([]);
}, 60_000);
