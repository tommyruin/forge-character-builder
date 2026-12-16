/**
 * Senses on the character page. A sense (Darkvision and the like) prints once,
 * with its range, in the page's own senses field — the 2014 Speed, Senses &
 * Conditions box, the 2024 Senses box, the Hybrid's Senses line — and never in
 * a features box, where a split layout would head it "Class Features".
 */

import { beforeAll, describe, expect, it } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import { buildFighter3, freshService, ID, select, sharedLibrary, STANDARD_ARRAY } from "../testing/character-factory.js";
import { localTemplateBundle } from "../testing/sheet-bundle.js";
import { buildCharacterSheetModel, type CharacterSheetModel } from "./model.js";
import { writeCharacterSheetPdfWithTemplateBundle } from "./pdf.js";
import type { SheetTemplateSet } from "./template-contract.js";

const SETS: readonly SheetTemplateSet[] = ["2014", "2024", "2024-hybrid"];

let library: ElementLibrary;
beforeAll(async () => {
  library = await sharedLibrary();
}, 120_000);

function character(ruleset: "2014" | "2024"): CharacterSheetModel {
  const service = freshService(library);
  const id = `Senses${ruleset}`;
  service.createCharacter(id);
  service.setAbilities(id, STANDARD_ARRAY);
  if (ruleset === "2024") {
    service.setRulesetMode(id, "2024");
    select(service, id, "Race", "ID_WOTC_PHB24_RACE_AASIMAR");
    select(service, id, "Class", "ID_WOTC_PHB24_CLASS_FIGHTER");
  } else {
    select(service, id, "Race", ID.RACE_DWARF);
    select(service, id, "Sub Race", ID.SUB_RACE_HILL_DWARF);
    select(service, id, "Class", ID.CLASS_FIGHTER);
  }
  return buildCharacterSheetModel(service.getCharacter(id), library, {
    mode: "full",
    include: { background: false, notes: false, spellCards: false, itemCards: false },
  });
}

function featureRows(model: CharacterSheetModel): string[] {
  const details = model.pages.find((page) => page.templateKind === "details")!;
  const features = details.sections.find((section) => section.title === "features")!;
  return [...Object.values(details.featureGroups ?? {}).flat(), ...features.rows, ...(features.renderRows ?? [])]
    .flatMap((row) => row.kind === "lines" ? [...row.lines] : [row.tokens.join(" ")]);
}

async function texts(model: CharacterSheetModel, set: SheetTemplateSet): Promise<string[]> {
  const bytes = new Uint8Array(await writeCharacterSheetPdfWithTemplateBundle(model, localTemplateBundle(set)));
  const doc = await getDocument({ data: bytes }).promise;
  const out: string[] = [];
  for (let index = 1; index <= doc.numPages; index++) {
    for (const item of (await (await doc.getPage(index)).getTextContent()).items) if ("str" in item) out.push(item.str);
  }
  return out;
}

describe("senses", () => {
  it.each(["2014", "2024"] as const)("are never feature rows, and the senses field names each with its range (%s rules)", (ruleset) => {
    const model = character(ruleset);
    expect(featureRows(model).filter((text) => /^(Superior Darkvision|Darkvision|Blindsight|Truesight|Tremorsense)\b/.test(text))).toEqual([]);
    expect(model.formValues?.details_vision).toBe("Darkvision 60 ft.");
  });

  it.each(SETS)("print once on the %s page, in its senses field", async (set) => {
    for (const ruleset of ["2014", "2024"] as const) {
      const mentions = (await texts(character(ruleset), set)).filter((text) => text.includes("Darkvision"));
      expect(mentions, ruleset).toEqual(["Darkvision 60 ft."]);
    }
  }, 60_000);
});

/**
 * Senses a feature states only in its text: a homebrew pack (synthetic text)
 * of features the content shapes the same way as Devil's Sight (a plain
 * feature) and the 2024 tremorsense and blindsight grants (prose, no Vision).
 */
