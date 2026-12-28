/**
 * Builds characters out of a library's own options, to show that everything a
 * player can pick leads to a character that works: nothing throws, no choice
 * stands open with nothing to choose, and no text is left half filled in.
 */

import type { AbilityScores, RegisteredElement } from "../character/state.js";
import type { CharacterService } from "../character/service.js";
import type { ElementLibrary } from "../content/library.js";
import type { InventoryItemDto } from "../inventory/inventory.js";
import {
  pendingSelectionRules,
  selectionOptions,
  selectRuleFor,
  type SelectionOption,
  type SelectionRule,
} from "../selection/selection.js";
import { computeStatistics } from "../statistics/calculator.js";
import { freshService } from "./character-factory.js";
import { turn } from "./turn.js";

/** The id every character built here is kept under. */
export const BUILD_ID = "sweep";
const ID = BUILD_ID;

const EVEN_ABILITIES: AbilityScores = {
  strength: 14, dexterity: 14, constitution: 14, intelligence: 14, wisdom: 14, charisma: 14,
};

/** A species and background for a class to be built on; both are in the bundled content. */
const ORIGIN: Record<"2014" | "2024", { raceId?: string; backgroundId?: string }> = {
  "2014": { raceId: "ID_RACE_HALFELF", backgroundId: "ID_BACKGROUND_ACOLYTE" },
  "2024": { raceId: "ID_WOTC_PHB24_RACE_HUMAN", backgroundId: "ID_WOTC_PHB24_BACKGROUND_SOLDIER" },
};

/** Choices the caller makes, or that a character may leave open for good. */
const CALLER_CHOICES: ReadonlySet<string> = new Set([
  "Class", "Multiclass", "Archetype", "Race", "Background", "Deity", "Alignment",
]);

/** Rounds of picking after which a choice that keeps coming open again is a fault of its own. */
const MAX_ROUNDS = 8;

/** Text that shows something never got its value. */
const UNFINISHED_TEXT = /\{\{[^}]{0,60}\}\}|\bNaN\b|\bundefined\b|\[object Object\]/g;

type Pick = (options: readonly SelectionOption[]) => SelectionOption;

/**
 * The first option, or the ability scores where the choice is between them and
 * a feat: the bundled 2014 set holds one feat, so a second would find none.
 * Feats are swept on their own.
 */
const pickFirst: Pick = (options) =>
  options.find((option) => option.name.startsWith("Ability Score")) ?? options[0]!;

/** Picks that step through the options, so characters with different starts differ throughout. */
function pickInTurn(start: number): Pick {
  let turn = start;
  return (options) => options[turn++ % options.length]!;
}

/** The element that offers a choice: the nearest one above it in the character's tree. */
function ownerOf(nodes: readonly RegisteredElement[], path: readonly number[]): string {
  let owner = "";
  let level = nodes;
  for (const index of path.slice(0, -1)) {
    const node = level[index];
    if (node === undefined) break;
    owner = node.registered || node.id || owner;
    level = node.children;
  }
  return owner;
}

/** A choice as the audits name it: who offers it, what it holds and what it is called. */
function choiceKey(service: CharacterService, rule: SelectionRule): string {
  return `${ownerOf(service.getCharacter(ID).elements, rule.path)} | ${rule.type} | ${rule.name}`;
}

/** Takes the pending choice of `type`, when the character has one that offers `elementId`. */
function choose(service: CharacterService, type: string, elementId: string): void {
  const rule = pendingSelectionRules(service.getCharacter(ID)).find((candidate) => candidate.type === type);
  if (rule === undefined) throw new Error(`no ${type} choice to make`);
  service.setSelection(ID, rule.identifier, elementId);
}

export interface SweepStart {
  classId?: string;
  archetypeId?: string;
  raceId?: string;
  backgroundId?: string;
  /** An "Additional …" item to carry: how a feat is tried without its prerequisites. */
  itemId?: string;
  level?: number;
}

