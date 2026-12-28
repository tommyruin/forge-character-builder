import { describe, expect, it } from "vitest";

import { bookText } from "../audit-book-text.mjs";
import { Wording } from "../lib/srd-text.mjs";

// Both are invented: a "book", and what may be published of it.
const BOOK = "The ferryman never looks at the coins you hand over, and he never forgets a face. The river rises at dusk.";
const books = new Wording([BOOK, "Optional Ferry Crossings and Tolls of the Northern Reaches"]);
const publishable = new Wording(["The river rises at dusk, whatever the season says.", "Optional Ferry Crossings and Tolls of the Northern Reaches"]);
const find = (text) => bookText(text, books, publishable);

describe("bookText", () => {
  it("finds a sentence of the book in code, a comment or a document, with its line", () => {
    expect(find('const ONE = 1;\nconst quote = "He never forgets a face, the ferryman.";\nconst text = "the ferryman never looks at the coins you hand over";'))
      .toEqual([{ line: 3, words: "the ferryman never looks at the coins you hand over" }]);
    expect(find("/**\n * As the book has it: the ferryman never looks at\n * the coins you hand over.\n */")).toEqual([
      { line: 2, words: "the ferryman never looks at * the coins you hand over" },
    ]);
  });

  it("reads markup piece by piece", () => {
    expect(find("<p><b>Toll.</b> The ferryman never looks at the coins you hand over.</p>")).toHaveLength(1);
  });

  it("lets through what may be published, a few words alone, and ids that spell a sentence", () => {
    expect(find("The river rises at dusk, whatever the season says.")).toEqual([]);
    expect(find("Optional Ferry Crossings and Tolls of the Northern Reaches")).toEqual([]);
    expect(find("never forgets a face")).toEqual([]);
    expect(find("// never looks at the coins: you hand over")).toEqual([]);
    expect(find("ID_THE_FERRYMAN_NEVER_LOOKS_AT_THE_COINS_YOU_HAND_OVER")).toEqual([]);
    expect(find("items/the-ferryman-never-looks/at-the-coins-you-hand-over.xml")).toEqual([]);
  });
});
