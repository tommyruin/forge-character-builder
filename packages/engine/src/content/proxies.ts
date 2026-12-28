/**
 * Ingest-time proxy Item generation (the "Additional ..." items).
 *
 * The library contains Item proxies BEYOND the static corpus. The generation
 * rule:
 *
 *   For every Spell element: one proxy per spellcasting name (Arcane
 *   Trickster, Artificer, Bard, Cleric, Druid, Eldritch Knight, Paladin,
 *   Ranger, Sorcerer, Warlock, Wizard) plus one unnamed ("Additional Spell").
 *   For every Language / Proficiency / Feat element: one proxy.
 *   For every "Ability Score Improvement" element with an ID_INTERNAL_* id:
 *   one proxy.
 *
 * Proxy ids embed the code of the book the granted element is in, the grant
 * (spellcasting name slug or the element type token), and a kind derived from
 * the granted element's id:
 *
 *   ID_{BOOK}_INTERNAL_ITEM_{GRANT}_SPELL_PROXY_{KIND}   (spells)
 *   ID_{BOOK}_INTERNAL_ITEM_{TYPE}_PROXY_{KIND}          (lang/prof/feat)
 *   ID_{BOOK}_INTERNAL_ITEM_PROXY_ASI_{ABILITY}          (ASI)
 *
 * KIND: the granted element id minus "ID_", truncated to the last occurrence
 * of the type token (SPELL/LANGUAGE/PROFICIENCY) or, for feats, minus the
 * leading source tokens and the FEAT token. The book's code is the
 * abbreviation its own Source element states.
 */

import type { ParsedElement } from "./parser.js";
import type { ElementLibrary, RulesetTag } from "./library.js";
import { ordinal } from "../magic/structured-spell.js";
import { isRequiredSource, normalizeSourceName } from "./sourceIdentity.js";

/** The granted types that generate proxies, with their id type tokens. */
const PROXY_TYPES: Array<{ type: string; token: string }> = [
  { type: "Spell", token: "SPELL" },
  { type: "Language", token: "LANGUAGE" },
  { type: "Proficiency", token: "PROFICIENCY" },
  { type: "Feat", token: "FEAT" },
  { type: "Ability Score Improvement", token: "ASI" },
];

/** Spellcasting names that get their own proxy variant per spell. */
const SPELLCASTINGS = [
  "ARCANE_TRICKSTER",
  "ARTIFICER",
  "BARD",
  "CLERIC",
  "DRUID",
  "ELDRITCH_KNIGHT",
  "PALADIN",
  "RANGER",
  "SORCERER",
  "WARLOCK",
  "WIZARD",
];

const SPELLCASTING_NAMES: Record<string, string> = {
  ARCANE_TRICKSTER: "Arcane Trickster",
  ARTIFICER: "Artificer",
  BARD: "Bard",
  CLERIC: "Cleric",
  DRUID: "Druid",
  ELDRITCH_KNIGHT: "Eldritch Knight",
  PALADIN: "Paladin",
  RANGER: "Ranger",
  SORCERER: "Sorcerer",
  WARLOCK: "Warlock",
  WIZARD: "Wizard",
};

/**
 * The code of the base book, and of the one the public elements repository
 * later moved its shared languages, proficiencies and feats to. A saved
 * character may hold one of their items under either, whichever library it is
 * opened with, so these items are made under both.
 */
const BASE_BOOK_CODES: readonly string[] = ["PHB", "ALE"];

/** The proxy items' standard description body. */
const PROXY_DESCRIPTION =
  "<p><em>You can equip this item to \u201cenable\u201d it. It remains hidden from the inventory on your character sheet.</em></p>" +
  '<div class="reference">\n\t\t\t\t<div element="';

/** The desktop program's id of a spell's scroll. It names the spell but no book or edition. */
export const SCROLL = "ID_INTERNAL_MAGIC_ITEM_SPELL_SCROLL_";
/** The older copy of a spell a 2024 character can buy in both versions. */
export const SCROLL_2014 = "ID_INTERNAL_MAGIC_ITEM_SPELL_SCROLL14_";
export const SCROLL_2024 = "ID_INTERNAL_MAGIC_ITEM_SPELL_SCROLL24_";

/** The copy the desktop id means here: the 2024 one for a 2024 character, else the older one. */
export function displayItemId(library: ElementLibrary, mode: string, id: string): string {
  if (!id.startsWith(SCROLL)) return id;
  const editions = mode === "2024" ? [SCROLL_2024, SCROLL] : [SCROLL, SCROLL_2014, SCROLL_2024];
  return editions.map((edition) => edition + id.slice(SCROLL.length)).find((copy) => library.byId.has(copy)) ?? id;
}

/** A scroll is saved under the desktop id wherever that id leads back to the same copy. */
export function savedItemId(library: ElementLibrary, mode: string, id: string): string {
  const edition = [SCROLL_2014, SCROLL_2024].find((prefix) => id.startsWith(prefix));
  const desktop = edition === undefined ? id : SCROLL + id.slice(edition.length);
  return displayItemId(library, mode, desktop) === id ? desktop : id;
}

