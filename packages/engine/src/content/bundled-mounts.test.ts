/**
 * The Equipment tab's "Mounts & Vehicles" shop category, run against the
 * bundled SRD content (what the deployed client ships), not the third-party
 * corpus. Pins that the animals list and that each one has a description once
 * its stat block reference resolves, and that the land vehicles and feed,
 * which have no prose, show their generated stat lines. Asserts names and
 * non-emptiness only.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { CharacterService } from "../character/service.js";
import { createEmptyLibrary, replaceLibraryFiles, type ElementLibrary } from "./library.js";
import { createEngineMethodHandlers } from "../worker-handlers.js";

const bundled = (edition: string, file: string): URL =>
  new URL(`../../../../apps/client/public/content/${edition}/${file}`, import.meta.url);

async function loadLibrary(edition: string, ...files: string[]): Promise<ElementLibrary> {
  const library = createEmptyLibrary();
  const contents = files.map(async (file) =>
    [`testdata/${edition}/${file}`, await readFile(fileURLToPath(bundled(edition, file)), "utf8")] as const);
  replaceLibraryFiles(library, new Map(await Promise.all(contents)), false);
  return library;
}

interface Row {
  name: string;
  type: string;
  description: string | null;
}

function mountRows(library: ElementLibrary): Row[] {
  const service = new CharacterService(undefined, library);
  const handlers = createEngineMethodHandlers(service, library);
  const result = handlers.contentElements!({ itemCategory: "Mounts & Vehicles", limit: 500 }) as { items: Row[] };
  return result.items;
}

const ANIMALS_2024 = ["Camel", "Elephant", "Horse, Draft", "Horse, Riding", "Mastiff", "Mule", "Pony", "Warhorse"];
const ANIMALS_2014 = ["Camel", "Donkey", "Elephant", "Horse, Draft", "Horse, Riding", "Mastiff", "Pony", "Warhorse"];
const UNWRITTEN_GEAR = ["Carriage", "Cart", "Chariot", "Sled", "Wagon", "Feed (per day)"];

function expectStatLines(rows: Row[], names: readonly string[]): void {
  for (const name of names) {
    const row = rows.find((candidate) => candidate.name === name);
    expect(row, name).toBeDefined();
    expect(row?.description, name).toContain('<p class="stat-line">');
  }
}

describe("bundled Mounts & Vehicles list", () => {
  describe("SRD 5.2.1", () => {
    let library: ElementLibrary;
    let rows: Row[];
    beforeAll(async () => {
      library = await loadLibrary("srd-5.2.1", "items/items-mounts-vehicles.xml", "monsters/creatures.xml");
      rows = mountRows(library);
    });

    // The content marks them to be left off the sheet's list of what a
    // character carries, which does not make them any less for sale.
    it("lists the animals, marked hidden or not", () => {
      const names = rows.map((row) => row.name);
      for (const animal of ANIMALS_2024) expect(names, animal).toContain(animal);
    });

    it("gives every animal a description from its stat block", () => {
      for (const animal of ANIMALS_2024) {
        const row = rows.find((candidate) => candidate.name === animal);
        expect(row?.description, animal).toBeTruthy();
        expect(row!.description!.replace(/<[^>]*>/g, " "), animal).toMatch(/\bHP\b.*\d+/s);
      }
    });

    it("does not offer an animal as a switch among the additional features", () => {
      const service = new CharacterService(undefined, library);
      service.createCharacter("mounts");
      expect(service.getCharacterControls("mounts").filter((control) => ANIMALS_2024.includes(control.name))).toEqual([]);
    });

    it("shows a stat line for the land vehicles and feed, which have no prose", () => {
      expectStatLines(rows, UNWRITTEN_GEAR);
    });
  });

  describe("SRD 5.1", () => {
    it("lists the animals with descriptions", async () => {
      const library = await loadLibrary("srd-5.1", "items/items-mounts.xml");
      const rows = mountRows(library);
      for (const animal of ANIMALS_2014) {
        const row = rows.find((candidate) => candidate.name === animal);
        expect(row, animal).toBeDefined();
        expect(row?.description, animal).toBeTruthy();
      }
      expectStatLines(rows, [...UNWRITTEN_GEAR, "Bit and Bridle", "Saddlebags", "Stabling (per day)"]);
    });
  });
});
