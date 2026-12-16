/**
 * The species the sheet prints. A sub race prints as the builder names it
 * ("High Elf"); a species whose variety is a lineage or legacy choice (the
 * 2024 shape: a Racial Trait select on the race or on a trait it grants)
 * prints with the chosen option: "Elf (Wood Elf)". Synthetic content only.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import { pendingSelectionRules } from "../selection/selection.js";
import { freshService, ID, ruleOfName, select, sharedLibrary, STANDARD_ARRAY } from "../testing/character-factory.js";
import { buildCharacterSheetModel, speciesDisplay } from "./model.js";

const PACK = `<?xml version="1.0" encoding="utf-8"?>
<elements>
\t<element name="Kin Forge" type="Source" source="Kin Forge" id="ID_TEST_SOURCE_KIN_FORGE">
\t\t<description><p>Homebrew.</p></description>
\t\t<setters><set name="abbreviation">KF</set><set name="url">https://local.homebrew</set><set name="homebrew">true</set></setters>
\t</element>
\t<element name="Glimmerkin" type="Race" source="Kin Forge" id="ID_TEST_RACE_GLIMMERKIN">
\t\t<description><p>Small and shiny.</p></description>
\t\t<rules><grant type="Racial Trait" id="ID_TEST_TRAIT_GLIMMER_LINEAGE" /></rules>
\t</element>
\t<element name="Glimmer Lineage" type="Racial Trait" source="Kin Forge" id="ID_TEST_TRAIT_GLIMMER_LINEAGE">
\t\t<description><p>Pick a glimmer.</p></description>
\t\t<rules><select type="Racial Trait" name="Glimmer Lineage" supports="Glimmer Lineage Test" /></rules>
\t</element>
\t<element name="Dusk Glimmer" type="Racial Trait" source="Kin Forge" id="ID_TEST_TRAIT_DUSK_GLIMMER">
\t\t<supports>Glimmer Lineage Test</supports>
\t\t<description><p>You shine at dusk.</p></description>
\t\t<rules><select type="Racial Trait" name="Spellcasting Ability (Glimmer Lineage)" supports="Glimmer Ability Test" /></rules>
\t</element>
\t<element name="Bright Mind" type="Racial Trait" source="Kin Forge" id="ID_TEST_TRAIT_BRIGHT_MIND">
\t\t<supports>Glimmer Ability Test</supports>
\t\t<description><p>Think brightly.</p></description>
\t</element>
\t<element name="Emberborn" type="Race" source="Kin Forge" id="ID_TEST_RACE_EMBERBORN">
\t\t<description><p>Warm.</p></description>
\t\t<rules>
\t\t\t<select type="Racial Trait" name="Ember Size" supports="Ember Size Test" />
\t\t\t<select type="Racial Trait" name="Ember Heritage" supports="Ember Legacy Test" />
\t\t</rules>
\t</element>
\t<element name="Tall" type="Racial Trait" source="Kin Forge" id="ID_TEST_TRAIT_EMBER_TALL">
\t\t<supports>Ember Size Test</supports>
\t\t<description><p>You are tall.</p></description>
\t</element>
\t<element name="Cinder Legacy" type="Racial Trait" source="Kin Forge" id="ID_TEST_TRAIT_CINDER_LEGACY">
\t\t<supports>Ember Legacy Test</supports>
\t\t<description><p>Ash follows you.</p></description>
\t</element>
</elements>
`;

let library: ElementLibrary;
beforeAll(async () => {
  const base = await sharedLibrary();
  const files = new Map(base.fileContents);
  files.set("imports/species-display-test.xml", PACK);
  library = { ...base, fileContents: new Map<string, string>() } as ElementLibrary;
  replaceLibraryFiles(library, files);
}, 120_000);

function character(raceId: string, choices: Record<string, string>) {
  const service = freshService(library);
  const id = `Species${raceId}${Object.values(choices).join("")}`;
  service.createCharacter(id);
  service.setAbilities(id, STANDARD_ARRAY);
  service.setRulesetMode(id, "2024");
  select(service, id, "Race", raceId);
  for (const [rule, option] of Object.entries(choices)) {
    service.setSelection(id, ruleOfName(pendingSelectionRules(service.getCharacter(id)), rule).identifier, option);
  }
  select(service, id, "Class", "ID_WOTC_PHB24_CLASS_FIGHTER");
  return service.getCharacter(id);
}

describe("species on the sheet", () => {
  it("adds the lineage chosen on a trait the race grants, and every identity field agrees", () => {
    const state = character("ID_TEST_RACE_GLIMMERKIN", {
      "Glimmer Lineage": "ID_TEST_TRAIT_DUSK_GLIMMER",
      "Spellcasting Ability (Glimmer Lineage)": "ID_TEST_TRAIT_BRIGHT_MIND",
    });
    expect(state.race).toBe("Glimmerkin");
    expect(speciesDisplay(state, library)).toBe("Glimmerkin (Dusk Glimmer)");
    const values = buildCharacterSheetModel(state, library, { mode: "lite" }).formValues ?? {};
    expect(values["details_species"]).toBe("Glimmerkin (Dusk Glimmer)");
    expect(values["Race "]).toBe("Glimmerkin (Dusk Glimmer)");
    expect(String(values["details_build"])).toMatch(/^Level 1 Glimmerkin \(Dusk Glimmer\) /);
    // Print-only: the character's own race is untouched.
    expect(state.race).toBe("Glimmerkin");
  });

  it("adds a legacy chosen on the race itself, found by its select's supports, and skips other choices", () => {
    const state = character("ID_TEST_RACE_EMBERBORN", {
      "Ember Size": "ID_TEST_TRAIT_EMBER_TALL",
      "Ember Heritage": "ID_TEST_TRAIT_CINDER_LEGACY",
    });
    expect(speciesDisplay(state, library)).toBe("Emberborn (Cinder Legacy)");
  });

  it("prints the race alone while the lineage is unchosen", () => {
    expect(speciesDisplay(character("ID_TEST_RACE_EMBERBORN", { "Ember Size": "ID_TEST_TRAIT_EMBER_TALL" }), library)).toBe("Emberborn");
    expect(speciesDisplay(character("ID_TEST_RACE_GLIMMERKIN", {}), library)).toBe("Glimmerkin");
  });

  it("keeps a sub race as the builder names it", () => {
    const service = freshService(library);
    service.createCharacter("SubRace");
    select(service, "SubRace", "Race", ID.RACE_ELF);
    select(service, "SubRace", "Sub Race", ID.SUB_RACE_HIGH_ELF);
    const state = service.getCharacter("SubRace");
    expect(speciesDisplay(state, library)).toBe(state.race);
    expect(state.race).toBe("High Elf");
  });
});
