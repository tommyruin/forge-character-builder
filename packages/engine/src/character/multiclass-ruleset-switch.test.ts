/**
 * Switching a multiclass character between the 2014 and 2024 rules. Each class
 * after the first moves whole: its levels, their hit points, what it gives and
 * the choices made in it. One the other rules do not have stays as it is.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { replaceLibraryFiles, rulesetOf, type ElementLibrary } from "../content/library.js";
import { pendingSelectionRules, selectionOptions } from "../selection/selection.js";
import { freshService, ID, select } from "../testing/character-factory.js";
import { shippedLibrary } from "../testing/player-library.js";
import type { CharacterService } from "./service.js";
import type { RegisteredElement } from "./state.js";

type Edition = "2014" | "2024";
const DIRECTIONS: Array<[Edition, Edition]> = [["2014", "2024"], ["2024", "2014"]];

const TINKER = "ID_TEST_CLASS_TINKER";
const MULTICLASS_TINKER = "ID_TEST_MULTICLASS_TINKER";
const tinker = (feature: string): string => `ID_TEST_CLASS_FEATURE_TINKER_${feature.toUpperCase()}`;
// Invented content: a class that only the 2014 rules have, unless its twin is there.
const tinkerPack = (twin = ""): string => `<?xml version="1.0" encoding="utf-8"?>
<elements>${twin}
  <element name="Rules Switch Test" type="Source" source="Rules Switch Test" id="ID_TEST_SOURCE_RULES_SWITCH"><setters><set name="ruleset">2014</set></setters></element>
  <element name="Tinker" type="Class" source="Rules Switch Test" id="${TINKER}">
    <setters><set name="hd">d8</set></setters>
    <rules>
      ${["Gears", "Springs", "Levers", "Pulleys"].map((name, index) => `<grant type="Class Feature" id="${tinker(name)}" level="${index + 1}" />`).join("\n      ")}
      <grant type="Proficiency" id="ID_PROFICIENCY_ARMOR_PROFICIENCY_LIGHT_ARMOR" />
      <select type="Proficiency" name="Study" supports="Skill" />
    </rules>
    <multiclass id="${MULTICLASS_TINKER}">
      <setters><set name="multiclass proficiencies">none</set></setters>
      <rules><grant type="Proficiency" id="ID_PROFICIENCY_ARMOR_PROFICIENCY_LIGHT_ARMOR" /></rules>
    </multiclass>
  </element>
  ${["Gears", "Springs", "Levers", "Pulleys"].map((name) => `<element name="${name}" type="Class Feature" source="Rules Switch Test" id="${tinker(name)}" />`).join("\n  ")}
</elements>`;

const MULTICLASS_TWIN = "ID_TEST_MULTICLASS_TINKER_TWIN";
const TWIN = `
  <element name="Rules Switch Test Twin" type="Source" source="Rules Switch Test Twin" id="ID_TEST_SOURCE_RULES_SWITCH_TWIN"><setters><set name="ruleset">2024</set></setters></element>
  <element name="Tinker" type="Class" source="Rules Switch Test Twin" id="ID_TEST_CLASS_TINKER_TWIN">
    <setters><set name="hd">d8</set></setters>
    <rules><grant type="Class Feature" id="ID_TEST_CLASS_FEATURE_TINKER_TWIN" /></rules>
    <multiclass id="${MULTICLASS_TWIN}"><rules /></multiclass>
  </element>
  <element name="Twin Gears" type="Class Feature" source="Rules Switch Test Twin" id="ID_TEST_CLASS_FEATURE_TINKER_TWIN" />`;

let library: ElementLibrary;
let withTwins: ElementLibrary;
let withTinker: ElementLibrary;
beforeAll(async () => {
  library = await shippedLibrary();
  const having = (xml: string): ElementLibrary => {
    const own = { ...library, fileContents: new Map<string, string>() } as ElementLibrary;
    replaceLibraryFiles(own, new Map([...(library.fileContents ?? []), ["imports/rules-switch-test.xml", xml]]));
    return own;
  };
  withTinker = having(tinkerPack());
  withTwins = having(tinkerPack(TWIN));
}, 60_000);

const id = "Switcher";

function named(type: string, edition: Edition, name: string): string {
  const found = library.byType.get(type)!.find(
    ({ identity }) => identity.name === name && rulesetOf(library, identity.id) === edition,
  );
  if (found === undefined) throw new Error(`no ${edition} ${type} '${name}'`);
  return found.identity.id;
}
const multiclass = (edition: Edition, name: string): string => named("Multiclass", edition, name);

type Step = string | null;
/** A fighter in one set of rules, then a level per step: of the class named, or of the fighter for null. */
function build(edition: Edition, steps: Step[], from: ElementLibrary = library): CharacterService {
  const service = freshService(from);
  service.createCharacter(id);
  service.setAbilities(id, { strength: 15, dexterity: 15, constitution: 15, intelligence: 15, wisdom: 15, charisma: 15 });
  service.setRulesetMode(id, edition);
  select(service, id, "Class", named("Class", edition, "Fighter"));
  service.setCharacterOption(id, { optionId: ID.OPTION_MULTICLASS, enabled: true });
  const started = new Set<string>();
  for (const step of steps) {
    if (step === null) {
      service.levelUpMode(id, { mode: "main" });
      continue;
    }
    const classId = step.startsWith("ID_") ? step : multiclass(edition, step);
    if (started.has(classId)) service.levelUpMode(id, { mode: "multiclass", classId });
    else {
      // The latest level becomes the first one of the new class.
      service.levelUp(id);
      service.startMulticlass(id, classId);
      started.add(classId);
    }
  }
  return service;
}

