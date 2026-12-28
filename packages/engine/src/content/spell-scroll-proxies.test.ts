/**
 * Generated per-spell Spell Scroll items carry the per-level metadata of the
 * corpus scroll templates: category Scrolls, type Scroll, stackable, zero
 * weight, and the level's rarity/cost, with the description quoting that
 * level's save DC, attack bonus, and rarity.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { createEmptyLibrary, replaceLibraryFiles, type ElementLibrary } from "./library.js";
import type { ParsedElement } from "./parser.js";
import { CharacterService } from "../character/service.js";
import { buildLoadIssues } from "../character/options.js";
import { buildCharacterSheetModel } from "../sheet/model.js";
import { buildCorpusLibrary } from "../testing/corpus.js";
import { shippedLibrary } from "../testing/player-library.js";
import { createEngineMethodHandlers } from "../worker-handlers.js";

let library: ElementLibrary;

beforeAll(async () => {
  library = await buildCorpusLibrary();
}, 120_000);

function setter(element: ParsedElement, name: string): { value: string; attrs?: Record<string, string> } | undefined {
  return element.setters.find((s) => s.name === name);
}

describe("generated spell-scroll proxies", () => {
  it("keeps a distinct scroll under the spell's own book and ruleset for every spell", async () => {
    for (const lib of [await shippedLibrary(), library]) {
      const spells = lib.byType.get("Spell")!;
      const scrolls = lib.byType.get("Magic Item")!.filter((item) => item.identity.id.startsWith("ID_INTERNAL_MAGIC_ITEM_"));
      const references = new Set<string>();
      for (const scroll of scrolls) {
        expect(lib.byId.get(scroll.identity.id)).toBe(scroll);
        const id = /element="([^"]+)"/.exec(scroll.descriptionXml!)![1]!;
        references.add(id);
        expect(scroll.identity.source).toBe(lib.byId.get(id)!.identity.source);
        expect(lib.ruleset.get(scroll.identity.id)).toBe(lib.ruleset.get(id));
        expect(setter(scroll, "cost")).toBeDefined();
        expect(setter(scroll, "rarity")).toBeDefined();
        expect(setter(scroll, "weight")?.attrs?.lb).toBe("0");
      }
      expect(references).toEqual(new Set(spells.map(({ identity }) => identity.id)));
    }
  });

  it("stamps cantrip scrolls as Common, 15 gp, DC 13 / +5", () => {
    const scroll = library.byId.get("ID_INTERNAL_MAGIC_ITEM_SPELL_SCROLL_ACID_SPLASH")!;
    expect(setter(scroll, "category")?.value).toBe("Scrolls");
    expect(setter(scroll, "type")?.value).toBe("Scroll");
    expect(setter(scroll, "rarity")?.value).toBe("Common");
    expect(setter(scroll, "stackable")?.value).toBe("true");
    expect(setter(scroll, "cost")?.value).toBe("15");
    expect(setter(scroll, "cost")?.attrs?.currency).toBe("gp");
    expect(setter(scroll, "weight")?.attrs?.lb).toBe("0");
    expect(scroll.descriptionXml).toContain("DC (13) and attack bonus (+5)");
    expect(scroll.descriptionXml).toContain("rarity (Common)");
  });

  it("stamps 3rd-level scrolls as Uncommon, 500 gp, DC 15 / +7", () => {
    const scroll = library.byId.get("ID_INTERNAL_MAGIC_ITEM_SPELL_SCROLL_FIREBALL")!;
    expect(setter(scroll, "rarity")?.value).toBe("Uncommon");
    expect(setter(scroll, "cost")?.value).toBe("500");
    expect(scroll.descriptionXml).toContain("DC (15) and attack bonus (+7)");
    expect(scroll.descriptionXml).toContain("rarity (Uncommon)");
  });

  it("stamps 9th-level scrolls as Legendary, 250000 gp, DC 19 / +11", () => {
    const scroll = library.byId.get("ID_INTERNAL_MAGIC_ITEM_SPELL_SCROLL_WISH")!;
    expect(setter(scroll, "rarity")?.value).toBe("Legendary");
    expect(setter(scroll, "cost")?.value).toBe("250000");
    expect(scroll.descriptionXml).toContain("DC (19) and attack bonus (+11)");
    expect(scroll.descriptionXml).toContain("rarity (Legendary)");
  });
});

const desktopId = "ID_INTERNAL_MAGIC_ITEM_SPELL_SCROLL_MIST";
const spell = (book: string, edition: string, effect: string, core = false, facts = "") => `<elements>
  <element name="${book}" type="Source" source="Test" id="ID_TEST_SOURCE_${book}">
    <setters><set name="ruleset">${edition}</set><set name="core">${core}</set>${facts}</setters>
  </element>
  <element name="Mist" type="Spell" source="${book}" id="ID_${book}_SPELL_MIST">
    <description><p>${effect}</p></description><setters><set name="level">2</set></setters>
  </element>
</elements>`;
const original = spell("Copper", "2014", "Shimmer");
const revised = spell("Silver", "2024", "Glimmer", true);

function shop(...books: string[]) {
  const lib = createEmptyLibrary();
  replaceLibraryFiles(lib, [
    ["templates.xml", `<elements>
      <element name="Paper" type="Magic Item" source="Test" id="ID_WOTC_DMG24_MAGIC_ITEM_SPELL_SCROLL_LEVEL_2">
        <description><p>Check 27. Attack +16.</p></description>
        <setters><set name="category">Scrolls</set><set name="stackable">true</set>
          <set name="cost" currency="gp">73</set><set name="rarity">Scarce</set></setters>
      </element>
    </elements>`],
    ...books.map((xml, index) => [`imports/${index}.xml`, xml] as const),
  ]);
  const service = new CharacterService(undefined, lib);
  const characterId = service.createCharacter("Reader").id;
  const handlers = createEngineMethodHandlers(service, lib);
  const browse = () => (handlers.contentElements!({ characterId, itemCategory: "Scrolls", search: "Mist" }) as {
    items: Array<{ id: string; source: string; description: string }>;
  }).items;
  return { lib, service, characterId, handlers, browse };
}

describe("the desktop scroll id", () => {
  it.each([["2014", "Copper", "Shimmer"], ["2024", "Silver", "Glimmer"]])(
    "resolves a %s purchase and a saved copy through to the printed card", (mode, source, effect) => {
      const { lib, service, characterId, handlers, browse } = shop(revised, original);
      service.setRulesetMode(characterId, mode);
      const rows = browse();
      expect(rows).toHaveLength(1);
      const row = rows[0]!;
      expect(row.source).toBe(source);
      expect(row.description).toContain(effect);
      const [item] = service.addItem(characterId, { itemId: row.id }).items;
      expect(item).toMatchObject({ itemId: desktopId, displayElementId: row.id, source });
      expect(handlers.contentElement!(item!.displayElementId)).toMatchObject({ source, description: row.description });
      if (mode === "2024") {
        expect(item).toMatchObject({ priceGp: 73, rarity: "Scarce" });
        expect(item!.description).toContain("Check 27. Attack +16.");
      }
      const xml = service.exportCharacterXml(characterId);
      expect(xml).toContain(`id="${desktopId}"`);
      const loaded = service.importCharacterXml("Copy", xml);
      expect(service.getInventory("Copy").items).toEqual([item]);
      expect(service.exportCharacterXml("Copy")).toBe(xml);
      const sheet = buildCharacterSheetModel(loaded, lib, { mode: "full" });
      const card = sheet.pages.find((page) => page.templateKind === "item-cards")!.sections[0]!;
      const words = card.rows.flatMap((row) => row.kind === "tokens" ? row.tokens : row.lines);
      expect(words).toEqual(expect.arrayContaining([source, effect]));
      expect(service.addItem("Copy", { itemId: row.id }).items).toMatchObject([{ amount: 2, itemId: desktopId }]);
    },
  );

  it("keeps both editions and a third book distinct regardless of file order", () => {
    const extra = spell("Brass", "2024", "Twinkle");
    const { service, characterId, browse } = shop(original, revised, extra);
    const offers = browse();
    expect(offers).toEqual(shop(extra, revised, original).browse());
    expect(offers.find((row) => row.source === "Silver")).toEqual(shop(revised).browse()[0]);
    expect(offers).toHaveLength(3);
    for (const { id } of offers) service.addItem(characterId, { itemId: id });
    service.importCharacterXml("Copy", service.exportCharacterXml(characterId));
    expect(service.getInventory("Copy").items.map(({ source }) => source).sort()).toEqual(["Brass", "Copper", "Silver"]);
  });

  it.each([["2014", "Bronze", ["Bronze"]], ["all", "Bronze", ["Bronze", "Silver"]], ["2024", "Silver", ["Bronze", "Silver"]]])(
    "means the copy of a book without an edition for a %s character unless that is the 2024 one", (mode, meant, sold) => {
      const { service, characterId, browse } = shop(revised, spell("Bronze", "shared", "Gleam"));
      service.setRulesetMode(characterId, mode);
      const rows = browse();
      expect(rows.map(({ source }) => source).sort()).toEqual(sold);
      for (const { id } of rows) service.addItem(characterId, { itemId: id });
      service.importCharacterXml("Copy", service.exportCharacterXml(characterId));
      const items = service.getInventory("Copy").items;
      expect(items.map(({ source }) => source).sort()).toEqual(sold);
      expect(items.find(({ itemId }) => itemId === desktopId)!.source).toBe(meant);
    },
  );

  it("means the newest printing, and a playtest version only when no book has the spell", () => {
    const dated = (book: string, release: string, more = "") =>
      spell(book, "shared", book, false, `<set name="release">${release}</set>${more}`);
    const books = [dated("Amber", "20150407"), dated("Coral", "20201117"), dated("Beryl", "20991231", '<set name="playtest">true</set>')];
    for (const [files, meant] of [[books, "Coral"], [[...books].reverse(), "Coral"], [[books[2]!], "Beryl"]] as const) {
      const { service, characterId } = shop(...files);
      expect(service.addItem(characterId, { itemId: desktopId }).items).toMatchObject([{ itemId: desktopId, source: meant }]);
    }
  });

  it("keeps a lone 2024 spell readable under the desktop id before and after another edition arrives", () => {
    const { service, characterId, handlers, browse, lib } = shop(revised);
    service.setRulesetMode(characterId, "2024");
    const [row] = browse();
    expect(handlers.contentElement!(desktopId)).toEqual(row);
    service.addItem(characterId, { itemId: row!.id });
    expect(buildLoadIssues(service.getCharacter(characterId), lib).filter((issue) => issue.kind === "equipmentMissing")).toEqual([]);
    expect(service.getInventory(characterId).items[0]).toMatchObject({ itemId: desktopId, source: "Silver" });
    replaceLibraryFiles(lib, [...lib.fileContents!, ["imports/new.xml", original]]);
    expect(browse()).toEqual([row]);
    expect(service.getInventory(characterId).items[0]).toMatchObject({ itemId: desktopId, source: "Silver" });
  });
});
