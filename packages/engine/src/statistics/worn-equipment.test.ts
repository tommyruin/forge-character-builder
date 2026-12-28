/**
 * What a character wears can decide a bonus. A stat rule's `equipped`
 * condition is written in the grammar of a requirement: "and" as a comma, "or"
 * as bars, "not", and brackets around a part. The conditions below are the
 * shapes the published content uses. A rule can also require another item.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { ingestContentFiles } from "../content/ingestion.js";
import type { ElementLibrary } from "../content/library.js";
import type { CharacterService } from "../character/service.js";
import { encodeBase64 } from "../platform.js";
import { pendingSelectionRules } from "../selection/selection.js";
import { buildCharacterSheetModel } from "../sheet/model.js";
import { BUILD_ID as id, startBuild } from "../testing/build-sweep.js";
import { freshService, ruleOfType } from "../testing/character-factory.js";
import { buildShippedLibrary } from "../testing/player-library.js";
import { computeStatistics } from "./calculator.js";

const PLATE = "ID_WOTC_ARMOR_HEAVY_PLATE";
const LEATHER = "ID_WOTC_ARMOR_LIGHT_LEATHER";
const SHIELD = "ID_WOTC_GEAR_SHIELD";

const CONDITIONS = {
  bare: "[armor:none]",
  "bare handed": "[armor:none],[shield:none]",
  armoured: "[armor:any]",
  "not heavy": "![armor:heavy]",
  "light or bare": "![armor:medium],![armor:heavy]",
  nimble: "!([armor:heavy]||[shield:any])",
  "heavy or shield": "[armor:heavy]||[shield:any]",
  unknown: "[boots:any]",
  broken: "[armor:heavy",
};

const GIRDLE = "ID_SAMPLE_MAGIC_ITEM_OGRE_GIRDLE";
const MITTENS = "ID_SAMPLE_MAGIC_ITEM_OGRE_MITTENS";
const MAIL = "ID_SAMPLE_MAGIC_ITEM_FOAM";
const BUCKLER = "ID_SAMPLE_MAGIC_ITEM_RIPPLE";

const SAMPLE = `<elements>
  <element name="Foam" type="Magic Item" source="Sample" id="${MAIL}">
    <setters>
      <set name="armor">${PLATE}||ID_WOTC_PHB24_ARMOR_HEAVY_PLATE</set>
      <set name="weight" lb="5">5 lb.</set>
      <set name="attunement">true</set>
    </setters>
    <rules>
      <stat name="ac:armored:enhancement" value="2" />
      <stat name="intelligence" value="1" />
      <grant type="Language" id="ID_SAMPLE_LANGUAGE_SURF" />
    </rules>
  </element>
  <element name="Surf" type="Language" source="Sample" id="ID_SAMPLE_LANGUAGE_SURF" />
  <element name="Ripple" type="Magic Item" source="Sample" id="${BUCKLER}">
    <setters>
      <set name="armor">${SHIELD}||ID_WOTC_PHB24_ARMOR_SHIELD</set>
      <set name="attunement">true</set>
    </setters>
    <rules><stat name="ac:shield" value="1" /></rules>
  </element>
  <element name="Shell" type="Class Feature" source="Sample" id="ID_SAMPLE_SHELL">
    <rules>
      <stat name="ac:misc" value="1" equipped="[armor:any]" alt="Shell guard" />
      <stat name="ac:misc" value="3" equipped="[armor:none],[shield:none]" alt="Wave guard" />
      <stat name="sample magic" value="1" requirements="[type:magic item]" />
      <select type="Language" name="Shell speech" requirements="${MAIL}" />
    </rules>
  </element>
  <element name="Tide Kin" type="Race" source="Sample" id="ID_SAMPLE_RACE_TIDE_KIN">
    <setters><set name="names">Sample</set></setters>
    <rules>${Object.entries(CONDITIONS).map(([name, equipped]) => `<stat name="sample ${name}" value="1" equipped="${equipped}" />`).join("")}</rules>
  </element>
  <element name="Ogre Girdle" type="Magic Item" source="Sample" id="${GIRDLE}">
    <setters><set name="category">Wondrous Items</set><set name="slot">waist</set><set name="attunement">true</set></setters>
    <rules><stat name="strength:score:set" value="19" bonus="base" /></rules>
  </element>
  <element name="Ogre Mittens" type="Magic Item" source="Sample" id="${MITTENS}">
    <setters><set name="category">Wondrous Items</set><set name="slot">hands</set><set name="attunement">true</set></setters>
    <rules><stat name="strength:score:set" value="4" bonus="ogre" requirements="${GIRDLE}" /></rules>
  </element>
</elements>`;

let library: ElementLibrary;
beforeAll(async () => {
  library = await buildShippedLibrary();
  await ingestContentFiles(library, [{ path: "imports/sample.xml", base64: encodeBase64(new TextEncoder().encode(SAMPLE)) }]);
});

/** The conditions that hold with the items worn. */
function holding(...worn: string[]): string[] {
  const service: CharacterService = freshService(library);
  service.createCharacter("WORN");
  const race = ruleOfType(pendingSelectionRules(service.getCharacter("WORN")), "Race");
  service.setSelection("WORN", race.identifier, "ID_SAMPLE_RACE_TIDE_KIN");
  for (const itemId of worn) {
    service.addItem("WORN", { itemId, amount: 1, baseElementId: null });
    const item = service.getInventory("WORN").items.find((candidate) => candidate.itemId === itemId)!;
    service.equipItem("WORN", item.identifier, item.equipLocations[0]!);
  }
  const values = computeStatistics(service.getCharacter("WORN"), library);
  return Object.keys(CONDITIONS).filter((name) => values[`sample ${name}`] === 1);
}

