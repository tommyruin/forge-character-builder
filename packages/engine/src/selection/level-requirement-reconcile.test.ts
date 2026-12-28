/**
 * A rule whose requirements test a level and also name an element has to leave
 * again when the element goes. The level part is the leveling planner's to
 * unwind (a delevel must not strip a feature the player still has the element
 * for), but the element part is an ordinary requirement: losing it takes the
 * grant away like it does for a rule without a level test.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import { buildFighter3, freshService, sharedLibrary } from "../testing/character-factory.js";
import { pendingSelectionRules } from "./selection.js";

const FLAG = "ID_TEST_OPTION_LEVEL_FLAG";
const GATED = "ID_TEST_CFEAT_LEVEL_GATED";
const TONGUE = "ID_TEST_LANGUAGE_LEVEL_TONGUE";
const LEVEL_ONLY = "ID_TEST_CFEAT_LEVEL_ONLY";
const LEVEL_ONLY_TONGUE = "ID_TEST_LANGUAGE_LEVEL_ONLY_TONGUE";
const ROUTES = "ID_TEST_ROUTES";
const RIVER = "ID_TEST_ROUTE_RIVER";

// Invented content: an optional rule, a feature that grants a language while the rule is on
// at level 2 or more, and a feature whose grant depends on the level alone.
const PACK = `<?xml version="1.0" encoding="utf-8"?>
<elements>
  <element name="Level Flag" type="Option" source="Level Gate Test" id="${FLAG}">
    <description><p>An optional rule.</p></description>
  </element>
  <element name="Level Tongue" type="Language" source="Level Gate Test" id="${TONGUE}">
    <supports>Standard</supports>
    <description><p>Spoken at depth.</p></description>
  </element>
  <element name="Level Only Tongue" type="Language" source="Level Gate Test" id="${LEVEL_ONLY_TONGUE}">
    <supports>Standard</supports>
    <description><p>Spoken high up.</p></description>
  </element>
  <element name="Level Gated" type="Class Feature" source="Level Gate Test" id="${GATED}">
    <description><p>Needs the rule and level 2.</p></description>
    <rules><grant type="Language" id="${TONGUE}" requirements="[level:2],${FLAG}" /></rules>
  </element>
  <element name="Level Only" type="Class Feature" source="Level Gate Test" id="${LEVEL_ONLY}">
    <description><p>Needs level 2.</p></description>
    <rules><grant type="Language" id="${LEVEL_ONLY_TONGUE}" requirements="[level:2]" /></rules>
  </element>
  <element name="Routes" type="Class Feature" source="Level Gate Test" id="${ROUTES}">
    <rules>
      <select type="Class Feature" name="Route" supports="Route" level="1" />
      <select type="Language" name="River tongues" number="2" level="1" requirements="${RIVER}" />
      <select type="Language" name="River tongues" number="2" level="4" requirements="${RIVER}" />
      <select type="Language" name="Road tongue" level="4" />
    </rules>
  </element>
  <element name="River" type="Class Feature" source="Level Gate Test" id="${RIVER}"><supports>Route</supports></element>
  <element name="Path" type="Class Feature" source="Level Gate Test" id="ID_TEST_ROUTE_PATH"><supports>Route</supports></element>
</elements>`;

let library: ElementLibrary;
beforeAll(async () => {
  const base = await sharedLibrary();
  library = { ...base, fileContents: new Map<string, string>() } as ElementLibrary;
  replaceLibraryFiles(library, new Map([...(base.fileContents ?? []), ["imports/level-gate-test.xml", PACK]]));
}, 120_000);

let counter = 0;
const registered = (service: ReturnType<typeof buildFighter3>["service"], id: string): string[] =>
  service.getCharacter(id).sum.elements.map((entry) => entry.id);

describe("a rule gated on a level and an element", () => {
  it.each([3, 5])("opens each pair when the route is picked at level %i and removes only the pair lost", (level) => {
    const { service, id } = buildFighter3(library, `Routes${level}`);
    service.addGrantedElement(id, { elementId: ROUTES });
    if (level > 3) service.levelUpTo(id, { level });
    const pending = () => pendingSelectionRules(service.getCharacter(id));
    const route = pending().find((rule) => rule.name === "Route")!;
    const tongues = () => pending().filter((rule) => rule.name === "River tongues");
    service.setSelection(id, route.identifier, RIVER);
    expect(tongues().map((rule) => rule.requiredLevel)).toEqual(level === 3 ? [1, 1] : [1, 1, 4, 4]);
    service.setSelection(id, tongues()[0]!.identifier, TONGUE);
    if (level === 3) service.levelUp(id);
    service.setSelection(id, tongues().find((rule) => rule.requiredLevel === 4)!.identifier, LEVEL_ONLY_TONGUE);
    const xml = service.exportCharacterXml(id);
    service.importCharacterXml(id, xml);
    expect(service.exportCharacterXml(id)).toBe(xml);
    expect(registered(service, id)).toContain(LEVEL_ONLY_TONGUE);
    while (service.getCharacter(id).level > 3) service.levelDown(id);
    expect(tongues().map((rule) => rule.requiredLevel)).toEqual([1]);
    expect(registered(service, id)).toContain(TONGUE);
    expect(registered(service, id)).not.toContain(LEVEL_ONLY_TONGUE);
    const filled = service.getCharacterDetail(id).selectionRules.find((rule) => rule.name === "Route")!;
    service.setSelection(id, filled.identifier, "ID_TEST_ROUTE_PATH");
    expect(tongues()).toHaveLength(0);
    expect(registered(service, id)).not.toContain(TONGUE);
  });

  it("adds only the missing choices when an older file already holds the route", () => {
    const { service, id } = buildFighter3(library, "Earlier");
    service.addGrantedElement(id, { elementId: ROUTES });
    const route = pendingSelectionRules(service.getCharacter(id)).find((rule) => rule.name === "Route")!;
    service.setSelection(id, route.identifier, RIVER);
    const saved = service.exportCharacterXml(id);
    const earlier = saved.replace(/\r\n\t+<element [^>]*name="River tongues"[^>]*\/>/g, "");
    expect(earlier).not.toBe(saved);
    const reader = freshService(library);
    const opened = reader.importCharacterXml(id, earlier);
    expect(pendingSelectionRules(opened).filter((rule) => rule.name === "River tongues")).toHaveLength(2);
    expect(reader.exportCharacterXml(id)).toBe(saved);
  });

  it("keeps a pair written with foreign checksums until its route changes", () => {
    const { service, id } = buildFighter3(library, "Traveller");
    service.addGrantedElement(id, { elementId: ROUTES });
    const route = () => service.getCharacterDetail(id).selectionRules.find((rule) => rule.name === "Route")!;
    service.setSelection(id, route().identifier, RIVER);
    const tongue = pendingSelectionRules(service.getCharacter(id)).find((rule) => rule.name === "River tongues")!;
    service.setSelection(id, tongue.identifier, TONGUE);
    const saved = service.exportCharacterXml(id);
    const foreign = saved.replace(/(name="River tongues"[^>]*checksum=")[^"]+/g, "$1abcdef12");
    expect(foreign).not.toBe(saved);
    service.importCharacterXml(id, foreign);
    expect(service.exportCharacterXml(id)).toBe(foreign);
    service.setSelection(id, route().identifier, "ID_TEST_ROUTE_PATH");
    expect(registered(service, id)).not.toContain(TONGUE);
    expect(service.exportCharacterXml(id)).not.toContain("River tongues");
  });

  it("grants when both hold and takes the grant away when the element is lost", () => {
    const { service, id } = buildFighter3(library, `LevelGate${counter++}`);
    service.addGrantedElement(id, { elementId: GATED });
    expect(registered(service, id)).not.toContain(TONGUE);

    service.setCharacterOption(id, { optionId: FLAG, enabled: true });
    expect(registered(service, id)).toContain(TONGUE);

    service.setCharacterOption(id, { optionId: FLAG, enabled: false });
    expect(registered(service, id)).not.toContain(TONGUE);
  });

  it("leaves a grant that depends on the level alone to the leveling planner", () => {
    const { service, id } = buildFighter3(library, `LevelGate${counter++}`);
    service.addGrantedElement(id, { elementId: LEVEL_ONLY });
    expect(registered(service, id)).toContain(LEVEL_ONLY_TONGUE);

    // Losing the level is not a reason to strip what the feature already gave.
    service.levelDown(id);
    service.levelDown(id);
    expect(service.getCharacter(id).level).toBe(1);
    expect(registered(service, id)).toContain(LEVEL_ONLY_TONGUE);
  });
});
