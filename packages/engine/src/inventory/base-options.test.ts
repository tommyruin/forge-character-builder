/**
 * The weapons and armour a magic item can be laid over. Its base setting names
 * one of them, or filters them the way every other choice in the content is
 * filtered: groups, ids and names, with "or", "and", "not" and brackets.
 */

import { describe, expect, it } from "vitest";
import { createEmptyLibrary, replaceLibraryFiles } from "../content/library.js";
import { itemBaseOptions } from "./inventory.js";

const weapon = (name: string, supports: string): string =>
  `<element name="${name}" type="Weapon" source="Sample" id="ID_SAMPLE_WEAPON_${name.toUpperCase().replaceAll(" ", "_")}"><supports>${supports}</supports></element>`;
const armor = (name: string, supports: string): string =>
  `<element name="${name}" type="Armor" source="Sample" id="ID_SAMPLE_ARMOR_${name.toUpperCase().replaceAll(" ", "_")}"><supports>${supports}</supports></element>`;

const BASES = [
  weapon("Falchion", "Martial, ID_SAMPLE_GROUP_BLADES"),
  weapon("Stiletto", "Simple, ID_SAMPLE_GROUP_BLADES"),
  weapon("War Flail", "Martial"),
  weapon("Flail", "Simple"),
  armor("Hide Coat", "Medium"),
  armor("Lamellar", "Medium"),
  armor("Harness", "Heavy"),
  armor("Quilt", "Light"),
].join("");

/** The names of the bases a setting offers. */
function offered(setting: "weapon" | "armor", value: string): string[] {
  const library = createEmptyLibrary();
  const item = `<element name="Relic" type="Magic Item" source="Sample" id="ID_SAMPLE_RELIC"><setters><set name="${setting}">${value}</set></setters></element>`;
  replaceLibraryFiles(library, [["sample.xml", `<elements>${BASES}${item}</elements>`]]);
  return itemBaseOptions(library, "ID_SAMPLE_RELIC").options.map((option) => option.name);
}

describe("a magic item's base", () => {
  it.each([
    ["a name, in any capitals", "falchion", ["Falchion"]],
    ["a name that ends another", "Flail", ["Flail"]],
    ["an id", "ID_SAMPLE_WEAPON_WAR_FLAIL", ["War Flail"]],
    ["a group", "ID_SAMPLE_GROUP_BLADES", ["Falchion", "Stiletto"]],
    ["either of two", "Falchion||Flail", ["Falchion", "Flail"]],
    ["a group or a name", "ID_SAMPLE_GROUP_BLADES||War Flail", ["Falchion", "Stiletto", "War Flail"]],
    ["both of two", "ID_SAMPLE_GROUP_BLADES,Martial", ["Falchion"]],
    ["something nothing carries", "Trebuchet", []],
  ])("is named by %s", (_, value, names) => {
    expect(offered("weapon", value)).toEqual(names);
  });

  it("is filtered by a bracket and a word it is not", () => {
    expect(offered("armor", "(Medium||Heavy),!Hide Coat")).toEqual(["Harness", "Lamellar"]);
    expect(offered("armor", "!Light")).toEqual(["Harness", "Hide Coat", "Lamellar"]);
  });
});
