import { describe, expect, it } from "vitest";

import { Wording, passages, publishable, reviewedWording, srdTexts } from "../lib/srd-text.mjs";

const DOCUMENT = "The lantern sheds bright light in a 20-foot radius.\nIt burns for 6 hours on a pint of oil, and the\nGM decides what else it may do.";

describe("Wording", () => {
  const wording = new Wording([DOCUMENT]);
  const missing = (text) => wording.missing(text).map((stretch) => stretch.text);

  it("finds the document's words whatever the quotes, dashes, capitals, breaks and accents", () => {
    expect(missing("THE LANTERN sheds “bright” light — in a 20‑foot radius.")).toEqual([]);
    expect(missing("It burns for 6 hours on a pint of oil, and the GM decides")).toEqual([]);
    expect(missing("The läntern sheds bright light")).toEqual([]);
  });

  it("reads one document's GM as the other's DM", () => {
    expect(missing("and the DM decides what else it may do")).toEqual([]);
  });

  it("gives each stretch the document does not have, in whole words", () => {
    expect(missing("The lantern sheds bright light in a 20-foot radius and hums a tune about lost sailors."))
      .toEqual(["and hums a tune about lost sailors"]);
    expect(missing("The kettle whistles.")).toEqual(["The kettle whistles"]);
  });

  it("takes the document's sentences in any order, and with others between them", () => {
    expect(missing("It burns for 6 hours on a pint of oil. The lantern sheds bright light.")).toEqual([]);
    expect(missing("It burns for 6 hours on a pint of oil. Mind the glass. The lantern sheds bright light.")).toEqual(["Mind the glass"]);
  });

  it("says where a stretch starts, and what two sets of texts share that a third lacks", () => {
    const books = new Wording(["The lantern sheds bright light in a 20-foot radius. Its maker carved a stag into the lid."]);
    const text = "Lamp. The lantern sheds bright light in a 20-foot radius. Its maker carved a stag into the lid.";
    const [stretch, ...others] = books.sharedWith(text, wording);
    expect(others).toEqual([]);
    expect(stretch.text).toContain("maker carved a stag into the lid");
    expect(text.slice(stretch.start).startsWith(stretch.text)).toBe(true);
    expect(books.sharedWith("Nothing alike at all, here or there.", wording)).toEqual([]);
  });
});

describe("passages", () => {
  const XML = `<elements>
  <!-- a note nobody reads -->
  <element name="Lantern &amp; Oil" type="Item" source="A Book" id="ID_TEST_LANTERN">
    <supports>Gear, Light Source</supports>
    <requirements>ID_TEST_SOMETHING</requirements>
    <description><p>It <b>burns</b> for <i>6 hours</i>.</p><table><tr><td>Oil</td><td>1 pint</td></tr></table></description>
    <sheet alt="Lantern" usage="1/Long Rest"><description>Sheds light in a {{lantern:radius}}-foot radius.</description></sheet>
    <setters><set name="keywords">lamp, light</set><set name="weight">2 lb.</set></setters>
    <rules><select type="Item" name="Oil (Lantern)" supports="Oil|Pitch" /></rules>
  </element>
</elements>`;

  it("gives what a player reads, passage by passage, with the element that says it", () => {
    const found = passages(XML);
    expect(new Set(found.map(({ id }) => id))).toEqual(new Set(["ID_TEST_LANTERN"]));
    expect(found.map(({ part, text }) => `${part}: ${text}`)).toEqual([
      "element name: Lantern & Oil",
      // Styling does not end a passage; a paragraph and a table cell do.
      "text: It burns for 6 hours.",
      "text: Oil",
      "text: 1 pint",
      "sheet alt: Lantern",
      "sheet usage: 1/Long Rest",
      // A placeholder stands for a number, so the words around it are apart.
      "text: Sheds light in a",
      "text: -foot radius.",
      "weight: 2 lb.",
      "select name: Oil (Lantern)",
    ]);
  });
});

describe("publishable", () => {
  const reviewed = [{ why: "our own", wording: ["Bring a spare wick.", "Nobody says this."] }];
  const element = (name, text) => `<elements><element name="${name}" id="ID_TEST"><description><p>${text}</p></description></element></elements>`;

  it("accepts the documents' words and the reviewed ones, and names what neither has", () => {
    const list = publishable([DOCUMENT], reviewed);
    expect(list.unpublishable(element("Lantern", "It burns for 6 hours on a pint of oil. Bring a spare wick."))).toEqual([]);
    const [place, ...others] = list.unpublishable(element("Lantern", "It burns for 6 hours on a pint of whale blubber."));
    expect(others).toEqual([]);
    expect(place).toMatchObject({ id: "ID_TEST", name: "Lantern", part: "text", strange: ["whale", "blubber"] });
    expect(place.stretches.join(" ")).toContain("whale blubber");
  });

  it("compares a name by its words alone, since the documents may print them apart", () => {
    const list = publishable([DOCUMENT], reviewed);
    expect(list.unpublishable(element("Radius of Light", "It burns for 6 hours"))).toEqual([]);
    expect(list.unpublishable(element("Lantern of Revealing", "It burns for 6 hours"))[0]).toMatchObject({ part: "element name", strange: ["revealing"], stretches: [] });
  });

  it("knows a word the document breaks at the end of a line", () => {
    const list = publishable(["A lantern that il-\nluminates the hall."], []);
    expect(list.unpublishable(element("Illuminates", "A lantern that illuminates the hall."))).toEqual([]);
  });

  it("reports the reviewed wording that nothing used", () => {
    const list = publishable([DOCUMENT], reviewed);
    list.unpublishable(element("Lantern", "Bring a spare wick."));
    expect(list.unused()).toEqual(["Nobody says this."]);
  });
});

describe("the committed texts", () => {
  it("hold both documents, and a reason for every group of reviewed wording", () => {
    const [srd51, srd52] = srdTexts();
    // A race with subraces belongs to 5.1, a feat from an origin to 5.2.1.
    expect([srd51, srd52].map((text) => [text.includes("Hill Dwarf"), text.includes("Origin Feat")])).toEqual([[true, false], [false, true]]);
    for (const text of [srd51, srd52]) expect(text.length).toBeGreaterThan(900_000);
    for (const { why, wording } of reviewedWording()) {
      expect(why.length).toBeGreaterThan(20);
      expect(new Set(wording).size, why).toBe(wording.length);
    }
  });
});
