import { describe, expect, it } from "vitest";

import { applyEdits, missingWording, withDescription, withSettings, withoutComments, withoutSettings } from "../build-srd-content.mjs";
import { publishable, samplePoisons } from "../lib/srd-text.mjs";

it("reads priced poison headings only when followed by a delivery type", () => {
  expect(samplePoisons("Blue Wax (7 GP)\nOil\nGreen Mist (1,234 GP)\nInhaled Poison\nA thin fog.")).toEqual([
    { name: "Green Mist", cost: "1,234 GP", subtitle: "Inhaled Poison" },
  ]);
});

const FILE = "gear.xml";
const LANTERN = `<element name="Lantern" type="Item" id="ID_TEST_LANTERN">
\t\t<description>
\t\t\t<p>It burns for six hours.</p>
\t\t</description>
\t\t<!-- typed by hand -->
\t\t<setters>
\t\t\t<set name="short">A light to travel by.</set>
\t\t\t<set name="weight">2 lb.</set>
\t\t</setters>
\t\t<rules />
\t</element>`;

describe("reviewed edits", () => {
  it("replaces a wording wherever it stands, in its own file only", () => {
    const edits = { hours: { file: FILE, from: "six hours", to: "6 hours" }, other: { file: "other.xml", from: "nowhere", to: "" } };
    expect(applyEdits("six hours, then six hours more", edits, FILE)).toBe("6 hours, then 6 hours more");
  });

  it("replaces what lies between two of the document's own phrases, and keeps both", () => {
    const edit = { file: FILE, after: "It burns", before: "It is hot.", to: " for 6 hours. " };
    expect(applyEdits("It burns merrily all night. It is hot.", { edit }, FILE)).toBe("It burns for 6 hours. It is hot.");
    expect(applyEdits("It burns a. It is hot. It burns b. It is hot.", { edit: { ...edit, times: 2 } }, FILE))
      .toBe("It burns for 6 hours. It is hot. It burns for 6 hours. It is hot.");
  });

  it("stops when the text has changed under an edit", () => {
    expect(() => applyEdits("eight hours", { hours: { file: FILE, from: "six hours", to: "6 hours" } }, FILE)).toThrow(/edit hours: text not found in gear\.xml/);
    const edit = { file: FILE, after: "It burns", before: "It is hot.", to: "" };
    expect(() => applyEdits("It burns. It burns. It is hot.", { edit }, FILE)).toThrow(/"after" stands 2 times/);
    expect(() => applyEdits("It burns.", { edit }, FILE)).toThrow(/"before" does not follow/);
  });
});

describe("an element on its way into the content", () => {
  it("loses its comments and the settings that carry a book's words", () => {
    expect(withoutComments(LANTERN)).toBe(LANTERN.replace("\n\t\t<!-- typed by hand -->", ""));
    expect(withoutSettings(LANTERN, "Item", { Item: ["short"] })).toBe(LANTERN.replace('\n\t\t\t<set name="short">A light to travel by.</set>', ""));
    expect(withoutSettings(LANTERN, "Item", { Class: ["short"] })).toBe(LANTERN);
  });

  it("loses a class's one-line pitch where the hidden sheet repeats it", () => {
    const sheet = '<sheet display="false">\n<description>A light to travel by.</description>\n</sheet>';
    expect(withoutSettings(sheet, "Class", { Class: ["short"] })).toBe('<sheet display="false" />');
  });

  it("takes the document's description in place of its own", () => {
    const said = withDescription(LANTERN, { id: "ID_TEST_LANTERN", path: FILE }, ["<p>Six hours a pint.</p>", "<p>No more.</p>"]);
    expect(said).toBe(LANTERN.replace("\t\t\t<p>It burns for six hours.</p>\n", "\t\t\t<p>Six hours a pint.</p>\n\t\t\t<p>No more.</p>\n"));
    expect(() => withDescription("<element />", { id: "ID_NONE", path: FILE }, [])).toThrow(/ID_NONE has no description/);
  });

  it("takes settings after its own, or in a list of their own before its rules", () => {
    const height = { name: "height", modifier: "2d4", value: "4'0\"" };
    expect(withSettings(LANTERN, { id: "ID_TEST_LANTERN", path: FILE }, [height])).toBe(
      LANTERN.replace("2 lb.</set>\n", "2 lb.</set>\n\t\t\t<set name=\"height\" modifier=\"2d4\">4'0&quot;</set>\n"),
    );
    expect(withSettings("<element>\n\t\t<rules />\n\t\t<rules>\n\t\t</rules>\n\t</element>", { id: "ID_X", path: FILE }, [height]))
      .toContain("<setters>\n\t\t\t<set name=\"height\" modifier=\"2d4\">4'0&quot;</set>\n\t\t</setters>\n\t\t<rules>");
    expect(() => withSettings("<element />", { id: "ID_X", path: FILE }, [height])).toThrow(/ID_X has no place for settings/);
  });

  it("takes a setting it already has in place of its own, unless it says it more than once", () => {
    const weight = { name: "weight", lb: "3", value: "3 lb." };
    expect(withSettings(LANTERN, { id: "ID_TEST_LANTERN", path: FILE }, [weight]))
      .toBe(LANTERN.replace('<set name="weight">2 lb.</set>', '<set name="weight" lb="3">3 lb.</set>'));
    const twice = LANTERN.replace('<set name="weight">2 lb.</set>', '<set name="weight">2 lb.</set><set name="weight">1 lb.</set>');
    expect(() => withSettings(twice, { id: "ID_TEST_LANTERN", path: FILE }, [weight])).toThrow(/gear\.xml: ID_TEST_LANTERN says "weight" 2 times/);
  });
});

describe("missingWording", () => {
  it("lists every place that says what no document does, one line each", () => {
    const list = publishable(["The lantern burns for 6 hours on a pint of oil."], []);
    const files = new Map([
      ["good.xml", '<element name="Lantern" id="ID_A"><description>The lantern burns for 6 hours on a pint of oil.</description></element>'],
      ["bad.xml", '<element name="Lantern" id="ID_B"><description>The lantern burns with a sullen glow.</description></element>'],
    ]);
    const lines = missingWording(files, list);
    expect(lines).toContain('bad.xml: Lantern [text] the word "sullen"');
    expect(lines.some((line) => line.includes("with a sullen glow"))).toBe(true);
    expect(lines.every((line) => line.startsWith("bad.xml: "))).toBe(true);
  });
});
