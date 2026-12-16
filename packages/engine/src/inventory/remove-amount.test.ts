/**
 * Removing part of a stack only lowers the record's amount: the record keeps
 * its equip state and its automatic attack row. Removing the whole stack drops
 * the record and the row. Moving a whole record that has an attack row into a
 * container never merges it away, so the row cannot be left naming a record
 * that no longer exists.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import { CharacterService } from "../character/service.js";
import { sharedLibrary } from "../testing/character-factory.js";

const KNIFE = "ID_TEST_WEAPON_STACKED_KNIFE";

// Synthetic content: a stackable one-handed weapon, so stacks can merge.
const PACK = `<?xml version="1.0" encoding="utf-8"?>
<elements>
\t<element name="Stacked Knife" type="Weapon" source="Remove Amount Test" id="${KNIFE}">
\t\t<supports>ID_INTERNAL_WEAPON_CATEGORY_SIMPLE_MELEE, ID_INTERNAL_DAMAGE_TYPE_PIERCING</supports>
\t\t<description><p>A test knife.</p></description>
\t\t<setters>
\t\t\t<set name="category">Weapons</set>
\t\t\t<set name="slot">onehand</set>
\t\t\t<set name="damage" type="piercing">1d4</set>
\t\t\t<set name="stackable">true</set>
\t\t</setters>
\t</element>
</elements>
`;

let library: ElementLibrary;
beforeAll(async () => {
  const base = await sharedLibrary();
  const files = new Map(base.fileContents);
  files.set("imports/remove-amount-test.xml", PACK);
  library = { ...base, fileContents: new Map<string, string>() } as ElementLibrary;
  replaceLibraryFiles(library, files);
}, 120_000);

/** The stored attack rows (state rows carry the item identifier they name). */
const rows = (service: CharacterService, id: string) => service.getCharacter(id).attacks;

/** The opening tag of an inventory record in the stored document. */
function itemTag(service: CharacterService, id: string, identifier: string): string {
  const tags = service.documentOf(id).raw.match(/<item\b[^>]*>/g) ?? [];
  const tag = tags.find((candidate) => candidate.includes(`identifier="${identifier}"`));
  expect(tag).toBeDefined();
  return tag!;
}

function equippedKnives(): { service: CharacterService; id: string; identifier: string } {
  const service = new CharacterService(undefined, library);
  const id = service.createCharacter("Knife Stack").id;
  const dto = service.addItem(id, { itemId: KNIFE, amount: 3, baseElementId: null });
  const knife = dto.items.find((item) => item.itemId === KNIFE)!;
  expect(knife.isEquipped).toBe(true);
  expect(knife.amount).toBe(3);
  expect(rows(service, id).filter((row) => row.identifier === knife.identifier)).toHaveLength(1);
  return { service, id, identifier: knife.identifier };
}

