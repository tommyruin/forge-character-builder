/**
 * Compares wording with the System Reference Documents.
 *
 * The built-in content may say what one of the two documents says, or what a
 * reviewer accepted in third-party/srd-wording.json. Nothing else is
 * published: the public elements repository the content is taken from mixes
 * the documents' text with that of the books, element by element, and an
 * element's name does not tell which it carries.
 *
 * Only letters and digits are compared, so quotation marks, dashes, capitals,
 * markup and the documents' line breaks never matter.
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The documents' text, written by scripts/extract-srd-text.mjs. */
export const SRD_TEXTS = [
  { title: "System Reference Document 5.1", path: join(ROOT, "third-party", "srd-5.1", "srd-5.1.txt.gz") },
  { title: "System Reference Document 5.2.1", path: join(ROOT, "third-party", "srd-5.2", "srd-5.2.1.txt.gz") },
];
export const WORDING_PATH = join(ROOT, "third-party", "srd-wording.json");

/** How many letters in a row must agree before a place counts as found. */
const WINDOW = 16;
/** The shortest stretch reported: two names of books' own things ("wild magic") still show at this length. */
const SHORTEST = 8;
const SEPARATOR = 0;

const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const decodeEntities = (text) =>
  text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (match, entity) => {
    if (entity[0] !== "#") return NAMED_ENTITIES[entity] ?? match;
    return String.fromCodePoint(/^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
  });

/** One document says "GM" where the other, like the books, says "DM"; the two are read alike. */
const sameTitle = (text) => text.replace(/\bG(?=Ms?\b)/g, "D");

/** The letters and digits of a text in lower case, and where each stood. */
function lettersOf(original) {
  const text = sameTitle(original);
  const letters = [];
  const at = [];
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 128) {
      if ((code >= 48 && code <= 57) || (code >= 97 && code <= 122)) letters.push(code);
      else if (code >= 65 && code <= 90) letters.push(code + 32);
      else continue;
      at.push(index);
      continue;
    }
    for (const char of text[index].normalize("NFKD").toLowerCase()) {
      const plain = char.charCodeAt(0);
      if (!((plain >= 48 && plain <= 57) || (plain >= 97 && plain <= 122))) continue;
      letters.push(plain);
      at.push(index);
    }
  }
  return { letters, at };
}

/** Every run of WINDOW letters in a set of texts. */
export class Wording {
  constructor(texts) {
    const letters = [];
    for (const text of texts) {
      for (const letter of lettersOf(text).letters) letters.push(letter);
      letters.push(SEPARATOR);
    }
    this.letters = Uint8Array.from(letters);
    this.whole = Buffer.from(this.letters);
    let size = 1 << 16;
    while (size < this.letters.length * 2) size *= 2;
    this.mask = size - 1;
    this.slots = new Int32Array(size).fill(-1);
    this.#eachWindow(this.letters, (hash, start) => {
      let slot = hash & this.mask;
      while (this.slots[slot] !== -1) {
        if (this.#same(this.letters, start, this.slots[slot])) return;
        slot = (slot + 1) & this.mask;
      }
      this.slots[slot] = start;
    });
  }

  /** A rolling hash over each window that no separator interrupts. */
  #eachWindow(letters, visit) {
    let top = 1;
    for (let index = 1; index < WINDOW; index += 1) top = Math.imul(top, 16777619);
    let hash = 0;
    let run = 0;
    for (let index = 0; index < letters.length; index += 1) {
      if (letters[index] === SEPARATOR) {
        hash = 0;
        run = 0;
        continue;
      }
      if (run === WINDOW) hash = (hash - Math.imul(letters[index - WINDOW], top)) | 0;
      else run += 1;
      hash = (Math.imul(hash, 16777619) + letters[index]) | 0;
      if (run === WINDOW) visit((hash ^ (hash >>> 15)) >>> 0, index - WINDOW + 1);
    }
  }

  #same(letters, start, known) {
    for (let index = 0; index < WINDOW; index += 1) if (letters[start + index] !== this.letters[known + index]) return false;
    return true;
  }

  #has(letters, hash, start) {
    for (let slot = hash & this.mask; this.slots[slot] !== -1; slot = (slot + 1) & this.mask) {
      if (this.#same(letters, start, this.slots[slot])) return true;
    }
    return false;
  }

  /** Whether each letter of the text lies in a run these texts have too. */
  #found({ letters }) {
    const found = new Uint8Array(letters.length);
    if (letters.length < WINDOW) return found.fill(this.whole.includes(Buffer.from(letters)) ? 1 : 0);
    this.#eachWindow(letters, (hash, start) => {
      if (this.#has(letters, hash, start)) found.fill(1, start, start + WINDOW);
    });
    return found;
  }

  /** The stretches of a text, widened to whole words, for which `wanted` holds at every letter. */
  static #stretches(text, { letters, at }, wanted) {
    const out = [];
    let from = -1;
    for (let index = 0; index <= at.length; index += 1) {
      if (index < at.length && wanted(index)) {
        if (from === -1) from = index;
      } else if (from !== -1) {
        if (index - from >= SHORTEST) {
          let [start, end] = [at[from], at[index - 1] + 1];
          while (start > 0 && /[\p{L}\p{N}]/u.test(text[start - 1])) start -= 1;
          while (end < text.length && /[\p{L}\p{N}]/u.test(text[end])) end += 1;
          out.push({ letters: String.fromCharCode(...letters.slice(from, index)), start, text: text.slice(start, end) });
        }
        from = -1;
      }
    }
    return out;
  }

  /** The stretches of a text these texts do not have. */
  missing(text) {
    const parsed = lettersOf(text);
    const found = this.#found(parsed);
    return Wording.#stretches(text, parsed, (index) => !found[index]);
  }

  /** The stretches of a text these texts have and `other` does not. */
  sharedWith(text, other) {
    const parsed = lettersOf(text);
    const here = this.#found(parsed);
    if (!here.includes(1)) return [];
    const there = other.#found(parsed);
    return Wording.#stretches(text, parsed, (index) => here[index] && !there[index]);
  }
}