/** A character of the start's edition with its class, species or background taken and levels gained. */
export function startBuild(library: ElementLibrary, start: SweepStart): CharacterService {
  const service = freshService(library);
  service.createCharacter(ID);
  const main = start.classId ?? start.raceId ?? start.backgroundId ?? "";
  const edition = library.ruleset.get(main) === "2024" ? "2024" : "2014";
  service.setRulesetMode(ID, edition);
  service.setAbilities(ID, EVEN_ABILITIES);
  // A class alone has too few skills to fill its own Expertise choices.
  const origin = start.classId === undefined ? {} : ORIGIN[edition];
  const raceId = start.raceId ?? origin.raceId;
  const backgroundId = start.backgroundId ?? origin.backgroundId;
  if (raceId !== undefined) choose(service, "Race", raceId);
  if (backgroundId !== undefined) choose(service, "Background", backgroundId);
  if (start.classId !== undefined) choose(service, "Class", start.classId);
  if ((start.level ?? 1) > 1) service.levelUpTo(ID, { level: start.level! });
  if (start.archetypeId !== undefined) choose(service, "Archetype", start.archetypeId);
  if (start.itemId !== undefined) service.addItem(ID, { itemId: start.itemId, amount: 1, baseElementId: null });
  return service;
}

/** The subclasses a level 20 character of the class is offered. */
export function archetypesOf(library: ElementLibrary, classId: string): SelectionOption[] {
  const service = startBuild(library, { classId, level: 20 });
  const state = service.getCharacter(ID);
  const rule = pendingSelectionRules(state).find((candidate) => candidate.type === "Archetype");
  return rule === undefined ? [] : selectionOptions(state, library, rule);
}

/** The "Additional Feat, …" items by the feat each one gives. */
export function featItems(library: ElementLibrary): Map<string, string> {
  const items = new Map<string, string>();
  for (const item of library.byType.get("Item") ?? []) {
    const grant = item.rules.find((rule) => rule.kind === "grant" && rule.type === "Feat");
    if (grant?.kind === "grant" && grant.id !== undefined && item.identity.id.includes("_INTERNAL_ITEM_")) {
      items.set(grant.id, item.identity.id);
    }
  }
  return items;
}

/**
 * Fills every open choice, going round again while a pick may have opened
 * another, and adds the ones it filled to `filled`. Choices already in there
 * are passed over. Returns the choices left with nothing to choose, those that
 * never stay chosen, and the errors.
 */
