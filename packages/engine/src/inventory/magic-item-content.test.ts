/**
 * The bundled magic items in the hands of a character of their edition, on the
 * bundled content alone and with the public elements repository imported over
 * it: each can be found, put on and taken off, and what its text gives for good
 * reaches the numbers, the attack rows and the printed sheet.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { CharacterService } from "../character/service.js";
import type { ElementLibrary } from "../content/library.js";
import { parseAppendsFile, type Rule } from "../content/parser.js";
import { pendingSelectionRules, selectionOptions } from "../selection/selection.js";
import { buildCharacterSheetModel } from "../sheet/model.js";
import { computeStatistics, initiativeAdvantageSources } from "../statistics/calculator.js";
import { BUILD_ID, fillChoices, startBuild, wear } from "../testing/build-sweep.js";
import { BUNDLED_ROOT, importedLibrary, shippedLibrary } from "../testing/player-library.js";
import { createEngineMethodHandlers } from "../worker-handlers.js";

type Edition = "2014" | "2024";
const EDITIONS: readonly Edition[] = ["2014", "2024"];
const FIGHTER = { "2014": "ID_WOTC_PHB_CLASS_FIGHTER", "2024": "ID_WOTC_PHB24_CLASS_FIGHTER" };
const PREFIX = { "2014": "ID_WOTC_DMG_MAGIC_ITEM_", "2024": "ID_WOTC_DMG24_MAGIC_ITEM_" };

let shipped: ElementLibrary;
let imported: ElementLibrary;
beforeAll(async () => {
  [shipped, imported] = await Promise.all([shippedLibrary(), importedLibrary()]);
}, 60_000);

const LIBRARIES: ReadonlyArray<[string, () => ElementLibrary]> = [
  ["the bundled content", () => shipped],
  ["the repository imported over it", () => imported],
];

/** A finished level 5 fighter. */
function fighter(library: ElementLibrary, edition: Edition): CharacterService {
  const service = startBuild(library, { classId: FIGHTER[edition], level: 5 });
  fillChoices(service, library);
  return service;
}

const numbersOf = (service: CharacterService, library: ElementLibrary): Record<string, number> =>
  ({ ...computeStatistics(service.getCharacter(BUILD_ID), library) }) as unknown as Record<string, number>;

const elementsOf = (service: CharacterService): string[] =>
  service.getCharacter(BUILD_ID).sum.elements.map((entry) => entry.id).sort();

/** An item by the end of its id, and the base it is laid over where that matters. */
type Worn = [item: string, base?: string];

const bundledItems = (edition: Edition): string[] =>
  shipped.byType.get("Magic Item")!.map(({ identity }) => identity.id).filter((id) => shipped.ruleset.get(id) === edition);