describe("removing part of an item stack", () => {
  it("keeps the record equipped and its attack row when one of three is removed", () => {
    const { service, id, identifier } = equippedKnives();
    const dto = service.removeItem(id, identifier, 1);
    const knife = dto.items.find((item) => item.identifier === identifier)!;
    expect(knife.amount).toBe(2);
    expect(knife.isEquipped).toBe(true);
    expect(rows(service, id).filter((row) => row.identifier === identifier)).toHaveLength(1);
    expect(itemTag(service, id, identifier)).toContain(`amount="2"`);
  });

  it("drops the amount attribute when two of three are removed", () => {
    const { service, id, identifier } = equippedKnives();
    const dto = service.removeItem(id, identifier, 2);
    expect(dto.items.find((item) => item.identifier === identifier)!.amount).toBe(1);
    expect(itemTag(service, id, identifier)).not.toContain("amount=");
    expect(rows(service, id).filter((row) => row.identifier === identifier)).toHaveLength(1);
  });

  it("removes the record and its attack row when the whole stack is removed", () => {
    const { service, id, identifier } = equippedKnives();
    const dto = service.removeItem(id, identifier, 3);
    expect(dto.items.some((item) => item.identifier === identifier)).toBe(false);
    expect(rows(service, id).some((row) => row.identifier === identifier)).toBe(false);
  });

  it("removes the whole stack when no amount is given", () => {
    const { service, id, identifier } = equippedKnives();
    const dto = service.removeItem(id, identifier);
    expect(dto.items.some((item) => item.identifier === identifier)).toBe(false);
    expect(rows(service, id)).toEqual([]);
  });

  it.each([0, -1, 4, 1.5, Number.NaN])("rejects removing %s of a stack of three", (amount) => {
    const { service, id, identifier } = equippedKnives();
    const before = service.documentOf(id).raw;
    expect(() => service.removeItem(id, identifier, amount)).toThrow(
      expect.objectContaining({ code: "invalid-argument" }),
    );
    expect(service.documentOf(id).raw).toBe(before);
  });

  it("reports an unknown record as not found", () => {
    const { service, id } = equippedKnives();
    expect(() => service.removeItem(id, "no-such-record", 1)).toThrow(expect.objectContaining({ code: "not-found" }));
  });
});

describe("moving a whole record with an attack row into storage", () => {
  it("keeps it as its own record beside an identical stowed stack, so its row stays valid", () => {
    const service = new CharacterService(undefined, library);
    const id = service.createCharacter("Knife Storage").id;
    // A free stowed stack to merge into, with no attack row of its own.
    let dto = service.addItem(id, { itemId: KNIFE, amount: 2, baseElementId: null });
    const stowed = dto.items.find((item) => item.itemId === KNIFE)!;
    service.equipItem(id, stowed.identifier, "none");
    const stowedRow = rows(service, id).find((row) => row.identifier === stowed.identifier)!;
    service.deleteAttack(id, stowedRow.id);
    service.setItemStorage(id, stowed.identifier, "#1");
    expect(rows(service, id)).toEqual([]);

    // An equipped carried knife with its automatic row.
    dto = service.addItem(id, { itemId: KNIFE, amount: 1, baseElementId: null });
    const wielded = dto.items.find((item) => item.itemId === KNIFE && item.identifier !== stowed.identifier)!;
    expect(wielded.isEquipped).toBe(true);
    expect(rows(service, id).filter((row) => row.identifier === wielded.identifier)).toHaveLength(1);

    dto = service.setItemStorage(id, wielded.identifier, "#1");
    const identifiers = new Set(dto.items.map((item) => item.identifier));
    expect(identifiers.has(wielded.identifier)).toBe(true);
    for (const row of rows(service, id)) {
      if (row.identifier !== "") expect(identifiers.has(row.identifier)).toBe(true);
    }
    expect(dto.items.find((item) => item.identifier === stowed.identifier)!.amount).toBe(2);
  });

  it("still merges a record without an attack row into an identical stowed stack", () => {
    const service = new CharacterService(undefined, library);
    const id = service.createCharacter("Knife Merge").id;
    let dto = service.addItem(id, { itemId: KNIFE, amount: 2, baseElementId: null });
    const first = dto.items.find((item) => item.itemId === KNIFE)!;
    service.equipItem(id, first.identifier, "none");
    service.deleteAttack(id, rows(service, id)[0]!.id);
    service.setItemStorage(id, first.identifier, "#1");

    dto = service.addItem(id, { itemId: KNIFE, amount: 1, baseElementId: null });
    const second = dto.items.find((item) => item.identifier !== first.identifier)!;
    service.equipItem(id, second.identifier, "none");
    service.deleteAttack(id, rows(service, id)[0]!.id);

    dto = service.setItemStorage(id, second.identifier, "#1");
    expect(dto.items.filter((item) => item.itemId === KNIFE)).toHaveLength(1);
    expect(dto.items.find((item) => item.identifier === first.identifier)!.amount).toBe(3);
  });
});
