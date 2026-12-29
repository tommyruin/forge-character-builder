import { beforeAll, expect, it } from "vitest";
import type { ElementLibrary } from "../content/library.js";
import { pendingSelectionRules } from "../selection/selection.js";
import { freshService, ID, ruleOfName, select, STANDARD_ARRAY } from "../testing/character-factory.js";
import { shippedLibrary } from "../testing/player-library.js";

const id = "Delevel";
const WARLOCK = "ID_WOTC_PHB_CLASS_WARLOCK";
const MIRE = "ID_WOTC_PHB_CLASS_FEATURE_ELDRITCH_INVOCATION_MIRE_THE_MIND";
const SHADOWS = "ID_WOTC_PHB_CLASS_FEATURE_ELDRITCH_INVOCATION_ARMOR_OF_SHADOWS";
const LIGHT_ARMOUR = "ID_PROFICIENCY_ARMOR_PROFICIENCY_LIGHT_ARMOR";

let library: ElementLibrary;
beforeAll(async () => {
  library = await shippedLibrary();
});

function start(classId: string) {
  const service = freshService(library);
  service.createCharacter(id);
  service.setAbilities(id, { ...STANDARD_ARRAY, charisma: 16 });
  select(service, id, "Class", classId);
  service.setCharacterOption(id, { optionId: ID.OPTION_MULTICLASS, enabled: true });
  return service;
}

function warlockWithSwap(rogueFirst = false) {
  const service = start(WARLOCK);
  service.levelUpTo(id, { level: rogueFirst ? 4 : 5 });
  if (rogueFirst) {
    service.levelUpMode(id, { mode: "new-multiclass" });
    select(service, id, "Multiclass", ID.MULTICLASS_ROGUE);
    service.levelUpMode(id, { mode: "main" });
  }
  const invocation = () => ruleOfName(pendingSelectionRules(service.getCharacter(id)), "Eldritch Invocation (Level 2)");
  const rule = invocation().identifier;
  service.setSelection(id, rule, SHADOWS, 1);
  service.setSelection(id, rule, MIRE, 1);
  const ids = () => service.getCharacter(id).sum.elements.map((entry) => entry.id);
  expect(ids()).toContain(MIRE);
  return { service, ids, invocation };
}

it("clears a swapped invocation when its level is lost and restores it on undo", () => {
  const { service, ids } = warlockWithSwap();
  const result = service.delevel(id, { mode: "last" });
  expect(ids()).not.toContain(MIRE);
  expect(result.requiredRepicks.map((pick) => pick.selectedElementIds)).toEqual([[MIRE]]);
  service.undoDelevel(id);
  expect(ids()).toContain(MIRE);
});

it("keeps an eligible swap when replaying its level after an earlier class is removed", () => {
  const { service, ids } = warlockWithSwap(true);
  service.delevel(id, { mode: "class", classId: ID.MULTICLASS_ROGUE });
  expect(ids()).toContain(MIRE);
});

it("clears a swapped invocation when its own class falls below the prerequisite despite other levels", () => {
  const { service, ids, invocation } = warlockWithSwap();
  service.levelUpMode(id, { mode: "new-multiclass" });
  select(service, id, "Multiclass", ID.MULTICLASS_ROGUE);
  service.levelUpMode(id, { mode: "main" });
  service.levelDown(id);
  expect(ids()).toContain(MIRE);

  // Take the warlock down to 4 while the character is still level 5.
  const result = service.delevel(id, { mode: "class", classId: WARLOCK });
  expect(result.character.level).toBe(5);
  expect(ids()).not.toContain(MIRE);
  expect(result.requiredRepicks.map((pick) => pick.selectedElementIds)).toContainEqual([MIRE]);
  service.setSelection(id, invocation().identifier, SHADOWS, 1);
  expect(ids()).toContain(SHADOWS);
});

it("keeps exactly one copy of a proficiency another class still grants after removing a second class", () => {
  const service = start(ID.CLASS_FIGHTER);
  const ids = () => service.getCharacter(id).sum.elements.map((entry) => entry.id);
  expect(ids()).toContain(LIGHT_ARMOUR);
  service.levelUpMode(id, { mode: "new-multiclass" });
  select(service, id, "Multiclass", ID.MULTICLASS_ROGUE);
  const before = ids().sort();
  service.levelDown(id);
  expect(ids().filter((entry) => entry === LIGHT_ARMOUR)).toHaveLength(1);
  expect(ids()).not.toContain(ID.MULTICLASS_ROGUE);
  expect(ids()).not.toContain("ID_LEVEL_2");
  service.undoDelevel(id);
  expect(ids().sort()).toEqual(before);
});
