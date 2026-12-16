/**
 * The equipment page's tables, built from synthetic items: the lb column
 * prints each stack's total (what Weight Carried adds up), sized for its
 * three-character cell, and carried mounts and vehicles fill the Mounts &
 * Vehicles slots instead of the gear table.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import type { CharacterState } from "../character/state.js";
import { buildFighter3, sharedLibrary } from "../testing/character-factory.js";
import { buildCharacterSheetModel } from "./model.js";

const item = (id: string, name: string, setters: string) =>
  `\t<element name="${name}" type="Item" source="Table Forge" id="${id}">\n\t\t<description><p>Plain.</p></description>\n\t\t<setters>${setters}</setters>\n\t</element>`;
const gear = (lb: string, text: string, stackable = true) =>
  `<set name="category">Adventuring Gear</set><set name="weight" lb="${lb}">${text}</set>${stackable ? '<set name="stackable">true</set>' : ""}`;
const mount = (type: string | null) =>
  `<set name="category">Mounts &amp; Vehicles</set><set name="weight" lb="0">—</set>${type === null ? "" : `<set name="type">${type}</set>`}`;

const PACK = `<?xml version="1.0" encoding="utf-8"?>
<elements>
\t<element name="Table Forge" type="Source" source="Table Forge" id="ID_TEST_SOURCE_TABLE_FORGE">
\t\t<description><p>Homebrew.</p></description>
\t\t<setters><set name="abbreviation">TF</set><set name="url">https://local.homebrew</set><set name="homebrew">true</set></setters>
\t</element>
${item("ID_TEST_ITEM_NEEDLE", "Test Needle", gear("0.05", "1/20 lb."))}
${item("ID_TEST_ITEM_BEAD", "Test Bead", gear("0.02", "1/50 lb."))}
${item("ID_TEST_ITEM_INGOT", "Test Ingot", gear("2.5", "2 1/2 lb."))}
${item("ID_TEST_ITEM_FLASK", "Test Flask", gear("0.5", "1/2 lb."))}
${item("ID_TEST_ITEM_PEBBLE", "Test Pebble", gear("0", "—"))}
${item("ID_TEST_ITEM_PONY", "Test Pony", mount("Mount"))}
${item("ID_TEST_ITEM_HOUND", "Test Hound", mount("Mount"))}
${item("ID_TEST_ITEM_CART", "Test Cart", mount("Vehicle"))}
${item("ID_TEST_ITEM_SADDLE", "Test Saddle", mount(null))}
</elements>
`;

let library: ElementLibrary;
beforeAll(async () => {
  const base = await sharedLibrary();
  const files = new Map(base.fileContents);
  files.set("imports/equipment-tables-test.xml", PACK);
  library = { ...base, fileContents: new Map<string, string>() } as ElementLibrary;
  replaceLibraryFiles(library, files);
}, 120_000);

/** A fighter carrying only the given items (its starting gear removed). */
function carrying(id: string, items: ReadonlyArray<[string, number]>): CharacterState {
  const { service } = buildFighter3(library, id);
  for (const record of service.getInventory(id).items) service.removeItem(id, record.identifier, record.amount);
  for (const [itemId, amount] of items) service.addItem(id, { itemId, amount, baseElementId: null });
  return structuredClone(service.getCharacter(id));
}

const values = (state: CharacterState) => buildCharacterSheetModel(state, library, { mode: "lite" }).formValues ?? {};
const row = (fields: Record<string, unknown>, prefix: string, name: string): { count: unknown; weight: unknown } | undefined => {
  for (let slot = 0; fields[`${prefix}_name.${slot}`] !== undefined; slot++) {
    if (fields[`${prefix}_name.${slot}`] === name) return { count: fields[`${prefix}_count.${slot}`], weight: fields[`${prefix}_weight.${slot}`] };
  }
  return undefined;
};
const notes = (fields: Record<string, unknown>) => String(fields["equipment_page_magic_items"] ?? "");

