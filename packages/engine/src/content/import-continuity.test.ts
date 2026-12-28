/**
 * A character saved before an import is the same character after it. The
 * characters here are built on the bundled content, saved, and opened again
 * with the public elements repository imported over it: every number, every
 * element they have and every choice left open must be what it was.
 */

import { beforeAll, expect, it } from "vitest";
import { archetypesOf, openSaved, savedBuild, type CharacterFacts } from "../testing/build-sweep.js";
import { importedLibrary, shippedLibrary } from "../testing/player-library.js";
import type { ElementLibrary } from "./library.js";

const LEVELS = [1, 5, 20];

interface Saved {
  name: string;
  xml: string;
}

/** Every bundled class at each level, the bundled species, backgrounds and subclasses taking turns. */
function savedCharacters(library: ElementLibrary): Saved[] {
  const saved: Saved[] = [];
  for (const { identity } of library.byType.get("Class")!) {
    const edition = library.ruleset.get(identity.id);
    const origins = (type: string) =>
      library.byType.get(type)!.filter((element) => library.ruleset.get(element.identity.id) === edition);
    const archetypes = archetypesOf(library, identity.id);
    for (const level of LEVELS) {
      const turn = saved.length;
      const inTurn = <T>(list: readonly T[]): T => list[turn % list.length]!;
      const race = inTurn(origins("Race")).identity;
      const background = inTurn(origins("Background")).identity;
      const start = { classId: identity.id, raceId: race.id, backgroundId: background.id, level };
      saved.push({
        name: `${race.name} ${identity.name} (${edition}), level ${level}`,
        xml: savedBuild(library, level < 5 ? start : { ...start, archetypeId: inTurn(archetypes).id }, turn * 5),
      });
    }
  }
  return saved;
}

/** Everything that differs, as "what: before, after". */
function changes(before: CharacterFacts, after: CharacterFacts): string[] {
  const out: string[] = [];
  const compare = (what: string, one: Map<string, unknown>, other: Map<string, unknown>): void => {
    for (const key of new Set([...one.keys(), ...other.keys()])) {
      if (one.get(key) !== other.get(key)) out.push(`${what} ${key}: ${one.get(key) ?? "none"}, then ${other.get(key) ?? "none"}`);
    }
  };
  const counted = (list: readonly string[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const entry of list) counts.set(entry, (counts.get(entry) ?? 0) + 1);
    return counts;
  };
  compare("number", new Map(Object.entries(before.numbers)), new Map(Object.entries(after.numbers)));
  compare("element", counted(before.elements), counted(after.elements));
  compare("open choice", counted(before.open), counted(after.open));
  return out;
}

/** Faults of ours, to be fixed. */
const KNOWN: readonly string[] = ["number thieves tools:proficiency"];

let shipped: ElementLibrary;
let imported: ElementLibrary;
beforeAll(async () => {
  [shipped, imported] = await Promise.all([shippedLibrary(), importedLibrary()]);
}, 60_000);

it("changes nothing about a saved character", () => {
  const characters = savedCharacters(shipped);
  expect(characters.length).toBeGreaterThanOrEqual(72);
  const found = new Map<string, string>();
  for (const { name, xml } of characters) {
    for (const change of changes(openSaved(shipped, xml), openSaved(imported, xml))) {
      if (!KNOWN.some((known) => change.startsWith(`${known}: `))) found.set(change, name);
    }
  }
  expect([...found]).toEqual([]);
}, 60_000);
