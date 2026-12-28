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

const SAMPLE = `<elements>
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