describe("a bonus that depends on what is worn", () => {
  it.each([
    ["2014", "ID_WOTC_PHB_CLASS_MONK", PLATE, SHIELD],
    ["2024", "ID_WOTC_PHB24_CLASS_MONK", "ID_WOTC_PHB24_ARMOR_HEAVY_PLATE", "ID_WOTC_PHB24_ARMOR_SHIELD"],
  ])("counts the physical armour and shield before their magic in %s", (_, classId, plate, shield) => {
    const service = startBuild(library, { classId, level: 2 });
    const detail = () => service.getCharacterDetail(id);
    const fields = () => buildCharacterSheetModel(service.getCharacter(id), library, { mode: "full" }).formValues!;
    const intelligence = () => detail().abilities.find((ability) => ability.name === "Intelligence")!;
    const knowsSurf = () => detail().registeredElements.some((entry) => entry.id === "ID_SAMPLE_LANGUAGE_SURF");
    const speech = () => detail().selectionRules.some((rule) => rule.name === "Shell speech");
    const magic = () => computeStatistics(service.getCharacter(id), library)["sample magic"] ?? 0;
    service.addGrantedElement(id, { elementId: "ID_SAMPLE_SHELL" });
    expect(detail()).toMatchObject({ armorClass: 17, speed: 40 });
    const buckler = service.addItem(id, { itemId: BUCKLER, baseElementId: shield, amount: 1 }).items[0]!;
    expect(buckler.isProficient).toBe(false);
    expect(detail()).toMatchObject({ armorClass: 14, speed: 30 });
    expect(fields()).toMatchObject({
      details_armor_class: "14", details_equipped_armor: "Unarmored (12)", details_shield_equipped: "true",
      details_armor_conditional: "",
    });
    const dto = service.addItem(id, { itemId: MAIL, baseElementId: plate, amount: 1 });
    const mail = dto.items[1]!;
    expect(mail.isProficient).toBe(false);
    expect(dto.equipmentWeight).toBe(11);
    expect(magic()).toBe(0);
    expect(detail()).toMatchObject({ armorClass: 21, speed: 20 });
    expect(fields()).toMatchObject({
      details_armor_class: "21", details_armor_stealth_disadvantage: "true", details_armor_conditional: "Shell guard (1)",
    });
    expect(intelligence()).toMatchObject({ additionalScore: 0, finalScore: 14 });
    expect(knowsSurf()).toBe(false);
    expect(speech()).toBe(false);
    service.setAbilities(id, { ...service.getCharacter(id).abilities, strength: 15 });
    expect(detail().speed).toBe(30);
    service.attuneItem(id, mail.identifier, true);
    service.attuneItem(id, buckler.identifier, true);
    expect(service.getInventory(id).equipmentWeight).toBe(11);
    expect(magic()).toBe(1);
    expect(detail().armorClass).toBe(24);
    expect(fields().details_armor_class).toBe("24");
    expect(intelligence()).toMatchObject({ additionalScore: 1, finalScore: 15 });
    expect(knowsSurf()).toBe(true);
    expect(speech()).toBe(true);
    service.equipItem(id, mail.identifier, "none");
    expect(service.getInventory(id).equipmentWeight).toBe(11);
    expect(detail().armorClass).toBe(15);
    expect(intelligence().additionalScore).toBe(0);
    expect(knowsSurf()).toBe(false);
    expect(speech()).toBe(false);
    service.equipItem(id, buckler.identifier, "none");
    expect(magic()).toBe(0);
    expect(detail()).toMatchObject({ armorClass: 17, speed: 40 });
  });

  it("keeps unarmoured defence with a shield when the feature allows one", () => {
    const service = startBuild(library, { classId: "ID_WOTC_PHB_CLASS_BARBARIAN" });
    const before = service.getCharacterDetail(id).armorClass;
    service.addItem(id, { itemId: BUCKLER, baseElementId: SHIELD, amount: 1 });
    expect(service.getCharacterDetail(id).armorClass).toBe(before + 2);
  });

  it("applies to a character who wears nothing", () => {
    expect(holding()).toEqual(["bare", "bare handed", "not heavy", "light or bare", "nimble"]);
  });

  it("follows light armour, heavy armour and a shield", () => {
    expect(holding(LEATHER)).toEqual(["armoured", "not heavy", "light or bare", "nimble"]);
    expect(holding(PLATE)).toEqual(["armoured", "heavy or shield"]);
    expect(holding(SHIELD)).toEqual(["bare", "not heavy", "light or bare", "heavy or shield"]);
  });
});

describe("a bonus that requires another item", () => {
  // Neither item grants anything, so neither has a place in the element tree.
  it("holds while the character has that item's benefits, whichever came first", () => {
    const service = freshService(library);
    service.createCharacter("PAIR");
    const strength = (): number => computeStatistics(service.getCharacter("PAIR"), library)["strength:score"]!;
    const attune = (itemId: string, attuned: boolean): number => {
      const item = service.getInventory("PAIR").items.find((candidate) => candidate.itemId === itemId)!;
      service.attuneItem("PAIR", item.identifier, attuned);
      return strength();
    };
    for (const itemId of [MITTENS, GIRDLE]) service.addItem("PAIR", { itemId, amount: 1, baseElementId: null });
    expect(strength()).toBe(10);
    expect(attune(MITTENS, true)).toBe(10);
    expect(attune(GIRDLE, true)).toBe(23);
    expect(attune(MITTENS, false)).toBe(19);
    expect(attune(MITTENS, true)).toBe(23);
    expect(attune(GIRDLE, false)).toBe(10);
  });
});
