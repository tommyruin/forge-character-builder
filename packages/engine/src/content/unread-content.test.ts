/**
 * The parser says what it leaves out, so content the builder cannot use is
 * never dropped in silence, and it stays quiet about everything it does read.
 */

import { describe, expect, it } from "vitest";
import { createEmptyLibrary, replaceLibraryFiles } from "./library.js";
import {
  NEEDLESS_ATTRIBUTES,
  parseAppendsFile,
  parseElementsFile,
  READ_ATTRIBUTES,
  type UnreadContent,
} from "./parser.js";

const elementsFile = (body: string, id = "ID_HB_TEST"): string =>
  `<elements><element name="Test Feature" type="Feat" source="Homebrew" id="${id}">${body}</element></elements>`;

function parse(body: string) {
  const unread: UnreadContent[] = [];
  const [element] = parseElementsFile(elementsFile(body), "test.xml", (found) => unread.push(found));
  return { element: element!, unread };
}

/** Each tag the parser reads attributes from, written with the given ones. */
const WRITTEN: Readonly<Record<string, (attributes: string) => string>> = {
  grant: (attributes) => `<rules><grant ${attributes} /></rules>`,
  stat: (attributes) => `<rules><stat ${attributes} /></rules>`,
  select: (attributes) => `<rules><select ${attributes} /></rules>`,
  append: (attributes) => `<rules><append ${attributes} /></rules>`,
  require: (attributes) => `<rules><require ${attributes} /></rules>`,
  sheet: (attributes) => `<sheet ${attributes}><description>Text.</description></sheet>`,
  "sheet/description": (attributes) => `<sheet><description ${attributes}>Text.</description></sheet>`,
  spellcasting: (attributes) => `<spellcasting ${attributes} />`,
};

/** A value that shows when it is read; any text will do for the rest. */
const VALUES: Readonly<Record<string, string>> = {
  level: "3", number: "3", display: "false",
  all: "true", allowReplace: "true", expand: "true", extend: "true", inline: "true", optional: "true",
  prepare: "true", prepared: "true",
};

const attributes = Object.entries(READ_ATTRIBUTES).flatMap(([tag, names]) => [...names].map((name) => ({ tag, name })));

describe("what the parser reads", () => {
  it.each(attributes)("reads $name on $tag", ({ tag, name }) => {
    const { element, unread } = parse(WRITTEN[tag]!(`${name}="${VALUES[name] ?? "some text"}"`));
    expect(element).not.toEqual(parse(WRITTEN[tag]!("")).element);
    expect(unread).toEqual([]);
  });
});

describe("the slips the parser reads through", () => {
  const rule = (written: string) => parse(`<rules>${written}</rules>`).element.rules[0]!;

  it("takes a grant's id from its name when that is where it was written", () => {
    expect(rule('<grant type="Feat" name="ID_HB_GIFT" />')).toEqual(rule('<grant type="Feat" id="ID_HB_GIFT" />'));
    expect(rule('<grant type="Feat" name="Gift" />')).toMatchObject({ name: "Gift", id: undefined });
    expect(rule('<grant type="Feat" name="ID_HB_GIFT" id="ID_HB_OTHER" />')).toMatchObject({ id: "ID_HB_OTHER" });
  });

  it("reads a type and an ability whatever their capitals", () => {
    expect(rule('<grant type="racial trait" id="ID_HB_GIFT" />')).toEqual(rule('<grant type="Racial Trait" id="ID_HB_GIFT" />'));
    expect(rule('<select type="spell" />')).toEqual(rule('<select type="Spell" />'));
    expect(rule('<stat name="Wisdom" value="1" />')).toEqual(rule('<stat name="wisdom" value="1" />'));
    expect(rule('<stat name="Wisdom:max" value="1" />')).toEqual(rule('<stat name="wisdom:max" value="1" />'));
  });

  it("keeps the capitals of a statistic that is not an ability", () => {
    expect(rule('<stat name="equipment:ID_HB_ARMOUR" value="1" />')).toMatchObject({ name: "equipment:ID_HB_ARMOUR" });
    expect(rule('<stat name="Proficiency" value="1" />')).toMatchObject({ name: "Proficiency" });
    expect(rule('<stat name="Wisdomless" value="1" />')).toMatchObject({ name: "Wisdomless" });
  });

  it("reads a short or singular name for a tag or an attribute", () => {
    expect(rule('<stat name="ac" value="3" max="2" />')).toEqual(rule('<stat name="ac" value="3" maximum="2" />'));
    expect(parse('<setter><set name="action">Bonus Action</set></setter>').element.setters)
      .toEqual(parse('<setters><set name="action">Bonus Action</set></setters>').element.setters);
    expect(parse("<sheet><descr>Text.</descr></sheet>").element.sheets)
      .toEqual(parse("<sheet><description>Text.</description></sheet>").element.sheets);
  });

  it("takes the text of a sheet with no description as its description", () => {
    expect(parse("<sheet><p>Text.</p></sheet>").element.sheets[0]!.descriptions).toMatchObject([{ descriptionXml: "<p>Text.</p>", text: "Text." }]);
    expect(parse("<sheet>Text.</sheet>").element.sheets[0]!.descriptions).toMatchObject([{ text: "Text." }]);
    expect(parse('<sheet display="false"> </sheet>').element.sheets[0]!.descriptions).toEqual([]);
  });

  it("parts the element's own tags at a pipe as at a comma", () => {
    expect(parse("<supports>Exotic||Coastal Speech, Old</supports>").element.supports).toEqual(["Exotic", "Coastal Speech", "Old"]);
  });
});