const idsUnder = (nodes: RegisteredElement[]): string[] =>
  nodes.flatMap((node) => [node.registered || node.id, ...idsUnder(node.children)]).filter((found) => found !== "");
/** What stands under every level that begins a class after the first. */
const secondClassIds = (service: CharacterService): string[][] =>
  service.getCharacter(id).elements.filter((level) => level.starting && level.multiclass)
    .map((level) => idsUnder(level.children).sort());
const sumIds = (service: CharacterService): string[] => service.getCharacter(id).sum.elements.map((entry) => entry.id).sort();
const classLevels = (service: CharacterService): string[] =>
  service.getCharacter(id).levelHistory.map(({ classId, classLevel }) => `${classId} ${classLevel}`);
/** The rolls of each class, in the order the classes were taken. */
const rolls = (service: CharacterService): number[][] => Object.values(service.getCharacter(id).hitPointRolls);
const loadIssues = (service: CharacterService): unknown[] => service.getCharacterDetail(id).loadIssues;
/** The choices made in the classes after the first. */
const chosen = (service: CharacterService): string[] => {
  const walk = (nodes: RegisteredElement[]): string[] =>
    nodes.flatMap((node) => [...(node.requiredLevel !== undefined && node.registered ? [node.registered] : []), ...walk(node.children)]);
  return service.getCharacter(id).elements.filter((level) => level.multiclass)
    .flatMap((level) => level.children.flatMap((wrapper) => walk(wrapper.children)));
};
function choose(service: CharacterService, type: string, elementId: string): void {
  const state = service.getCharacter(id);
  const rule = pendingSelectionRules(state).find((candidate) =>
    candidate.type === type && state.elements[candidate.path[0]!]!.multiclass
    && selectionOptions(state, library, candidate).some((option) => option.id === elementId));
  if (rule === undefined) throw new Error(`no open ${type} choice offers ${elementId}`);
  service.setSelection(id, rule.identifier, elementId);
}
const reopened = (service: CharacterService, from: ElementLibrary = library): CharacterService => {
  const next = freshService(from);
  next.importCharacterXml(id, service.exportCharacterXml(id));
  return next;
};

function cleric(edition: Edition, levels: number): CharacterService {
  const service = freshService(library);
  service.createCharacter(id);
  service.setRulesetMode(id, edition);
  select(service, id, "Class", named("Class", edition, "Cleric"));
  for (let level = 1; level < levels; level++) service.levelUp(id);
  select(service, id, "Proficiency", "ID_PROFICIENCY_SKILL_MEDICINE");
  select(service, id, "Archetype", named("Archetype", edition, "Life Domain"));
  select(service, id, "Spell", named("Spell", edition, "Guidance"));
  return service;
}