export function fillChoices(
  service: CharacterService,
  library: ElementLibrary,
  filled: Set<string> = new Set(),
  pick: Pick = pickFirst,
): string[] {
  const known = new Set(filled);
  const errors: string[] = [];
  const failed = new Set<string>();
  let empty: string[] = [];
  let unsettled: string[] = [];
  for (let round = 0, progress = true; progress && round < MAX_ROUNDS; round++) {
    progress = false;
    empty = [];
    unsettled = [];
    const passed = new Set<string>();
    for (;;) {
      const state = service.getCharacter(ID);
      const rule = pendingSelectionRules(state).find((candidate) =>
        !candidate.hasSelection && !passed.has(candidate.identifier) && !failed.has(candidate.identifier) &&
        !CALLER_CHOICES.has(candidate.type));
      if (rule === undefined) break;
      passed.add(rule.identifier);
      const key = choiceKey(service, rule);
      if (known.has(key)) continue;
      try {
        const options = selectionOptions(state, library, rule);
        if (options.length === 0) {
          // The page leaves out an optional choice that has nothing to offer.
          if (selectRuleFor(state, library, rule)?.optional !== true) empty.push(`nothing to choose | ${key}`);
          continue;
        }
        service.setSelection(ID, rule.identifier, pick(options).id);
        progress = true;
        filled.add(key);
        unsettled.push(`never stays chosen | ${key}`);
      } catch (error) {
        failed.add(rule.identifier);
        errors.push(`error | ${key} | ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!progress) unsettled = [];
  }
  return [...empty, ...new Set(unsettled), ...errors];
}

/**
 * Adds an item, laid over the named base or the first it can have, and puts it
 * on as far as it goes: equipped where it has a place, attuned where it can be.
 * Returns the item as the inventory then lists it.
 */
export function wear(service: CharacterService, itemId: string, baseName?: string): InventoryItemDto {
  const bases = service.getItemBaseOptions(ID, itemId).options;
  const base = baseName === undefined ? bases[0] : bases.find((option) => option.name === baseName);
  const had = new Set(service.getInventory(ID).items.map((item) => item.identifier));
  const added = service
    .addItem(ID, { itemId, amount: 1, baseElementId: base?.id ?? null })
    .items.find((item) => !had.has(item.identifier))!;
  if (added.isEquippable && !added.isEquipped) service.equipItem(ID, added.identifier, added.equipLocations[0]!);
  if (added.isAttunable) service.attuneItem(ID, added.identifier, true);
  return service.getInventory(ID).items.find((item) => item.identifier === added.identifier)!;
}

/** What the pages of a built character would show unfinished, or fail to show at all. */
export function readPages(service: CharacterService): string[] {
  const found = new Set<string>();
  const pages = {
    playSheet: () => service.getPlaySheet(ID),
    spellcasting: () => service.getSpellcasting(ID),
    attacks: () => service.getAttacks(ID),
    resources: () => service.getResources(ID),
  };
  for (const [name, read] of Object.entries(pages)) {
    try {
      for (const match of JSON.stringify(read()).matchAll(UNFINISHED_TEXT)) found.add(`unfinished text | ${name} | ${match[0]}`);
    } catch (error) {
      found.add(`error | ${name} | ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return [...found];
}

/** Builds one character and returns everything wrong with it. */
export function sweepBuild(library: ElementLibrary, start: SweepStart, filled?: Set<string>): string[] {
  try {
    const service = startBuild(library, start);
    return [...fillChoices(service, library, filled), ...readPages(service)];
  } catch (error) {
    const subject = start.itemId ?? start.archetypeId ?? start.classId ?? start.raceId ?? start.backgroundId ?? "";
    return [`error | ${subject} | ${error instanceof Error ? error.message : String(error)}`];
  }
}

/**
 * Builds the class at level 20 with each of its subclasses, and returns what
 * is wrong by the subclass it is wrong for. The class's own choices are filled
 * once, on the class alone, and a subclass then only fills what it adds. When
 * that finds something the character is built again in full, since a choice may
 * have lacked a pick that was passed over.
 */
export async function sweepClass(library: ElementLibrary, classId: string): Promise<Map<string, string[]>> {
  const wrong = new Map<string, string[]>();
  const add = (subject: string, found: string[]): void => {
    if (found.length > 0) wrong.set(subject, found);
  };
  const filled = new Set<string>();
  add(classId, sweepBuild(library, { classId, level: 20 }, filled));
  for (const { id: archetypeId } of archetypesOf(library, classId)) {
    await turn();
    const start = { classId, archetypeId, level: 20 };
    if (sweepBuild(library, start, new Set(filled)).length > 0) add(archetypeId, sweepBuild(library, start));
  }
  return wrong;
}

/** What a player would notice changing in a character. */
export interface CharacterFacts {
  numbers: Readonly<Record<string, number>>;
  /** Everything the character has: its picks and all they grant, with an entry for each time. */
  elements: readonly string[];
  /** The choices left to make. */
  open: readonly string[];
}

/** A saved character opened with a library, as the app does on loading one. */
export function openSaved(library: ElementLibrary, xml: string): CharacterFacts {
  const service = freshService(library);
  service.importCharacterXml(ID, xml);
  const state = service.getCharacter(ID);
  return {
    numbers: { ...computeStatistics(state, library) } as unknown as Record<string, number>,
    elements: state.sum.elements.map((entry) => entry.id).sort(),
    open: pendingSelectionRules(state).filter((rule) => !rule.hasSelection).map((rule) => choiceKey(service, rule)).sort(),
  };
}

/** A finished character of the start, saved. Its picks step through the options from the `turn`th. */
export function savedBuild(library: ElementLibrary, start: SweepStart, turn: number): string {
  const service = startBuild(library, start);
  fillChoices(service, library, new Set(), pickInTurn(turn));
  return service.exportCharacterXml(ID);
}
