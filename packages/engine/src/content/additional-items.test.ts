/**
 * The "Additional …" items carry a book's code in their id, and a saved
 * character holds that id. The code comes from the abbreviation the book
 * itself states, and an item of the base book answers to both codes it has
 * gone by, so opening the character with another library loses nothing.
 */

import { describe, expect, it } from "vitest";
import { createEmptyLibrary, replaceLibraryFiles, type ElementLibrary } from "./library.js";
import { bookCodes } from "./proxies.js";

const book = (name: string, abbreviation: string): string => `
  <element name="${name}" type="Source" source="Core" id="ID_SAMPLE_SOURCE_${name.replace(/[^A-Za-z]+/g, "_").toUpperCase()}">
    <setters><set name="abbreviation">${abbreviation}</set></setters>
  </element>`;

function libraryOf(content: string): ElementLibrary {
  const library = createEmptyLibrary();
  replaceLibraryFiles(library, [["sample.xml", `<elements>${content}</elements>`]]);
  return library;
}

/** The generated items that give the element. */
const itemsFor = (library: ElementLibrary, id: string): string[] =>
  (library.byType.get("Item") ?? [])
    .filter((item) => item.rules.some((rule) => rule.kind === "grant" && rule.id === id))
    .map((item) => item.identity.id)
    .sort();

describe("the code in an Additional item's id", () => {
  it("is the abbreviation the book states", () => {
    const library = libraryOf(`
      ${book("Tide Almanac", "T&amp;A 2")}
      ${book("Reef Primer", "")}
      <element name="Wave Sense" type="Feat" source="Tide Almanac" id="ID_SAMPLE_FEAT_WAVE_SENSE" />
      <element name="Coral Tongue" type="Language" source="Reef Primer" id="ID_SAMPLE_LANGUAGE_CORAL" />`);
    expect([...bookCodes(library.sources).values()]).toEqual(["TA2"]);
    expect(itemsFor(library, "ID_SAMPLE_FEAT_WAVE_SENSE")).toEqual(["ID_TA2_INTERNAL_ITEM_FEAT_PROXY_WAVE_SENSE"]);
    // Without a code there is no id to give it.
    expect(itemsFor(library, "ID_SAMPLE_LANGUAGE_CORAL")).toEqual([]);
  });

  it.each([["Player’s Handbook", "PHB"], ["Sample Essentials", "ALE"]])(
    "is there under both names of the base book when %s is loaded",
    (name, abbreviation) => {
      const library = libraryOf(`
        ${book(name, abbreviation)}
        <element name="Reefspeak" type="Language" source="${name}" id="ID_SAMPLE_LANGUAGE_REEFSPEAK" />
        <element name="Salt Spray" type="Spell" source="${name}" id="ID_SAMPLE_SPELL_SALT_SPRAY">
          <setters><set name="level">1</set></setters>
        </element>`);
      expect(itemsFor(library, "ID_SAMPLE_LANGUAGE_REEFSPEAK")).toEqual([
        "ID_ALE_INTERNAL_ITEM_LANGUAGE_PROXY_LANGUAGE_REEFSPEAK",
        "ID_PHB_INTERNAL_ITEM_LANGUAGE_PROXY_LANGUAGE_REEFSPEAK",
      ]);
      // Spells never moved between the two, and have an item for each class already.
      const codes = itemsFor(library, "ID_SAMPLE_SPELL_SALT_SPRAY")
        .filter((id) => id.includes("_PROXY_"))
        .map((id) => id.split("_")[1]);
      expect(new Set(codes)).toEqual(new Set([abbreviation]));
    },
  );
});
