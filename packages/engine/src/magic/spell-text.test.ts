/**
 * What a spell rolls, read from the many ways its text can word it. The
 * sentences are made up; the wordings are the ones the books use.
 */

import { describe, expect, it } from "vitest";
import type { ParsedElement } from "../content/parser.js";
import { damageSlotScaling, parseSpellHealing, parseSpellPlainDamage, parseSpellUpcast } from "../play/spell-healing.js";
import { parseSpellAttack, parseSpellSave, spellRollRows } from "./reconcile.js";

const save = (text: string) => {
  const read = parseSpellSave(`<p>${text}</p>`, 1);
  return read === null ? null : `${read.ability}: ${read.damage}${read.halfOnSuccess ? ", half" : ""}`;
};

describe("the damage a failed save deals", () => {
  it("keeps both types of a hit that deals two", () => {
    const hit = "Each creature in the ring makes a Dexterity saving throw, taking 3d6 cold damage";
    expect(save(`${hit} and 2d8 thunder damage on a failed save, or half as much damage on a successful one.`))
      .toBe("Dexterity: 3d6 cold + 2d8 thunder, half");
    expect(save(`${hit}, as well as 2d8 force or radiant damage (your choice), on a failed save.`))
      .toBe("Dexterity: 3d6 cold + 2d8 force or radiant");
  });

  it("leaves damage that comes later to the notes", () => {
    const text = "<p>Make a ranged spell attack. On a hit, the target takes 3d4 acid damage and 1d4 acid damage at the end of its next turn.</p>";
    const read = parseSpellAttack(text, 1)!;
    expect(read.damage).toBe("3d4 acid");
    expect(read.notes).toEqual([
      "Also in the description: On a hit, the target takes 3d4 acid damage and 1d4 acid damage at the end of its next turn.",
    ]);
    expect(save("The target makes a Dexterity saving throw. On a failed save, it takes 3d4 acid damage and another 1d4 acid damage at the end of its next turn."))
      .toBe("Dexterity: 3d4 acid");
  });

  it("names a type the caster picks from a list", () => {
    expect(save("A creature in the area makes a Dexterity saving throw. It takes 2d8 acid, cold, or fire damage on a failed save (your choice when you cast the spell), or half as much damage on a successful one."))
      .toBe("Dexterity: 2d8 (chosen type), half");
    expect(save("The target makes a Wisdom saving throw. On failed save, the target takes 5d8 damage of the spirit's type."))
      .toBe("Wisdom: 5d8 (chosen type)");
  });

  it("looks past a sentence about the area or who is affected", () => {
    expect(save("Each creature in the globe must make a Dexterity saving throw. The globe spreads around corners. A creature takes 9d6 fire damage on a failed save, or half as much damage on a successful one."))
      .toBe("Dexterity: 9d6 fire, half");
    expect(save("The target must make a Dexterity saving throw. On a successful save, the target takes 1d8 necrotic damage, and the spell ends. On a failed save, the target takes 2d8 necrotic damage."))
      .toBe("Dexterity: 2d8 necrotic");
  });

  it("reads the other ways to say the save failed", () => {
    expect(save("Each creature there must make a Strength saving throw. On a failure, a creature takes 2d8 cold damage and is knocked prone. On a success, a creature takes half as much damage and isn't knocked prone."))
      .toBe("Strength: 2d8 cold, half");
    expect(save("The target must succeed on a Constitution saving throw, or it takes 1d6 poison damage.")).toBe("Constitution: 1d6 poison");
    expect(save("The target must make a Wisdom saving throw. Unless the saving throw is successful, the target takes 1d4 psychic damage."))
      .toBe("Wisdom: 1d4 psychic");
    expect(save("The target makes a Constitution saving throw, taking 3d12 points of necrotic damage on a failed save.")).toBe("Constitution: 3d12 necrotic");
  });

  it("takes the repeat of a save that hurts, but not a save against something else", () => {
    expect(save("The target must make a Wisdom saving throw. On a failed save, it is frightened for the duration. At the end of each of its turns, it must succeed on a Wisdom saving throw or take 2d10 psychic damage."))
      .toBe("Wisdom: 2d10 psychic");
    expect(save("Each creature makes a Dexterity saving throw. On a failed save, it falls prone. A wall may collapse; a creature near it makes a Dexterity saving throw. On a failed save, it takes 4d6 bludgeoning damage."))
      .toBeNull();
  });
});

describe("half the damage on a success", () => {
  it.each([
    "On a successful save, the target takes half as much damage and isn't blinded.",
    "It is also pushed away. On a success, it takes half as much damage only.",
    "A creature that succeeds on its saving throw takes half as much damage and isn't knocked prone.",
    "On a successful saving throw, it takes half the damage.",
  ])("is read from a sentence of its own: %s", (after) => {
    expect(save(`The target makes a Constitution saving throw. On a failed save, it takes 3d8 radiant damage. ${after}`))
      .toBe("Constitution: 3d8 radiant, half");
  });

  it("is not borrowed from a later save", () => {
    expect(save("The target must make a Strength saving throw. On a failed save, it takes 1d6 cold damage and is held. As an action you can squeeze it; it makes a Strength saving throw, taking 1d6 cold damage on a failed save, or half as much damage on a successful one."))
      .toBe("Strength: 1d6 cold");
  });
});