/** The older templates give a table for all ten levels. Print just this scroll's figures. */
function scrollDescription(xml: string, level: number): string {
  const row = [...xml.matchAll(/<tr><td>[^<]+<\/td><td>([^<]+)<\/td><td>(\d+)<\/td><td>(\+\d+)<\/td><\/tr>/g)][level];
  if (!row) return xml;
  return xml.replace(/<p[^>]*>[^<]*<\/p>\s*<table>.*?<\/table>/s,
    `<p class="indent">The level of the spell on the scroll determines the spell\u2019s saving throw DC (${row[2]}) and attack bonus (${row[3]}), as well as the scroll\u2019s rarity (${row[1]}).</p>`);
}

/** The per-spell spell-scroll slug: the spell id minus source/type tokens. */
export function spellScrollSlug(spellId: string): string {
  const tokens = spellId.slice(3).split("_");
  const index = tokens.indexOf("SPELL");
  return index < 0 ? tokens.slice(1).join("_") : tokens.slice(index + 1).join("_");
}

/**
 * The code a homebrew pack's proxies carry, whatever abbreviation the pack
 * gives itself. The marker the builder writes on its Source element (the
 * `homebrew` setter) is what says an element's source is a pack; each proxy is
 * told apart by the granted element's whole id, which is unique already.
 */
export const HOMEBREW_PROXY_SLUG = "HB";

/** The category Manage lists a homebrew proxy under, by the type it grants. */
const HOMEBREW_PROXY_CATEGORY: Readonly<Record<string, string>> = {
  Language: "Additional Language",
  Proficiency: "Additional Proficiency",
  Feat: "Additional Feature",
  "Ability Score Improvement": "Additional Feature",
};

/** Names of the sources marked `homebrew`. */
function homebrewSourceNames(sources: ElementLibrary["sources"]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const source of sources.values()) {
    if (source.setters.some((setter) => setter.name === "homebrew" && setter.value.trim().toLowerCase() === "true")) {
      names.add(source.identity.name);
    }
  }
  return names;
}

/** The code each book's proxy ids carry, by its normalised name: the abbreviation it states. */
export function bookCodes(sources: ElementLibrary["sources"]): ReadonlyMap<string, string> {
  const codes = new Map<string, string>();
  for (const source of sources.values()) {
    const abbreviation = source.setters.find((setter) => setter.name === "abbreviation")?.value ?? "";
    const code = abbreviation.toUpperCase().replace(/[^A-Z0-9]+/g, "");
    if (code !== "") codes.set(normalizeSourceName(source.identity.name), code);
  }
  return codes;
}

/** The kind segment of a proxy id, derived from the granted element's id. */
export function proxyKindSlug(id: string, typeToken: string): string {
  const tokens = id.slice(3).split("_");
  if (typeToken === "FEAT") {
    let i = tokens[0] === "WOTC" ? 2 : 1;
    if (tokens[i] === "FEAT") i++;
    return tokens.slice(i).join("_");
  }
  const last = tokens.lastIndexOf(typeToken);
  if (last < 0) return "";
  return tokens.slice(last).join("_");
}

/** The "Additional X" item for one element of a homebrew pack. */
function homebrewProxy(element: ParsedElement, type: string, token: string, category: string): ParsedElement {
  const grantedId = element.identity.id;
  const kind = grantedId.slice(3);
  const label = type === "Ability Score Improvement" ? "Ability Score Improvement" : `${token[0]!}${token.slice(1).toLowerCase()}`;
  const infix = type === "Ability Score Improvement" ? "PROXY_ASI" : `${token}_PROXY`;
  return {
    identity: {
      id: `ID_${HOMEBREW_PROXY_SLUG}_INTERNAL_ITEM_${infix}_${kind}`,
      name: `Additional ${label}, ${element.identity.name}`,
      type: "Item",
      source: element.identity.source,
    },
    descriptionXml: `${PROXY_DESCRIPTION}${grantedId}" />\n\t\t\t</div>`,
    setters: [{ name: "category", value: category }],
    rules: [{ kind: "grant", type, id: grantedId }],
    supports: [],
    compendiumHidden: false,
    sheets: [],
    children: [],
    declaredBy: "",
  };
}

/** The "Additional X" item of a book that gives one of its elements. */
function bookProxy(id: string, label: string, element: ParsedElement): ParsedElement {
  const { id: grantedId, name, type, source } = element.identity;
  return {
    identity: { id, name: `Additional ${label}, ${name}`, type: "Item", source },
    descriptionXml: `${PROXY_DESCRIPTION}${grantedId}" />\n\t\t\t</div>`,
    setters: [],
    rules: [{ kind: "grant", type, id: grantedId }],
    supports: [],
    compendiumHidden: false,
    sheets: [],
    children: [],
    declaredBy: "",
  };
}

