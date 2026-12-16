/**
 * Item significance: which carried items are worth a card on the sheet. The
 * cases are real corpus items so the classifier is pinned against the data
 * players actually carry, not against hand-built stand-ins.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { ElementLibrary } from "../library.js";
import type { ParsedElement } from "../parser.js";
import { buildReviewedLibrary } from "./reviewed-profile.test-support.js";
import { inventoryItemSignificance, itemSignificance } from "./significance.js";

let library: ElementLibrary;

beforeAll(async () => {
  library = await buildReviewedLibrary();
}, 120_000);

const significanceOf = (id: string) => {
  const element = library.byId.get(id);
  expect(element, id).toBeDefined();
  return itemSignificance(element);
};

describe("itemSignificance", () => {
  it.each([
    ["ring of spell storing", "ID_WOTC_DMG_MAGIC_ITEM_RING_OF_SPELL_STORING"],
    ["potion of healing", "ID_WOTC_DMG_MAGIC_ITEM_POTION_OF_HEALING"],
    ["staff of power", "ID_WOTC_DMG_MAGIC_ITEM_STAFF_OF_POWER"],
  ])("classifies the %s as magic", (_name, id) => {
    expect(significanceOf(id)).toBe("magic");
  });

  it.each([
    ["thieves' tools", "ID_WOTC_PHB_ITEM_TOOL_THIEVES_TOOLS"],
    ["lute", "ID_WOTC_SRD_INSTRUMENT_LUTE"],
    ["crystal focus", "ID_WOTC_PHB_ITEM_CRYSTAL"],
  ])("classifies %s as a tool", (_name, id) => {
    expect(significanceOf(id)).toBe("tool");
  });

  it.each([
    ["hempen rope", "ID_WOTC_PHB_ITEM_ROPE_HEMPEN_50FEET"],
    ["oil", "ID_WOTC_PHB_ITEM_OIL_FLASK"],
    ["caltrops", "ID_WOTC_PHB_ITEM_CALTROPS_BAGOF20"],
    ["torch", "ID_WOTC_PHB_ITEM_TORCH"],
  ])("classifies %s as useful gear: its description reads as rules", (_name, id) => {
    expect(significanceOf(id)).toBe("useful-gear");
  });

  it.each([
    ["rations", "ID_WOTC_PHB_ITEM_RATIONS_1DAY"],
    ["a pouch", "ID_WOTC_PHB_ITEM_POUCH"],
    ["common clothes", "ID_WOTC_PHB_ITEM_CLOTHES_COMMON"],
    ["a waterskin", "ID_WOTC_PHB_ITEM_WATERSKIN"],
    ["an explorer's pack", "ID_WOTC_ITEM_EXPLORERS_PACK"],
    ["a longsword", "ID_WOTC_PHB_WEAPON_LONGSWORD"],
  ])("classifies %s as trivial", (_name, id) => {
    expect(significanceOf(id)).toBe("trivial");
  });

  it("treats a missing element and empty adventuring gear as trivial", () => {
    expect(itemSignificance(undefined)).toBe("trivial");
    const blank = {
      identity: { id: "ID_TEST_BLANK", name: "Blank", type: "Item", source: "Test" },
      setters: [{ name: "category", value: "Adventuring Gear" }],
      rules: [],
      supports: [],
      descriptionXml: "<p></p>",
    } as unknown as ParsedElement;
    expect(itemSignificance(blank)).toBe("trivial");
  });

  it("keeps gear that only grants a standing saving-throw benefit trivial, unless the benefit is timed", () => {
    const gear = (id: string, description: string) => ({
      identity: { id, name: id, type: "Item", source: "Test" },
      setters: [{ name: "category", value: "Adventuring Gear" }],
      rules: [],
      supports: [],
      descriptionXml: `<p>${description}</p>`,
    }) as unknown as ParsedElement;
    // A bedroll-shaped passive: true while slept in, nothing to look up.
    expect(itemSignificance(gear("ID_TEST_SLEEPING_SACK", "Fits one sleeper. While inside the sack, you automatically succeed on saving throws against bitter frost."))).toBe("trivial");
    expect(itemSignificance(gear("ID_TEST_FUR_WRAP", "While wrapped in the fur, you have advantage on saving throws against bitter frost."))).toBe("trivial");
    // The same benefit switched on for a set time is an effect the player uses.
    expect(itemSignificance(gear("ID_TEST_TONIC", "Whoever drinks the tonic has advantage on saving throws against venom for 1 hour."))).toBe("useful-gear");
    // A use cue alongside the saving throw still counts.
    expect(itemSignificance(gear("ID_TEST_FLARE", "As an action, light the flare; each creature nearby must succeed on a DC 12 saving throw."))).toBe("useful-gear");
  });

  it("reads capitalised game terms as rules cues, but not words that only contain them", () => {
    const gear = (id: string, description: string) => ({
      identity: { id, name: id, type: "Item", source: "Test" },
      setters: [{ name: "category", value: "Adventuring Gear" }],
      rules: [],
      supports: [],
      descriptionXml: `<p>${description}</p>`,
    }) as unknown as ParsedElement;
    // Newer printings capitalise the terms ("As a Bonus Action", "Advantage").
    expect(itemSignificance(gear("ID_TEST_SPARK_BOX", "As a Bonus Action, strike the box to light a candle within reach."))).toBe("useful-gear");
    expect(itemSignificance(gear("ID_TEST_CALM_SALTS", "Whoever sniffs the salts has Advantage on Saving Throws against fear for 1 minute."))).toBe("useful-gear");
    // Capitalised standing benefits still need a duration.
    expect(itemSignificance(gear("ID_TEST_WARM_CLOAK", "While worn, you have Advantage on Saving Throws against bitter frost."))).toBe("trivial");
    // Word boundaries still keep partial words out, whatever their case.
    expect(itemSignificance(gear("ID_TEST_CHECKERED_RUG", "A Checkered rug, Advantageous for Reactionary Transactions and Damaged floors."))).toBe("trivial");
  });

  it("classifies gear whose own description declares it a magic item as magic", () => {
    const gear = (id: string, description: string) => ({
      identity: { id, name: id, type: "Item", source: "Test" },
      setters: [{ name: "category", value: "Adventuring Gear" }],
      rules: [],
      supports: [],
      descriptionXml: `<p>${description}</p>`,
    }) as unknown as ParsedElement;
    // A potion filed under gear without a rarity, whose text says what it is.
    expect(itemSignificance(gear("ID_TEST_GLOW_DRAUGHT", "This potion is a magic item. Whoever drinks it glows faintly for 1 hour."))).toBe("magic");
    // Mentioning magic items in passing does not make the item one.
    expect(itemSignificance(gear("ID_TEST_VELVET_SATCHEL", "A lined satchel that can hold a magic item safely."))).toBe("trivial");
    expect(itemSignificance(gear("ID_TEST_LOCKED_CASE", "A lockable case that can hold a magic item. Opening it without the key needs a DC 15 check."))).toBe("useful-gear");
  });

  it("classifies an adorned record by its adorner, not its plain base", () => {
    expect(
      inventoryItemSignificance(library, {
        itemId: "ID_WOTC_PHB_WEAPON_QUARTERSTAFF",
        adorners: ["ID_WOTC_DMG_MAGIC_ITEM_STAFF_OF_POWER"],
      }),
    ).toBe("magic");
    expect(inventoryItemSignificance(library, { itemId: "ID_WOTC_PHB_WEAPON_QUARTERSTAFF", adorners: [] })).toBe("trivial");
  });
});
