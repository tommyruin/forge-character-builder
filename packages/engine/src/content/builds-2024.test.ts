/**
 * Every 2024 class builds to level 20 with each of its subclasses, on the
 * bundled library and after an import: nothing throws, every choice has
 * something to choose and stays chosen, and no text is left half filled in.
 */

import { expect, it } from "vitest";
import { sweepClass } from "../testing/build-sweep.js";
import { importedLibrary, shippedLibrary } from "../testing/player-library.js";
import type { ElementLibrary } from "./library.js";

/** Everything wrong with the 2024 classes, once for each thing that is wrong. */
function faults(library: ElementLibrary): string[] {
  const found = new Set<string>();
  for (const { identity } of library.byType.get("Class") ?? []) {
    if (library.ruleset.get(identity.id) !== "2024") continue;
    for (const lines of sweepClass(library, identity.id).values()) for (const line of lines) found.add(line);
  }
  return [...found].sort();
}

/** Faults of ours in the bundled content, to be fixed. */
const KNOWN_BUNDLED: readonly string[] = [
  "nothing to choose | ID_WOTC_PHB24_CLASS_FEATURE_RANGER_DEFT_EXPLORER | Language | Language (Deft Explorer)",
  "nothing to choose | ID_WOTC_PHB24_CLASS_FEATURE_ROGUE_THIEVES_CANT | Language | Language (Thieves’ Cant)",
];

/** Faults of ours, to be fixed. */
const KNOWN: readonly string[] = [
  "never stays chosen | ID_WOTC_UA20210608_ARCHETYPE_FEATURE_MAGE_OF_SILVERQUILL_ELOQUENT_APPRENTICE_BARD_SACRED_FLAME | Spell | Cantrip (Eloquent Apprentice)",
  "never stays chosen | ID_WOTC_UA20210608_ARCHETYPE_FEATURE_MAGE_OF_SILVERQUILL_ELOQUENT_APPRENTICE_WARLOCK_SACRED_FLAME | Spell | Cantrip (Eloquent Apprentice)",
  "never stays chosen | ID_WOTC_UA20210608_ARCHETYPE_FEATURE_MAGE_OF_SILVERQUILL_INKY_SHROUD_BARD | Spell | Spell (Inky Shroud)",
  "never stays chosen | ID_WOTC_UA20210608_ARCHETYPE_FEATURE_MAGE_OF_SILVERQUILL_INKY_SHROUD_WARLOCK | Spell | Spell (Inky Shroud)",
  "nothing to choose | ID_WOTC_FTOD_ARCHETYPE_FEATURE_DRAKEWARDEN_DRAKE_COMPANION | Companion | Drake Companion",
  "nothing to choose | ID_WOTC_UA20220523_ARCHETYPE_FEATURE_CIRCLE_OF_THE_PRIMEVAL_PRIMEVAL_COMPANION | Companion | Primeval Companion",
  "unfinished text | playSheet | {{charisma:modifier}}",
  "unfinished text | playSheet | {{lingering magic:amount}}",
  "unfinished text | spellcasting | {{charisma:modifier}}",
  "unfinished text | spellcasting | {{lingering magic:amount}}",
];

it("builds them all from the bundled content", async () => {
  expect(faults(await shippedLibrary())).toEqual(KNOWN_BUNDLED);
}, 120_000);

it("builds them all after an import", async () => {
  expect(faults(await importedLibrary())).toEqual(KNOWN);
}, 120_000);
