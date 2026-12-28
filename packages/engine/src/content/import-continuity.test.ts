/**
 * A character saved before an import is the same character after it. The
 * characters here are built on the bundled content, saved, and opened again
 * with the public elements repository imported over it: every number, every
 * element they have and every choice left open must be what it was. What the
 * repository adds to a proficiency they have is theirs too.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { buildLoadIssues } from "../character/options.js";
import { pendingSelectionRules } from "../selection/selection.js";
import { archetypesOf, BUILD_ID, fillChoices, openSaved, savedBuild, startBuild, wear, type CharacterFacts } from "../testing/build-sweep.js";
import { buildCharacter, freshService, ID } from "../testing/character-factory.js";
import { importedLibrary, shippedLibrary } from "../testing/player-library.js";
import { turn } from "../testing/turn.js";
import type { ElementLibrary } from "./library.js";

const LEVELS = [1, 5, 20];

interface Saved {
  name: string;
  xml: string;
}

/** Every bundled class at each level, the bundled species, backgrounds and subclasses taking turns. */
async function savedCharacters(library: ElementLibrary): Promise<Saved[]> {
  const saved: Saved[] = [];
  for (const { identity } of library.byType.get("Class")!) {
    const edition = library.ruleset.get(identity.id);
    const origins = (type: string) =>
      library.byType.get(type)!.filter((element) => library.ruleset.get(element.identity.id) === edition);
    const archetypes = archetypesOf(library, identity.id);
    for (const level of LEVELS) {
      await turn();
      const count = saved.length;
      const inTurn = <T>(list: readonly T[]): T => list[count % list.length]!;
      const race = inTurn(origins("Race")).identity;
      const background = inTurn(origins("Background")).identity;
      const start = { classId: identity.id, raceId: race.id, backgroundId: background.id, level };
      saved.push({
        name: `${race.name} ${identity.name} (${edition}), level ${level}`,
        xml: savedBuild(library, level < 5 ? start : { ...start, archetypeId: inTurn(archetypes).id }, count * 5),
      });
    }
  }
  return saved;
}

/** What an import adds: its armor and weapons, to the proficiencies that cover them, and markers of its own. */
const ADDED = [
  /^ID_SCAG_PROFICIENCY_ARMOR_PROFICIENCY_SPIKED_ARMOR$/,
  /^ID_WOTC_ERLW_WEAPON_PROFICIENCY_DOUBLE_BLADED_SCIMITAR$/,
  /^ID_WOTC_DMG24_PROFICIENCY_WEAPON_PROFICIENCY_/,
  /^ID_INTERNAL_PROFICIENCY_(?:SKILL|TOOL)_EXPERTISE_/,
  /^ID_INTERNAL_GRANTS_ABILITY_SCORE_MAXIMUM_OVER_20$/,
];

/** Everything that differs, as "what: before, after". */
function changes(before: CharacterFacts, after: CharacterFacts): string[] {
  const out: string[] = [];
  const compare = (what: string, one: Map<string, unknown>, other: Map<string, unknown>): void => {
    for (const key of new Set([...one.keys(), ...other.keys()])) {
      if (one.get(key) !== other.get(key)) out.push(`${what} ${key}: ${one.get(key) ?? "none"}, then ${other.get(key) ?? "none"}`);
    }
  };
  const counted = (list: readonly string[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const entry of list) counts.set(entry, (counts.get(entry) ?? 0) + 1);
    return counts;
  };
  compare("number", new Map(Object.entries(before.numbers)), new Map(Object.entries(after.numbers)));
  const added = new Set(after.elements.filter((id) => !before.elements.includes(id) && ADDED.some((known) => known.test(id))));
  compare("element", counted(before.elements), counted(after.elements.filter((id) => !added.has(id))));
  compare("open choice", counted(before.open), counted(after.open));
  return out;
}

let shipped: ElementLibrary;
let imported: ElementLibrary;
beforeAll(async () => {
  [shipped, imported] = await Promise.all([shippedLibrary(), importedLibrary()]);
}, 60_000);

it("changes nothing about a saved character", async () => {
  const characters = await savedCharacters(shipped);
  expect(characters.length).toBeGreaterThanOrEqual(72);
  const found = new Map<string, string>();
  for (const { name, xml } of characters) {
    await turn();
    for (const change of changes(openSaved(shipped, xml), openSaved(imported, xml))) found.set(change, name);
  }
  expect([...found]).toEqual([]);
}, 180_000);

/** Magic items an import does change, and how. */
const CHANGED_ITEMS: Readonly<Record<string, readonly string[]>> = {
  // The repository's entry grants ordinary Darkvision where the text says 1 foot.
  ID_WOTC_DMG24_MAGIC_ITEM_EYES_OF_MINUTE_SEEING: ["number darkvision:range: 1, then 60", "element ID_VISION_DARKVISION: none, then 1"],
};

