/**
 * Content states one choice several times where its terms differ: once for each
 * edition's class, once for each size a companion grows to. The statements
 * share a name, a type and a level, so nothing in the character says which of
 * them a pick was made under. The one that does not apply must never take away
 * what the one that does has given.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { CharacterService } from "../character/service.js";
import type { RegisteredElement } from "../character/state.js";
import { createEmptyLibrary, replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import { freshService } from "../testing/character-factory.js";
import { shippedFiles } from "../testing/player-library.js";
import { pendingSelectionRules } from "./selection.js";

const OTHER_TERMS = "ID_TEST_OPTION_OTHER_TERMS";
const GIFTED = "ID_TEST_CFEAT_GIFTED";
const GIFT_FOR_ALL = "ID_TEST_GIFT_FOR_ALL";
const GIFT_FOR_ONE = "ID_TEST_GIFT_FOR_ONE";
const TWO_TONGUES = "ID_TEST_CFEAT_TWO_TONGUES";
const KEEPER = "ID_TEST_CFEAT_KEEPER";
const PUP = "ID_TEST_COMPANION_PUP";
const HOUND = "ID_TEST_COMPANION_HOUND";

// Invented content. The statement that does not apply at first is written first
// in "Gifted", which is the order that used to lose the pick.
const PACK = `<?xml version="1.0" encoding="utf-8"?>
<elements>
  <element name="Other Terms" type="Option" source="Look-alike Test" id="${OTHER_TERMS}" />
  <element name="Gifted" type="Class Feature" source="Look-alike Test" id="${GIFTED}">
    <rules>
      <select type="Feat" name="Gift" supports="Wide Gift" requirements="${OTHER_TERMS}" />
      <select type="Feat" name="Gift" supports="Wide Gift||Narrow Gift" requirements="!${OTHER_TERMS}" />
    </rules>
  </element>
  <element name="Gift for All" type="Feat" source="Look-alike Test" id="${GIFT_FOR_ALL}"><supports>Wide Gift</supports></element>
  <element name="Gift for One" type="Feat" source="Look-alike Test" id="${GIFT_FOR_ONE}"><supports>Narrow Gift</supports></element>
  <element name="Two Tongues" type="Class Feature" source="Look-alike Test" id="${TWO_TONGUES}">
    <rules>
      <select type="Language" name="Tongue" supports="Standard" requirements="${OTHER_TERMS}" />
      <select type="Language" name="Tongue" supports="Standard" requirements="${OTHER_TERMS}" />
    </rules>
  </element>
  <element name="Keeper" type="Class Feature" source="Look-alike Test" id="${KEEPER}">
    <rules>
      <select type="Companion" name="Beast at Heel" supports="Beast at Heel" default="${PUP}" requirements="!${OTHER_TERMS}" />
      <select type="Companion" name="Beast at Heel" supports="Beast at Heel" default="${HOUND}" requirements="${OTHER_TERMS}" />
    </rules>
  </element>
  <element name="Pup" type="Companion" source="Look-alike Test" id="${PUP}"><supports>Beast at Heel</supports></element>
  <element name="Hound" type="Companion" source="Look-alike Test" id="${HOUND}"><supports>Beast at Heel</supports></element>
</elements>`;

let library: ElementLibrary;
beforeAll(async () => {
  library = createEmptyLibrary();
  replaceLibraryFiles(library, new Map([...await shippedFiles(), ["imports/look-alike-test.xml", PACK]]));
}, 60_000);

let counter = 0;

/** A character with one of the features above. */
function withFeature(featureId: string): { service: CharacterService; id: string } {
  const service = freshService(library);
  const id = `LookAlike${counter++}`;
  service.createCharacter(id);
  service.addGrantedElement(id, { elementId: featureId });
  return { service, id };
}

const setTerms = (service: CharacterService, id: string, enabled: boolean): void => {
  service.setCharacterOption(id, { optionId: OTHER_TERMS, enabled });
};

/** What each choice of that name holds, "" where it still waits. */
function holds(service: CharacterService, id: string, name: string): string[] {
  const found: string[] = [];
  const walk = (nodes: readonly RegisteredElement[]): void => {
    for (const node of nodes) {
      if (node.name === name && node.requiredLevel !== undefined) found.push(node.registered ?? "");
      walk(node.children);
    }
  };
  walk(service.getCharacter(id).elements);
  return found;
}

const choose = (service: CharacterService, id: string, name: string, elementId: string): void => {
  const waiting = pendingSelectionRules(service.getCharacter(id)).find((rule) => rule.name === name)!;
  service.setSelection(id, waiting.identifier, elementId);
};

describe("a choice stated once for each set of terms", () => {
  it("keeps the pick through later changes", () => {
    const { service, id } = withFeature(GIFTED);
    choose(service, id, "Gift", GIFT_FOR_ONE);
    service.addGrantedElement(id, { elementId: KEEPER });
    expect(holds(service, id, "Gift")).toEqual([GIFT_FOR_ONE]);
  });

  it("keeps the pick when the terms change and it is still on offer", () => {
    const { service, id } = withFeature(GIFTED);
    choose(service, id, "Gift", GIFT_FOR_ALL);
    setTerms(service, id, true);
    expect(holds(service, id, "Gift")).toEqual([GIFT_FOR_ALL]);
    setTerms(service, id, false);
    expect(holds(service, id, "Gift")).toEqual([GIFT_FOR_ALL]);
  });

  it("asks again when the terms change and the pick is no longer on offer", () => {
    const { service, id } = withFeature(GIFTED);
    choose(service, id, "Gift", GIFT_FOR_ONE);
    setTerms(service, id, true);
    expect(holds(service, id, "Gift")).toEqual([""]);
    expect(service.getCharacter(id).sum.elements.map((entry) => entry.id)).not.toContain(GIFT_FOR_ONE);
  });

  it("gives both of two that apply together, and takes both away", () => {
    const { service, id } = withFeature(TWO_TONGUES);
    setTerms(service, id, true);
    expect(holds(service, id, "Tongue")).toEqual(["", ""]);
    setTerms(service, id, false);
    expect(holds(service, id, "Tongue")).toEqual([]);
  });
});

describe("a companion that comes with its rule", () => {
  it("makes room for the one of the rule that replaces it", () => {
    const { service, id } = withFeature(KEEPER);
    expect(holds(service, id, "Beast at Heel")).toEqual([PUP]);
    setTerms(service, id, true);
    expect(holds(service, id, "Beast at Heel")).toEqual([HOUND]);
    setTerms(service, id, false);
    expect(holds(service, id, "Beast at Heel")).toEqual([PUP]);
  });

  it("stays away once the player has cleared it", () => {
    const { service, id } = withFeature(KEEPER);
    const filled = service.getCharacterDetail(id).selectionRules.find((rule) => rule.name === "Beast at Heel")!;
    service.clearSelection(id, filled.identifier);
    service.addGrantedElement(id, { elementId: GIFTED });
    expect(holds(service, id, "Beast at Heel")).toEqual([""]);
  });
});