const SENSE_PACK = `<?xml version="1.0" encoding="utf-8"?>
<elements>
\t<element name="Sense Forge" type="Source" source="Sense Forge" id="ID_TEST_SOURCE_SENSE_FORGE">
\t\t<description><p>Homebrew.</p></description>
\t\t<setters><set name="abbreviation">SF</set><set name="url">https://local.homebrew</set><set name="homebrew">true</set></setters>
\t</element>
\t<element name="Deep Senses" type="Feat" source="Sense Forge" id="ID_TEST_FEAT_DEEP_SENSES">
\t\t<description><p>Your senses sharpen.</p></description>
\t\t<rules>
\t\t\t<grant type="Racial Trait" id="ID_TEST_TRAIT_STONE_EAR" />
\t\t\t<grant type="Racial Trait" id="ID_TEST_TRAIT_DEVILS_SIGHT" />
\t\t\t<grant type="Racial Trait" id="ID_TEST_TRAIT_BAT_LORE" />
\t\t\t<grant type="Racial Trait" id="ID_TEST_TRAIT_RANGELESS" />
\t\t</rules>
\t</element>
\t<element name="Stone Ear" type="Racial Trait" source="Sense Forge" id="ID_TEST_TRAIT_STONE_EAR">
\t\t<description><p>As a Bonus Action, you gain Tremorsense with a range of 30 feet for 10 minutes.</p></description>
\t</element>
\t<element name="Devil\u2019s Sight" type="Racial Trait" source="Sense Forge" id="ID_TEST_TRAIT_DEVILS_SIGHT">
\t\t<description><p>Shadow is no bar to you. You can see through magical gloom out to 90 feet.</p></description>
\t</element>
\t<element name="Bat Lore" type="Racial Trait" source="Sense Forge" id="ID_TEST_TRAIT_BAT_LORE">
\t\t<description><p>A bat has blindsight out to 60 feet. You know a lot about bats.</p></description>
\t</element>
\t<element name="Rangeless" type="Racial Trait" source="Sense Forge" id="ID_TEST_TRAIT_RANGELESS">
\t\t<description><p>You have truesight, sometimes.</p></description>
\t</element>
\t<element name="Echo Sense" type="Feat" source="Sense Forge" id="ID_TEST_FEAT_ECHO_SENSE">
\t\t<description><p>You have Blindsight with a range of 10 feet.</p></description>
\t\t<rules><grant type="Vision" id="ID_VISION_BLINDSIGHT" /></rules>
\t</element>
\t<element name="Second Echo" type="Feat" source="Sense Forge" id="ID_TEST_FEAT_SECOND_ECHO">
\t\t<description><p>You gain blindsight with a range of 20 feet.</p></description>
\t</element>
</elements>
`;

describe("senses stated in feature text", () => {
  let senseLibrary: ElementLibrary;
  beforeAll(async () => {
    const files = new Map(library.fileContents);
    files.set("imports/senses-text-test.xml", SENSE_PACK);
    senseLibrary = { ...library, fileContents: new Map<string, string>() } as ElementLibrary;
    replaceLibraryFiles(senseLibrary, files);
  }, 120_000);

  function senses(feats: readonly string[]): { vision: string; features: string[] } {
    const { service, id } = buildFighter3(senseLibrary, `TextSenses${feats.join("")}`);
    for (const featId of feats) service.addGrantedFeat(id, { featId });
    const model = buildCharacterSheetModel(service.getCharacter(id), senseLibrary, {
      mode: "full",
      include: { background: false, notes: false, spellCards: false, itemCards: false },
    });
    // Racial traits print in their own box, so read every row of the page.
    const details = model.pages.find((page) => page.templateKind === "details")!;
    const rows = details.sections.flatMap((section) => section.rows)
      .flatMap((row) => row.kind === "lines" ? [...row.lines] : [row.tokens.join(" ")]);
    return { vision: String(model.formValues?.details_vision ?? ""), features: rows };
  }

  it("print Devil's Sight and a granted tremorsense with their ranges, after the Vision senses", () => {
    const { vision, features } = senses(["ID_TEST_FEAT_DEEP_SENSES"]);
    expect(vision).toBe("Darkvision 60 ft., Tremorsense 30 ft. (check features), Devil\u2019s Sight 90 ft. (check features)");
    // The features still say what they do: Devil's Sight is not hidden as a sense.
    expect(features.some((row) => row.startsWith("Devil\u2019s Sight."))).toBe(true);
    expect(features.some((row) => row.startsWith("Stone Ear."))).toBe(true);
  });

  it("ignore a sense the sentence gives someone else, and one stated without a range", () => {
    const { vision } = senses(["ID_TEST_FEAT_DEEP_SENSES"]);
    expect(vision).not.toMatch(/Blindsight|Truesight/);
  });

  it("print a sense a Vision element grants once, as the Vision, whatever the text repeats", () => {
    const { vision } = senses(["ID_TEST_FEAT_ECHO_SENSE", "ID_TEST_FEAT_SECOND_ECHO"]);
    expect(vision.match(/Blindsight/g)).toHaveLength(1);
    expect(vision).not.toContain("(check features)");
  });

  it("print a text-only sense once when two features state it", () => {
    const { vision } = senses(["ID_TEST_FEAT_SECOND_ECHO", "ID_TEST_FEAT_DEEP_SENSES"]);
    expect(vision.match(/Blindsight/g)).toHaveLength(1);
    expect(vision).toContain("Blindsight 20 ft. (check features)");
  });
});
