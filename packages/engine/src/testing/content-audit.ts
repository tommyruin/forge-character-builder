/**
 * What a library asks for that the engine cannot give, found without building
 * a character. Each check returns one line per fault, led by the id of the
 * element that carries it where there is one, so a review can name it exactly.
 */

import type { ElementLibrary } from "../content/library.js";
import { missingGrantDiagnostics } from "../content/missing-grants.js";
import type { ParsedElement, Rule, SelectRule } from "../content/parser.js";
import { bookCodes } from "../content/proxies.js";
import { normalizeSourceName } from "../content/sourceIdentity.js";
import { itemBaseOptions } from "../inventory/inventory.js";
import { spellRollRows } from "../magic/reconcile.js";
import { spellInfo } from "../magic/spelllist.js";
import { damageSlotScaling, parseSpellHealing } from "../play/spell-healing.js";
import { parseUsageText } from "../resources/usage.js";
import { evaluateRequirements, requirementsSyntaxError, type RequirementContext } from "../selection/expr.js";
import { ENGINE_INTERNAL_ELEMENTS, matchesSupports } from "../selection/selection.js";

/** Tags and attributes the parser had no use for, as the library reports them. */
export function unreadContent(library: ElementLibrary): string[] {
  const found = (library.diagnostics ?? []).filter((finding) => finding.kind === "unread-content");
  return [...new Set(found.map((finding) => `${finding.elementId} | ${finding.detail!.split("=")[0]}`))];
}

/** Elements with a grant that finds nothing, as an import reports them. */
export function grantsOfNothing(library: ElementLibrary): string[] {
  return [...new Set(missingGrantDiagnostics(library).map((finding) => finding.elementId!))];
}

/** Entries that take the place of another from the same set of files: one of the two is lost. */
export function definedTwice(library: ElementLibrary): string[] {
  const imported = (path: string): boolean => path.startsWith("imports/");
  return (library.diagnostics ?? [])
    .filter((finding) => finding.kind === "duplicate-id")
    .filter((finding) => imported(finding.file) === imported(finding.otherFile ?? finding.file))
    .map((finding) => `${finding.elementId} | ${finding.elementName}`);
}

/** The ids a text names. */
const idsIn = (text: string): string[] => text.match(/\bID_[A-Za-z0-9_]+/g) ?? [];

/** Settings that name an element nothing defines: a creature's action, a weapon's proficiency. */
export function settingsNamingNothing(library: ElementLibrary): string[] {
  const out: string[] = [];
  for (const element of library.byId.values()) {
    for (const setter of element.setters) {
      for (const named of setter.value.split(/[,|]/).map((part) => part.trim())) {
        if (library.byId.has(named)) continue;
        for (const id of idsIn(named)) if (!library.byId.has(id)) out.push(`${element.identity.id} | ${setter.name} | ${id}`);
      }
    }
  }
  return out;
}

/**
 * Magic weapons and armour with nothing to be laid over: no base at all, or
 * none a character who plays by the item's own edition may use.
 */
export function itemsWithoutABase(library: ElementLibrary): string[] {
  const out: string[] = [];
  for (const { identity: { id, name } } of library.byType.get("Magic Item") ?? []) {
    const { slot, options } = itemBaseOptions(library, id);
    if (slot === null) continue;
    const other = { "2014": "2024", "2024": "2014", shared: null }[library.ruleset.get(id) ?? "shared"];
    if (!options.some((option) => library.ruleset.get(option.id) !== other)) out.push(`${id} | ${name}`);
  }
  return out;
}

/** Descriptions that show an element nothing defines, which leaves a gap where it should be. */
export function descriptionsShowingNothing(library: ElementLibrary): string[] {
  const out: string[] = [];
  for (const element of library.byId.values()) {
    const shown = (element.descriptionXml ?? "").replace(/<!--[\s\S]*?-->/g, "");
    for (const [, id] of shown.matchAll(/<(?:div|p)\s+element="([^"]*)"/g)) {
      if (!library.byId.has(id!)) out.push(`${element.identity.id} | ${id}`);
    }
  }
  return out;
}

/** The element's own rules and those of its multiclass block. */
function rulesOf(element: ParsedElement): Rule[] {
  return [...element.rules, ...(element.multiclass?.rules ?? [])];
}

/** The library's elements, with the ones written inside another. */
function* everyElement(library: ElementLibrary): Generator<ParsedElement> {
  const walk = function* (element: ParsedElement): Generator<ParsedElement> {
    yield element;
    for (const child of element.children) yield* walk(child);
  };
  for (const element of library.byId.values()) yield* walk(element);
}

/**
 * Whether a requirement can be met with this library: by a character that has
 * everything it names, or by one that has none of it. A choice behind an
 * option from a book that is not loaded can never open.
 */
