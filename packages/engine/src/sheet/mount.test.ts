import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { emptyCharacterState } from "../character/state.js";
import { createEmptyLibrary, replaceLibraryFiles } from "../content/library.js";
import { localTemplateBundle } from "../testing/sheet-bundle.js";
import { buildCharacterSheetModel } from "./model.js";
import { writeCharacterSheetPdfWithTemplateBundle } from "./pdf.js";

const standardFontDataUrl = join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts/");

const mount = (id: string, name: string, body: string) => `
  <element id="${id}" name="${name}" type="Item" source="Sky Farm">
    <setters><set name="type">Mount</set><set name="category">Mounts &amp; Vehicles</set></setters>
    <description>${body}</description>
  </element>`;
const pack = `<elements>
  ${mount("ID_TEST_FOX", "Riverfox", '<div element="ID_TEST_RIVER_INFO" />')}
  <element id="ID_TEST_RIVER_INFO" name="Riverfox" type="Information" source="Sky Farm">
    <description>
      <p>Small Beast</p><ul><li><strong>AC</strong> 14</li><li>Initiative +3 (13)</li>
        <li>HP 22 (4d8 + 4)</li><li>Speed 35 ft.</li><li>Carrying Capacity 123 lb.</li></ul>
      <table><tr><td>STR</td><td>12</td><td>+1</td><td>+1</td><td>DEX</td><td>16</td><td>+3</td><td>+5</td><td>CON</td><td>12</td><td>+1</td><td>+1</td></tr>
      <tr><td>INT</td><td>4</td><td>-3</td><td>-3</td><td>WIS</td><td>11</td><td>+0</td><td>+0</td><td>CHA</td><td>7</td><td>-2</td><td>-2</td></tr></table>
      <ul><li>Senses Keen eyes</li><li>Challenge 2 (PB +2)</li></ul>
      <h4>Actions</h4><ul><li>Skipping strike.</li></ul>
    </description>
  </element>
  ${mount("ID_TEST_CAT", "Coalcat", "<p>Carrying Capacity. 72 lb.</p>")}
  <element id="ID_TEST_COAL" name="Coalcat" type="Companion" source="Sky Farm">
    <setters><set name="ac">13</set><set name="hp">16 (3d8 + 3)</set><set name="speed">25 ft.</set>
      <set name="strength">12</set><set name="dexterity">8</set><set name="constitution">12</set>
      <set name="intelligence">4</set><set name="wisdom">10</set><set name="charisma">14</set>
      <set name="actions">ID_TEST_DASH</set><set name="challenge">1</set>
    </setters>
  </element>
  <element id="ID_TEST_DASH" name="Ash leap" type="Companion Action" source="Sky Farm"><description><p>Leap ahead.</p></description></element>
  ${mount("ID_TEST_BIRD", "Greybird", "<p>Travel notes.</p>")}
</elements>`;

function setup() {
  const library = createEmptyLibrary();
  replaceLibraryFiles(library, new Map([["imports/farm.xml", pack]]));
  const state = emptyCharacterState("Rill");
  state.items = ["ID_TEST_FOX", "ID_TEST_CAT", "ID_TEST_BIRD"].map((itemId) => ({
    itemId, identifier: itemId, name: library.byId.get(itemId)!.identity.name,
    amount: 1, equipped: false, attuned: false, adorners: [], card: true, detailsName: "", notes: "",
  }));
  return { library, state };
}

describe("mount pages", () => {
  it("prints each mount independently and retains a normal card without stats", async () => {
    const { state, library } = setup();
    const model = buildCharacterSheetModel(state, library, { mode: "full", include: { background: false } });
    const mounts = model.pages.filter((page) => page.templateKind === "companion");
    expect(mounts).toHaveLength(2);
    expect(model.formValues).toMatchObject({
      "mount.2.companion_hp_max": "22", "mount.2.companion_hd": "4d8", "mount.2.companion_initiative": "+3",
      "mount.3.companion_hp_max": "16", "mount.3.companion_initiative": "-1",
    });
    expect(JSON.stringify(mounts[0])).toContain("DEX +5");
    const cards = model.pages.find((p) => p.templateKind === "item-cards");
    expect(cards?.sections).toHaveLength(1);
    expect(JSON.stringify(cards)).toContain("Greybird");
    const pdf = await writeCharacterSheetPdfWithTemplateBundle(model, localTemplateBundle("2024"));
    const task = getDocument({ data: new Uint8Array(pdf), standardFontDataUrl });
    const doc = await task.promise;
    const pageText = async (index: number) =>
      (await (await doc.getPage(index)).getTextContent()).items.map((i) => "str" in i ? i.str : "").join(" ");
    expect(await pageText(2)).toMatch(/Riverfox/i);
    expect(await pageText(2)).toContain("Skipping strike");
    expect(await pageText(3)).toMatch(/Coalcat/i);
    expect(await pageText(3)).toContain("Ash leap");
    expect(await pageText(3)).not.toMatch(/Riverfox/i);
    await task.destroy();
  }, 30000);

  it("respects edition boundaries, per-item choices and sheet settings", () => {
    const { state, library } = setup();
    const count = (mode: "full" | "lite", itemCards = true) =>
      buildCharacterSheetModel(state, library, { mode, include: { itemCards } }).pages.filter((p) => p.templateKind === "companion").length;
    expect(count("lite")).toBe(0);
    expect(count("full", false)).toBe(0);
    state.items[0]!.card = false;
    expect(count("full")).toBe(1);
    library.ruleset.set("ID_TEST_COAL", "2024");
    expect(count("full")).toBe(0);
  });
});