describe("what a higher slot adds", () => {
  it.each([
    ["The damage increases by 1d6 for each slot level above 1st.", { dice: "1d6", types: 1, every: 1, above: 1 }],
    ["The damage increases by 1d6 for each slot above 3rd.", { dice: "1d6", types: 1, every: 1, above: 3 }],
    ["The damage increases by 1d8 for every slot level above 2.", { dice: "1d8", types: 1, every: 1, above: 2 }],
    ["The damage increases by 1d8 for every two slot levels above the 2nd.", { dice: "1d8", types: 1, every: 2, above: 2 }],
    ["Both types of damage increase by 1d8 for each spell slot level above 6.", { dice: "1d8", types: 1, every: 1, above: 6 }],
    ["The fire damage and the cold damage increase by 1d6 for each spell slot level above 5.", { dice: "1d6", types: 2, every: 1, above: 5 }],
    ["The fire and cold damage increase by 1d10 for each spell slot level above 5.", { dice: "1d10", types: 2, every: 1, above: 5 }],
    ["The healing and damage increase by 1d12 for each spell slot level above 7.", { dice: "1d12", types: 1, every: 1, above: 7 }],
    ["The weight increases by 5 pounds, and the damage increases by 1d8, for each slot level above 1st.", { dice: "1d8", types: 1, every: 1, above: 1 }],
    ["The damage increases by 1d6 and the distance pushed increases by 5 feet for each slot level above 3rd.", { dice: "1d6", types: 1, every: 1, above: 3 }],
    ["You can increase the cold damage by 1d8 for each slot level above 2nd.", { dice: "1d8", types: 1, every: 1, above: 2 }],
    ["The spell deals an additional 2d4 acid damage for each slot level above 3rd.", { dice: "2d4", types: 1, every: 1, above: 3 }],
  ])("%s", (text, scaling) => {
    expect(damageSlotScaling(text)).toEqual(scaling);
  });

  it("takes the first dice when two effects of the spell grow by their own", () => {
    expect(damageSlotScaling("The damage of the push increases by 2d8 and the damage of the crush increases by 2d6 for each spell slot level above 5."))
      .toMatchObject({ dice: "2d8" });
  });

  it("says it on the row, and gives the Play tab what one slot level adds in all", () => {
    const hit = "<p>Make a ranged spell attack. On a hit, the target takes 1d8 fire damage.</p>";
    const warning = (text: string) => parseSpellAttack(`${hit}<p>${text}</p>`, 1)!.warning;
    const both = "The fire damage and the cold damage increase by 1d6 for each spell slot level above 5.";
    expect(warning(both)).toBe("Higher-level slots add 1d6 to each damage type per slot level above 5th.");
    expect(parseSpellUpcast(both)).toEqual({ dice: "2d6", count: 0 });
    const everyTwo = "The damage increases by 1d8 for every two slot levels above the 2nd.";
    expect(warning(everyTwo)).toBe("Higher-level slots add 1d8 for every two slot levels above 2nd.");
    // The Play tab adds dice for each slot level, which this is not; the note stays.
    expect(parseSpellUpcast(everyTwo)).toEqual({ dice: "", count: 0 });
  });
});

describe("healing and plain dice", () => {
  it("reads dice that come before the hit points", () => {
    expect(parseSpellHealing("<p>A creature you touch regains 2d8 + 5 hit points.</p><p>The healing increases by 1d8 for each spell slot level above 2.</p>"))
      .toEqual({ dice: "2d8", flat: 5, addsModifier: false, perSlotLevel: "1d8" });
    expect(parseSpellHealing("<p>You can restore 1d6 Hit Points to one friend nearby.</p>")).toMatchObject({ dice: "1d6", flat: 0 });
    expect(parseSpellHealing("<p>The creature regains 1d8 hit points per point spent.</p>")).toBeNull();
  });

  it("reads extra damage that names no type, and not damage taken away", () => {
    expect(parseSpellPlainDamage("<p>You deal an extra 1d6 damage to the target.</p>")).toEqual({ dice: "1d6", bonus: 0, type: "" });
    expect(parseSpellPlainDamage("<p>Its attacks deal 1d4 extra damage.</p>")).toEqual({ dice: "1d4", bonus: 0, type: "" });
    expect(parseSpellPlainDamage("<p>Its attacks deal 1d4 less damage.</p>")).toBeNull();
    expect(parseSpellPlainDamage("<p>Small 20 18 +6 to hit, 1d8 + 2 damage</p>")).toBeNull();
  });
});

describe("a roll stated in setters", () => {
  it("wins over the text", () => {
    const element: Pick<ParsedElement, "setters" | "descriptionXml" | "supports"> = {
      supports: [],
      descriptionXml: "<p>The target makes a Wisdom saving throw, taking 1d6 psychic damage on a failed save.</p>",
      setters: [
        { name: "spell roll", value: "saving throw" },
        { name: "spell save", value: "Charisma" },
        { name: "spell damage", value: "2d6", attrs: { type: "force" } },
      ],
    };
    expect(spellRollRows(element, 1, 1).save).toMatchObject({ ability: "Charisma", damage: "2d6 force" });
    expect(spellRollRows({ ...element, setters: [] }, 1, 1).save).toMatchObject({ ability: "Wisdom", damage: "1d6 psychic" });
  });
});