describe.each(LIBRARIES)("on %s", (_, load) => {
  it.each(EDITIONS)("a %s character finds every item of their edition and none of the other", (edition) => {
    const library = load();
    const service = fighter(library, edition);
    const found = createEngineMethodHandlers(service, library).contentElements!(
      { characterId: BUILD_ID, equipmentOnly: true, type: "Magic Item", take: library.byId.size },
    ) as { items: Array<{ id: string }> };
    const offered = new Set(found.items.map((item) => item.id));
    const items = bundledItems(edition);
    expect(items.length).toBeGreaterThan(340);
    expect(items.filter((id) => !offered.has(id))).toEqual([]);
    expect(bundledItems(edition === "2014" ? "2024" : "2014").filter((id) => offered.has(id))).toEqual([]);
  });

  it.each(EDITIONS)("a %s character puts on every item, and taking it off leaves nothing behind", (edition) => {
    const library = load();
    const service = fighter(library, edition);
    const before = { numbers: numbersOf(service, library), elements: elementsOf(service) };
    const wrong: string[] = [];
    for (const id of bundledItems(edition)) {
      const item = wear(service, id);
      if (item.isEquippable !== item.isEquipped || item.isAttunable !== item.isAttuned) wrong.push(`${id} does not go on`);
      if (item.attunement.required !== item.isAttuned) wrong.push(`${id} is not attuned as it asks`);
      service.removeItem(BUILD_ID, item.identifier);
      const after = { numbers: numbersOf(service, library), elements: elementsOf(service) };
      if (JSON.stringify(after) !== JSON.stringify(before)) wrong.push(`${id} leaves something behind`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it.each<[string, Edition, Worn[], Record<string, number>]>([
    ["magic armour", "2024", [["ARMOR_1", "Chain Mail"]], { ac: 17 }],
    ["a ring and a cloak together", "2024", [["RING_OF_PROTECTION"], ["CLOAK_OF_PROTECTION"]], { ac: 14, "strength:save:misc": 2, "wisdom:save:misc": 2 }],
    ["a shield beyond the shield's own", "2024", [["SHIELD_OF_THE_CAVALIER"]], { ac: 16 }],
    ["a belt that sets a score", "2024", [["BELT_OF_HILL_GIANT_STRENGTH"]], { "strength:score": 21 }],
    ["a hammer alone", "2024", [["HAMMER_OF_THUNDERBOLTS"]], { "strength:score": 18 }],
    ["a hammer that asks for another item", "2024", [["GAUNTLETS_OF_OGRE_POWER"], ["HAMMER_OF_THUNDERBOLTS"]], { "strength:score": 23 }],
    ["a hammer over gauntlets", "2014", [["GAUNTLETS_OF_OGRE_POWER"], ["HAMMER_OF_THUNDERBOLTS"]], { "strength:score": 23 }],
    ["a hammer over a belt", "2014", [["HAMMER_OF_THUNDERBOLTS"], ["BELT_OF_FIRE_GIANT_STRENGTH"]], { "strength:score": 29 }],
    ["a hammer over both items", "2014", [["GAUNTLETS_OF_OGRE_POWER"], ["BELT_OF_STORM_GIANT_STRENGTH"], ["HAMMER_OF_THUNDERBOLTS"]], { "strength:score": 30 }],
    ["a hammer over both items in 2024", "2024", [["GAUNTLETS_OF_OGRE_POWER"], ["BELT_OF_CLOUD_GIANT_STRENGTH"], ["HAMMER_OF_THUNDERBOLTS"]], { "strength:score": 30 }],
    ["gloves with two speeds", "2024", [["GLOVES_OF_SWIMMING_AND_CLIMBING"]], { "speed:climb": 30, "speed:swim": 30 }],
    ["a robe with two senses", "2024", [["ROBE_OF_EYES"]], { "darkvision:range": 120, "truesight:range": 120 }],
    ["armour that arms the hands", "2024", [["DEMON_ARMOR"]], { ac: 17, "unarmed strike:dice": 8, "unarmed strike:attack": 1, "unarmed strike:damage": 1 }],
    ["the same armour in 2014", "2014", [["DEMON_ARMOR", "Plate"]], { ac: 19, "unarmed strike:dice": 8, "unarmed strike:attack": 1, "unarmed strike:damage": 1 }],
    ["a lucky blade", "2024", [["LUCK_BLADE"]], { "strength:save:misc": 1, "charisma:save:misc": 1 }],
    ["a lucky blade in 2014", "2014", [["LUCK_BLADE"]], { "strength:save:misc": 1, "charisma:save:misc": 1 }],
  ])("counts %s", (_name, edition, worn, expected) => {
    const library = load();
    const service = fighter(library, edition);
    for (const [item, base] of worn) wear(service, `${PREFIX[edition]}${item}`, base);
    expect(numbersOf(service, library)).toMatchObject(expected);
  });

  it.each(EDITIONS)("changes unarmed damage only while the %s armour is active", (edition) => {
    const service = fighter(load(), edition);
    const { identifier } = wear(service, `${PREFIX[edition]}DEMON_ARMOR`);
    service.createAttack(BUILD_ID, { mode: "unarmed" });
    const damage = () => service.getAttacks(BUILD_ID).find((row) => row.kind === "unarmed")!.damage;
    expect(damage()).toMatch(/^1d8.* slashing$/);
    service.attuneItem(BUILD_ID, identifier, false);
    expect(damage()).toMatch(/ bludgeoning$/);
  });

  it("offers the three armour resistances and prints only the active choice", () => {
    const library = load();
    const service = fighter(library, "2014");
    const { identifier } = wear(service, `${PREFIX["2014"]}ARMOR_OF_VULNERABILITY`);
    const state = service.getCharacter(BUILD_ID);
    const rule = pendingSelectionRules(state).find((choice) => choice.name === "Damage resistance")!;
    const options = selectionOptions(state, library, rule);
    expect(options.map((option) => option.name).sort()).toEqual(["Resistance (Bludgeoning)", "Resistance (Piercing)", "Resistance (Slashing)"]);
    const defences = () => buildCharacterSheetModel(service.getCharacter(BUILD_ID), library, { mode: "full" }).formValues?.details_resistances;
    expect(defences()).not.toContain("Resistances:");
    service.setSelection(BUILD_ID, rule.identifier, "ID_INTERNAL_CONDITION_DAMAGE_RESISTANCE_PIERCING");
    expect(defences()).toContain("Resistances: Piercing");
    service.attuneItem(BUILD_ID, identifier, false);
    expect(defences()).not.toContain("Piercing");
  });

  it.each<[Edition, string, string, string]>([
    ["2024", "DWARVEN_THROWER", "Warhammer", "20/60, +10 vs AC, 1d8+7 bludgeoning, Thrown, Versatile"],
    ["2024", "ENERGY_BOW", "Longbow", "150/600; Arrow, +8 vs AC, 1d8+3 force, Ammunition, Heavy, Two-Handed"],
    ["2024", "FROST_BRAND", "Longsword", "5 ft, +7 vs AC, 1d8+4 slashing + 1d6 cold, Versatile"],
    ["2024", "MACE_OF_SMITING", "Mace", "5 ft, +8 vs AC, 1d6+5 bludgeoning"],
    ["2024", "QUARTERSTAFF_OF_THE_ACROBAT", "Quarterstaff", "30/120, +9 vs AC, 1d6+6 bludgeoning, Thrown, Versatile"],
    ["2024", "SUN_BLADE", "Longsword", "5 ft, +9 vs AC, 1d8+6 radiant, Finesse, Versatile"],
    ["2024", "SWORD_OF_WOUNDING", "Longsword", "5 ft, +7 vs AC, 1d8+4 slashing + 2d6 necrotic, Versatile"],
    ["2024", "THUNDEROUS_GREATCLUB", "Greatclub", "5 ft, +8 vs AC, 1d8+5 bludgeoning + 1d8 thunder, Two-Handed"],
    ["2024", "VICIOUS_WEAPON", "Longsword", "5 ft, +7 vs AC, 1d8+4 slashing + 2d6, Versatile"],
    ["2014", "DWARVEN_THROWER", "Warhammer", "20/60, +9 vs AC, 1d8+6 bludgeoning, Thrown, Versatile"],
    ["2014", "FROST_BRAND", "Longsword", "5 ft, +6 vs AC, 1d8+3 slashing + 1d6 cold, Versatile"],
    ["2014", "SUN_BLADE", "Longsword", "5 ft, +8 vs AC, 1d8+5 radiant, Finesse, Versatile"],
  ])("gives the %s %s its own attack row", (edition, itemId, base, expected) => {
    const service = fighter(load(), edition);
    const { name } = wear(service, `${PREFIX[edition]}${itemId}`, base);
    const row = service.getAttacks(BUILD_ID).find((attack) => attack.name === name)!;
    expect([row.range, row.bonus, row.damage, row.description].filter(Boolean).join(", ")).toBe(expected);
  });

  it.each<[Edition, string, string]>([
    ["2024", "PERIAPT_OF_PROOF_AGAINST_POISON", "ID_INTERNAL_CONDITION_IMMUNITY_POISONED"],
    ["2014", "PERIAPT_OF_PROOF_AGAINST_POISON", "ID_INTERNAL_CONDITION_IMMUNITY_POISONED"],
    ["2024", "BROOCH_OF_SHIELDING", "ID_INTERNAL_CONDITION_IMMUNITY_MAGIC_MISSILE"],
    ["2014", "BROOCH_OF_SHIELDING", "ID_INTERNAL_CONDITION_IMMUNITY_MAGIC_MISSILE"],
    ["2024", "RING_OF_FREE_ACTION", "ID_INTERNAL_CONDITION_IMMUNITY_FREE_ACTION"],
    ["2014", "RING_OF_FREE_ACTION", "ID_INTERNAL_CONDITION_IMMUNITY_FREE_ACTION"],
    ["2024", "RING_OF_FEATHER_FALLING", "ID_INTERNAL_CONDITION_IMMUNITY_FALLING"],
    ["2014", "RING_OF_FEATHER_FALLING", "ID_INTERNAL_CONDITION_IMMUNITY_FALLING"],
    ["2024", "SHIELD_OF_MISSILE_ATTRACTION", "ID_INTERNAL_CONDITION_RESISTANCE_RANGED_WEAPONS"],
    ["2014", "SHIELD_OF_MISSILE_ATTRACTION", "ID_INTERNAL_CONDITION_RESISTANCE_RANGED_ATTACKS"],
    ["2014", "PERIAPT_OF_HEALTH", "ID_INTERNAL_CONDITION_IMMUNITY_DISEASE"],
    ["2014", "RING_OF_AIR_ELEMENTAL_COMMAND", "ID_INTERNAL_CONDITION_IMMUNITY_FALLING"],
    ["2024", "FROST_BRAND", "ID_INTERNAL_CONDITION_DAMAGE_RESISTANCE_FIRE"],
    ["2024", "DEMON_ARMOR", "ID_LANGUAGE_ABYSSAL"],
    ["2014", "FROST_BRAND", "ID_INTERNAL_CONDITION_DAMAGE_RESISTANCE_FIRE"],
    ["2014", "STAFF_OF_FIRE", "ID_INTERNAL_CONDITION_DAMAGE_RESISTANCE_FIRE"],
    ["2014", "STAFF_OF_FROST", "ID_INTERNAL_CONDITION_DAMAGE_RESISTANCE_COLD"],
    ["2014", "DEMON_ARMOR", "ID_LANGUAGE_ABYSSAL"],
  ])("gives a %s character with the %s what it grants", (edition, itemId, granted) => {
    const service = fighter(load(), edition);
    // The character may have it already, a language above all.
    const times = (): number => elementsOf(service).filter((id) => id === granted).length;
    const before = times();
    wear(service, `${PREFIX[edition]}${itemId}`);
    expect(times()).toBe(before + 1);
  });

  it.each<[Edition, string]>([
    ["2024", "ROD_OF_ALERTNESS"], ["2024", "SENTINEL_SHIELD"], ["2024", "WEAPON_OF_WARNING"], ["2014", "ROD_OF_ALERTNESS"],
  ])("gives a %s character with the %s advantage on initiative", (edition, itemId) => {
    const library = load();
    const service = fighter(library, edition);
    const { name } = wear(service, `${PREFIX[edition]}${itemId}`);
    expect(initiativeAdvantageSources(service.getCharacter(BUILD_ID), library)).toEqual([{ id: `${PREFIX[edition]}${itemId}`, name }]);
  });

  it("prints it all on the sheet", () => {
    const library = load();
    const service = fighter(library, "2024");
    for (const [item, base] of [["ARMOR_1", "Chain Mail"], ["RING_OF_PROTECTION"], ["BELT_OF_HILL_GIANT_STRENGTH"], ["FROST_BRAND", "Longsword"]] as Worn[]) {
      wear(service, `${PREFIX["2024"]}${item}`, base);
    }
    expect(buildCharacterSheetModel(service.getCharacter(BUILD_ID), library, { mode: "full", canonical: false }).formValues).toMatchObject({
      details_armor_class: "18",
      details_str_score: "21",
      details_wis_save_total: "+3",
      details_resistances: "Resistances: Fire",
      details_attack1_weapon: "Frost Brand",
      details_attack1_attack: "+8 vs AC",
      details_attack1_damage: "1d8+5 slashing + 1d6 cold",
      equipment_page_attunement_current: "3",
    });
  });

  // The benefits system-item-riders.xml adds. One the repository comes to give
  // itself would count twice after an import, and its append can go.
  it("adds a benefit the entry leaves out once, to an item that is there", async () => {
    const library = load();
    const appends = parseAppendsFile(await readFile(join(BUNDLED_ROOT, "system", "system-item-riders.xml"), "utf8"), "");
    expect(appends.length).toBeGreaterThan(20);
    const adds = (rule: Rule): string => rule.kind === "stat" ? `stat ${rule.name}` : `${rule.kind} ${"id" in rule ? rule.id : ""}`;
    const wrong: string[] = [];
    for (const { id, rules, setters } of appends) {
      const item = library.byId.get(id);
      if (item?.identity.type !== "Magic Item") wrong.push(`${id} is not a magic item`);
      for (const rule of rules) {
        const times = item?.rules.filter((own) => adds(own) === adds(rule)).length;
        if (times !== 1) wrong.push(`${id} has "${adds(rule)}" ${times} times`);
      }
      for (const { name } of setters) {
        const times = item?.setters.filter((own) => own.name === name).length;
        if (times !== 1) wrong.push(`${id} has the setting "${name}" ${times} times`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("holds each item once", () => {
    const library = load();
    const bundled = new Set(EDITIONS.flatMap(bundledItems));
    const named = new Map<string, string[]>();
    for (const { identity: { id, name } } of library.byType.get("Magic Item")!) {
      const key = `${name.toLowerCase()} (${library.ruleset.get(id)})`;
      named.set(key, [...(named.get(key) ?? []), id]);
    }
    expect([...named].filter(([, ids]) => ids.length > 1 && ids.some((id) => bundled.has(id)))).toEqual([]);
  });
});
