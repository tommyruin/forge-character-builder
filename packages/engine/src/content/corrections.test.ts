/**
 * The slips of the public elements repository that the builder reads as what
 * they mean.
 */

import { describe, expect, it } from "vitest";
import { importedLibrary, repositoryFiles } from "../testing/player-library.js";
import { CORRECTIONS, slipCorrector } from "./corrections.js";
import { createEmptyLibrary, replaceLibraryFiles } from "./library.js";

const SLIP = "ID_PHB_SPELL_GASEOUS_FROM";
const MEANT = "ID_PHB_SPELL_GASEOUS_FORM";

const feature = (grant: string): string => `<elements>
  <element name="Mist Walk" type="Feat" source="Sample" id="ID_SAMPLE_FEAT_MIST_WALK">
    <rules><grant type="Spell" id="${grant}" /></rules>
  </element>
</elements>`;

describe("a slip in the content", () => {
  it("is read as what it means, and the file keeps its own text", () => {
    const library = createEmptyLibrary();
    replaceLibraryFiles(library, [["sample.xml", feature(SLIP)]]);
    expect(library.byId.get("ID_SAMPLE_FEAT_MIST_WALK")!.rules).toEqual([expect.objectContaining({ id: MEANT })]);
    expect(library.fileContents!.get("sample.xml")).toBe(feature(SLIP));
  });

  it("is left alone where a file defines it, or where it only begins a longer id", () => {
    const defines = `<elements><element name="Mist" type="Spell" source="Sample" id="${SLIP}" /></elements>`;
    expect(slipCorrector([feature(SLIP), defines])(feature(SLIP))).toBe(feature(SLIP));
    expect(slipCorrector([])(feature(`${SLIP}_GREATER`))).toBe(feature(`${SLIP}_GREATER`));
  });

  it("fills in a count whose placeholder lost its opening braces", () => {
    const read = (usage: string) => {
      const library = createEmptyLibrary();
      replaceLibraryFiles(library, [["sample.xml", `<elements><element name="Aid" type="Feat" source="Sample" id="ID_SAMPLE_FEAT_AID"><sheet usage="${usage}"><description>Help.</description></sheet></element></elements>`]]);
      return library.byId.get("ID_SAMPLE_FEAT_AID")!.sheets[0]!.usage;
    };
    expect(read("wisdom:modifier}}/Long Rest")).toBe("{{wisdom:modifier}}/Long Rest");
    expect(read("{{wisdom:modifier}}/Long Rest")).toBe("{{wisdom:modifier}}/Long Rest");
  });
});

describe("the list of slips", () => {
  it("names what the repository still gets wrong, and means something it has", async () => {
    const library = await importedLibrary();
    const written = [...(await repositoryFiles()).values()].join("\n");
    const tags = new Set([...library.byId.values()].flatMap((element) => element.supports));
    const known = (name: string): boolean => library.byId.has(name) || tags.has(name);
    expect(CORRECTIONS.map(([slip]) => slip).filter((slip) => !written.includes(slip))).toEqual([]);
    // The one that is no name is a use count with its placeholder put right.
    const names = CORRECTIONS.filter(([slip]) => !slip.startsWith("usage="));
    expect(names.filter(([slip, meant]) => known(slip) || !known(meant))).toEqual([]);
  }, 60_000);
});
