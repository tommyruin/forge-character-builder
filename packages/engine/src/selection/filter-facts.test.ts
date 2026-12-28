/**
 * A choice's filter may name a ritual, or a creature's type, size or
 * challenge. The content writes those as settings beside its tags, and a
 * filter reads both alike.
 */

import { describe, expect, it } from "vitest";
import { parseElementsFile } from "../content/parser.js";
import { matchesSupports } from "./selection.js";

const spell = (name: string, level: number, isRitual: string): string => `
  <element name="${name}" type="Spell" source="Sample" id="ID_SAMPLE_SPELL_${name.toUpperCase().replace(" ", "_")}">
    <supports>Wizard</supports>
    <setters><set name="level">${level}</set><set name="school">Divination</set><set name="isRitual">${isRitual}</set></setters>
  </element>`;

const creature = (name: string, type: string, size: string, challenge: string): string => `
  <element name="${name}" type="Companion" source="Sample" id="ID_SAMPLE_COMPANION_${name.toUpperCase().replace(" ", "_")}">
    <setters><set name="type">${type}</set><set name="size">${size}</set><set name="challenge">${challenge}</set></setters>
  </element>`;

const CONTENT = parseElementsFile(`<elements>
  ${spell("Read Tides", 1, "true")}
  ${spell("Salt Spray", 1, "false")}
  ${spell("Chart Stars", 2, "True")}
  ${creature("Marsh Imp", "Fiend (Devil)", "Tiny", "1")}
  ${creature("Reef Cat", "Beast", "Medium", "1/4")}
  ${creature("Reef Ox", "Beast", "Large", "1/4")}
  ${creature("Tide Bear", "Beast", "Medium", "2")}
</elements>`, "sample.xml");

const offered = (type: string, filter: string): string[] =>
  CONTENT.filter((element) => element.identity.type === type && matchesSupports(filter, element)).map((element) => element.identity.name);

describe("a filter that names a fact", () => {
  it("offers rituals", () => {
    expect(offered("Spell", "Ritual,1,Wizard")).toEqual(["Read Tides"]);
    expect(offered("Spell", "Ritual")).toEqual(["Read Tides", "Chart Stars"]);
    expect(offered("Spell", "!Ritual")).toEqual(["Salt Spray"]);
  });

  it("offers creatures by type, size and challenge", () => {
    expect(offered("Companion", "Beast,(Tiny||Small||Medium),(1/4||1/8||0)")).toEqual(["Reef Cat"]);
    expect(offered("Companion", "Fiend||Large")).toEqual(["Marsh Imp", "Reef Ox"]);
  });
});