describe("the equipment page's lb column", () => {
  it("prints each stack's total, sized for the cell, and a dash for nothing to weigh", () => {
    const fields = values(carrying("Weights", [
      ["ID_TEST_ITEM_NEEDLE", 20], ["ID_TEST_ITEM_BEAD", 1], ["ID_TEST_ITEM_INGOT", 5], ["ID_TEST_ITEM_FLASK", 1], ["ID_TEST_ITEM_PEBBLE", 3],
    ]));
    // 20 x 1/20 lb, never the per-unit "1/20" that would not fit.
    expect(row(fields, "equipment_page_gear", "Test Needle")).toEqual({ count: "20", weight: "1" });
    expect(row(fields, "equipment_page_gear", "Test Bead")?.weight).toBe(".02");
    expect(row(fields, "equipment_page_gear", "Test Ingot")?.weight).toBe("13");
    expect(row(fields, "equipment_page_gear", "Test Flask")?.weight).toBe(".5");
    expect(row(fields, "equipment_page_gear", "Test Pebble")?.weight).toBe("—");
    // No weight continues on a continuation page: every cell is at most three characters.
    for (const [key, value] of Object.entries(fields)) {
      if (/^equipment_page_gear_weight\./.test(key)) expect(String(value).length, key).toBeLessThanOrEqual(3);
    }
  });

  it("gives the notes column the stack's total to a tenth of a pound", () => {
    const state = carrying("Stowed", [["ID_TEST_ITEM_INGOT", 5], ["ID_TEST_ITEM_NEEDLE", 20]]);
    // A third container has no rows: its cargo is listed in the notes column.
    state.storages = ["#1", "#2", "Crate"];
    state.items.forEach((record) => { record.storage = "Crate"; });
    expect(notes(values(state))).toContain("Crate, stowed. Test Ingot (×5, 12.5 lb); Test Needle (×20, 1 lb).");
  });
  it("gives the page's run projection the same weights as the drawn table, mounts included", () => {
    const state = carrying("Projection", [["ID_TEST_ITEM_NEEDLE", 20], ["ID_TEST_ITEM_INGOT", 5], ["ID_TEST_ITEM_PONY", 1]]);
    const model = buildCharacterSheetModel(state, library, { mode: "lite" });
    const inventory = model.pages.find((page) => page.templateKind === "equipment")!.sections.find((section) => section.title === "inventory")!;
    const lines = inventory.rows.map((entry) => entry.kind === "tokens" ? entry.tokens.join(" ") : entry.lines.join(" "));
    const fields = model.formValues ?? {};
    expect(lines).toContain(`Test Needle 20 ${row(fields, "equipment_page_gear", "Test Needle")!.weight}`);
    expect(lines).toContain("Test Ingot 5 13");
    // The projection has one gear list and no Mounts & Vehicles area.
    expect(lines).toContain("Test Pony 1 \u2014");
  });
});

describe("Mounts & Vehicles", () => {
  it("puts carried mounts and vehicles in the free slots, leaving tack in the gear table", () => {
    const fields = values(carrying("Stable", [["ID_TEST_ITEM_PONY", 1], ["ID_TEST_ITEM_SADDLE", 1], ["ID_TEST_ITEM_CART", 1]]));
    expect(fields["equipment_page_vehicle_1_name"]).toBe("Test Pony");
    expect(fields["equipment_page_vehicle_2_name"]).toBe("Test Cart");
    expect(row(fields, "equipment_page_gear", "Test Pony")).toBeUndefined();
    expect(row(fields, "equipment_page_gear", "Test Cart")).toBeUndefined();
    expect(row(fields, "equipment_page_gear", "Test Saddle")).toBeDefined();
  });

  it("keeps a named container and its cargo, matches a container named for the mount, and continues the rest in the notes", () => {
    const state = carrying("Caravan", [
      ["ID_TEST_ITEM_HOUND", 2], ["ID_TEST_ITEM_PONY", 1], ["ID_TEST_ITEM_CART", 1], ["ID_TEST_ITEM_FLASK", 1],
    ]);
    // Slot 1 is the pony's own container (its saddlebags' cargo stays); slot 2
    // is a placeholder holding cargo, so no mount may take it.
    state.storages = ["Test Pony", "#2"];
    const flask = state.items.find((record) => record.itemId === "ID_TEST_ITEM_FLASK")!;
    flask.storage = "#2";
    const fields = values(state);
    expect(fields["equipment_page_vehicle_1_name"]).toBe("Test Pony");
    expect(fields["equipment_page_vehicle_2_name"]).toBe("#2");
    expect(fields["equipment_page_vehicle_2_cargo_name.0"]).toBe("Test Flask");
    expect(notes(fields)).toContain("Mounts & vehicles (continued). Test Hound (×2); Test Cart.");
  });

  it("keeps named containers and blanks an unused placeholder slot", () => {
    const state = carrying("NoMounts", [["ID_TEST_ITEM_FLASK", 1]]);
    state.storages = ["Saddlebags", "#2"];
    const fields = values(state);
    expect(fields["equipment_page_vehicle_1_name"]).toBe("Saddlebags");
    expect(fields["equipment_page_vehicle_2_name"]).toBe("");
  });

  it("keeps a placeholder name while something is stowed in it", () => {
    const state = carrying("StowedInPlaceholder", [["ID_TEST_ITEM_FLASK", 1]]);
    state.storages = ["#1", "#2"];
    state.items[0]!.storage = "#2";
    const fields = values(state);
    expect(fields["equipment_page_vehicle_1_name"]).toBe("");
    expect(fields["equipment_page_vehicle_2_name"]).toBe("#2");
  });
});