/** Tags that only style the words inside a sentence; every other tag ends a passage. */
const INLINE = new Set(["a", "b", "em", "i", "span", "strong", "sub", "sup", "u"]);
/** Settings and tags that hold ids, filters and search words rather than wording. */
const NOT_WORDING = new Set(["armor", "keywords", "requirements", "slot", "supports", "weapon"]);
/** The attributes a player reads. The rest are ids, types, books, levels and styles. */
const VISIBLE = new Set(["action", "alt", "name", "usage"]);
const isWording = (text) => /[A-Za-z]{2}/.test(text) && !/\bID_[A-Z0-9]/.test(text);
/** Names a player reads. They are too short to compare as wording, so only their words are. */
export const NAMES = new Set(["element name", "select name", "sheet alt", "name-format"]);

/**
 * The passages of a content file a player can read, each with the element that
 * carries it: paragraphs, table cells, settings and the longer attributes.
 */
export function passages(xml) {
  const out = [];
  let owner = { id: "", name: "" };
  let setting = "";
  let words = "";
  const add = (part, text) => {
    // A {{placeholder}} stands for a number: the words on either side are apart.
    for (const piece of decodeEntities(text).split(/\{\{[^}]*\}\}/)) {
      const clean = piece.replace(/\s+/g, " ").trim();
      if (isWording(clean)) out.push({ ...owner, part, text: clean });
    }
  };
  const flush = () => {
    if (!NOT_WORDING.has(setting)) add(setting || "text", words);
    words = "";
  };
  for (const match of xml.matchAll(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([\w:-]+)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+/g)) {
    const [token, closing, name, attributes] = match;
    if (name === undefined) {
      if (!token.startsWith("<")) words += token;
      continue;
    }
    const tag = name.toLowerCase();
    if (INLINE.has(tag)) continue;
    flush();
    const values = Object.fromEntries([...(attributes ?? "").matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((entry) => [entry[1], entry[2] ?? entry[3]]));
    if (tag === "element" || tag === "append") owner = closing ? { id: "", name: "" } : { id: values.id ?? "", name: decodeEntities(values.name ?? "") };
    setting = closing ? "" : tag === "set" ? values.name ?? "" : tag === "supports" || tag === "requirements" ? tag : setting;
    if (tag === "set" && closing) setting = "";
    // The names of settings and statistics are the engine's, not a player's.
    if (tag === "set" || tag === "stat" || tag === "grant" || tag === "file") continue;
    for (const [key, value] of Object.entries(values)) if (VISIBLE.has(key)) add(`${tag} ${key}`, value);
  }
  flush();
  return out;
}

/** The text of each document. */
export const srdTexts = () => SRD_TEXTS.map(({ path }) => gunzipSync(readFileSync(path)).toString("utf8"));

/** The sample poisons have a price in the heading and a delivery type on the next line. */
export function samplePoisons(text) {
  return [...text.matchAll(/^(.+) \(([\d,]+ GP)\)\n((?:Contact|Ingested|Inhaled|Injury) Poison)$/gm)]
    .map(([, name, cost, subtitle]) => ({ name, cost, subtitle }));
}

/** The reviewed wording, group by group: why it may be published, and what it says. */
export const reviewedWording = () => JSON.parse(readFileSync(WORDING_PATH, "utf8")).reviewed;

/** The words of a text, in lower case and without accents or possessives. */
const wordsOf = (text) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u00ad]/g, "")
    .replace(/[’']s\b/g, "")
    .toLowerCase()
    .match(/[a-z]{4,}/g) ?? [];

/**
 * What the built-in content may say: both documents and the reviewed wording.
 * `unpublishable` lists what a content file says beyond it, passage by passage;
 * `unused` the reviewed wording that no file it was shown needed.
 */
export function publishable(documents = srdTexts(), reviewed = reviewedWording()) {
  const wording = new Wording(documents);
  // A word the documents break at the end of a line counts whole as well.
  const words = new Set(documents.flatMap((text) => [...wordsOf(text), ...wordsOf(text.replace(/[-\u00ad‐‑]\n\s*/g, ""))]));
  const accepted = reviewed.flatMap((group) => group.wording.map((text) => ({
    text, letters: String.fromCharCode(...lettersOf(text).letters), words: new Set(wordsOf(text)), used: false,
  })));
  const isAccepted = (covers) => {
    const entries = accepted.filter(covers);
    for (const entry of entries) entry.used = true;
    return entries.length > 0;
  };
  return {
    wording,
    unpublishable(xml) {
      return passages(xml).flatMap((passage) => {
        const strange = [...new Set(wordsOf(passage.text))].filter((word) => !words.has(word) && !isAccepted((entry) => entry.words.has(word)));
        const stretches = NAMES.has(passage.part) ? [] : wording.missing(passage.text).filter(({ letters }) => !isAccepted((entry) => entry.letters.includes(letters)));
        if (strange.length === 0 && stretches.length === 0) return [];
        return [{ ...passage, strange, stretches: stretches.map(({ text }) => text) }];
      });
    },
    unused: () => accepted.filter((entry) => !entry.used).map(({ text }) => text),
  };
}
