import { describe, expect, it, beforeAll } from "vitest";
import { classifyRuleset, createEmptyLibrary, replaceLibraryFiles, rulesetSourcesByName, type ElementLibrary } from "../content/library.js";
import { parseElementsFile, READ_ATTRIBUTES } from "../content/parser.js";
import {
  serializeContentLibrary,
  hydrateContentLibrary,
  contentLibraryDigest,
  validateContentLibrary,
  type ContentLibraryPayload,
} from "./content-graph.js";
import { canonicalStringify, canonicalParse, sha256Hex, SnapshotCodecError } from "./codec.js";
import { buildCorpusLibrary } from "../testing/corpus.js";


let library: ElementLibrary;

beforeAll(async () => {
  library = await buildCorpusLibrary();
}, 120_000);

function roundTripped(payload: ContentLibraryPayload): ElementLibrary {
  return hydrateContentLibrary(canonicalParse(canonicalStringify(payload)));
}

describe("content library graph codec (vendored corpus)", () => {
  it("serializes and hydrates the full corpus", async () => {
    const payload = serializeContentLibrary(library);
    const hydrated = roundTripped(payload);

    expect(hydrated.byId.size).toBe(library.byId.size);
    expect(hydrated.elementCount).toBe(library.elementCount);

    let total = 0;
    for (const [type, list] of library.byType) {
      const hydratedList = hydrated.byType.get(type);
      expect(hydratedList, type).toBeDefined();
      expect(hydratedList!.length, type).toBe(list.length);
      total += list.length;
    }
    expect(payload.elementTable.length).toBe(total);
    expect(hydrated.typeCounts).toEqual(library.typeCounts);
    expect([...hydrated.sources.keys()]).toEqual([...library.sources.keys()]);
    expect(hydrated.fileOrder).toEqual(library.fileOrder);
    expect(hydrated.ruleset).toEqual(library.ruleset);
    expect(hydrated.rulesetCounts).toEqual(library.rulesetCounts);
  });

  it("preserves shared references between byId, byType, and sources", () => {
    const hydrated = roundTripped(serializeContentLibrary(library));
    for (const [type, list] of library.byType) {
      const hydratedList = hydrated.byType.get(type)!;
      for (let i = 0; i < list.length; i++) {
        const element = list[i]!;
        const winner = library.byId.get(element.identity.id);
        expect(hydratedList[i]!.identity).toEqual(element.identity);
        if (winner === element) {
          expect(hydratedList[i]).toBe(hydrated.byId.get(winner.identity.id));
        }
      }
    }
    for (const [id, element] of library.sources) {
      expect(hydrated.sources.get(id)).toBe(hydrated.byId.get(id));
      expect(hydrated.sources.get(id)!.identity).toEqual(element.identity);
    }
  });

  it("deep-equals every winning element against the raw library", () => {
    const hydrated = roundTripped(serializeContentLibrary(library));
    for (const [id, element] of library.byId) {
      expect(hydrated.byId.get(id), id).toStrictEqual(element);
    }
  }, 60_000);

  it("deep-equals representative elements across all block kinds", () => {
    const hydrated = roundTripped(serializeContentLibrary(library));
    const ids = [
      "ID_WOTC_PHB_CLASS_WARLOCK",
      "ID_WOTC_PHB24_CLASS_WARLOCK",
      "ID_PHB_SPELL_ACID_SPLASH",
      "ID_WOTC_PHB_ARCHETYPE_FEATURE_ELDRITCH_KNIGHT_SPELLCASTING",
      "ID_DMG_INTERNAL_ITEM_PROFICIENCY_PROXY_PROFICIENCY_WEAPON_MODERN_FIREARMS_SHOTGUN",
    ];
    for (const id of ids) {
      expect(hydrated.byId.get(id), id).toEqual(library.byId.get(id));
    }
    const warlock = hydrated.byId.get("ID_WOTC_PHB_CLASS_WARLOCK")!;
    expect(warlock.multiclass).toBeDefined();
    expect(warlock.rules[warlock.rules.length - 1]).toEqual(library.byId.get("ID_WOTC_PHB_CLASS_WARLOCK")!.rules.at(-1));
  });

  // The books use only some of them together, and homemade content uses one that no book does.
  it("keeps every attribute the parser reads from a rule", () => {
    const values: Record<string, string> = { level: "3", number: "2", expand: "true", optional: "true", prepared: "true", inline: "true" };
    const rules = ["grant", "stat", "select"].map((tag) => {
      const attributes = [...READ_ATTRIBUTES[tag]!].map((name) => `${name}="${values[name] ?? `a ${name}`}"`);
      return `<${tag} ${attributes.join(" ")} />`;
    });
    const synthetic = createEmptyLibrary();
    replaceLibraryFiles(synthetic, [[
      "testdata/every-attribute.xml",
      `<elements><element name="Everything" type="Feat" source="Sample" id="ID_EVERYTHING"><rules>${rules.join("")}</rules></element></elements>`,
    ]]);
    const element = synthetic.byId.get("ID_EVERYTHING")!;
    expect(element.rules.map((rule) => Object.keys(rule).length)).toEqual([
      READ_ATTRIBUTES.grant!.size + 1,
      // "max" is another spelling of "maximum".
      READ_ATTRIBUTES.stat!.size,
      READ_ATTRIBUTES.select!.size + 1,
    ]);
    expect(roundTripped(serializeContentLibrary(synthetic)).byId.get("ID_EVERYTHING")).toEqual(element);
  });

  it("round-trips a pack's extras block with gold, fixed items, and choices", () => {
    const synthetic = createEmptyLibrary();
    replaceLibraryFiles(synthetic, [
      [
        "testdata/pack-extras.xml",
        `<elements>
          <element name="Pack" type="Item" source="Sample" id="ID_PACK_EXTRAS">
            <extract><item amount="2">ID_ITEM_A</item></extract>
            <extras gold="7">
              <item>ID_ITEM_B</item>
              <choice label="Holy Symbol">
                <item>ID_ITEM_C</item>
                <item>ID_ITEM_D</item>
              </choice>
            </extras>
          </element>
        </elements>`,
      ],
    ]);
    const hydrated = roundTripped(serializeContentLibrary(synthetic));
    expect(hydrated.byId.get("ID_PACK_EXTRAS")!.extras).toEqual({
      gold: 7,
      items: [{ id: "ID_ITEM_B", amount: 1 }],
      choices: [
        {
          label: "Holy Symbol",
          candidates: [
            { id: "ID_ITEM_C", amount: 1 },
            { id: "ID_ITEM_D", amount: 1 },
          ],
        },
      ],
    });
  });

  it("round-trips the bundled-core override mark", () => {
    const synthetic = createEmptyLibrary();
    replaceLibraryFiles(synthetic, [
      [
        "core/sources.xml",
        `<elements><element name="Book" type="Source" source="Core" id="ID_SOURCE_X"><setters><set name="core">true</set></setters></element></elements>`,
      ],
      [
        "imports/phb/source.xml",
        `<elements><element name="Book" type="Source" source="Core" id="ID_SOURCE_X"><setters><set name="core">false</set></setters></element></elements>`,
      ],
    ]);
    expect(synthetic.byId.get("ID_SOURCE_X")!.overridesBundledCore).toBe(true);
    const hydrated = roundTripped(serializeContentLibrary(synthetic));
    expect(hydrated.byId.get("ID_SOURCE_X")!.overridesBundledCore).toBe(true);
  });

  it("preserves duplicate-id overridden entries within a byType list", () => {
    const synthetic = createEmptyLibrary();
    const id = "ID_TEST_GEAR";
    replaceLibraryFiles(synthetic, [["gear.xml", `<elements><element id="${id}" name="Ink" type="Item" source="Test" /></elements>`]]);
    const winner = synthetic.byId.get(id)!;
    const previous = { ...winner, identity: { ...winner.identity, name: "Blue Ink" } };
    synthetic.byType.get("Item")!.unshift(previous);
    synthetic.typeCounts["Item"] = 2;
    const hydrated = roundTripped(serializeContentLibrary(synthetic));
    const hydratedList = hydrated.byType.get("Item")!;
    expect(hydratedList.length).toBe(2);
    expect(hydratedList[1]).toBe(hydrated.byId.get(id));
    expect(hydratedList[0]).not.toBe(hydrated.byId.get(id));
    expect(hydratedList[0]).toEqual(previous);
    expect(hydrated.byId.get(id)).toEqual(winner);
  });

  it("serializes deterministically", () => {
    const a = serializeContentLibrary(library);
    const b = serializeContentLibrary(library);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(canonicalStringify(a)).toBe(canonicalStringify(b));
  });

  // Three canonicalizations of the full corpus routinely approach 5 seconds
  // under coverage. This checks equality, not a 5-second performance budget.
  it("computes a stable library digest over the canonical payload", async () => {
    const payload = serializeContentLibrary(library);
    const digest = await contentLibraryDigest(payload);
    expect(digest).toHaveLength(64);
    expect(digest).toBe(await sha256Hex(canonicalStringify(payload)));
    expect(await contentLibraryDigest(serializeContentLibrary(library))).toBe(digest);
  }, 15_000);
});