/** Builds the ingest-generated proxy items for a library. */
export function generateItemProxies(
  library: Pick<ElementLibrary, "byId" | "byType" | "sources">,
  ruleset: (spell: ParsedElement) => RulesetTag,
): ParsedElement[] {
  const out: ParsedElement[] = [];
  /** The base book's items under its other code. */
  const recoded: ParsedElement[] = [];
  const homebrewSources = homebrewSourceNames(library.sources);
  const codes = bookCodes(library.sources);
  for (const { type, token } of PROXY_TYPES) {
    const elements = library.byType.get(type) ?? [];
    for (const element of elements) {
      if (homebrewSources.has(element.identity.source)) {
        const category = HOMEBREW_PROXY_CATEGORY[type];
        // Spells are added from the Magic tab, so a pack's spells get no proxy.
        if (category !== undefined) out.push(homebrewProxy(element, type, token, category));
        continue;
      }
      if (
        type === "Ability Score Improvement" &&
        !/^ID_INTERNAL_ASI_(STRENGTH|DEXTERITY|CONSTITUTION|INTELLIGENCE|WISDOM|CHARISMA)$/.test(
          element.identity.id,
        )
      ) {
        continue;
      }
      const code = codes.get(normalizeSourceName(element.identity.source));
      if (code === undefined) continue;
      const kind = proxyKindSlug(element.identity.id, token);
      if (kind === "") continue;
      if (type === "Spell") {
        for (const casting of [...SPELLCASTINGS, ""]) {
          const label = casting === "" ? "Spell" : `${SPELLCASTING_NAMES[casting]} Spell`;
          out.push(bookProxy(`ID_${code}_INTERNAL_ITEM_${casting}_SPELL_PROXY_${kind}`, label, element));
        }
        continue;
      }
      const isAbility = type === "Ability Score Improvement";
      const label = isAbility ? type : `${token[0]!}${token.slice(1).toLowerCase()}`;
      const rest = isAbility ? `PROXY_${kind}` : `${token}_PROXY_${kind}`;
      out.push(bookProxy(`ID_${code}_INTERNAL_ITEM_${rest}`, label, element));
      if (!BASE_BOOK_CODES.includes(code)) continue;
      const other = BASE_BOOK_CODES.find((candidate) => candidate !== code)!;
      recoded.push(bookProxy(`ID_${other}_INTERNAL_ITEM_${rest}`, label, element));
    }
  }
  // Where both books have an item of their own under an id, that one stands.
  const made = new Set(out.map((item) => item.identity.id));
  for (const item of recoded) if (!made.has(item.identity.id)) out.push(item);
  // Several books can print one spell. The core book's copy comes first, then the
  // newest printing, and a playtest version last, whatever order the files load in.
  const printing = new Map([...library.sources.values()].map((source) => {
    const set = (name: string): string => source.setters.find((setter) => setter.name === name)?.value.trim() ?? "";
    const standing = isRequiredSource(source) || source.overridesBundledCore ? 2 : set("playtest") === "true" ? 0 : 1;
    return [normalizeSourceName(source.identity.name), `${standing}${set("release")}`];
  }));
  const spells = (library.byType.get("Spell") ?? []).map((spell) => ({
    spell, tag: ruleset(spell), id: spell.identity.id, printing: printing.get(normalizeSourceName(spell.identity.source)) ?? "",
  }));
  const order = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
  spells.sort((a, b) => order(a.tag, b.tag) || order(b.printing, a.printing) || order(a.id, b.id));
  for (const { spell, tag } of spells) {
    const slug = spellScrollSlug(spell.identity.id);
    if (slug === "") continue;
    const revised = tag === "2024";
    // Books of no edition sell to both, so beside a 2024 copy they need an id of their own.
    const older = tag === "shared" && made.has(SCROLL_2024 + slug) ? SCROLL_2014 : SCROLL;
    let id = (revised ? SCROLL_2024 : older) + slug;
    if (made.has(id)) id = `ID_INTERNAL_MAGIC_ITEM_SCROLL_${spell.identity.id}`;
    made.add(id);
    const level = Math.min(9, Math.max(0, parseInt(spell.setters.find((s) => s.name === "level")?.value ?? "0", 10) || 0));
    const tier = level === 0 ? "CANTRIP" : revised ? `LEVEL_${level}` : `${ordinal(level).toUpperCase()}_LEVEL`;
    const template = library.byId.get(`ID_WOTC_DMG${revised ? "24" : ""}_MAGIC_ITEM_SPELL_SCROLL_${tier}`);
    const setters: ParsedElement["setters"] = template ? [...template.setters] : [
      { name: "category", value: "Scrolls" },
      { name: "type", value: "Scroll" },
      { name: "stackable", value: "true" },
    ];
    if (!setters.some((setter) => setter.name === "weight")) {
      setters.push({ name: "weight", value: "0 lb.", attrs: { lb: "0" } });
    }
    out.push({
      identity: {
        id,
        name: `Spell Scroll, ${spell.identity.name}`,
        type: "Magic Item",
        source: spell.identity.source,
      },
      descriptionXml: `${scrollDescription(template?.descriptionXml ?? "", level)}<div class="reference"><div element="${spell.identity.id}" /></div>`,
      setters: [{ name: "ruleset", value: tag }, ...setters],
      rules: [],
      supports: [],
      compendiumHidden: false,
      sheets: [],
      children: [],
      declaredBy: "",
    });
  }
  return out;
}