// Synthetic travel-only items with the manifest path and identity used by the browser.
const legacyFile = "srd-5.1/items/items-mounts.xml";
const legacyItems = [
  ["CAMEL", "Camel", "9", "15", "50", "-1", "Bite"],
  ["DONKEY", "Donkey", "10", "11", "40", "+0", "Sure-Footed"],
  ["ELEPHANT", "Elephant", "12", "76", "40", "-1", "Stomp"],
  ["HORSE_DRAFT", "Horse, Draft", "10", "19", "40", "+0", "2d4 + 4"],
  ["HORSE_RIDING", "Horse, Riding", "10", "13", "60", "+0", "2d4 + 3"],
  ["WARHORSE", "Warhorse", "11", "19", "60", "+1", "2d6 + 4"],
] as const;
const legacyId = (key: string) => `ID_WOTC_PHB_ITEM_${key}`;
const legacyPack = `<elements>
  <element id="ID_TEST_BOOK" name="Player’s Handbook" type="Source" source="Synthetic" />
  ${legacyItems.map(([key, name]) => mount(legacyId(key), name, "<p>Carrying Capacity. 101 lb.</p>")
    .replace("Sky Farm", "Player’s Handbook")).join("")}
</elements>`;

function setupLegacy(path = legacyFile, xml = legacyPack) {
  const library = createEmptyLibrary();
  replaceLibraryFiles(library, new Map([[path, xml]]));
  const state = emptyCharacterState("Birch");
  state.rulesetMode = "2014";
  state.items = legacyItems.map(([key, name]) => ({
    itemId: legacyId(key), identifier: key, name,
    amount: 1, equipped: false, attuned: false, adorners: [], card: true, detailsName: "", notes: "",
  }));
  const sheet = () => buildCharacterSheetModel(state, library, { mode: "full", include: { background: false } });
  const count = () => sheet().pages.filter((page) => page.templateKind === "companion").length;
  return { state, library, sheet, count };
}

describe("bundled 2014 mounts", () => {
  it("renders the six stat blocks into independent 2014 PDF pages and explains the Donkey mapping", async () => {
    const { sheet } = setupLegacy();
    const model = sheet();
    expect(model.pages.filter((page) => page.templateKind === "companion")).toHaveLength(6);
    expect(model.pages.some((page) => page.templateKind === "item-cards")).toBe(false);
    const pdf = await writeCharacterSheetPdfWithTemplateBundle(model, localTemplateBundle("2014"));
    const task = getDocument({ data: new Uint8Array(pdf), standardFontDataUrl });
    try {
      const doc = await task.promise;
      for (const [index, [, name, ac, hp, speed, initiative, feature]] of legacyItems.entries()) {
        const page = index + 2;
        const field = (key: string) => model.formValues?.[`mount.${page}.companion_${key}`];
        expect([field("kind"), field("armor_class"), field("hp_max"), field("speed_walking"), field("initiative")])
          .toEqual([name, ac, hp, speed, initiative]);
        expect(field("proficiency_bonus")).toBe("+2");
        const content = await (await doc.getPage(page)).getTextContent();
        const text = content.items.map((item) => "str" in item ? item.str : "").join(" ").replace(/\s+/g, " ");
        expect(text.toLowerCase()).toContain(name.toLowerCase());
        expect(text).toContain(feature);
        expect(text).toContain("101 lb.");
        if (name === "Donkey") expect(text).toContain("Donkey uses Mule statistics.");
        if (name === "Elephant") expect(text).toContain("DC 12 Strength");
        if (name === "Warhorse") expect(text).toContain("DC 14 Strength");
      }
    } finally {
      await task.destroy();
    }
  }, 30000);

  it("follows the character's enabled rules, sources and individual Card switches", () => {
    const { state, library, count } = setupLegacy();
    state.rulesetMode = "2024";
    expect(count()).toBe(0);
    state.rulesetMode = "all";
    expect(count()).toBe(6);
    state.restrictedSources.push("ID_TEST_BOOK");
    expect(count()).toBe(0);
    state.restrictedSources = [];
    library.ruleset.set(legacyId("CAMEL"), "2024");
    state.items[1]!.card = false;
    expect(count()).toBe(4);
  });

  it("keeps ordinary cards for lookalikes and uploaded replacements", () => {
    expect(setupLegacy(`imports/custom/${legacyFile}`).count()).toBe(0);
    expect(setupLegacy(legacyFile, legacyPack.replace('name="Camel"', 'name="Meadow camel"')).count()).toBe(5);
    expect(setupLegacy(legacyFile, legacyPack.replaceAll("Player’s Handbook", "Monster Manual")).count()).toBe(0);
    const { library, count, sheet } = setupLegacy();
    replaceLibraryFiles(library, new Map([[legacyFile, legacyPack], ["imports/override.xml", legacyPack]]));
    expect(count()).toBe(0);
    expect(sheet().pages.some((page) => page.templateKind === "item-cards")).toBe(true);
  });
});