it.each([
  ["2014", "ID_WOTC_PHB_CLASS_FIGHTER"],
  ["2024", "ID_WOTC_PHB24_CLASS_FIGHTER"],
])("changes nothing about a saved %s character who wears a magic item", async (edition, classId) => {
  const service = startBuild(shipped, { classId, level: 5 });
  fillChoices(service, shipped);
  const items = shipped.byType.get("Magic Item")!.map(({ identity }) => identity.id).filter((id) => shipped.ruleset.get(id) === edition);
  expect(items.length).toBeGreaterThan(340);
  const found: Record<string, string[]> = {};
  for (const id of items) {
    await turn();
    const { identifier } = wear(service, id);
    const xml = service.exportCharacterXml(BUILD_ID);
    const changed = changes(openSaved(shipped, xml), openSaved(imported, xml));
    if (changed.length > 0) found[id] = changed;
    service.removeItem(BUILD_ID, identifier);
  }
  expect(found).toEqual(Object.fromEntries(Object.entries(CHANGED_ITEMS).filter(([id]) => items.includes(id))));
}, 120_000);

// A saved character names what it has by id.
it("keeps every bundled entry", () => {
  expect([...shipped.byId.keys()].filter((id) => !imported.byId.has(id))).toEqual([]);
});

describe("an Additional Proficiency", () => {
  const FIGHTER = { classId: "ID_WOTC_PHB_CLASS_FIGHTER", level: 1 };
  const arcana = (library: ElementLibrary, xml: string): number | undefined => openSaved(library, xml).numbers["arcana:proficiency"];

  it.each(["PHB", "ALE"])("counts with either library, saved under the code %s", (code) => {
    const itemId = `ID_${code}_INTERNAL_ITEM_PROFICIENCY_PROXY_PROFICIENCY_SKILL_ARCANA`;
    for (const savedWith of [shipped, imported]) {
      const without = savedBuild(savedWith, FIGHTER, 0);
      const xml = savedBuild(savedWith, { ...FIGHTER, itemId }, 0);
      expect(arcana(savedWith, without) ?? 0).toBe(0);
      expect([arcana(shipped, xml), arcana(imported, xml)]).toEqual([2, 2]);
    }
  });
});

// The bundled content holds what the System Reference Documents hold. A pick
// from outside them stays in the saved file, whoever opens it.
describe("a pick that only the repository has", () => {
  const UNDERDARK = "ID_WOTC_CLASSFEATURE_RANGER_NATURAL_EXPLORER_FT_UNDERDARK";

  const ranger = (): { id: string; xml: string } => {
    const { service, id } = buildCharacter(imported, { id: "Terrain", classId: ID.CLASS_RANGER });
    const terrain = pendingSelectionRules(service.getCharacter(id)).find((rule) => rule.name === "Favored Terrain")!;
    service.setSelection(id, terrain.identifier, UNDERDARK);
    return { id, xml: service.exportCharacterXml(id) };
  };
  const open = (library: ElementLibrary, { id, xml }: { id: string; xml: string }) => {
    const service = freshService(library);
    service.importCharacterXml(id, xml);
    const missing = (): (string | null)[] => buildLoadIssues(service.getCharacter(id), library)
      .filter((issue) => issue.kind === "selectionInvalidated")
      .map((issue) => issue.previousElementId);
    const terrain = () => service.getCharacterDetail(id).selectionRules.find((rule) => rule.name === "Favored Terrain")!;
    return { service, missing, terrain };
  };

  it("is asked for again without the import and is back with it, the file unchanged", () => {
    const saved = ranger();
    for (const [library, lost] of [[shipped, [UNDERDARK]], [imported, []]] as const) {
      const opened = open(library, saved);
      expect(opened.missing()).toEqual(lost);
      expect(opened.service.exportCharacterXml(saved.id)).toBe(saved.xml);
    }
  });

  // The page tells a missing pick from a made one by its id without a name.
  it("outlasts edits made without the import, and is named only with it", () => {
    const saved = ranger();
    const { service, missing, terrain } = open(shipped, saved);
    service.levelUp(saved.id);
    service.addItem(saved.id, { itemId: "ID_WOTC_PHB_ITEM_BACKPACK", amount: 1, baseElementId: null });
    expect(missing()).toEqual([UNDERDARK]);
    expect(terrain()).toMatchObject({ selectedElementIds: [UNDERDARK], selectedElementNames: [null], wasInvalidated: true });
    const back = open(imported, { id: saved.id, xml: service.exportCharacterXml(saved.id) });
    expect(back.missing()).toEqual([]);
    expect(back.terrain()).toMatchObject({ selectedElementNames: ["Underdark"], wasInvalidated: false });
  });

  it("leaves the file when the player picks another or clears it", () => {
    for (const settle of ["pick", "clear"] as const) {
      const saved = ranger();
      const { service, missing, terrain } = open(shipped, saved);
      if (settle === "pick") service.setSelection(saved.id, terrain().identifier, "ID_WOTC_CLASSFEATURE_RANGER_NATURAL_EXPLORER_FT_ARCTIC");
      else service.clearSelection(saved.id, terrain().identifier, 1);
      expect(missing()).toEqual([]);
      expect(service.exportCharacterXml(saved.id)).not.toContain(UNDERDARK);
    }
  });
});