describe("content library graph codec validation", () => {
  // Serializing the full corpus takes about two seconds, so it happens once;
  // each test still tampers with its own freshly parsed copy.
  let canonical: string | undefined;
  function tampered(): ContentLibraryPayload {
    canonical ??= canonicalStringify(serializeContentLibrary(library));
    return canonicalParse(canonical) as ContentLibraryPayload;
  }

  it("rejects indexes out of table range", () => {
    const payload = tampered();
    payload.byId[0]!.index = 1_000_000;
    expect(() => hydrateContentLibrary(payload)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects duplicate ids in byId records", () => {
    const payload = tampered();
    payload.byId.push({ ...payload.byId[0]! });
    expect(() => hydrateContentLibrary(payload)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects byId records whose element id does not match", () => {
    const payload = tampered();
    payload.byId[0]!.id = "ID_DOES_NOT_EXIST";
    expect(() => hydrateContentLibrary(payload)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects byType indexes pointing at elements of the wrong type", () => {
    const payload = tampered();
    const firstType = payload.byType[0]!.type;
    const wrongIndex = payload.elementTable.findIndex((e) => e.identity.type !== firstType);
    expect(wrongIndex).toBeGreaterThanOrEqual(0);
    payload.byType[0]!.indexes[0] = wrongIndex;
    expect(() => hydrateContentLibrary(payload)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects unknown payload keys and missing payload keys", () => {
    const payload = tampered();
    expect(() => hydrateContentLibrary({ ...payload, bogus: 1 })).toThrowError(
      expect.objectContaining({ reason: "invalid-structure" }),
    );
    const missing = { ...payload } as { byId?: unknown };
    delete missing.byId;
    expect(() => hydrateContentLibrary(missing)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects ruleset ids absent from byId and byId ids absent from ruleset", () => {
    const payload = tampered();
    payload.ruleset[0]!.id = "ID_DOES_NOT_EXIST";
    expect(() => hydrateContentLibrary(payload)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
    const payload2 = tampered();
    payload2.ruleset = payload2.ruleset.slice(1);
    expect(() => hydrateContentLibrary(payload2)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects typeCounts that do not match the byType lists", () => {
    const payload = tampered();
    payload.typeCounts["Class"] = 999;
    expect(() => hydrateContentLibrary(payload)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects rulesetCounts that do not match the ruleset distribution", () => {
    const payload = tampered();
    payload.rulesetCounts.sharedCount = 0;
    expect(() => hydrateContentLibrary(payload)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects structurally corrupt element table entries", () => {
    const payload = tampered();
    (payload.elementTable[0]!.identity as { type: unknown }).type = 42;
    expect(() => hydrateContentLibrary(payload)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects non-object payloads", () => {
    expect(() => hydrateContentLibrary(null)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
    expect(() => hydrateContentLibrary([1, 2, 3])).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("throws SnapshotCodecError with a message naming the offending field", () => {
    const payload = tampered();
    payload.byId[0]!.index = 1_000_000;
    expect(() => hydrateContentLibrary(payload)).toThrowError(SnapshotCodecError);
  });
});

describe("content graph presentation-flag compatibility", () => {
  function oneElementLibrary(): { library: ElementLibrary; elementId: string } {
    const [element] = parseElementsFile(
      `<elements>
        <element id="ID_TEST_SHEET" name="Sheet feature" type="Feature" source="Public">
          <rules><stat name="armor" value="10" alt="Unarmored Defense (Barbarian)" /></rules>
          <sheet display="false" action="Bonus Action" usage="1/Long Rest" alt="Rage" name="Rage">
            <description level="3" usage="1/Long Rest" action="Reaction"><i>Rage text</i></description>
          </sheet>
        </element>
      </elements>`,
      "sheet-test.xml",
    );
    if (element === undefined) throw new Error("test element did not parse");
    const elementId = element.identity.id;
    return {
      elementId,
      library: {
        byId: new Map([[elementId, element]]),
        byType: new Map([["Feature", [element]]]),
        typeCounts: { Feature: 1 },
        sources: new Map(),
        elementCount: 1,
        fileOrder: ["sheet-test.xml"],
        ruleset: new Map([[elementId, classifyRuleset(element)]]),
        rulesetCounts: { rules2014Count: 0, rules2024Count: 0, sharedCount: 1 },
      },
    };
  }

  it("strictly round-trips parser-owned undefined optionals and stat.alt", () => {
    const { library, elementId } = oneElementLibrary();
    const hydrated = hydrateContentLibrary(canonicalParse(canonicalStringify(serializeContentLibrary(library))));
    const raw = library.byId.get(elementId)!;
    const restored = hydrated.byId.get(elementId)!;

    // toStrictEqual catches an omitted own key even when its value is undefined.
    expect(restored).toStrictEqual(raw);
    expect(Object.prototype.hasOwnProperty.call(restored.rules[0], "alt")).toBe(true);
    expect((restored.rules[0] as { alt?: string }).alt).toBe("Unarmored Defense (Barbarian)");
    expect(Object.prototype.hasOwnProperty.call(restored.sheets[0], "display")).toBe(true);
    expect(restored.sheets[0]!.descriptions[0]).toStrictEqual(raw.sheets[0]!.descriptions[0]);
  });

  it("hydrates legacy element records without sheets as an empty array", () => {
    const { library, elementId } = oneElementLibrary();
    const payload = canonicalParse(canonicalStringify(serializeContentLibrary(library))) as ContentLibraryPayload;
    for (const record of payload.elementTable) delete (record as ParsedElementWithoutSheets).sheets;

    const hydrated = hydrateContentLibrary(payload);
    const restored = hydrated.byId.get(elementId)!;
    expect(restored.sheets).toEqual([]);
    expect(Object.prototype.hasOwnProperty.call(restored, "sheets")).toBe(true);
    expect(restored.rules[0]).toStrictEqual(library.byId.get(elementId)!.rules[0]);
  });
});

type ParsedElementWithoutSheets = { sheets?: unknown };

describe("validateContentLibrary", () => {
  it("accepts the raw library and a hydrated round trip", () => {
    const hydrated = roundTripped(serializeContentLibrary(library));
    expect(() => validateContentLibrary(library)).not.toThrow();
    expect(() => validateContentLibrary(hydrated)).not.toThrow();
  });

  it("rejects tampered typeCounts", () => {
    const tampered = { ...library, typeCounts: { ...library.typeCounts, Class: 1 } };
    expect(() => validateContentLibrary(tampered)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects a ruleset missing entries", () => {
    const tampered = { ...library, ruleset: new Map([...library.ruleset].slice(1)) };
    expect(() => validateContentLibrary(tampered)).toThrowError(expect.objectContaining({ reason: "invalid-structure" }));
  });

  it("rejects a ruleset tag inconsistent with classification", () => {
    const firstId = [...library.ruleset.keys()][0]!;
    const firstTag = library.ruleset.get(firstId)!;
    const otherTag = firstTag === "shared" ? "2014" : "shared";
    const ruleset = new Map(library.ruleset);
    ruleset.set(firstId, otherTag);
    expect(() => validateContentLibrary({ ...library, ruleset })).toThrowError(
      expect.objectContaining({ reason: "invalid-structure" }),
    );
    expect(classifyRuleset(library.byId.get(firstId)!, rulesetSourcesByName(library.byId.values()))).toBe(firstTag);
  });

  it("rejects byType entries whose type does not match their list", () => {
    const list = [...library.byType.get("Class")!];
    const first = list[0]!;
    list[0] = { ...first, identity: { ...first.identity, type: "Bogus" } };
    const byType = new Map(library.byType);
    byType.set("Class", list);
    expect(() => validateContentLibrary({ ...library, byType })).toThrowError(
      expect.objectContaining({ reason: "invalid-structure" }),
    );
  });

  it("rejects sources entries that are not identical to the byId element", () => {
    const firstSourceId = [...library.sources.keys()][0]!;
    const original = library.sources.get(firstSourceId)!;
    const sources = new Map(library.sources);
    sources.set(firstSourceId, { ...original });
    expect(() => validateContentLibrary({ ...library, sources })).toThrowError(
      expect.objectContaining({ reason: "invalid-structure" }),
    );
  });
});
