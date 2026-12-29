import { beforeAll, describe, expect, it } from "vitest";
import { replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import { pendingSelectionRules } from "../selection/selection.js";
import { freshService, ID, ruleOfType, select, STANDARD_ARRAY } from "../testing/character-factory.js";
import { buildShippedLibrary } from "../testing/player-library.js";
import { OPTION_AVERAGE_HP } from "./leveling.js";

const id = "Starter";
const cleric = "ID_WOTC_PHB_MULTICLASS_CLERIC";
const slots = "ID_INTERNAL_GRANT_MULTICLASS_SPELLCASTING_SLOTS_FULL";
const smith = "ID_TEST_MULTICLASS_SMITH";
const brewer = "ID_TEST_MULTICLASS_BREWER";
let library: ElementLibrary;

beforeAll(async () => {
  library = await buildShippedLibrary();
  const files = new Map(library.fileContents);
  files.set("imports/test-classes.xml", `<elements>
    <element type="Race" name="Chalkling" source="Test" id="ID_TEST_CHALKLING">
      <rules><grant type="Race Feature" id="ID_TEST_CHALK" level="2" /></rules>
    </element>
    <element type="Race Feature" name="Chalk" source="Test" id="ID_TEST_CHALK" />
    <element type="Class" name="Smith" source="Test" id="ID_TEST_CLASS_SMITH">
      <setters><set name="hd">d8</set></setters>
      <rules><grant type="Class Feature" id="ID_TEST_FORGE" level="2" /></rules>
      <multiclass id="${smith}"><rules /></multiclass>
    </element>
    <element type="Class" name="Brewer" source="Test" id="ID_TEST_CLASS_BREWER">
      <setters><set name="hd">d6</set></setters>
      <multiclass id="${brewer}"><rules><grant type="Class Feature" id="ID_TEST_BREW" /></rules></multiclass>
    </element>
    <element type="Class Feature" name="Forge" source="Test" id="ID_TEST_FORGE" />
    <element type="Class Feature" name="Brew" source="Test" id="ID_TEST_BREW" />
  </elements>`);
  replaceLibraryFiles(library, files);
}, 60_000);

function fighter() {
  const service = freshService(library);
  service.createCharacter(id);
  service.setAbilities(id, { ...STANDARD_ARRAY, constitution: 10, wisdom: 14 });
  service.setRulesetMode(id, "2014");
  select(service, id, "Class", ID.CLASS_FIGHTER);
  service.setCharacterOption(id, { optionId: ID.OPTION_MULTICLASS, enabled: true });
  return service;
}

function reopen(xml: string) {
  const service = freshService(library);
  service.importCharacterXml(id, xml);
  expect(service.exportCharacterXml(id)).toBe(xml);
  return service;
}

describe("starting a second class", () => {
  it.each(["convert", "replace"])("can %s a level with Cleric, save at once and take it back on reopening", (mode) => {
    const service = fighter();
    if (mode === "convert") {
      service.levelUp(id);
      service.startMulticlass(id, cleric);
    } else {
      const pending = service.levelUpMode(id, { mode: "new-multiclass" });
      const rule = ruleOfType(pendingSelectionRules(pending), "Multiclass");
      service.setSelection(id, rule.identifier, ID.MULTICLASS_ROGUE);
      service.setSelection(id, rule.identifier, cleric);
    }
    const xml = service.exportCharacterXml(id);
    expect(xml).toContain(slots);
    const opened = reopen(xml);
    expect(opened.getProgression(id).canLevelDown).toBe(true);
    opened.levelDown(id);
    expect(opened.getProgression(id).classes.map((cls) => cls.classId)).toEqual([ID.CLASS_FIGHTER]);
    expect(opened.exportCharacterXml(id)).not.toContain(slots);
  });

  it("recovers the missing slot grant from a save made before the rules were settled", () => {
    const service = fighter();
    service.levelUp(id);
    service.startMulticlass(id, cleric);
    const xml = service.exportCharacterXml(id).replace(new RegExp(`\\s*<element [^>]*id="${slots}"[^>]*/>`, "gu"), "");
    expect(xml).not.toContain(slots);
    const opened = reopen(xml);
    expect(opened.getCharacter(id).sum.elements.some((entry) => entry.id === slots)).toBe(true);
    opened.levelDown(id);
    expect(opened.getCharacter(id).level).toBe(1);
  });

  it("takes back the character-level grant earned when the caster's level was pending", () => {
    const service = fighter();
    select(service, id, "Race", "ID_TEST_CHALKLING");
    service.levelUpMode(id, { mode: "new-multiclass" });
    select(service, id, "Multiclass", cleric);
    const hasGrant = () => service.getCharacter(id).sum.elements.some((entry) => entry.id === "ID_TEST_CHALK");
    expect(hasGrant()).toBe(true);
    service.levelDown(id);
    expect(hasGrant()).toBe(false);
  });

  it("uses a homebrew class's die for average hit points and for checking rolls", () => {
    const service = fighter();
    service.setCharacterOption(id, { optionId: OPTION_AVERAGE_HP, enabled: true });
    service.levelUp(id);
    service.startMulticlass(id, brewer);
    expect(service.getCharacterDetail(id).statistics!.hp).toBe(10 + 4);
    service.levelUpMode(id, { mode: "multiclass", classId: brewer });
    expect(reopen(service.exportCharacterXml(id)).getCharacterDetail(id).statistics!.hp).toBe(10 + 4 + 4);
    service.setCharacterOption(id, { optionId: OPTION_AVERAGE_HP, enabled: false });
    expect(() => service.setHitPointRoll(id, { classId: brewer, classLevel: 1, value: 7 })).toThrow(/d6/u);
  });

  it("keeps an empty first level of a homebrew class ready for its later features", () => {
    const service = fighter();
    service.levelUpMode(id, { mode: "new-multiclass" });
    select(service, id, "Multiclass", smith);
    const opened = reopen(service.exportCharacterXml(id));
    expect(opened.getProgression(id).classes[1]).toMatchObject({ classId: smith, level: 1, hitDie: "d8" });
    opened.levelUpMode(id, { mode: "multiclass", classId: smith });
    expect(opened.exportCharacterXml(id)).toContain("ID_TEST_FORGE");
    opened.levelDown(id);
    expect(opened.exportCharacterXml(id)).not.toContain("ID_TEST_FORGE");
    opened.levelDown(id);
    expect(opened.getCharacter(id).level).toBe(1);
  });
});