describe("choices in the first class", () => {
  it.each(DIRECTIONS)("keeps the skill, subclass and cantrip from %s to %s", (from, to) => {
    const service = cleric(from, 3);
    const change = service.setRulesetMode(id, to);
    expect(change.repaired.map((item) => item.newElementId).sort()).toEqual([
      named("Class", to, "Cleric"), named("Archetype", to, "Life Domain"), named("Spell", to, "Guidance"),
    ].sort());
    expect(change.unresolved).toEqual([]);
    const native = cleric(to, 3);
    for (const switched of [service, reopened(service)]) {
      expect(sumIds(switched)).toEqual(sumIds(native));
      expect(loadIssues(switched)).toEqual([]);
    }
  });

  it.each(DIRECTIONS)("keeps each subclass with its own class from %s to %s", (from, to) => {
    const dual = (edition: Edition) => {
      const service = build(edition, [null, null, "Cleric", "Cleric", "Cleric"]);
      select(service, id, "Archetype", named("Archetype", edition, "Champion"));
      choose(service, "Archetype", named("Archetype", edition, "Life Domain"));
      return service;
    };
    const service = dual(from);
    const change = service.setRulesetMode(id, to);
    expect(change.repaired.filter((item) => item.ruleType === "Archetype")).toHaveLength(2);
    expect(change.unresolved).toEqual([]);
    const native = dual(to);
    const opened = reopened(service);
    expect(secondClassIds(opened)).toEqual(secondClassIds(native));
    expect(sumIds(opened)).toEqual(sumIds(native));
    expect(loadIssues(opened)).toEqual([]);
  });

  it("reports an equivalent the new class cannot choose at this level", () => {
    const service = cleric("2014", 1);
    const change = service.setRulesetMode(id, "2024");
    expect(change.repaired.map((item) => item.ruleType)).toEqual(["Class", "Spell"]);
    expect(change.removed).toEqual([expect.objectContaining({
      ruleType: "Archetype", previousElementName: "Life Domain", newElementId: null,
    })]);
    expect(change.unresolved).toEqual(change.removed);
    expect(sumIds(service)).not.toContain(named("Archetype", "2024", "Life Domain"));
    expect(sumIds(service)).not.toContain(named("Archetype", "2014", "Life Domain"));
  });

  it("lists even a shared skill when its slot or the entire class disappears", () => {
    for (const source of [withTwins, withTinker]) {
      const service = freshService(source);
      service.createCharacter(id);
      service.setRulesetMode(id, "2014");
      select(service, id, "Class", TINKER);
      const skill = "ID_PROFICIENCY_SKILL_MEDICINE";
      select(service, id, "Proficiency", skill);
      const change = service.setRulesetMode(id, "2024");
      expect(change.removed.filter((item) => item.ruleName === "Study")).toEqual([
        expect.objectContaining({ previousElementId: skill, newElementId: null }),
      ]);
      expect(change.unresolved).toEqual(change.removed);
      expect(sumIds(service)).not.toContain(skill);
    }
  });
});

const BUILDS: Array<[string, Step[]]> = [
  ["a second class at level 1", ["Rogue"]],
  ["a second class at the level of its subclass", ["Rogue", "Rogue", "Rogue"]],
  ["a spellcaster", [null, "Wizard", "Wizard", "Wizard"]],
  ["a third class", ["Cleric", "Cleric", "Rogue", "Rogue", "Cleric"]],
  ["levels of the first class in between", ["Wizard", null, "Wizard", null, null, "Wizard"]],
];

