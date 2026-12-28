/**
 * Inside a class only that class's levels count. Whatever order a multiclass
 * character is built in, a subclass gives its later features when its own
 * class gets there, and an option that asks for a level asks for the class's.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { CharacterService } from "../character/service.js";
import { replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import type { SelectRule } from "../content/parser.js";
import { archetypesOf } from "../testing/build-sweep.js";
import { freshService, ID, select } from "../testing/character-factory.js";
import { shippedLibrary } from "../testing/player-library.js";
import { pendingSelectionRules, selectionOptions, selectionRuleChecksum, selectionRuleFor } from "./selection.js";

const GUARD = "ID_TEST_ARCHETYPE_LANTERN_GUARD";
const feature = (name: string): string => `ID_TEST_ARCHETYPE_FEATURE_LANTERN_${name.toUpperCase()}`;
const RACE_HUMAN = "ID_RACE_HUMAN";

// Invented content: a fighter's subclass, with what it gives at each level.
const pack = (oil: number, beacon: number): string => `<?xml version="1.0" encoding="utf-8"?>
<elements>
  <element name="Lantern Guard" type="Archetype" source="Class Level Test" id="${GUARD}">
    <supports>Martial Archetype</supports>
    <rules>
      <grant type="Archetype Feature" id="${feature("Glow")}" level="3" />
      <grant type="Archetype Feature" id="${feature("Oil")}" level="${oil}" />
      <grant type="Archetype Feature" id="${feature("Beacon")}" level="${beacon}" />
      <select type="Language" name="Oil tongue" level="${oil}" />
    </rules>
  </element>
  <element name="Glow" type="Archetype Feature" source="Class Level Test" id="${feature("Glow")}">
    <rules>
      <grant type="Archetype Feature" id="${feature("Glimmer")}" level="${oil}" />
      <select type="Archetype Feature" name="Trick" supports="Lantern Trick" level="3" />
    </rules>
  </element>
  ${["Oil", "Beacon", "Glimmer"].map((name) => `<element name="${name}" type="Archetype Feature" source="Class Level Test" id="${feature(name)}" />`).join("\n  ")}
  ${[["Plain", ""], ["Class", "[level:5]"], ["Character", "[character:5]"], ["Master", "[character:9]"]].map(([name, asks]) => `<element name="${name}" type="Archetype Feature" source="Class Level Test" id="${feature(name!)}"><supports>Lantern Trick</supports>${asks === "" ? "" : `<requirements>${asks}</requirements>`}</element>`).join("\n  ")}
</elements>`;

let shipped: ElementLibrary;
let library: ElementLibrary;
/** The same subclass in a version that gave everything at level 3. */
let earlier: ElementLibrary;
beforeAll(async () => {
  shipped = await shippedLibrary();
  const having = (xml: string): ElementLibrary => {
    const own = { ...shipped, fileContents: new Map<string, string>() } as ElementLibrary;
    replaceLibraryFiles(own, new Map([...(shipped.fileContents ?? []), ["imports/class-level-test.xml", xml]]));
    return own;
  };
  library = having(pack(5, 7));
  earlier = having(pack(3, 3));
}, 60_000);

const id = "Keeper";
type Order = "subclass first" | "subclass last" | "species last" | "a level taken back";
const ORDERS: Order[] = ["subclass first", "subclass last", "species last", "a level taken back"];

interface Build { classId: string; archetypeId: string; raceId: string; secondId: string }
const KEEPER: Build = { classId: ID.CLASS_FIGHTER, archetypeId: GUARD, raceId: RACE_HUMAN, secondId: ID.MULTICLASS_WIZARD };