function canBeMet(requirements: string | undefined, library: ElementLibrary): boolean {
  const having = (hasElement: (id: string) => boolean): RequirementContext => ({
    level: 20,
    ability: () => 30,
    hasElement,
    hasType: () => true,
    classLevel: () => 20,
  });
  const loaded = (id: string): boolean => library.byId.has(id) || ENGINE_INTERNAL_ELEMENTS.has(id);
  return evaluateRequirements(requirements, having(loaded)) || evaluateRequirements(requirements, having(() => false));
}

/**
 * Choices whose filter no loaded element passes. An optional one may be empty,
 * and one that depends on the character is left to the build sweep.
 */
export function choicesWithNothing(library: ElementLibrary): string[] {
  const offered = new Map<string, boolean>();
  const offers = (rule: SelectRule): boolean => {
    if ((rule.items?.length ?? 0) > 0) return true;
    const filter = rule.supports?.trim() ?? "";
    if (filter.includes("$(")) return true;
    const key = `${rule.type}\n${filter}`;
    let known = offered.get(key);
    if (known === undefined) {
      const candidates = library.byType.get(rule.type) ?? [];
      known = filter === "" ? candidates.length > 0 : candidates.some((candidate) => matchesSupports(filter, candidate));
      offered.set(key, known);
    }
    return known;
  };
  const out: string[] = [];
  for (const element of everyElement(library)) {
    for (const rule of rulesOf(element)) {
      if (rule.kind !== "select" || rule.optional === true || offers(rule)) continue;
      if (!canBeMet(rule.requirements, library)) continue;
      out.push(`${element.identity.id} | ${rule.type} | ${rule.supports ?? ""}`);
    }
  }
  return out;
}

/**
 * Tags and ids that a choice's filter or a class's spell list names and no
 * loaded element of that type answers to. One part of an "or" can find nothing
 * while the choice still offers the rest, so it shows nowhere else.
 */
export function filtersOnNothing(library: ElementLibrary): string[] {
  const answers = new Map<string, boolean>();
  const check = (type: string, filter: string | undefined): void => {
    for (const part of (filter ?? "").split(/[|&,()!]+/)) {
      const name = part.trim();
      // Text in "$(…)" is filled in from the character.
      if (name === "" || /[$[\]:]/.test(name)) continue;
      const key = `${type} | ${name}`;
      if (!answers.has(key)) {
        answers.set(key, (library.byType.get(type) ?? []).some((candidate) => matchesSupports(name, candidate)));
      }
    }
  };
  for (const element of everyElement(library)) {
    for (const rule of rulesOf(element)) if (rule.kind === "select") check(rule.type, rule.supports);
    for (const list of [element.spellcasting?.list, ...(element.spellcasting?.extend ?? [])]) check("Spell", list);
  }
  return [...answers].filter(([, answered]) => !answered).map(([key]) => key).sort();
}

/**
 * Elements a bundled choice would offer with the repository's tags and does
 * not with the bundled ones: a tag left out of the bundled content.
 */
export function optionsLeftOut(shipped: ElementLibrary, imported: ElementLibrary): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const element of everyElement(shipped)) {
    for (const rule of rulesOf(element)) {
      const filter = rule.kind === "select" ? rule.supports?.trim() ?? "" : "";
      if (rule.kind !== "select" || filter === "" || filter.includes("$(") || seen.has(`${rule.type}|${filter}`)) continue;
      seen.add(`${rule.type}|${filter}`);
      for (const candidate of shipped.byType.get(rule.type) ?? []) {
        const theirs = imported.byId.get(candidate.identity.id);
        if (theirs === undefined || matchesSupports(filter, candidate) || !matchesSupports(filter, theirs)) continue;
        out.push(`${rule.type} | ${filter} | ${candidate.identity.id}`);
      }
    }
  }
  return out;
}

/** Every requirement expression an element or one of its rules carries. */
function requirementsOf(element: ParsedElement): string[] {
  const written = [
    element.requirements,
    element.multiclass?.requirements,
    ...rulesOf(element).map((rule) => ("requirements" in rule ? rule.requirements : undefined)),
  ];
  return written.filter((text): text is string => (text?.trim() ?? "") !== "");
}

/** Requirements the engine cannot read, which it takes as never met. */
export function unreadableRequirements(library: ElementLibrary): string[] {
  const out: string[] = [];
  for (const element of everyElement(library)) {
    for (const text of requirementsOf(element)) {
      const error = requirementsSyntaxError(text);
      if (error !== null) out.push(`${element.identity.id} | ${text} | ${error}`);
    }
  }
  return out;
}

/** Ids that a requirement names and nothing defines, so it can never be met, or never fail. */
export function requirementsOnNothing(library: ElementLibrary): string[] {
  const defined = new Set<string>(ENGINE_INTERNAL_ELEMENTS.keys());
  for (const element of everyElement(library)) defined.add(element.identity.id);
  const out = new Set<string>();
  for (const element of everyElement(library)) {
    for (const text of requirementsOf(element)) {
      for (const id of idsIn(text)) if (!defined.has(id)) out.add(id);
    }
  }
  return [...out];
}