describe.each(DIRECTIONS)("switching a multiclass character from %s to %s", (from, to) => {
  it.each(BUILDS)("gives %s what the same class has when built in those rules", (_, steps) => {
    const service = build(from, steps);
    const native = build(to, steps);
    const change = service.setRulesetMode(id, to);

    expect(secondClassIds(service)).toEqual(secondClassIds(native));
    expect(classLevels(service)).toEqual(classLevels(native));
    expect(sumIds(service).filter((entry) => !entry.startsWith("ID_LEVEL_"))).toEqual(
      sumIds(native).filter((entry) => !entry.startsWith("ID_LEVEL_")),
    );
    expect(change.repaired.filter((item) => item.ruleType === "Multiclass").map((item) => item.newElementId)).toEqual(
      [...new Set(steps.filter((step) => step !== null))].map((name) => multiclass(to, name)),
    );
    expect(change.unresolved).toEqual([]);
    expect(loadIssues(service)).toEqual([]);
    // What is saved opens as the same character.
    expect(secondClassIds(reopened(service))).toEqual(secondClassIds(service));
  });

  it.each(BUILDS)("lets %s go up a level and back to the start", (_, steps) => {
    for (const open of [(service: CharacterService) => service, reopened]) {
      const switched = build(from, steps);
      switched.setRulesetMode(id, to);
      const service = open(switched);
      const last = multiclass(to, steps.filter((step) => step !== null).at(-1)!);
      const before = classLevels(service);
      service.levelUpMode(id, { mode: "multiclass", classId: last });
      expect(service.getCharacter(id).level).toBe(before.length + 1);
      service.levelDown(id);
      expect(classLevels(service)).toEqual(before);
      while (service.getCharacter(id).level > 1) service.levelDown(id);
      expect(secondClassIds(service)).toEqual([]);
    }
  });

  it("keeps rolled hit points", () => {
    const service = build(from, [null, "Wizard", "Wizard"]);
    service.setHitPointRoll(id, { classId: multiclass(from, "Wizard"), classLevel: 1, value: 5 });
    service.setHitPointRoll(id, { classId: multiclass(from, "Wizard"), classLevel: 2, value: 6 });
    const before = rolls(service);
    const hitPoints = service.getCharacterDetail(id).statistics!.hp;

    service.setRulesetMode(id, to);

    expect(rolls(service)).toEqual(before);
    expect(service.getCharacterDetail(id).statistics!.hp).toBe(hitPoints);
  });

  it("makes the subclass and the spells again, and lists each", () => {
    const service = build(from, [null, ...Array<Step>(3).fill("Cleric"), ...Array<Step>(3).fill("Wizard")]);
    choose(service, "Archetype", named("Archetype", from, "Life Domain"));
    choose(service, "Spell", named("Spell", from, "Fire Bolt"));
    choose(service, "Spell", named("Spell", from, "Magic Missile"));

    const change = service.setRulesetMode(id, to);

    const carried = [
      named("Archetype", to, "Life Domain"), named("Spell", to, "Fire Bolt"), named("Spell", to, "Magic Missile"),
    ];
    expect(chosen(service).sort()).toEqual([...carried].sort());
    expect(change.repaired.map((item) => item.newElementId)).toEqual(expect.arrayContaining(carried));
    expect(change.removed).toEqual([]);
  });

  it("goes back whole", () => {
    const service = build(from, [null, "Wizard", "Wizard", "Wizard"]);
    choose(service, "Spell", named("Spell", from, "Fire Bolt"));
    const before = secondClassIds(service);
    const text = service.exportCharacterXml(id);

    service.setRulesetMode(id, to);
    const undone = freshService(library);
    undone.importCharacterXml(id, text);
    service.setRulesetMode(id, from);

    expect(secondClassIds(service)).toEqual(before);
    expect(undone.exportCharacterXml(id)).toBe(text);
    expect(secondClassIds(undone)).toEqual(before);
  });

  it("can undo a level taken back after the switch", () => {
    const service = build(from, [null, "Wizard", "Wizard", "Wizard"]);
    service.setRulesetMode(id, to);
    const now = () => [classLevels(service), secondClassIds(service), sumIds(service), rolls(service)];
    const before = now();
    service.levelDown(id);
    expect(now()).not.toEqual(before);
    service.undoDelevel(id);
    expect(now()).toEqual(before);
  });

  /** What an earlier version saved: the class renamed and emptied, its levels still of the old rules. */
  function emptied(steps: Step[], name: string, registered: string): string {
    const service = build(from, steps);
    const text = service.exportCharacterXml(id);
    const gone = new Set(secondClassIds(service).flat().filter((entry) => !entry.startsWith("ID_INTERNAL_MULTICLASS_LEVEL")));
    const [tree, sum] = [text.slice(0, text.indexOf("<sum ")), text.slice(text.indexOf("<sum "))];
    const wrapper = new RegExp(`(<element type="Multiclass"[^>]*registered=")${multiclass(from, name)}(")>.*?(\\s*<element type="Grants" name="Multiclassing)`, "su");
    expect(tree).toMatch(wrapper);
    return tree.replace(wrapper, `$1${registered}$2 />$3`).replace(/<ruleset mode="[^"]*"/u, `<ruleset mode="${to}"`)
      + sum.replace(/[ \t]*<element [^>]*\bid="([^"]+)"[^>]*\/>\r?\n/gu, (line, entry: string) => (gone.has(entry) ? "" : line));
  }

  it("gives a character saved without its second class the class back", () => {
    const steps: Step[] = [null, "Wizard", "Wizard", "Wizard"];
    const saved = emptied(steps, "Wizard", multiclass(to, "Wizard"));
    const service = freshService(library);
    service.importCharacterXml(id, saved);

    // Opening alone changes nothing in what is saved.
    expect(service.exportCharacterXml(id)).toBe(saved);
    expect(secondClassIds(service)).toEqual(secondClassIds(build(to, steps)));
    expect(loadIssues(service)).toEqual([]);

    service.levelUpMode(id, { mode: "multiclass", classId: multiclass(to, "Wizard") });
    const text = service.exportCharacterXml(id);
    for (const entry of secondClassIds(service)[0]!) expect(text).toContain(`"${entry}"`);
    expect(classLevels(reopened(service)).slice(2)).toEqual([1, 2, 3, 4].map((level) => `${multiclass(to, "Wizard")} ${level}`));
    while (service.getCharacter(id).level > 1) service.levelDown(id);
  });

  it("says which class is missing when the library does not have it, and takes another", () => {
    const steps: Step[] = [null, "Wizard", "Wizard"];
    const unknown = "ID_TEST_MULTICLASS_NOT_INSTALLED";
    const saved = emptied(steps, "Wizard", "").replaceAll(multiclass(from, "Wizard"), unknown);
    const service = freshService(library);
    service.importCharacterXml(id, saved);
    expect(JSON.stringify(loadIssues(service))).toContain(unknown);

    select(service, id, "Multiclass", multiclass(to, "Rogue"));
    expect(classLevels(service).slice(2)).toEqual([1, 2].map((level) => `${multiclass(to, "Rogue")} ${level}`));
    expect(secondClassIds(service)).toEqual(secondClassIds(build(to, [null, "Rogue", "Rogue"])));
    expect(loadIssues(service)).toEqual([]);
  });

  it("leaves a character of one class to the choices it always changed", () => {
    const service = build(from, [null, null]);
    const change = service.setRulesetMode(id, to);
    expect(change.repaired.map((item) => item.ruleType)).toEqual(["Class"]);
    while (service.getCharacter(id).level > 1) service.levelDown(id);
  });
});

