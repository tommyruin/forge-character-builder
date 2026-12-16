/**
 * Item significance: how much an item's own text matters at the table, and so
 * whether it earns a card (or a note) on the printed sheet.
 *
 *  - `magic`: a magic item, by element type, by a magic category (Wondrous
 *    Items, Rings, Potions, ...), by carrying a rarity, or an `Item` whose own
 *    description declares it one ("This potion is a magic item."), as some
 *    newer printings file a potion under adventuring gear without a rarity;
 *  - `tool`: tools, poisons, spellcasting foci and musical instruments, whose
 *    use the player has to look up;
 *  - `useful-gear`: adventuring gear (or explosives) whose description reads
 *    as rules for using it — an action, a DC, damage, a check, or a saving
 *    throw or advantage that lasts a set time once the item is used;
 *  - `trivial`: everything else, including packs (their contents are what is
 *    used), mounts and vehicles, ammunition, plain weapons and armour (the
 *    attack table and armour class already carry them) and items with no
 *    description at all.
 *
 * The classification reads only the element itself, so it is the same for the
 * bundled baseline, the corpus and uploaded homebrew.
 */

import { elementById, type ElementLibrary } from "../library.js";
import type { ParsedElement } from "../parser.js";
import { normalizeItemCategory } from "./categories.js";

export type ItemSignificance = "magic" | "tool" | "useful-gear" | "trivial";

const MAGIC_CATEGORIES = new Set([
  "magic weapons",
  "magic armor",
  "wondrous items",
  "rings",
  "potions",
  "wands",
  "rods",
  "staffs",
  "scrolls",
]);

/** A description declaring its own item a magic item, not one that only mentions magic items. */
const DECLARES_MAGIC_ITEM = /\bis a magic item\b/i;

const TOOL_CATEGORIES = new Set(["tools", "poison", "spellcasting focus", "musical instruments"]);

/** Gear categories whose items are classified by what their description says. */
const GEAR_CATEGORIES = new Set(["adventuring gear", "explosives"]);

/**
 * Phrases that only appear when a description tells the player how to use the
 * item in play. Plain flavour ("Rations consist of dry foods ...") has none.
 * {@link rulesCueScore} weighs all of them; the classification below splits
 * them into use cues and standing ones. Every cue matches case-insensitively:
 * newer printings capitalise game terms ("As a Bonus Action", "Advantage").
 */
const RULES_TEXT =
  /\b(?:bonus action|action|DC|saving throws?|damage|checks?|advantage|disadvantage|hit points?|difficult terrain|restrained|attack rolls?)\b/i;

/**
 * The cues of {@link RULES_TEXT} that describe something the player does with
 * the item: an action, a DC to meet or set, damage, a check, an attack roll,
 * hit points, terrain or a condition it imposes.
 */
const USE_CUES = /\b(?:bonus action|action|DC|damage|checks?|attack rolls?|hit points?|difficult terrain|restrained)\b/i;

/**
 * The cues that, alone, describe a standing benefit: a saving throw, advantage
 * or disadvantage that holds while the item is simply had, worn or slept in
 * ("While in a Bedroll, you automatically succeed on saving throws against
 * extreme cold"). Nothing is looked up at the table for those, so they make
 * gear useful only alongside a {@link TIMED_EFFECT}: an antitoxin's advantage
 * "for 1 hour" is an effect the player switches on by drinking it.
 */
const STANDING_CUES = /\b(?:saving throws?|advantage|disadvantage)\b/i;
const TIMED_EFFECT = /\b(?:for|lasts?)\s+(?:up\s+to\s+)?(?:\d+|one|an?)\s+(?:rounds?|minutes?|hours?|days?)\b/i;

/** Whether gear's description tells the player how to use it, not just what it is or what it always does. */
function describesUse(text: string): boolean {
  return USE_CUES.test(text) || (STANDING_CUES.test(text) && TIMED_EFFECT.test(text));
}

function setterValue(element: ParsedElement, name: string): string {
  const requested = name.toLocaleLowerCase();
  return element.setters.find((setter) => setter.name.toLocaleLowerCase() === requested)?.value.trim() ?? "";
}

/** A description's readable text: markup dropped, common entities decoded, whitespace collapsed. */
export function plainDescriptionText(xml: string | undefined): string {
  return (xml ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:nbsp|#160);/gi, " ")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * How much rules text a passage carries: the {@link RULES_TEXT} cues it
 * contains, with extra weight for a DC, a saving throw, dice or a damage
 * amount and a little for a range, a save, speed, a condition, an attack, a rest, a duration or a limited number of uses.
 * Zero means flavour.
 */
export function rulesCueScore(text: string): number {
  let score = text.match(new RegExp(RULES_TEXT.source, "gi"))?.length ?? 0;
  if (/\bDC\s*\d+/.test(text)) score += 1;
  if (/\bsaving throws?\b/i.test(text)) score += 1;
  if (/\d+d\d+|\b\d+\s+(?:[a-z]+\s+)?damage\b/i.test(text)) score += 2;
  if (/\b\d+(?:-foot|\s+feet)\b/i.test(text)) score += 0.5;
  if (/\b(?:saves?|speed|prone|grappled|poisoned|stunned|incapacitated|paralyzed|unconscious)\b/i.test(text)) score += 0.5;
  if (/\b\d+\s+(?:rounds?|minutes?|hours?|days?)\b/i.test(text)) score += 1;
  if (/\b(?:short|long) rest\b|\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) (?:uses|charges)\b/i.test(text)) {
    score += 1;
  }
  if (/\b(?:ranged|melee) attack\b/i.test(text)) score += 1;
  else if (/\battacks?\b/i.test(text)) score += 0.5;
  return score;
}

/** The significance of one item element (the adorner, for an adorned record). */
export function itemSignificance(element: ParsedElement | undefined): ItemSignificance {
  if (element === undefined) return "trivial";
  const type = element.identity.type;
  const category = normalizeItemCategory(setterValue(element, "category")).toLocaleLowerCase();
  if (type === "Magic Item" || MAGIC_CATEGORIES.has(category) || setterValue(element, "rarity") !== "") return "magic";
  if (type !== "Item") return "trivial";
  const description = plainDescriptionText(element.descriptionXml);
  if (DECLARES_MAGIC_ITEM.test(description)) return "magic";
  if (TOOL_CATEGORIES.has(category)) return "tool";
  // An uncategorised item is adventuring gear, the convention the equipment
  // catalogue already follows.
  if (category !== "" && !GEAR_CATEGORIES.has(category)) return "trivial";
  return describesUse(description) ? "useful-gear" : "trivial";
}

/**
 * The significance of an inventory record: its adorner when adorned (a
 * +1 Longsword is a magic item, not a longsword), else its own item.
 */
export function inventoryItemSignificance(
  library: ElementLibrary,
  item: { itemId: string; adorners: readonly string[] },
): ItemSignificance {
  const adorner = item.adorners.length > 0 ? elementById(library, item.adorners[0]!) : undefined;
  return itemSignificance(adorner ?? elementById(library, item.itemId));
}

/** True for the items that earn a card when the player wants only the ones that matter. */
export function isSignificantItem(significance: ItemSignificance): boolean {
  return significance !== "trivial";
}