describe("what the parser reports", () => {
  const about = { elementId: "ID_HB_TEST", elementName: "Test Feature" };

  it.each(Object.keys(WRITTEN))("an attribute it does not know on %s", (tag) => {
    expect(parse(WRITTEN[tag]!('colour="blue"')).unread).toEqual([{ ...about, tag, attribute: "colour", value: "blue" }]);
  });

  it("a tag it does not know, wherever it stands", () => {
    expect(parse("<descr><p>Text.</p></descr>").unread).toEqual([{ ...about, tag: "descr" }]);
    expect(parse("<rules><bonus name=\"ac\" /></rules>").unread).toEqual([{ ...about, tag: "rules/bonus" }]);
    expect(parse("<sheet><description>Text.</description><note>More.</note></sheet>").unread).toEqual([{ ...about, tag: "sheet/note" }]);
    expect(parse('<multiclass id="ID_HB_MULTI"><extra /></multiclass>').unread).toEqual([{ ...about, tag: "multiclass/extra" }]);
  });

  it("nothing about an attribute the builder has no need of", () => {
    for (const written of NEEDLESS_ATTRIBUTES.keys()) {
      const [tag, name] = written.split("@") as [string, string];
      expect(parse(WRITTEN[tag]!(`${name}="true"`)).unread).toEqual([]);
    }
  });

  it("the same in an append, by the element it adds to", () => {
    const unread: UnreadContent[] = [];
    parseAppendsFile(
      '<elements><append id="ID_HB_TEST"><rules><stat name="ac" value="1" colour="blue" /></rules></append></elements>',
      "test.xml",
      (found) => unread.push(found),
    );
    expect(unread).toEqual([{ elementId: "ID_HB_TEST", elementName: "ID_HB_TEST", tag: "stat", attribute: "colour", value: "blue" }]);
  });
});

describe("the library's findings", () => {
  const findings = (files: Record<string, string>, kind = "unread-content") => {
    const library = createEmptyLibrary();
    replaceLibraryFiles(library, new Map(Object.entries(files)));
    return library.diagnostics!.filter((finding) => finding.kind === kind);
  };
  const odd = '<rules><stat name="ac" value="1" colour="blue" /></rules>';

  it("name the element, the file and what was not read", () => {
    expect(findings({ "imports/odd.xml": elementsFile(odd) })).toEqual([{
      kind: "unread-content",
      file: "imports/odd.xml",
      message: 'Test Feature (ID_HB_TEST): the builder does not read "colour" on a <stat> tag',
      detail: 'colour="blue"',
      elementId: "ID_HB_TEST",
      elementName: "Test Feature",
    }]);
  });

  it("leave out an element that a later file defines again", () => {
    const again = elementsFile('<rules><stat name="ac" value="1" /></rules>');
    expect(findings({ "core/odd.xml": elementsFile(odd), "imports/fixed.xml": again })).toEqual([]);
    expect(findings({ "core/plain.xml": again, "imports/odd.xml": elementsFile(odd) })).toHaveLength(1);
  });

  it("say a thing once for an element, however many of its rules say it", () => {
    const twice = '<rules><stat name="ac" value="1" colour="blue" /><stat name="speed" value="5" colour="red" /></rules>';
    expect(findings({ "imports/odd.xml": elementsFile(twice) })).toHaveLength(1);
  });

  it("tell an entry that replaces another file's from one that is lost to its own", () => {
    const entry = (name: string): string => `<element name="${name}" type="Feat" source="Homebrew" id="ID_HB_TEST"></element>`;
    const file = (...names: string[]): string => `<elements>${names.map(entry).join("")}</elements>`;
    expect(findings({ "core/book.xml": file("Gift"), "imports/book.xml": file("Gift") }, "duplicate-id")).toEqual([{
      kind: "duplicate-id",
      file: "imports/book.xml",
      message: "Gift (ID_HB_TEST) replaces the definition from core/book.xml",
      otherFile: "core/book.xml",
      elementId: "ID_HB_TEST",
      elementName: "Gift",
    }]);
    expect(findings({ "imports/book.xml": file("Gift", "Boon") }, "duplicate-id")).toEqual([{
      kind: "duplicate-id",
      file: "imports/book.xml",
      message: "Boon (ID_HB_TEST) replaces Gift, which has the same id in this file",
      elementId: "ID_HB_TEST",
      elementName: "Boon",
    }]);
  });
});
