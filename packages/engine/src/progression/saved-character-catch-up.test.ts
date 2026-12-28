/**
 * A saved character holds what its content granted as the file was written.
 * Opened with newer content, it gains what its features and picks have come to
 * grant, at the levels it has, and can lose those levels again.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { CharacterService } from "../character/service.js";
import type { RegisteredElement } from "../character/state.js";
import { replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import { pendingSelectionRules } from "../selection/selection.js";
import { buildFighter3, freshService, sharedLibrary } from "../testing/character-factory.js";

const GUARD = "ID_TEST_ARCHETYPE_LANTERN_GUARD";
const feature = (name: string): string => `ID_TEST_ARCHETYPE_FEATURE_LANTERN_${name.toUpperCase()}`;

// Invented content. The rules are not in level order, and one asks for a level
// below the one at which a fighter chooses.
const RULES = `<rules>
      <grant type="Archetype Feature" id="${feature("Beacon")}" level="7" />
      <grant type="Archetype Feature" id="${feature("Wick")}" level="2" />
      <grant type="Archetype Feature" id="${feature("Glow")}" level="3" />
      <grant type="Archetype Feature" id="${feature("Dawn")}" level="10" />
      <grant type="Archetype Feature" id="${feature("Oil")}" level="5" />
    </rules>`;
const pack = (rules: string): string => `<?xml version="1.0" encoding="utf-8"?>
<elements>
  <element name="Lantern Guard" type="Archetype" source="Catch-up Test" id="${GUARD}">
    <supports>Martial Archetype</supports>
    ${rules}
  </element>
  ${["Beacon", "Wick", "Dawn", "Oil"].map((name) => `<element name="${name}" type="Archetype Feature" source="Catch-up Test" id="${feature(name)}" />`).join("\n  ")}
  <element name="Glow" type="Archetype Feature" source="Catch-up Test" id="${feature("Glow")}">
    <rules><select type="Language" name="Glow tongue" level="3" /></rules>
  </element>
</elements>`;

let earlier: ElementLibrary;
let newer: ElementLibrary;
beforeAll(async () => {
  const base = await sharedLibrary();
  const having = (rules: string): ElementLibrary => {
    const library = { ...base, fileContents: new Map<string, string>() } as ElementLibrary;
    replaceLibraryFiles(library, new Map([...(base.fileContents ?? []), ["imports/catch-up-test.xml", pack(rules)]]));
    return library;
  };
  earlier = having("");
  newer = having(RULES);
}, 120_000);

const id = "Keeper";

/** A fighter of level 8 who chose the Lantern Guard after gaining the levels, saved. */
function saved(library: ElementLibrary): string {
  const { service } = buildFighter3(library, id);
  service.levelUpTo(id, { level: 8 });
  const rule = pendingSelectionRules(service.getCharacter(id)).find(({ type }) => type === "Archetype")!;
  service.setSelection(id, rule.identifier, GUARD);
  return service.exportCharacterXml(id);
}

function open(library: ElementLibrary, xml: string): CharacterService {
  const service = freshService(library);
  service.importCharacterXml(id, xml);
  return service;
}

/** The Lantern Guard's features the character has, in the order of its tree. */
function features(service: CharacterService): string[] {
  const names: string[] = [];
  const walk = (nodes: RegisteredElement[]): void => {
    for (const node of nodes) {
      if (node.id.startsWith(feature(""))) names.push(node.name);
      walk(node.children);
    }
  };
  walk(service.getCharacter(id).elements);
  const sum = service.getCharacter(id).sum.elements.filter((entry) => entry.id.startsWith(feature("")));
  expect(sum.map((entry) => entry.id).sort()).toEqual(names.map(feature).sort());
  return names;
}

const glowTongue = (service: CharacterService): number =>
  pendingSelectionRules(service.getCharacter(id)).filter((rule) => rule.name === "Glow tongue").length;

/** The features left at each level on the way down to 1. */
function takenBack(service: CharacterService): Record<number, string[]> {
  const left: Record<number, string[]> = {};
  while (service.getCharacter(id).level > 1) {
    service.levelDown(id);
    left[service.getCharacter(id).level] = features(service).sort();
  }
  return left;
}

const LEFT = {
  7: ["Beacon", "Glow", "Oil", "Wick"],
  6: ["Glow", "Oil", "Wick"],
  5: ["Glow", "Oil", "Wick"],
  4: ["Glow", "Wick"],
  3: ["Glow", "Wick"],
  2: [],
  1: [],
};

describe("a saved character whose subclass has gained features since", () => {
  it("has those of its levels when opened", () => {
    const xml = saved(earlier);
    expect(features(open(earlier, xml))).toEqual([]);
    const service = open(newer, xml);
    expect(features(service)).toEqual(["Beacon", "Wick", "Glow", "Oil"]);
    expect(glowTongue(service)).toBe(1);
  });

  it("keeps its file until it changes, and then holds them for good", () => {
    const xml = saved(earlier);
    const service = open(newer, xml);
    expect(service.exportCharacterXml(id)).toBe(xml);
    const caughtUp = service.documentOf(id).raw;
    expect(caughtUp).not.toBe(xml);
    expect(open(newer, caughtUp).documentOf(id).raw).toBe(caughtUp);
    service.updateDetails(id, { name: "Lamplighter" });
    expect(service.exportCharacterXml(id)).toContain(feature("Beacon"));
  });

  it("loses them with their levels", () => {
    expect(takenBack(open(newer, saved(earlier)))).toEqual(LEFT);
  });
});

it("takes back every level of a reopened character who chose the subclass late", () => {
  const xml = saved(newer);
  const service = open(newer, xml);
  expect(service.documentOf(id).raw).toBe(xml);
  expect(features(service)).toEqual(["Beacon", "Wick", "Glow", "Oil"]);
  expect(takenBack(service)).toEqual(LEFT);
});
