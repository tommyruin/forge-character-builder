/**
 * Every species, background and feat can be taken, on the bundled library and
 * after an import: nothing throws, every choice they open has something to
 * choose and stays chosen, and no text is left half filled in.
 */

import { expect, it } from "vitest";
import { featItems, sweepBuild, type SweepStart } from "../testing/build-sweep.js";
import { importedLibrary, shippedLibrary } from "../testing/player-library.js";
import { turn } from "../testing/turn.js";
import type { ElementLibrary } from "./library.js";

async function faults(library: ElementLibrary): Promise<string[]> {
  const found = new Set<string>();
  const build = async (start: SweepStart): Promise<void> => {
    await turn();
    for (const line of sweepBuild(library, start)) found.add(line);
  };
  for (const { identity } of library.byType.get("Race") ?? []) await build({ raceId: identity.id });
  for (const { identity } of library.byType.get("Background") ?? []) await build({ backgroundId: identity.id });
  const items = featItems(library);
  for (const { identity } of library.byType.get("Feat") ?? []) {
    const itemId = items.get(identity.id);
    if (itemId === undefined) found.add(`no "Additional Feat" item | ${identity.id}`);
    else await build({ itemId });
  }
  return [...found].sort();
}

it("takes them all from the bundled content", async () => {
  expect(await faults(await shippedLibrary())).toEqual([]);
}, 60_000);

it("takes them all after an import", async () => {
  expect(await faults(await importedLibrary())).toEqual([]);
}, 120_000);
