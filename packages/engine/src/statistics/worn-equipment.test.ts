/**
 * A stat rule's `equipped` condition is written in the grammar of a
 * requirement: "and" as a comma, "or" as bars, "not", and brackets around a
 * part. The conditions below are the shapes the published content uses.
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

const RACE = `<elements>
  <element name="Tide Kin" type="Race" source="Sample" id="ID_SAMPLE_RACE_TIDE_KIN">
    <setters><set name="names">Sample</set></setters>
    <rules>${Object.entries(CONDITIONS).map(([name, equipped]) => `<stat name="sample ${name}" value="1" equipped="${equipped}" />`).join("")}</rules>
  </element>
</elements>`;

let library: ElementLibrary;
beforeAll(async () => {
  library = await buildShippedLibrary();
  await ingestContentFiles(library, [{ path: "imports/sample.xml", base64: encodeBase64(new TextEncoder().encode(RACE)) }]);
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
