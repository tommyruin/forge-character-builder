import { beforeAll, describe, expect, it } from "vitest";
import { type ElementLibrary } from "./library.js";
import { CORPUS_COUNTS, buildCorpusLibrary } from "../testing/corpus.js";

let lib: ElementLibrary;

beforeAll(async () => {
  lib = await buildCorpusLibrary();
}, 120_000);


/**
 * Content gate — per-type element counts of the library built from the pinned
 * copy. Items and magic items include the ones the library generates: an
 * "Additional ..." item per grantable element and a scroll per spell, the
 * scrolls listed once for each edition of the spell.
 *
 * Changing any pin is a deliberate content-library change, not a rebaseline:
 * it follows a refreshed copy (docs/content.md) or a change to what is generated.
 */
const PINNED_TYPE_COUNTS: Record<string, number> = {
  "Archetype Feature": 1916,
  "Magic Item": 2920,
  Spell: 1079,
  Grants: 1131,
  "Class Feature": 1163,
  "Racial Trait": 998,
  Item: 14720,
  "Feat Feature": 379,
  Feat: 320,
  Deity: 296,
  Archetype: 272,
  Proficiency: 203,
  "Ability Score Improvement": 153,
  Race: 139,
  Background: 118,
  "Class": 29,
  Support: 29,
  Level: 20,
  "Damage Type": 14,
  "Weapon Property": 44,
  Condition: 52,
  "Weapon Group": 11,
  Option: 10,
  Size: 7,
  Property: 6,
  "Weapon Category": 5,
  "Spellcasting Focus Group": 4,
  "Armor Group": 4,
  Multiclass: 28,
  Ignore: 1,
};

describe("content gate — library type counts", () => {
  it("matches the pinned per-type counts", async () => {
    for (const [type, expected] of Object.entries(PINNED_TYPE_COUNTS)) {
      expect(lib.typeCounts[type], type).toBe(expected);
    }
    expect(lib.elementCount).toBe(CORPUS_COUNTS.elements);
  });

  it("resolves the elements the app supplies itself", async () => {
    for (const id of [
      "ID_LEVEL_9",
      "ID_LEVEL_20",
      "ID_INTERNAL_DAMAGE_TYPE_ACID",
      "ID_INTERNAL_CONDITION_DAMAGE_IMMUNITY_FORCE",
      "ID_INTERNAL_ARMOR_GROUP_HEAVY",
      "ID_INTERNAL_GRANTS_ABILITY_SCORE_MAXIMUM_OVER_20",
    ]) {
      expect(lib.byId.get(id), id).toBeDefined();
    }
    expect(lib.byId.get("ID_LEVEL_9")!.identity.name).toBe("9");
    expect(lib.byId.get("ID_INTERNAL_DAMAGE_TYPE_ACID")!.identity.source).toBe("Internal");
  });

  it("includes the synthesized multiclass variants with flip-marker requirements", async () => {
    const rogue = lib.byId.get("ID_WOTC_PHB_MULTICLASS_ROGUE");
    expect(rogue).toBeDefined();
    expect(rogue!.identity.type).toBe("Multiclass");
    expect(rogue!.identity.name).toBe("Rogue");
    expect(rogue!.identity.source).toBe("Player’s Handbook");
    expect(rogue!.requirements).toMatch(/^!ID_WOTC_PHB_CLASS_ROGUE&&/);
    expect(lib.typeCounts["Multiclass"]).toBe(28);
  });

  it("includes the generated ASI class features", async () => {
    const asi = lib.byId.get("ID_INTERNAL_CLASS_FEATURE_ASI_12_ARTIFICER");
    expect(asi).toBeDefined();
    expect(asi!.identity.name).toBe("Ability Score Improvement (12)");
    expect(asi!.identity.type).toBe("Class Feature");
  });
});
