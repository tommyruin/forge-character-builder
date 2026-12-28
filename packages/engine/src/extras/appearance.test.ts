import { beforeAll, describe, expect, it } from "vitest";
import { type CharacterState } from "../character/state.js";
import { createEmptyLibrary, replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import { buildCharacter, ID } from "../testing/character-factory.js";
import { shippedLibrary } from "../testing/player-library.js";
import { buildAppearanceSuggestions } from "./appearance.js";

/** A species with name lists and one without; the clan list belongs to the first. */
const SPECIES = `<elements>
  <element name="Lister" type="Race" source="Test" id="ID_TEST_RACE_LISTER">
    <setters>
      <set name="names" type="male">Oneway, Twoway , ,Threeway</set>
      <set name="names" type="clan">of Here,of There</set>
      <set name="names-format">{{name}} {{clan}}</set>
    </setters>
  </element>
  <element name="Plain" type="Race" source="Test" id="ID_TEST_RACE_PLAIN">
    <setters><set name="names" type="clan">of Nowhere</set></setters>
  </element>
</elements>`;

const withRace = (id: string): CharacterState =>
  ({ elements: [{ type: "Race", requiredLevel: 1, registered: id, children: [] }] }) as unknown as CharacterState;
const NOBODY = { elements: [] } as unknown as CharacterState;

let library: ElementLibrary;
const species = createEmptyLibrary();

beforeAll(async () => {
  library = await shippedLibrary();
  replaceLibraryFiles(species, new Map([["species.xml", SPECIES]]));
}, 120000);

const inches = (height: string | null): number => {
  const match = /^(\d+)'(\d+)"$/.exec(height ?? "");
  expect(match, String(height)).not.toBeNull();
  return Number(match![1]) * 12 + Number(match![2]);
};
const pounds = (weight: string | null): number => Number(/^(\d+) lb\.$/.exec(weight ?? "")?.[1]);

describe("appearance suggestions", () => {
  it("takes a weight modifier that is a plain number as that number", () => {
    // The gnome is 3'0" and 34 lb. before the roll, and its weight modifier is
    // 1: every inch rolled adds a pound.
    const { state } = buildCharacter(library, {
      id: "GnomeLooks",
      raceId: "ID_RACE_GNOME",
      subRaceId: "ID_SUB_RACE_ROCK_GNOME",
      classId: ID.CLASS_WIZARD,
    });
    for (const seed of [7, 42, 1001]) {
      const suggestion = buildAppearanceSuggestions(state, library, seed);
      expect(suggestion.heightWeightFromRace).toBe(true);
      const rolled = inches(suggestion.height) - 36;
      expect(rolled).toBeGreaterThanOrEqual(1);
      expect(rolled).toBeLessThanOrEqual(12);
      expect(pounds(suggestion.weight)).toBe(34 + rolled);
    }
  });

  it("rolls the dice of a race that has them", () => {
    const { state } = buildCharacter(library, { id: "DwarfLooks", classId: ID.CLASS_FIGHTER });
    const suggestions = Array.from({ length: 30 }, (_, seed) => buildAppearanceSuggestions(state, library, seed));
    for (const { height, weight, heightWeightFromRace } of suggestions) {
      expect(heightWeightFromRace).toBe(true);
      // Between 4 and 5 feet, as the rules describe a dwarf.
      expect(inches(height)).toBeGreaterThanOrEqual(48);
      expect(inches(height)).toBeLessThanOrEqual(60);
      expect(pounds(weight)).toBeGreaterThan(120);
    }
    expect(new Set(suggestions.map(({ weight }) => weight)).size).toBeGreaterThan(5);
  });

  it("names a character from the lists of its species, and says so", () => {
    const names = Array.from({ length: 40 }, (_, seed) => buildAppearanceSuggestions(withRace("ID_TEST_RACE_LISTER"), species, seed));
    expect(names.every(({ nameFromRace }) => nameFromRace)).toBe(true);
    expect(new Set(names.map(({ name }) => name.split(" ")[0]))).toEqual(new Set(["Oneway", "Twoway", "Threeway"]));
    expect(names.every(({ name }) => /^\w+ of (Here|There)$/.test(name))).toBe(true);
  });

  it("offers a general name when the species has no list, and says so", () => {
    for (const state of [withRace("ID_TEST_RACE_PLAIN"), NOBODY]) {
      const names = Array.from({ length: 40 }, (_, seed) => buildAppearanceSuggestions(state, species, seed));
      expect(names.some(({ nameFromRace }) => nameFromRace)).toBe(false);
      expect(names.every(({ height, weight }) => height === null && weight === null)).toBe(true);
      expect(names.every(({ name }) => /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(name))).toBe(true);
      expect(new Set(names.map(({ name }) => name)).size).toBeGreaterThan(25);
    }
  });

  it("answers without a seed, and turns away one outside the range", () => {
    expect(buildAppearanceSuggestions(NOBODY, species, null)).toMatchObject({ nameFromRace: false, height: null, raceName: null });
    expect(() => buildAppearanceSuggestions(NOBODY, species, 2 ** 31)).toThrow(/int32/);
    expect(() => buildAppearanceSuggestions(NOBODY, species, 1.5)).toThrow(/int32/);
  });
});