describe("a second class the other rules do not have", () => {
  const steps: Step[] = [MULTICLASS_TINKER, MULTICLASS_TINKER, "Wizard", "Wizard"];

  it("stays as it is, and is reported without being removed", () => {
    const service = build("2014", steps, withTinker);
    const [before] = secondClassIds(service);
    const armor = sumIds(service).filter((entry) => entry.endsWith("_LIGHT_ARMOR")).length;

    const change = service.setRulesetMode(id, "2024");

    const [kept, moved] = secondClassIds(service);
    expect(kept).toEqual(before);
    expect(kept).toEqual(expect.arrayContaining([tinker("Gears"), tinker("Springs")]));
    expect(moved).toContain(multiclass("2024", "Wizard"));
    expect(change.unresolved).toEqual([expect.objectContaining({ previousElementId: MULTICLASS_TINKER, newElementId: null })]);
    expect(change.removed).toEqual([]);
    // The fighter gives light armor too: each class keeps its own entry.
    expect(sumIds(service).filter((entry) => entry.endsWith("_LIGHT_ARMOR"))).toHaveLength(armor);
  });

  it("can still go up and back down", () => {
    const switched = build("2014", steps, withTinker);
    switched.setRulesetMode(id, "2024");
    for (const service of [switched, reopened(switched, withTinker)]) {
      service.levelUpMode(id, { mode: "multiclass", classId: MULTICLASS_TINKER });
      expect(secondClassIds(service)[0]).toContain(tinker("Levers"));
      while (service.getCharacter(id).level > 1) service.levelDown(id);
      expect(secondClassIds(service)).toEqual([]);
    }
  });

  it("stays when the character already has the other version of the class", () => {
    const service = build("2014", [MULTICLASS_TINKER, MULTICLASS_TINKER, MULTICLASS_TWIN], withTwins);
    const before = secondClassIds(service);

    const change = service.setRulesetMode(id, "2024");

    expect(secondClassIds(service)).toEqual(before);
    expect(change.unresolved.map((item) => item.previousElementId)).toEqual([MULTICLASS_TINKER]);
    expect(change.removed).toEqual([]);
  });
});
