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
import type { ElementLibrary } from "./library.js";
import { normalizeSourceName } from "./sourceIdentity.js";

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

/**
 * Per-spell-level scroll metadata, mirroring the corpus's authored Spell
 * Scroll templates (rarity/cost setters and the DC/attack tiers of their
 * Spell Scroll table). Index = spell level, 0 for cantrips.
 */
const SCROLL_LEVELS: readonly { rarity: string; cost: string; dc: number; attack: number }[] = [
  { rarity: "Common", cost: "15", dc: 13, attack: 5 },
  { rarity: "Common", cost: "25", dc: 13, attack: 5 },
  { rarity: "Uncommon", cost: "250", dc: 13, attack: 5 },
  { rarity: "Uncommon", cost: "500", dc: 15, attack: 7 },
  { rarity: "Rare", cost: "2500", dc: 15, attack: 7 },
  { rarity: "Rare", cost: "5000", dc: 17, attack: 9 },
  { rarity: "Very Rare", cost: "15000", dc: 17, attack: 9 },
  { rarity: "Very Rare", cost: "25000", dc: 18, attack: 10 },
  { rarity: "Very Rare", cost: "50000", dc: 18, attack: 10 },
  { rarity: "Legendary", cost: "250000", dc: 19, attack: 11 },
];

/** The System Reference Document's text of a spell scroll, with the level's DC, attack bonus and rarity put in. */
function scrollDescription(level: { rarity: string; dc: number; attack: number }): string {
  return (
    "<p>A <em>spell scroll</em> bears the words of a single spell, written in a mystical cipher. If the spell is on your class\u2019s spell list, you can read the scroll and cast its spell without providing any material components. Otherwise, the scroll is unintelligible. Casting the spell by reading the scroll requires the spell\u2019s normal casting time. Once the spell is cast, the words on the scroll fade, and it crumbles to dust. If the casting is interrupted, the scroll is not lost.</p>" +
    '<p class="indent">If the spell is on your class\u2019s spell list but of a higher level than you can normally cast, you must make an ability check using your spellcasting ability to determine whether you cast it successfully. The DC equals 10 + the spell\u2019s level. On a failed check, the spell disappears from the scroll with no other effect.</p>' +
    `<p class="indent">The level of the spell on the scroll determines the spell\u2019s saving throw DC (${level.dc}) and attack bonus (+${level.attack}), as well as the scroll\u2019s rarity (${level.rarity}).</p>` +
    '<div class="reference"><div element="'
  );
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
export function generateItemProxies(library: {
  byType: ElementLibrary["byType"];
  sources: ElementLibrary["sources"];
}): ParsedElement[] {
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
  for (const spell of library.byType.get("Spell") ?? []) {
    const slug = spellScrollSlug(spell.identity.id);
    if (slug === "") continue;
    const spellLevel = Number.parseInt(spell.setters.find((s) => s.name === "level")?.value ?? "0", 10);
    const level = SCROLL_LEVELS[Math.min(Math.max(Number.isFinite(spellLevel) ? spellLevel : 0, 0), 9)]!;
    out.push({
      identity: {
        id: `ID_INTERNAL_MAGIC_ITEM_SPELL_SCROLL_${slug}`,
        name: `Spell Scroll, ${spell.identity.name}`,
        type: "Magic Item",
        source: spell.identity.source,
      },
      descriptionXml: `${scrollDescription(level)}${spell.identity.id}" /></div>`,
      setters: [
        { name: "category", value: "Scrolls" },
        { name: "cost", value: level.cost, attrs: { currency: "gp" } },
        { name: "weight", value: "0 lb.", attrs: { lb: "0" } },
        { name: "type", value: "Scroll" },
        { name: "rarity", value: level.rarity },
        { name: "stackable", value: "true" },
      ],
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