/** Three levels in the first class and five in the second, with the choices made in the order given. */
function threeAndFive(from: ElementLibrary, build: Build, order: Order): CharacterService {
  const service = freshService(from);
  service.createCharacter(id);
  service.setAbilities(id, { strength: 15, dexterity: 15, constitution: 15, intelligence: 15, wisdom: 15, charisma: 15 });
  if (order !== "species last") select(service, id, "Race", build.raceId);
  select(service, id, "Class", build.classId);
  // The latest level becomes the first one of the second class.
  for (let level = 2; level <= 4; level++) service.levelUp(id);
  if (order !== "subclass last") select(service, id, "Archetype", build.archetypeId);
  service.setCharacterOption(id, { optionId: ID.OPTION_MULTICLASS, enabled: true });
  service.startMulticlass(id, build.secondId);
  const second = { mode: "multiclass", classId: build.secondId } as const;
  for (let level = 2; level <= 5; level++) service.levelUpMode(id, second);
  if (order === "subclass last") select(service, id, "Archetype", build.archetypeId);
  if (order === "species last") select(service, id, "Race", build.raceId);
  if (order === "a level taken back") {
    service.levelUpMode(id, second);
    service.levelDown(id);
  }
  expect(service.getCharacter(id).level).toBe(8);
  return service;
}

const ids = (service: CharacterService): string[] => service.getCharacter(id).sum.elements.map((entry) => entry.id);
const features = (service: CharacterService): string[] =>
  ["Glow", "Oil", "Beacon", "Glimmer"].filter((name) => ids(service).includes(feature(name)));
const open = (service: CharacterService, name: string) =>
  pendingSelectionRules(service.getCharacter(id)).filter((rule) => rule.name === name);

describe("a Fighter 3 / Wizard 5", () => {
  it.each(ORDERS)("has what the subclass gives a level 3 fighter: %s", (order) => {
    const service = threeAndFive(library, KEEPER, order);
    expect(features(service)).toEqual(["Glow"]);
    expect(open(service, "Oil tongue")).toEqual([]);

    // The later ones come with the fighter's own levels.
    for (let level = 4; level <= 5; level++) service.levelUpMode(id, { mode: "main" });
    expect(features(service)).toEqual(["Glow", "Oil", "Glimmer"]);
    expect(open(service, "Oil tongue")).toHaveLength(1);
    service.levelDown(id);
    expect(features(service)).toEqual(["Glow"]);
    expect(open(service, "Oil tongue")).toEqual([]);
  });

  it("is offered what the fighter's levels allow, or the character's where the option names those", () => {
    const service = threeAndFive(library, KEEPER, "subclass last");
    const trick = open(service, "Trick")[0]!.identifier;
    const offered = (): string[] => {
      const state = service.getCharacter(id);
      return selectionOptions(state, library, selectionRuleFor(state, trick)!).map((option) => option.name).sort();
    };
    // An open choice is judged as of fighter level 3, which was character level 3 too.
    expect(offered()).toEqual(["Plain"]);
    service.setSelection(id, trick, feature("Plain"));
    // A swap is judged as of now: fighter level 3, character level 8.
    expect(offered()).toEqual(["Character", "Plain"]);
    expect(() => service.setSelection(id, trick, feature("Class"))).toThrowError(/not eligible/);
    service.setSelection(id, trick, feature("Character"));
    expect(ids(service)).toContain(feature("Character"));
  });

  it("who becomes another class has what that class gives at level 3", () => {
    const service = threeAndFive(library, KEEPER, "subclass first");
    const state = service.getCharacter(id);
    const main = [...state.selectionRuleIds!.values()].find((rule) => selectionRuleFor(state, rule)?.type === "Class")!;
    service.setSelection(id, main, ID.CLASS_BARBARIAN);
    const levels = ids(service)
      .filter((elementId) => /_CLASS_FEATURE_BARBARIAN_/.test(elementId))
      .map((elementId) => shipped.byId.get(ID.CLASS_BARBARIAN)!.rules.find((entry) => entry.kind === "grant" && entry.id === elementId))
      .map((grant) => (grant?.kind === "grant" ? grant.level ?? 1 : 1));
    expect(levels.length).toBeGreaterThan(0);
    expect(Math.max(...levels)).toBeLessThanOrEqual(3);
  });
});

