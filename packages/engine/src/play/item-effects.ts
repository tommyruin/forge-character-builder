/**
 * What using an item does, as data.
 *
 * Resolved in order:
 *  1. the element's own setters: `use roll` (dice, e.g. "2d4+2"), `use effect`
 *     (`heal`, `temp-hp` or `none`) and `use consumes` (`true` / `false`);
 *  2. the table below, for common consumables whose content only describes the
 *     effect in prose. It is keyed by the item's name and holds mechanical
 *     facts only (dice and what they do), never description text;
 *  3. the category: potions, scrolls and poisons are used up, with no known roll;
 *  4. anything else is not a usable item.
 *
 * Bonuses come from the statistics map by convention, parallel to a weapon's
 * `<weapon name>:damage`: `<item name>:healing` for one item, and
 * `potion:healing` for every potion.
 */

import type { PlayContribution, PlayDiceTerm, PlayEffect, RollSpec } from "@forge-cb/api";
import type { ParsedElement } from "../content/parser.js";
import { parseDamageText } from "../attacks/attacks.js";

export interface ItemUse {
  rolls: RollSpec[];
  effects: PlayEffect[];
  /** Using it removes one from the stack. */
  consumes: boolean;
  /** False when the engine knows no rule for the result (a manual roll). */
  mapped: boolean;
}

type UseEffect = "heal" | "temp-hp" | "none";

interface ItemEffectEntry {
  dice: string;
  effect: UseEffect;
}

const ITEM_EFFECTS: Readonly<Record<string, ItemEffectEntry>> = {
  "potion of healing": { dice: "2d4+2", effect: "heal" },
  "potion of greater healing": { dice: "4d4+4", effect: "heal" },
  "potion of superior healing": { dice: "8d4+8", effect: "heal" },
  "potion of supreme healing": { dice: "10d4+20", effect: "heal" },
  "potion of heroism": { dice: "10", effect: "temp-hp" },
};

const CONSUMED_CATEGORIES = new Set(["potions", "scrolls", "poison"]);

const setterOf = (element: ParsedElement, name: string): string | undefined => {
  const value = element.setters.find((setter) => setter.name.toLowerCase() === name)?.value.trim();
  return value === undefined || value === "" ? undefined : value;
};

const USE_EFFECTS: readonly UseEffect[] = ["heal", "temp-hp", "none"];

function bonusContributions(
  statistics: Readonly<Record<string, number>>,
  itemName: string,
  category: string,
): PlayContribution[] {
  const out: PlayContribution[] = [];
  const own = statistics[`${itemName.toLowerCase()}:healing`] ?? 0;
  if (own !== 0) out.push({ label: `${itemName} bonus`, value: own });
  const potion = category === "potions" ? (statistics["potion:healing"] ?? 0) : 0;
  if (potion !== 0) out.push({ label: "Potion bonus", value: potion });
  return out;
}

/** What using this item does, or null when it is not something to use. */
export function itemUse(
  element: ParsedElement | undefined,
  category: string | null,
  statistics: Readonly<Record<string, number>>,
  rollId: string,
): ItemUse | null {
  if (element === undefined) return null;
  const categoryKey = (category ?? "").trim().toLowerCase();
  const name = element.identity.name;
  const declaredRoll = setterOf(element, "use roll");
  const declaredEffect = setterOf(element, "use effect")?.toLowerCase();
  const declaredConsumes = setterOf(element, "use consumes")?.toLowerCase();
  const tabled = ITEM_EFFECTS[name.trim().toLowerCase()];
  const declared = declaredRoll !== undefined || declaredEffect !== undefined || declaredConsumes !== undefined;
  const consumedByCategory = CONSUMED_CATEGORIES.has(categoryKey);
  if (!declared && tabled === undefined && !consumedByCategory) return null;

  const dice = declaredRoll ?? (declared ? undefined : tabled?.dice);
  const effect: UseEffect = declared
    ? (USE_EFFECTS.find((entry) => entry === declaredEffect) ?? "none")
    : (tabled?.effect ?? "none");
  const consumes = declaredConsumes === undefined
    ? (declared ? consumedByCategory : true)
    : declaredConsumes === "true";

  const parsed = dice === undefined ? null : parseDamageText(dice);
  if (dice === undefined || parsed === null || parsed.length === 0) {
    // Nothing to roll that the engine can read: the item is still used up.
    return { rolls: [], effects: [], consumes, mapped: declared && dice === undefined };
  }
  const healing = effect === "heal" || effect === "temp-hp";
  const bonuses = healing ? bonusContributions(statistics, name, categoryKey) : [];
  const terms: PlayDiceTerm[] = parsed.map((term, index) => {
    const contributions: PlayContribution[] = [];
    if (term.bonus !== 0) contributions.push({ label: name, value: term.bonus });
    if (index === 0) contributions.push(...bonuses);
    return {
      dice: term.dice,
      bonus: contributions.reduce((sum, entry) => sum + entry.value, 0),
      type: healing ? (effect === "heal" ? "healing" : "temporary hit points") : term.type,
      contributions,
    };
  });
  const roll: RollSpec = {
    id: rollId,
    label: name,
    kind: healing ? "heal" : "damage",
    toHit: null,
    dice: terms,
    text: "",
    save: null,
    advantage: null,
    advantageSources: [],
    notes: [],
    count: 1,
  };
  const effects: PlayEffect[] = effect === "none" ? [] : [{ kind: effect, from: rollId }];
  return { rolls: [roll], effects, consumes, mapped: true };
}