/** The element types that get an "Additional …" item, whose id carries the book's code. */
const ITEM_TYPES = ["Feat", "Language", "Proficiency", "Spell"] as const;

/** Books with something to add as an item, and no code to name it by. */
export function booksWithoutACode(library: ElementLibrary): string[] {
  const books = new Set<string>();
  const codes = bookCodes(library.sources);
  for (const type of ITEM_TYPES) {
    for (const { identity } of library.byType.get(type) ?? []) {
      if (!codes.has(normalizeSourceName(identity.source))) books.add(identity.source);
    }
  }
  return [...books].sort();
}

/** Books named for the 2024 rules whose content is not taken for 2024 content. */
export function mistakenEditions(library: ElementLibrary): string[] {
  const books = new Map<string, Set<string>>();
  for (const { identity } of library.byId.values()) {
    if (!/\((?:2024|2025)\)$/.test(identity.source)) continue;
    const editions = books.get(identity.source) ?? new Set<string>();
    books.set(identity.source, editions.add(library.ruleset.get(identity.id)!));
  }
  return [...books].filter(([, editions]) => editions.has("2014") || !editions.has("2024")).map(([book]) => book).sort();
}

/** The element types both editions choose from alike. */
const SHARED_POOLS = ["Alignment", "Deity", "Language", "Proficiency", "Size"] as const;

/**
 * Elements of a shared pool that a 2024 choice asks for and a 2024 character
 * is not offered, because they count as 2014 content. One with a 2024
 * namesake is left out: that is the one to offer.
 */
export function hiddenFrom2024(library: ElementLibrary): string[] {
  const edition = (element: ParsedElement) => library.ruleset.get(element.identity.id);
  const out = new Set<string>();
  for (const type of SHARED_POOLS) {
    const pool = library.byType.get(type) ?? [];
    const offered = new Set(pool.filter((element) => edition(element) !== "2014").map((element) => element.identity.name));
    const hidden = pool.filter((element) => edition(element) === "2014" && !offered.has(element.identity.name));
    if (hidden.length === 0) continue;
    for (const element of everyElement(library)) {
      if (edition(element) !== "2024") continue;
      for (const rule of rulesOf(element)) {
        if (rule.kind !== "select" || rule.type !== type || (rule.supports ?? "").includes("$(")) continue;
        for (const candidate of hidden) {
          if (matchesSupports(rule.supports ?? "", candidate)) out.add(candidate.identity.id);
        }
      }
    }
  }
  return [...out];
}

const spellText = (spell: ParsedElement): string =>
  (spell.descriptionXml ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const NAMED_SAVE = /\b(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw\b/i;
const DAMAGE_DICE = /\d+d\d+[^.]{0,60}?\bdamage\b/i;
const HEALING_DICE = /\b(?:regain|restore)s?\b[^.]*\d+d\d+/i;
const HALF_DAMAGE = /\bhalf\b[^.]{0,40}\bdamage\b/i;
const HIGHER_SLOT_DAMAGE = /(?=[^.]*\bdamage\b)[^.]*\d+d\d+[^.]*\bslots?(?: levels?)? above\b/i;

/**
 * Spells whose text gives dice the builder does not offer: damage behind a
 * saving throw, healing, the half a successful save still takes, and what a
 * higher slot adds to the damage.
 */
export function unreadSpellRolls(library: ElementLibrary): string[] {
  const found: string[] = [];
  for (const spell of library.byType.get("Spell") ?? []) {
    const text = spellText(spell);
    const { attack, save } = spellRollRows(spell, 1, spellInfo(library, spell.identity.id)?.level ?? 0);
    const missed: string[] = [];
    if (attack === null && save === null) {
      if (NAMED_SAVE.test(text) && DAMAGE_DICE.test(text)) missed.push("damage on a save");
      if (HEALING_DICE.test(text) && parseSpellHealing(spell.descriptionXml) === null) missed.push("healing");
    }
    if (save !== null && !save.halfOnSuccess && HALF_DAMAGE.test(text)) missed.push("half on a success");
    if (HIGHER_SLOT_DAMAGE.test(text) && damageSlotScaling(text) === null) missed.push("a higher slot");
    found.push(...missed.map((what) => `${spell.identity.id} | ${what}`));
  }
  return found;
}

/** Uses that a rest or a new day gives back and no tracker counts, because the line's wording is unread. */
export function untrackedUses(library: ElementLibrary): string[] {
  const out = new Set<string>();
  for (const element of library.byId.values()) {
    for (const usage of element.sheets.flatMap((sheet) => [sheet.usage, ...sheet.descriptions.map((tier) => tier.usage)])) {
      if (usage === undefined || !/\b(?:rests?|dawn|day)\b/i.test(usage)) continue;
      const filled = usage.replace(/\{\{[^}]*\}\}/g, "1");
      if (parseUsageText(filled) === null) out.add(`${element.identity.id} | ${usage}`);
    }
  }
  return [...out];
}
