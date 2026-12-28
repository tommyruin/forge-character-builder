/**
 * The Play sheet and its cost write.
 *
 * Items here are synthetic: a small pack of made-up consumables layered over
 * the test library, so nothing depends on how a book words an item.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { PlayActionSpec, PlaySheetDto } from "@forge-cb/api";
import { attackRollFromText, buildAttackRolls, parseDamageText } from "../attacks/attacks.js";
import { replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import { parseElementsFile } from "../content/parser.js";
import { CharacterService } from "../character/service.js";
import { pendingSelectionRules, type SelectionRule } from "../selection/selection.js";
import { buildFighter3, buildWizard4, seededRng, sharedLibrary } from "../testing/character-factory.js";
import { itemUse } from "./item-effects.js";
import { isSustained } from "./play-sheet.js";
import { parseFreeCasts, parseSpellDartCount, parseSpellHealing, parseSpellPlainDamage, parseSpellRider, parseSpellTempHp, parseSpellUpcast } from "./spell-healing.js";
import { exhaustionD20Penalty } from "./conditions.js";

const LONGSWORD = "ID_WOTC_PHB_WEAPON_LONGSWORD";
const TONIC = "ID_TEST_PLAY_ITEM_MENDING_TONIC";
const DRAUGHT = "ID_TEST_PLAY_ITEM_MURKY_DRAUGHT";
const PEBBLE = "ID_TEST_PLAY_ITEM_LUCKY_PEBBLE";

const item = (id: string, name: string, category: string, setters = ""): string =>
  `<element name="${name}" type="Item" source="Play Pack" id="${id}">` +
  `<description><p>A synthetic test item.</p></description>` +
  `<setters><set name="category">${category}</set><set name="stackable">true</set>${setters}</setters></element>`;

const PACK = `<elements>${[
  item(TONIC, "Mending Tonic", "Potions", `<set name="use roll">2d4+2</set><set name="use effect">heal</set><set name="use consumes">true</set>`),
  item(DRAUGHT, "Murky Draught", "Potions"),
  item(PEBBLE, "Lucky Pebble", "Adventuring Gear"),
  ...["damage", "healing"].map((effect) =>
    `<element name="Test ${effect}" type="Spell" source="Play Pack" id="ID_TEST_${effect.toUpperCase()}">
      <description><p>${effect === "damage" ? "Make a melee spell attack. On a hit, the target takes 2d6 fire damage." : "One ally regains 2d6 hit points."}</p>
      <p>The ${effect} increases by 1d6 for every two slot levels above 2nd.</p></description>
      <setters><set name="level">2</set></setters>
    </element>`),
].join("")}</elements>`;

let library: ElementLibrary;
beforeAll(async () => {
  const base = await sharedLibrary();
  library = { ...base, fileContents: new Map<string, string>() } as ElementLibrary;
  replaceLibraryFiles(library, new Map([...(base.fileContents ?? []), ["imports/play-pack.xml", PACK]]));
}, 120_000);

let counter = 0;
const fighter = () => buildFighter3(library, `Play${counter++}`);
const action = (sheet: PlaySheetDto, predicate: (entry: PlayActionSpec) => boolean): PlayActionSpec => {
  const found = sheet.actions.find(predicate);
  if (found === undefined) throw new Error(`no such action among ${sheet.actions.map((entry) => entry.id).join(", ")}`);
  return found;
};

describe("reading stored attack text", () => {
  it("reads dice terms with their bonus and type", () => {
    expect(parseDamageText("1d8+3 slashing + 1d6 cold")).toEqual([
      { dice: "1d8", bonus: 3, type: "slashing" },
      { dice: "1d6", bonus: 0, type: "cold" },
    ]);
    expect(parseDamageText("2d10 fire")).toEqual([{ dice: "2d10", bonus: 0, type: "fire" }]);
    expect(parseDamageText("1d4-1")).toEqual([{ dice: "1d4", bonus: -1, type: "" }]);
    expect(parseDamageText("")).toEqual([]);
    expect(parseDamageText("see text")).toBeNull();
  });

  it("reads an attack bonus or a save DC, and keeps unreadable damage as text", () => {
    const attack = attackRollFromText("+8 vs AC", "2d10 fire");
    expect(attack.toHit?.modifier).toBe(8);
    expect(attack.save).toBeNull();
    const save = attackRollFromText("DC 13 DEX", "8d6 fire");
    expect(save.toHit).toBeNull();
    expect(save.save).toEqual({ ability: "Dexterity", dc: 13 });
    const manual = attackRollFromText("special", "as the DM rules");
    expect(manual.toHit).toBeNull();
    expect(manual.text).toBe("as the DM rules");
    expect(manual.damage).toEqual([]);
  });
});

describe("structured attack rolls", () => {
  it("carry the same numbers the attack row prints", () => {
    const { service, id } = fighter();
    const added = service.addItem(id, { itemId: LONGSWORD, amount: 1, baseElementId: null });
    const sword = added.items.find((entry) => entry.itemId === LONGSWORD)!;
    service.equipItem(id, sword.identifier, sword.equipLocations[0]!);
    const dto = service.getAttacks(id).find((row) => row.kind === "weapon")!;
    const row = buildAttackRolls(service.getCharacter(id), library).find((entry) => entry.id === dto.id)!;
    const signed = (value: number): string => (value >= 0 ? `+${value}` : `${value}`);
    expect(`${signed(row.roll.toHit!.modifier)} vs AC`).toBe(dto.bonus);
    expect(row.roll.toHit!.contributions.reduce((sum, part) => sum + part.value, 0)).toBe(row.roll.toHit!.modifier);
    const first = row.roll.damage[0]!;
    expect(`${first.dice}${signed(first.bonus)} ${first.type}`).toBe(dto.damage);
    expect(row.roll.usesAmmunition).toBe(false);
  });
});

describe("healing read from a spell description", () => {
  it("reads the dice, the modifier and what a higher slot adds", () => {
    const text = "<p>A creature you touch regains a number of hit points equal to 1d8 + your spellcasting ability modifier.</p>" +
      "<p>When you cast this spell using a higher slot, the healing increases by 1d8 for each slot level above 1st.</p>";
    expect(parseSpellHealing(text)).toEqual({ dice: "1d8", flat: 0, addsModifier: true, perSlotLevel: "1d8" });
    expect(parseSpellHealing("<p>The target regains hit points equal to 2d4.</p>")).toEqual({ dice: "2d4", flat: 0, addsModifier: false, perSlotLevel: "" });
    expect(parseSpellHealing("<p>The creature regains 70 hit points.</p>")).toEqual({ dice: "", flat: 70, addsModifier: false, perSlotLevel: "" });
    // A rider that restores a point each turn is not what the spell heals.
    expect(parseSpellHealing("<p>The target regains 1 hit point at the start of each of its turns.</p>")).toBeNull();
    expect(parseSpellHealing("<p>You hurl a mote of fire.</p>")).toBeNull();
    expect(parseSpellHealing(undefined)).toBeNull();
  });
});

describe("dice a spell states outright", () => {
  it("reads damage that needs no roll to land", () => {
    expect(parseSpellPlainDamage("<p>Each dart deals 1d4 + 1 force damage to its target.</p>")).toEqual({ dice: "1d4", bonus: 1, type: "force" });
    expect(parseSpellPlainDamage("<p>The creature takes 2d8 fire damage.</p>")).toEqual({ dice: "2d8", bonus: 0, type: "fire" });
    expect(parseSpellPlainDamage("<p>You learn the way north.</p>")).toBeNull();
  });

  it("reads temporary hit points as dice or a flat amount", () => {
    expect(parseSpellTempHp("<p>You gain 1d4 + 4 temporary hit points.</p>")).toEqual({ dice: "1d4", bonus: 4, type: "temporary hit points" });
    expect(parseSpellTempHp("<p>You gain 5 temporary hit points.</p>")).toEqual({ dice: "", bonus: 5, type: "temporary hit points" });
    expect(parseSpellTempHp("<p>The target regains 2d4 hit points.</p>")).toBeNull();
  });
});

describe("what a higher slot, a mark or an allowance adds", () => {
  it("reads extra dice and extra darts or rays per slot level", () => {
    expect(parseSpellUpcast("<p>The damage increases by 1d6 for each slot level above 3rd.</p>")).toEqual({ dice: "1d6", count: 0 });
    expect(parseSpellUpcast("<p>The spell creates one more dart for each slot level above 1st.</p>")).toEqual({ dice: "", count: 1 });
    expect(parseSpellUpcast("<p>You create one additional ray for each slot level above 2nd.</p>")).toEqual({ dice: "", count: 1 });
    expect(parseSpellUpcast("<p>Nothing changes.</p>")).toEqual({ dice: "", count: 0 });
  });

  it("counts the darts a spell makes", () => {
    expect(parseSpellDartCount("<p>You create three glowing darts of force. Each dart deals 1d4 + 1 force damage.</p>")).toBe(3);
    expect(parseSpellDartCount("<p>A bolt deals 2d8 fire damage.</p>")).toBe(1);
  });

  it("reads dice a lasting spell adds to the caster's own hits", () => {
    expect(parseSpellRider("<p>Until the spell ends, you deal an extra 1d6 necrotic damage to the target whenever you hit it with an attack.</p>")).toEqual({ dice: "1d6", type: "necrotic" });
    expect(parseSpellRider("<p>You deal an extra 1d6 damage to the target whenever you hit it with a weapon attack.</p>")).toEqual({ dice: "1d6", type: "" });
    expect(parseSpellRider("<p>Until the spell ends, your weapon attacks deal an extra 1d4 radiant damage on a hit.</p>")).toEqual({ dice: "1d4", type: "radiant" });
    expect(parseSpellRider("<p>The target takes an extra 2d8 fire damage.</p>")).toBeNull();
  });

  it("reads a free-cast allowance", () => {
    expect(parseFreeCasts("1/Long Rest")).toEqual({ max: 1, recharge: "long" });
    expect(parseFreeCasts("2 shared/Short Rest")).toEqual({ max: 2, recharge: "short" });
    expect(parseFreeCasts("1 use/Long Rest")).toEqual({ max: 1, recharge: "long" });
    expect(parseFreeCasts("At will")).toBeNull();
    expect(parseFreeCasts(null)).toBeNull();
  });
});

describe("item use", () => {
  const element = (xml: string) => parseElementsFile(`<elements>${xml}</elements>`, "x.xml")[0]!;

  it("prefers the element's own setters, then the table, then the category", () => {
    const declared = itemUse(element(item("A", "Potion of Healing", "Potions", `<set name="use roll">1d4</set><set name="use effect">temp-hp</set>`)), "Potions", {}, "r");
    expect(declared?.rolls[0]?.dice[0]).toMatchObject({ dice: "1d4", bonus: 0 });
    expect(declared?.effects).toEqual([{ kind: "temp-hp", from: "r" }]);

    const tabled = itemUse(element(item("B", "Potion of Healing", "Potions")), "Potions", {}, "r");
    expect(tabled?.rolls[0]?.dice[0]).toMatchObject({ dice: "2d4", bonus: 2, type: "healing" });
    expect(tabled).toMatchObject({ consumes: true, mapped: true, effects: [{ kind: "heal", from: "r" }] });

    const category = itemUse(element(item("C", "Murky Draught", "Potions")), "Potions", {}, "r");
    expect(category).toEqual({ rolls: [], effects: [], consumes: true, mapped: false });

    expect(itemUse(element(item("D", "Lucky Pebble", "Adventuring Gear")), "Adventuring Gear", {}, "r")).toBeNull();
  });

  it("adds healing bonuses from the statistics, each named", () => {
    const use = itemUse(
      element(item("B", "Potion of Healing", "Potions")),
      "Potions",
      { "potion:healing": 1, "potion of healing:healing": 3 },
      "r",
    );
    const term = use!.rolls[0]!.dice[0]!;
    expect(term.bonus).toBe(6);
    expect(term.contributions.map((entry) => entry.label)).toEqual(["Potion of Healing", "Potion of Healing bonus", "Potion bonus"]);
  });
});

describe("play sheet", () => {
  it("lists every check, save and skill with its parts", () => {
    const { service, id } = fighter();
    const sheet = service.getPlaySheet(id);
    expect(sheet.hp.max).toBeGreaterThan(0);
    expect(sheet.abilities).toHaveLength(6);
    expect(sheet.saves).toHaveLength(6);
    expect(sheet.skills).toHaveLength(18);
    for (const spec of [...sheet.abilities, ...sheet.saves, ...sheet.skills, sheet.initiative]) {
      expect(spec.toHit!.contributions.reduce((sum, part) => sum + part.value, 0)).toBe(spec.toHit!.modifier);
    }
    // A fighter is proficient in Strength saves and not in Wisdom saves.
    const strength = sheet.saves.find((spec) => spec.id === "save:strength")!;
    expect(strength.toHit!.contributions.some((part) => part.label === "Proficiency" && part.value === sheet.proficiency)).toBe(true);
    const wisdom = sheet.saves.find((spec) => spec.id === "save:wisdom")!;
    expect(wisdom.toHit!.contributions.some((part) => part.label === "Proficiency")).toBe(false);
    expect(new Set(sheet.actions.map((entry) => entry.id)).size).toBe(sheet.actions.length);
  });

  it("offers a hit die that heals with the Constitution modifier, and both rests", () => {
    const { service, id } = fighter();
    const sheet = service.getPlaySheet(id);
    expect(sheet.hitDice).toEqual([{ die: "d10", max: 3 }]);
    const hitDie = action(sheet, (entry) => entry.kind === "hit-die");
    expect(hitDie.costs).toEqual([{ kind: "hit-die", die: "d10", amount: 1 }]);
    expect(hitDie.rolls[0]!.dice[0]!.dice).toBe("1d10");
    expect(hitDie.effects).toEqual([{ kind: "heal", from: hitDie.rolls[0]!.id }]);
    expect(sheet.actions.filter((entry) => entry.kind === "rest").map((entry) => entry.id)).toEqual(["rest:short", "rest:long"]);
  });

  it("turns a consumable into an action that rolls, heals and spends one", () => {
    const { service, id } = fighter();
    service.addItem(id, { itemId: TONIC, amount: 3, baseElementId: null });
    service.addItem(id, { itemId: DRAUGHT, amount: 1, baseElementId: null });
    service.addItem(id, { itemId: PEBBLE, amount: 1, baseElementId: null });
    const sheet = service.getPlaySheet(id);
    const tonic = action(sheet, (entry) => entry.label === "Mending Tonic");
    expect(tonic.kind).toBe("item");
    expect(tonic.elementId).toBe(TONIC);
    expect(tonic.detail).toBe("×3");
    expect(tonic.costs).toEqual([{ kind: "item", identifier: tonic.sourceId, amount: 1 }]);
    expect(tonic.rolls[0]).toMatchObject({ kind: "heal", dice: [{ dice: "2d4", bonus: 2, type: "healing" }] });
    expect(tonic.effects).toEqual([{ kind: "heal", from: tonic.rolls[0]!.id }]);
    const draught = action(sheet, (entry) => entry.label === "Murky Draught");
    expect(draught).toMatchObject({ mapped: false, rolls: [] });
    expect(draught.costs).toHaveLength(1);
    expect(sheet.actions.some((entry) => entry.label === "Lucky Pebble")).toBe(false);
  });

  it("gives a caster slots and spell actions that spend them", () => {
    const { service, id } = buildWizard4(library, `PlayWizard${counter++}`);
    const sheet = service.getPlaySheet(id);
    expect(sheet.slots).toEqual([
      { pool: "spell", level: 1, max: 4, recharge: "long" },
      { pool: "spell", level: 2, max: 3, recharge: "long" },
    ]);
    expect(sheet.casters).toHaveLength(1);
    for (const spell of sheet.actions.filter((entry) => entry.kind === "spell")) {
      const levelled = spell.detail.startsWith("Level");
      expect(spell.options.slots !== undefined).toBe(levelled);
      if (levelled) expect(spell.options.slots!.length).toBeGreaterThan(0);
    }
  });

  it.each(["damage", "healing"])("applies two-level %s steps in place of a higher-slot note", (effect) => {
    const { service, id } = buildWizard4(library, `PlayWizard${counter++}`);
    const spellId = `ID_TEST_${effect.toUpperCase()}`;
    service.addGrantedSpell(id, { spellId, caster: "Wizard" });
    const spell = action(service.getPlaySheet(id), (entry) => entry.elementId === spellId);
    expect(spell.options).toMatchObject({ spellLevel: 2, perSlotLevel: "1d6", slotLevelStep: 2 });
    expect(spell.rolls[0]?.kind).toBe(effect === "damage" ? "spell-attack" : "heal");
    expect(spell.notes).toEqual([]);
  });

  it("offers an at-will feature spell with no slot and no count to spend", () => {
    const service = new CharacterService(undefined, library, { rng: seededRng(7) });
    const id = service.createCharacter("PlayAtWill").id;
    service.setRulesetMode(id, "2024");
    const pick = (match: (rule: SelectionRule) => boolean, elementId: string): void => {
      const rule = pendingSelectionRules(service.getCharacter(id)).find((candidate) => match(candidate) && !candidate.hasSelection);
      if (rule === undefined) throw new Error(`no pending rule for ${elementId}`);
      service.setSelection(id, rule.identifier, elementId);
    };
    pick((rule) => rule.type === "Race", "ID_WOTC_PHB24_RACE_HUMAN");
    pick((rule) => rule.type === "Class", "ID_WOTC_PHB24_CLASS_WARLOCK");
    service.levelUp(id);
    pick(
      (rule) => rule.name === "Eldritch Invocation (Warlock 1)",
      "ID_WOTC_PHB24_CLASS_FEATURE_ELDRITCH_INVOCATION_ARMOR_OF_SHADOWS",
    );

    const sheet = service.getPlaySheet(id);
    const feature = sheet.actions.find(
      (entry) => entry.sourceId === "ID_WOTC_PHB24_SPELL_MAGE_ARMOR" && entry.detail.includes("Armor of Shadows"),
    );
    if (feature === undefined) throw new Error("no Mage Armor action from Armor of Shadows");
    expect(feature.options.atWill).toBe(true);
    expect(feature.options.freeCasts).toBeUndefined();
    expect(feature.notes.join(" ")).not.toMatch(/at will/i);
    // An ordinary slot spell is not at will.
    expect(sheet.actions.filter((entry) => entry.kind === "spell" && entry !== feature).some((entry) => entry.options.atWill)).toBe(false);
  });

  it("marks a spell that lasts as cast once and used freely", () => {
    expect(isSustained("Instantaneous")).toBe(false);
    expect(isSustained("")).toBe(false);
    expect(isSustained("1 minute")).toBe(true);
    expect(isSustained("Concentration, up to 1 minute")).toBe(true);
    // Lingering for a round is still one use, paid for when it is cast.
    expect(isSustained("1 round")).toBe(false);
  });

  it("applies the exhaustion penalty only under the 2024 rules", () => {
    expect(exhaustionD20Penalty("2024")).toBe(2);
    expect(exhaustionD20Penalty("2014")).toBe(0);
    expect(exhaustionD20Penalty("all")).toBe(0);
  });
});

describe("applyPlayCosts", () => {
  it("spends one of a stack, then removes the record with the last one", () => {
    const { service, id } = fighter();
    const added = service.addItem(id, { itemId: TONIC, amount: 2, baseElementId: null });
    const tonic = added.items.find((entry) => entry.itemId === TONIC)!;
    const cost = { kind: "item" as const, identifier: tonic.identifier, amount: 1 };
    expect(service.applyPlayCosts(id, { actionId: "a1", costs: [cost] })).toEqual({ actionId: "a1", applied: 1 });
    expect(service.getInventory(id).items.find((entry) => entry.identifier === tonic.identifier)?.amount).toBe(1);
    service.applyPlayCosts(id, { actionId: "a2", costs: [cost] });
    expect(service.getInventory(id).items.some((entry) => entry.identifier === tonic.identifier)).toBe(false);
  });

  it("writes nothing when any cost cannot be paid", () => {
    const { service, id } = fighter();
    const added = service.addItem(id, { itemId: TONIC, amount: 2, baseElementId: null });
    const tonic = added.items.find((entry) => entry.itemId === TONIC)!;
    service.saveManualTracker(id, {
      tracker: { id: "grit", label: "Grit", max: { kind: "number", value: 1 }, unit: "uses", recharge: "longRest" },
    });
    const before = service.exportCharacterXml(id);
    expect(() =>
      service.applyPlayCosts(id, {
        actionId: "a1",
        costs: [
          { kind: "item", identifier: tonic.identifier, amount: 1 },
          { kind: "tracker", trackerId: "grit", amount: 2 },
        ],
      }),
    ).toThrowError(/No uses of Grit left/);
    expect(service.exportCharacterXml(id)).toBe(before);
    expect(() => service.applyPlayCosts(id, { actionId: "a2", costs: [{ kind: "item", identifier: "missing", amount: 1 }] })).toThrowError(/not found/);
  });

  it("spends an item and a tracker together, and skips client-held costs", () => {
    const { service, id } = fighter();
    const added = service.addItem(id, { itemId: TONIC, amount: 2, baseElementId: null });
    const tonic = added.items.find((entry) => entry.itemId === TONIC)!;
    service.saveManualTracker(id, {
      tracker: { id: "grit", label: "Grit", max: { kind: "number", value: 2 }, unit: "uses", recharge: "longRest" },
    });
    const result = service.applyPlayCosts(id, {
      actionId: "a1",
      costs: [
        { kind: "item", identifier: tonic.identifier, amount: 1 },
        { kind: "tracker", trackerId: "grit", amount: 1 },
        { kind: "slot", pool: "spell", level: 1 },
        { kind: "hit-die", die: "d10", amount: 1 },
      ],
    });
    expect(result.applied).toBe(2);
    expect(service.getResources(id).trackers.find((entry) => entry.id === "grit")?.used).toBe(1);
    const feature = service.getPlaySheet(id).actions.find((entry) => entry.id === "feature:grit")!;
    expect(feature.detail.startsWith("1 of 2")).toBe(true);
  });
});