it.each([1, 3])("a Barbarian 4 is offered the general feats of the 2024 rules after %i levels of fighter", (fighterLevels) => {
  const of = (type: string, name: string): string => shipped.byType.get(type)!.find(({ identity }) =>
    identity.name === name && shipped.ruleset.get(identity.id) === "2024")!.identity.id;
  const service = freshService(shipped);
  service.createCharacter(id);
  service.setAbilities(id, { strength: 15, dexterity: 15, constitution: 15, intelligence: 15, wisdom: 15, charisma: 15 });
  service.setRulesetMode(id, "2024");
  select(service, id, "Class", of("Class", "Fighter"));
  service.setCharacterOption(id, { optionId: ID.OPTION_MULTICLASS, enabled: true });
  const secondId = of("Multiclass", "Barbarian");
  for (let level = 1; level <= fighterLevels; level++) service.levelUp(id);
  service.startMulticlass(id, secondId);
  for (let level = 2; level <= 4; level++) service.levelUpMode(id, { mode: "multiclass", classId: secondId });

  const [choice] = open(service, "Ability Score Improvement (Barbarian 4)");
  const offered = selectionOptions(service.getCharacter(id), shipped, choice!).map((option) => option.name);
  expect(offered).toEqual(expect.arrayContaining(["Ability Score Improvement", "Grappler"]));
  // The epic boons ask for character level 19.
  expect(offered.filter((name) => name.startsWith("Boon of"))).toEqual([]);
});

describe("a saved character with features that have come too early", () => {
  it("opens as it was, and loses them at its next change", () => {
    const before = threeAndFive(earlier, KEEPER, "subclass first");
    expect(features(before)).toEqual(["Glow", "Oil", "Beacon", "Glimmer"]);
    // Older versions opened the later choice as well.
    const later: SelectRule = { kind: "select", type: "Language", name: "Oil tongue", level: 5 };
    const xml = before.exportCharacterXml(id).replace(
      /name="Oil tongue" requiredLevel="3" checksum="[^"]*"/,
      `name="Oil tongue" requiredLevel="5" checksum="${selectionRuleChecksum(GUARD, later, 1)}"`,
    );
    expect(xml).toContain('requiredLevel="5" checksum');

    const service = freshService(library);
    service.importCharacterXml(id, xml);
    expect(service.exportCharacterXml(id)).toBe(xml);
    expect(features(service)).toEqual(["Glow", "Oil", "Beacon", "Glimmer"]);
    expect(open(service, "Oil tongue")).toHaveLength(1);

    select(service, id, "Background", "ID_BACKGROUND_ACOLYTE");
    expect(features(service)).toEqual(["Glow"]);
    expect(open(service, "Oil tongue")).toEqual([]);
    expect(open(service, "Trick")).toHaveLength(1);
  });
});

it("comes out the same in every order, for each built-in subclass", () => {
  const edition = (elementId: string): string => (shipped.ruleset.get(elementId) === "2024" ? "2024" : "2014");
  const of = (type: string, wanted: string) => (shipped.byType.get(type) ?? []).map((element) => element.identity)
    .filter((identity) => edition(identity.id) === wanted);
  const differing: string[] = [];
  let tried = 0;
  for (const wanted of ["2014", "2024"]) {
    const raceId = of("Race", wanted).find((race) => race.name === "Human")!.id;
    for (const main of of("Class", wanted)) {
      const secondId = of("Multiclass", wanted).find((other) => other.name !== main.name && /^(Fighter|Wizard)$/.test(other.name))!.id;
      for (const { id: archetypeId, name } of archetypesOf(shipped, main.id)) {
        tried++;
        const [first, ...others] = ORDERS.map((order) => ids(threeAndFive(shipped, { classId: main.id, archetypeId, raceId, secondId }, order)).sort().join(" "));
        if (others.some((other) => other !== first)) differing.push(`${name} (${wanted})`);
      }
    }
  }
  expect(tried).toBeGreaterThan(20);
  expect(differing).toEqual([]);
}, 60_000);
