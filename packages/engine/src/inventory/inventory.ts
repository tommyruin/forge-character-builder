import type { EquipmentShoppingMetadataDto } from "@forge-cb/api";
import { registrationCount } from "../character/registration-count.js";
/**
 * Inventory operations: DTO construction and .dnd5e document edit planning.
 *
 * The rules this surface implements:
 *  - adding a weapon/armor auto-equips it at its first equip location when
 *    the slot is free (a two-handed weapon occupies both hands); adding a
 *    magic item with an explicit baseElementId (or a name-valued weapon/armor
 *    setter) adorns it onto the base; an unbased magic item is not equippable.
 *  - equipping vacates the slot's occupants without ending attunement.
 *    The attune endpoint accepts non-attunable items (no count
 *    change) and rejects attuning beyond the computed "attunement:max"
 *    statistic (base 3, raised by content stat rules).
 *  - an equipped or attuned weapon/armor record registers its base into the
 *    <sum> (the base element, its grants, and the adorner's id), armor items
 *    additionally register into the <elements> tree, and registered-count
 *    increments by one, or by two when the record is adorned. What the adorner
 *    or a worn slotless item GRANTS is a registration of its own, planned in
 *    `item-registration.ts`; only a worn slotless item moves the count there.
 *  - extracting a pack removes it and adds its <extract> contents as new
 *    items; non-extractable items are rejected.
 */

import { randomUuid } from "../platform.js";
import { getAttr, childElements, type Dnd5eDocument, type Dnd5eNode } from "../dnd5e/document.js";
import { engineError } from "../errors.js";
import { escapeXml, evaluateSupportsExpression } from "../selection/selection.js";
import { elementById, type ElementLibrary } from "../content/library.js";
import { displayItemId, savedItemId } from "../content/proxies.js";
import { isContentAllowedForCharacter } from "../content/access.js";
import type { ExtractEntry, PackExtras, ParsedElement, Rule, Setter } from "../content/parser.js";
import type { CharacterState, Coinage, InventoryItemState } from "../character/state.js";
import { equipmentMetadata, isPhysicalEquipment, type EquipmentAttunementDto } from "../content/equipment/categories.js";
import { inventoryItemSignificance, isSignificantItem, itemSignificance } from "../content/equipment/significance.js";
import { contentOrigin } from "../custom/placement.js";
import { VERSATILE_PROPERTY } from "../custom/base-items.js";
import { MAX_ITEM_NAME, MAX_ITEM_NOTES, customNameOf, ruleName } from "./names.js";

export interface ExtractEntryDto {
  itemId: string;
  name: string;
  amount: number;
}

/** One <choice> of a pack's <extras> block: the candidates the picker offers. */
export interface PackChoiceDto {
  label: string;
  candidates: ExtractEntryDto[];
}

/**
 * What a pack grants beyond its <extract> contents: fixed items, gold, and
 * player choices. `choices` candidates are picked at extraction; an unset
 * choice is skipped and stays manual.
 */
export interface PackExtrasDto {
  gold: number;
  items: ExtractEntryDto[];
  choices: PackChoiceDto[];
}

export interface InventoryItemDto extends EquipmentShoppingMetadataDto {
  identifier: string;
  itemId: string;
  /**
   * The element to show for this record: the adorner (Staff of Power) when
   * adorned, else the base item. Inventory description lookups must use this
   * — the base of an adorned record is the plain physical item (Quarterstaff).
   */
  displayElementId: string;
  /** The record's free-text notes from the details card. */
  notes: string;
  /** The player's name for this record (`<details><name>`), or "" when it has none. */
  customName: string;
  /** The physical base element's name (`Longsword` for a magic longsword). */
  baseName: string;
  /** What the record is called without a custom name: its rules' name (`Frostbite`, `Longsword +1`). */
  defaultName: string;
  /** True when the record's element was made on the character or in a homebrew collection. */
  isCustom: boolean;
  /** `<details card="true">`: the full sheet prints an item card for this record. */
  card: boolean;
  /** `<item sidebar="true">`: the equipment page's inventory notes describe this record. */
  sidebar: boolean;
  name: string;
  type: string;
  amount: number;
  isEquippable: boolean;
  isEquipped: boolean;
  equippedLocation: string | null;
  /** The storage container name it is stowed in, or null when carried. */
  storage: string | null;
  isAttunable: boolean;
  isAttuned: boolean;
  displayPrice: string;
  source: string;
  equipLocations: string[];
  weight: string | null;
  category: string | null;
  isPhysicalEquipment: boolean;
  description: string;
  rarity: string | null;
  attunement: EquipmentAttunementDto;
  isExtractable: boolean;
  extractableContents: ExtractEntryDto[];
  /** The pack's fixed items, gold, and choices (empty for non-pack items). */
  extractableExtras: PackExtrasDto;
  /**
   * True when an attack row already exists for this record. Equipping a weapon
   * creates one automatically; this is what tells the Equipment tab whether a
   * never-equipped weapon can still be offered as an attack.
   */
  hasAttackRow: boolean;
}

export interface InventoryDto {
  items: InventoryItemDto[];
  coins: Coinage;
  equipmentWeight: number;
  attunedItemCount: number;
  maxAttunedItemCount: number;
  /** The two storage container names (`state.storages`, editable). */
  storages: string[];
}

export interface ItemBaseOptionsDto {
  slot: string | null;
  /** Every legal base, one per element: two editions' "Shield" are two options, told apart by `source`. */
  options: Array<{ id: string; name: string; source: string } & EquipmentShoppingMetadataDto>;
}

/**
 * Which new records get an item card: `all` (the default, every record, as
 * always) or `significant` (magic items, tools and useful gear only; see
 * `itemSignificance`).
 */
export type ItemCardPolicy = "all" | "significant";

/** Validates an optional card policy; omitted means `all`, the long-standing behaviour. */
export function resolveItemCardPolicy(policy: unknown): ItemCardPolicy {
  if (policy === undefined) return "all";
  if (policy !== "all" && policy !== "significant") {
    throw engineError("invalid-argument", `invalid item card policy '${String(policy)}'`);
  }
  return policy;
}

/** Whether a new record of `element` gets an item card under `policy`. */
function newRecordCard(element: ParsedElement, policy: ItemCardPolicy): boolean {
  return policy === "all" || isSignificantItem(itemSignificance(element));
}

/** Options of an extraction: which unpacked records get an item card. */
export interface ExtractItemOptions {
  cardPolicy?: ItemCardPolicy;
}

export interface AddItemOptions {
  itemId: string;
  amount?: number;
  baseElementId?: string | null;
  cardPolicy?: ItemCardPolicy;
}

export interface RawEdit {
  start: number;
  end: number;
  replacement: string;
}

/** Equip location keys -> the display name stored in the document. */
export const LOCATION_DISPLAY: Record<string, string> = {
  primary: "Primary Hand",
  secondary: "Secondary Hand",
  armor: "Armor",
  "primary-twohanded": "Two-Handed",
};

/**
 * The equip key of a slotless item that is worn rather than held. It occupies
 * no slot, so the document records it as a bare `<equipped>true</equipped>`
 * with no location attribute — the form saved files use for a worn cloak.
 */
export const WORN_LOCATION = "worn";

const DISPLAY_LOCATION: Record<string, string> = {
  "Primary Hand": "primary",
  "Secondary Hand": "secondary",
  Armor: "armor",
  "Two-Handed": "primary-twohanded",
};

const setterValue = (element: ParsedElement | undefined, name: string): string | undefined =>
  element?.setters.find((s) => s.name === name)?.value;

/** The equip location keys of an item's effective element (its base). */
export function equipLocationsFor(element: ParsedElement | undefined): string[] {
  if (!element) return [];
  const slot = setterValue(element, "slot") ?? "";
  if (element.identity.type === "Weapon") {
    if (slot === "twohand") return ["primary-twohanded"];
    return ["primary", "secondary"];
  }
  if (element.identity.type === "Armor") {
    if (slot.includes("secondary")) return ["secondary"];
    return ["armor"];
  }
  return [];
}

/**
 * The hand or armour locations an equip request may name for a record: its
 * base's own slots, plus both hands for a versatile weapon (wielded
 * two-handed, it deals its versatile die). A slotless item has none; it is
 * worn instead. Only new requests are held to this: a saved file that already
 * records another location loads and keeps it until the item is moved.
 */
function requestableEquipLocations(library: ElementLibrary, item: InventoryItemState, base: ParsedElement): string[] {
  const slots = equipLocationsFor(base);
  if (base.identity.type !== "Weapon" || slots.includes("primary-twohanded")) return slots;
  const magic = item.adorners.length > 0 ? elementById(library, item.adorners[0]!) : undefined;
  // A grip that comes from the magic waits for the attunement the magic needs.
  const adorner = item.attuned || !isAttunableElement(magic) ? magic : undefined;
  const versatile =
    [base, adorner].some((element) => (setterValue(element, "versatile")?.trim() ?? "") !== "") ||
    base.supports.includes(VERSATILE_PROPERTY);
  return versatile ? [...slots, "primary-twohanded"] : slots;
}

/**
 * The magic-item base slot setter ("weapon" or "armor"), when present. Only a
 * Magic Item's setter names the base it is laid over (a weapon name, a
 * support group). A mundane Armor element carries `<set name="armor">` as its
 * own category (Light, Medium, Heavy, Shield): reading that as a base setter
 * would turn a Shield into an adorner over whichever Shield matched by name.
 */
function baseSlotSetter(element: ParsedElement | undefined): Setter | undefined {
  if (element?.identity.type !== "Magic Item") return undefined;
  return element.setters.find((s) => s.name === "weapon" || s.name === "armor");
}

/** Parses a corpus weight text ("3 lb.", "1/4 lb.", "½ lb.", "5 lb. (full)") to pounds. */
export function parseWeight(value: string | null | undefined): number {
  if (value === null || value === undefined || value.trim() === "" || value.trim() === "—") return 0;
  const text = value.trim().replace(/\s*lb\.?.*$/, "").trim();
  const FRACTIONS: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75 };
  if (FRACTIONS[text] !== undefined) return FRACTIONS[text]!;
  const fraction = /^(\d+)\/(\d+)$/.exec(text);
  if (fraction) {
    const numerator = Number(fraction[1]);
    const denominator = Number(fraction[2]);
    if (denominator > 0) return numerator / denominator;
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

interface ItemWeight {
  pounds: number;
  excluded: boolean;
}

/**
 * The weight of a `<set name="weight">` setter: its `lb` attribute is the
 * authoritative numeric value (the corpus keeps display text like "5 oz."
 * that a text parse cannot recover); the display text is a fallback only
 * for setters without `lb`. `excludeEncumbrance="true"` (towed vehicles)
 * marks the weight as not contributing to carried weight.
 */
function weightFromSetter(setter: Setter | undefined): ItemWeight | null {
  if (!setter) return null;
  const lb = setter.attrs?.lb;
  const pounds = lb !== undefined ? Number(lb) : parseWeight(setter.value);
  return {
    pounds: Number.isFinite(pounds) ? pounds : 0,
    excluded: setter.attrs?.excludeEncumbrance === "true",
  };
}

/**
 * The element whose weight setter governs an inventory item: an adorner
 * (magic-item overlay) with its own weight setter replaces the base item's
 * weight entirely; otherwise the base item's weight applies. What an object
 * weighs is not magic, so attunement has no say in it.
 */
function weightElementOf(library: ElementLibrary, item: InventoryItemState): ParsedElement | undefined {
  const adorner = item.adorners.length > 0 ? elementById(library, item.adorners[0]!) : undefined;
  if (adorner?.setters.some((s) => s.name === "weight")) return adorner;
  return baseElementOf(library, item);
}

/** An inventory item's own weight (its content-authored weight setter, stack-multiplied). */
export function itemWeightPounds(library: ElementLibrary, item: InventoryItemState): number {
  const element = weightElementOf(library, item);
  const weight = weightFromSetter(element?.setters.find((s) => s.name === "weight"));
  if (weight === null || weight.excluded) return 0;
  const stackable = setterValue(element, "stackable")?.trim().toLowerCase() === "true";
  return weight.pounds * (stackable ? item.amount : 1);
}

/**
 * An inventory item's weight contribution to carried encumbrance: a stowed
 * item (assigned to a storage container) is not on the character's person,
 * so it contributes nothing to what they carry.
 */
function itemEncumbrance(library: ElementLibrary, item: InventoryItemState): number {
  if (item.storage) return 0;
  return itemWeightPounds(library, item);
}

/** Carried coins weigh in at fifty per pound, every denomination alike. */
function coinWeightPounds(coins: CharacterState["coins"]): number {
  return (coins.copper + coins.silver + coins.electrum + coins.gold + coins.platinum) / 50;
}





/** The resolved base element of an inventory item (its adorner target). */
function baseElementOf(library: ElementLibrary, item: InventoryItemState): ParsedElement | undefined {
  return elementById(library, item.itemId);
}

/** The element whose rules apply to an item (the adorner when adorned). */
function effectiveElement(library: ElementLibrary, item: { itemId: string; adorners: string[] }): ParsedElement | undefined {
  if (item.adorners.length > 0) {
    const adorner = elementById(library, item.adorners[0]!);
    if (adorner) return adorner;
  }
  return elementById(library, item.itemId);
}

function isAttunableElement(element: ParsedElement | undefined): boolean {
  return setterValue(element, "attunement") === "true";
}

/**
 * A slotless item that is put to use by wearing it: real equipment with no
 * equip location of its own (a cloak, a ring, goggles, a tattoo). A magic
 * overlay still waiting for its base weapon or armour is excluded — it is not
 * usable until based — and so is a stackable consumable, which is spent
 * rather than worn.
 */
export function isWearableElement(element: ParsedElement | undefined): boolean {
  if (!element) return false;
  if (element.identity.type === "Weapon" || element.identity.type === "Armor") return false;
  if (!isPhysicalEquipment(element)) return false;
  if (isAdornerElement(element)) return false;
  return setterValue(element, "stackable")?.trim().toLowerCase() !== "true";
}

/**
 * True when the element is a magic overlay laid over a base weapon or armour
 * rather than an item in its own right: its `weapon`/`armor` setter names what
 * it can adorn. An adorned record is counted by its base registration, so an
 * adorner's own subtree never moves the registered count again.
 */
export function isAdornerElement(element: ParsedElement | undefined): boolean {
  return baseSlotSetter(element) !== undefined;
}

/**
 * The element whose own benefits an inventory record carries, as opposed to
 * the physical base it is built on: the adorner of an adorned record, or the
 * item itself when it is worn in its own right. Records with neither (a plain
 * weapon, a stack of torches, an unbased magic item) have nothing of their own
 * to register.
 */
export function contentElementOf(
  library: ElementLibrary,
  item: { itemId: string; adorners: string[] },
): ParsedElement | undefined {
  if (item.adorners.length > 0) return elementById(library, item.adorners[0]!);
  const element = elementById(library, item.itemId);
  if (hasOwnContent(element, library)) return element;
  return isWearableElement(element) ? element : undefined;
}

/**
 * A physical Weapon or Armor that offers a choice or grants something beyond
 * a marker (a sense, a spell, a language), directly or through a `Grants`
 * bundle that does. Its base registration only lists the element and its
 * direct grants flat, which is enough for a stat or a marker but leaves a
 * choice, a sense the sheet reads from the element tree, or anything a bundle
 * grants in turn, unseen. Such an element is its own record content:
 * registered as a node while it conveys its benefits, like a worn magic item.
 *
 * Bundles are looked into only when a library is given; without one, a
 * `Grants` grant counts as a marker. The corpus's own weapons and armor grant
 * only rule-less markers, so either way they keep their flat registration.
 */
export function hasOwnContent(element: ParsedElement | undefined, library?: ElementLibrary): boolean {
  if (element === undefined) return false;
  if (element.identity.type !== "Weapon" && element.identity.type !== "Armor") return false;
  return grantsBeyondMarkers(element, library, new Set([element.identity.id]));
}

/** Whether an element's rules offer a choice or grant more than rule-less markers. */
function grantsBeyondMarkers(element: ParsedElement, library: ElementLibrary | undefined, seen: Set<string>): boolean {
  for (const rule of element.rules) {
    if (rule.kind === "select") return true;
    if (rule.kind !== "grant") continue;
    if ((rule.type ?? "").trim().toLowerCase() !== "grants") return true;
    if (library === undefined || rule.id === undefined || rule.id === "" || seen.has(rule.id)) continue;
    seen.add(rule.id);
    const bundle = elementById(library, rule.id);
    if (bundle !== undefined && grantsBeyondMarkers(bundle, library, seen)) return true;
  }
  return false;
}

/**
 * Whether an inventory item currently conveys its own benefits. A weapon or
 * armour must be equipped, and an attunement-requiring one must also be
 * attuned: attunement alone does not activate an item that is not in use, and
 * the physical base of an adorned item works independently. A slotless
 * item (no equip location — a cloak, boots, a ring) has no hand or armour
 * slot to fill, so attunement alone activates it. A slotless item that needs
 * no attunement has only the act of wearing it to tell use from carriage --
 * except for the corpus's control records, which are switches rather than
 * gear and are on as soon as the character holds one. A magic weapon or
 * armour carried without the base it is laid over (a Sentinel Shield with no
 * shield) can never be wielded or worn, so it is inert too, attuned or not.
 * A stowed item (assigned to a storage container) is off the character's
 * person and is always inert, regardless of its equipped/attuned flags.
 */
export function itemBenefitsActive(
  library: ElementLibrary,
  item: { itemId: string; adorners: string[]; equipped: boolean; attuned: boolean; storage?: string },
): boolean {
  if (item.storage) return false;
  const base = elementById(library, item.itemId);
  if (item.adorners.length === 0 && isAdornerElement(base)) return false;
  const attunable = isAttunableElement(effectiveElement(library, item));
  if (equipLocationsFor(base).length > 0) return item.equipped && (item.attuned || !attunable);
  if (attunable) return item.attuned;
  return isWearableElement(base) ? item.equipped : true;
}

/** A magic layer can be dormant while the weapon or armour under it is in use. */
export function activeItemIds(library: ElementLibrary, item: InventoryItemState): string[] {
  if (itemBenefitsActive(library, item)) return [item.itemId, ...item.adorners];
  return item.adorners.length > 0 && item.equipped && !item.storage ? [item.itemId] : [];
}

/** The file retains inactive registrations. Any one active copy suffices for a rule. */
export function itemActivity(state: CharacterState, library: ElementLibrary): Map<string, boolean> {
  const activity = new Map<string, boolean>();
  for (const item of state.items) {
    const active = activeItemIds(library, item);
    for (const id of [item.itemId, ...item.adorners]) {
      activity.set(id, activity.get(id) || active.includes(id));
    }
  }
  return activity;
}

/** Maps extract entries to their DTO shape (name resolved from the library). */
function extractEntriesOf(library: ElementLibrary, entries: ExtractEntry[]): ExtractEntryDto[] {
  return entries.map((entry) => ({
    itemId: entry.id,
    name: elementById(library, entry.id)?.identity.name ?? "",
    amount: entry.amount,
  }));
}

/** The extract block contents of an item's effective element. */
function extractOf(library: ElementLibrary, item: InventoryItemState): ExtractEntryDto[] {
  return extractEntriesOf(library, effectiveElement(library, item)?.extract ?? []);
}

/** True when an element carries anything an extraction would grant. */
function hasPackExtras(element: ParsedElement | undefined): boolean {
  const extras = element?.extras;
  if (extras === undefined) return false;
  return extras.gold > 0 || extras.items.length > 0 || extras.choices.length > 0;
}

/** The <extras> block of an item's effective element (empty when absent). */
function extrasOf(library: ElementLibrary, item: InventoryItemState): PackExtrasDto {
  const extras: PackExtras | undefined = effectiveElement(library, item)?.extras;
  if (extras === undefined) return { gold: 0, items: [], choices: [] };
  return {
    gold: extras.gold,
    items: extractEntriesOf(library, extras.items),
    choices: extras.choices.map((choice) => ({
      label: choice.label,
      candidates: extractEntriesOf(library, choice.candidates),
    })),
  };
}

function occupiedSlots(key: string): string[] {
  return key === "primary-twohanded" ? ["primary", "secondary"] : [key];
}

/** The equipped items occupying the given slot key. */
function occupants(state: CharacterState, key: string): InventoryItemState[] {
  const slots = occupiedSlots(key);
  return state.items.filter((item) =>
    item.equipped && occupiedSlots(DISPLAY_LOCATION[item.location ?? ""] ?? "").some((slot) => slots.includes(slot)),
  );
}

/** True when the slot key is free (no occupant). */
function isSlotFree(state: CharacterState, key: string): boolean {
  return occupants(state, key).length === 0;
}

/** The element of an item's base (for the sum registration type). */
function sumEntryType(library: ElementLibrary, id: string): string {
  return elementById(library, id)?.identity.type ?? "";
}

// ---------------------------------------------------------------------------
// DTO
// ---------------------------------------------------------------------------

/** The record as this character sees it: the desktop scroll id reads as the character's own edition. */
export function displayItem(library: ElementLibrary, mode: string, item: InventoryItemState): InventoryItemState {
  const itemId = displayItemId(library, mode, item.itemId);
  return itemId === item.itemId ? item : { ...item, itemId };
}

/** The inventory DTO (pinned shape). */
export function buildInventoryDto(
  state: CharacterState,
  library: ElementLibrary,
  maxAttunedItemCount = 3,
): InventoryDto {
  const items = state.items.map((record) => {
    const item = displayItem(library, state.rulesetMode, record);
    const base = baseElementOf(library, item);
    const element = effectiveElement(library, item);
    const displayElement = element ?? base;
    const metadata = equipmentMetadata(displayElement, (id) => library.byId.get(id), state, base);
    // A slotless item fills no slot, so it offers the one "worn" action
    // instead of the hand/armour choices a weapon or armour offers.
    const slots = equipLocationsFor(base);
    const locations = slots.length > 0 ? slots : isWearableElement(base) ? [WORN_LOCATION] : [];
    const equipped = item.equipped;
    return {
      identifier: item.identifier,
      itemId: record.itemId,
      displayElementId: displayElement?.identity.id ?? item.itemId,
      notes: item.notes ?? "",
      customName: customNameOf(item),
      baseName: base?.identity.name ?? item.name,
      defaultName: ruleName(library, item),
      isCustom: displayElement !== undefined && contentOrigin(library, displayElement.identity.id) !== "book",
      card: item.card === true,
      sidebar: item.sidebar === true,
      name: customNameOf(item) || (displayElement?.identity.name ?? item.name),
      type: base?.identity.type ?? "",
      amount: item.amount,
      isEquippable: locations.length > 0,
      isEquipped: equipped,
      equippedLocation: equipped ? (item.location ?? null) : null,
      storage: item.storage ?? null,
      isAttunable: isAttunableElement(displayElement),
      isAttuned: item.attuned,
      ...metadata,
      displayPrice: metadata.displayPrice,
      source: base?.identity.source ?? "",
      equipLocations: locations,
      weight: setterValue(base, "weight") ?? null,
      category: metadata.category,
      isPhysicalEquipment: base !== undefined && isPhysicalEquipment(base),
      description: metadata.description,
      rarity: metadata.rarity,
      attunement: metadata.attunement,
      isExtractable: (base?.extract ?? []).length > 0 || (element?.extract ?? []).length > 0 || hasPackExtras(base) || hasPackExtras(element),
      extractableContents: extractOf(library, item),
      extractableExtras: extrasOf(library, item),
      hasAttackRow: state.attacks.some((row) => row.identifier === item.identifier),
    };
  });
  const equipmentWeight =
    state.items.reduce((sum, item) => sum + itemEncumbrance(library, item), 0) + coinWeightPounds(state.coins);
  const attunedItemCount = state.items.filter(
    (item) => isAttunableElement(effectiveElement(library, item)) && item.attuned,
  ).length;
  return {
    items,
    coins: { ...state.coins },
    equipmentWeight,
    attunedItemCount,
    maxAttunedItemCount,
    storages: [...state.storages],
  };
}

/** The base-item options of a magic item (its weapon/armor setter targets). */
export function itemBaseOptions(library: ElementLibrary, itemId: string, state?: CharacterState): ItemBaseOptionsDto {
  const element = elementById(library, itemId);
  const setter = baseSlotSetter(element);
  if (!element || !setter) return { slot: null, options: [] };
  const candidates = (library.byType.get(setter.name === "weapon" ? "Weapon" : "Armor") ?? [])
    .filter((candidate) => state === undefined || isContentAllowedForCharacter(state, library, candidate));
  const matched = candidates.filter((candidate) => isBaseNamedBy(setter.value, candidate));
  // One option per element, never per name: the 2014 and 2024 books each have a
  // Shield, and the character must be able to choose which one the item sits on.
  const seen = new Set<string>();
  const options = matched
    .filter((candidate) => {
      if (seen.has(candidate.identity.id)) return false;
      seen.add(candidate.identity.id);
      return true;
    })
    .map((candidate) => ({
      id: candidate.identity.id,
      name: candidate.identity.name,
      source: candidate.identity.source,
      ...equipmentMetadata(candidate, id => library.byId.get(id), state),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source));
  return { slot: setter.name, options };
}

/**
 * Whether a base setter names this weapon or armour: by its name, or by an
 * expression over its groups, its id (two editions' Longswords share a name
 * but not an id) and its name. The expression is read like every other filter,
 * so "(Medium||Heavy),!Hide" and "Swords||Glaive" mean what they say.
 */
function isBaseNamedBy(value: string, candidate: ParsedElement): boolean {
  const { id, name } = candidate.identity;
  const wanted = value.trim().toLowerCase();
  if (wanted === name.toLowerCase()) return true;
  return evaluateSupportsExpression(wanted, new Set([...candidate.supports, id, name].map((tag) => tag.trim().toLowerCase())));
}

// ---------------------------------------------------------------------------
// Edit planning
// ---------------------------------------------------------------------------

/** The node text of an item in the equipment section (observed layout). */
function renderItemNode(item: {
  identifier: string;
  name: string;
  id: string;
  amount: number;
  equippedLocation: string | null;
  attuned: boolean;
  adorner: { name: string; id: string } | null;
  detailsName: string;
  notes: string;
  /** The storage container to stow the new record in (absent means carried). */
  storage?: string | null;
  /** Observed details-card opts; new records default to a full-sheet card. */
  card?: boolean;
  sidebar?: boolean;
}): string {
  const lines: string[] = [];
  lines.push(
    `<item identifier="${item.identifier}" name="${escapeXml(item.name)}" id="${escapeXml(item.id)}"` +
      (item.amount > 1 ? ` amount="${item.amount}"` : "") +
      (item.sidebar ? ` sidebar="true"` : "") +
      ">",
  );
  if (item.equippedLocation !== null) {
    lines.push(`\t\t\t\t<equipped location="${escapeXml(item.equippedLocation)}">true</equipped>`);
  }
  if (item.attuned) {
    lines.push("\t\t\t\t<attunement>true</attunement>");
  }
  if (item.storage) {
    lines.push(`\t\t\t\t<storage><location>${escapeXml(item.storage)}</location></storage>`);
  }
  if (item.adorner) {
    lines.push("\t\t\t\t<items>");
    lines.push(`\t\t\t\t\t<adorner name="${escapeXml(item.adorner.name)}" id="${escapeXml(item.adorner.id)}" />`);
    lines.push("\t\t\t\t</items>");
  }
  lines.push(`\t\t\t\t<details${item.card === false ? "" : ' card="true"'}>`);
  lines.push("\t\t\t\t\t<name>");
  if (item.detailsName !== "") lines.push(escapeXml(item.detailsName));
  lines.push("\t\t\t\t\t</name>");
  lines.push("\t\t\t\t\t<notes>");
  if (item.notes !== "") lines.push(escapeXml(item.notes));
  lines.push("\t\t\t\t\t</notes>");
  lines.push("\t\t\t\t</details>");
  lines.push("\t\t\t</item>");
  return lines.join("\r\n");
}

function equipmentNode(document: Dnd5eDocument): Dnd5eNode {
  const node = document.root.build.equipment?.node;
  if (!node) throw engineError("not-found", "equipment section not found");
  return node;
}

function appendItemEdit(document: Dnd5eDocument, itemNode: string): RawEdit {
  const node = equipmentNode(document);
  const at = node.closeStart ?? node.end;
  return { start: at, end: at, replacement: `\r\n\t\t\t${itemNode}` };
}

function removeNodeEdit(raw: string, node: Dnd5eNode): RawEdit {
  let start = node.start;
  while (start > 0 && (raw[start - 1] === "\t" || raw[start - 1] === " ")) start--;
  if (start > 0 && raw[start - 1] === "\n") start -= 1;
  if (start > 0 && raw[start - 1] === "\r") start -= 1;
  return { start, end: node.end, replacement: "" };
}

function attrValueRange(raw: string, node: Dnd5eNode, name: string): { start: number; end: number } | null {
  const openEnd = node.openEnd;
  const open = raw.slice(node.start, openEnd);
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(open);
  if (!match) return null;
  return { start: node.start + match.index + match[0].indexOf('"') + 1, end: node.start + match.index + match[0].length - 1 };
}

/**
 * Sum entries of a base registration: the base, its own grants, and the
 * adorner's id in the order saved files carry them. The adorner's *grants*
 * are not here — those belong to the adorner's own registration, which the
 * item-registration sweep writes after this entry once the record is actually
 * conveying its benefits.
 */
function sumEntriesFor(
  library: ElementLibrary,
  base: ParsedElement,
  adornerId: string | null,
): Array<{ type: string; id: string }> {
  const entries: Array<{ type: string; id: string }> = [];
  entries.push({ type: base.identity.type, id: base.identity.id });
  for (const rule of base.rules) {
    if (rule.kind === "grant" && rule.id !== undefined && rule.id !== "") {
      entries.push({ type: sumEntryType(library, rule.id), id: rule.id });
    }
  }
  if (adornerId !== null && adornerId !== "") {
    entries.push({ type: sumEntryType(library, adornerId), id: adornerId });
  }
  return entries;
}

function treeEntriesFor(
  library: ElementLibrary,
  base: ParsedElement,
): Array<{ type: string; name: string; id: string; children: Array<{ type: string; name: string; id: string }> }> {
  const children = base.rules
    .filter((rule): rule is Extract<Rule, { kind: "grant"; id?: string }> => rule.kind === "grant" && rule.id !== undefined && rule.id !== "")
    .map((rule) => {
      const child = library.byId.get(rule.id!);
      return { type: child?.identity.type ?? "Grants", name: child?.identity.name ?? "", id: rule.id! };
    });
  return [{ type: base.identity.type, name: base.identity.name, id: base.identity.id, children }];
}

/** Edits that insert sum entries after the last Level entry (observed position). */
function planSumInsertEdits(document: Dnd5eDocument, entries: Array<{ type: string; id: string }>): RawEdit[] {
  return planSumReplaceInsertEdits(document, null, entries);
}

/** Replaces the sum with `current` (or the document's) plus inserted entries. */
function planSumReplaceInsertEdits(
  document: Dnd5eDocument,
  current: Array<{ type: string; id: string }> | null,
  entries: Array<{ type: string; id: string }>,
): RawEdit[] {
  const sumView = document.root.build.sum;
  if (!sumView) return [];
  const sumNode = sumView.node;
  const base = current ?? sumView.elements().map((e) => ({ type: e.type ?? "", id: e.id ?? "" }));
  let insertAt = -1;
  base.forEach((entry, index) => {
    if (entry.type === "Level") insertAt = index;
  });
  while (insertAt + 1 < base.length && base[insertAt + 1]!.type !== "Class" && base[insertAt + 1]!.type !== "Multiclass") {
    insertAt++;
  }
  const all = [...base.slice(0, insertAt + 1), ...entries, ...base.slice(insertAt + 1)];
  const inner = `\r\n${all.map((entry) => `\t\t\t<element type="${escapeXml(entry.type)}" id="${escapeXml(entry.id)}" />`).join("\r\n")}\r\n\t\t`;
  const edits: RawEdit[] = [{ start: sumNode.openEnd, end: sumNode.closeStart ?? sumNode.openEnd, replacement: inner }];
  const count = attrValueRange(document.raw, sumNode, "element-count");
  if (count) edits.push({ start: count.start, end: count.end, replacement: String(all.length) });
  return edits;
}

/** Edits that replace the sum entries and update the element-count. */
function planSumReplaceEdits(document: Dnd5eDocument, remaining: Array<{ type: string; id: string }>): RawEdit[] {
  const sumView = document.root.build.sum;
  if (!sumView) return [];
  const sumNode = sumView.node;
  const inner = `\r\n${remaining.map((entry) => `\t\t\t<element type="${escapeXml(entry.type)}" id="${escapeXml(entry.id)}" />`).join("\r\n")}\r\n\t\t`;
  const edits: RawEdit[] = [{ start: sumNode.openEnd, end: sumNode.closeStart ?? sumNode.openEnd, replacement: inner }];
  const count = attrValueRange(document.raw, sumNode, "element-count");
  if (count) edits.push({ start: count.start, end: count.end, replacement: String(remaining.length) });
  return edits;
}

/**
 * The registered-count delta of a base registration. A record counts once for
 * itself and once more when it is adorned: saved characters tally an adorned
 * weapon as two registrations from the moment the base is registered, whether
 * or not the adorner is yet conveying anything.
 */
function countDeltaOf(adorners: readonly string[]): number {
  return adorners.length > 0 ? 2 : 1;
}

/**
 * The sum entries left after removing one instance of each id a registration
 * contributed. Two records can share a base or a grant id (a pair of
 * longswords, two items granting the same resistance); dropping every match
 * would unregister the other record's copy along with this one's.
 */
function sumWithoutOneInstanceEach(
  document: Dnd5eDocument,
  removed: Array<{ type: string; id: string }>,
): Array<{ type: string; id: string }> {
  const budget = new Map<string, number>();
  for (const entry of removed) budget.set(entry.id, (budget.get(entry.id) ?? 0) + 1);
  return (document.root.build.sum?.elements() ?? [])
    .map((entry) => ({ type: entry.type ?? "", id: entry.id ?? "" }))
    .filter((entry) => {
      const left = budget.get(entry.id) ?? 0;
      if (left === 0) return true;
      budget.set(entry.id, left - 1);
      return false;
    });
}

/**
 * True when another inventory record still holds a registration on the same
 * base element. The elements tree carries one node per element id, so the
 * node belongs to every record that shares that base and may only be removed
 * once the last of them unregisters.
 */
function baseSharedWithOtherRecord(
  library: ElementLibrary,
  state: CharacterState,
  item: InventoryItemState,
): boolean {
  return state.items.some(
    (other) =>
      other.identifier !== item.identifier &&
      other.itemId === item.itemId &&
      baseRegistrationPresent(library, other),
  );
}

/**
 * True when the record's physical base is a Weapon or Armor, the only kind
 * the equip/attune planners register. Slotless items carry no base of their
 * own and are left entirely to the item-registration sweep.
 */
function hasSlotBase(library: ElementLibrary, item: { itemId: string }): boolean {
  return equipLocationsFor(elementById(library, item.itemId)).length > 0;
}

/**
 * Whether the record's base registration is in the document right now. Only a
 * Weapon/Armor record carries one, and only while the item is on the
 * character (stowing takes it away) and either equipped or attuned. Planners
 * consult this rather than the flags alone so a registration is never written
 * twice or removed twice.
 */
export function baseRegistrationPresent(
  library: ElementLibrary,
  item: { itemId: string; equipped: boolean; attuned: boolean; storage?: string },
): boolean {
  if (item.storage) return false;
  if (!hasSlotBase(library, item)) return false;
  return item.equipped || item.attuned;
}

/** Edits that update the elements registered-count by a delta. */
function planRegisteredCountEdit(document: Dnd5eDocument, state: CharacterState, delta: number): RawEdit[] {
  const elementsNode = document.root.build.elements?.node;
  if (!elementsNode) return [];
  const value = registrationCount(state) + delta;
  const range = attrValueRange(document.raw, elementsNode, "registered-count");
  return range ? [{ start: range.start, end: range.end, replacement: String(value) }] : [];
}

/** Edits that append an armor item's element node into the elements tree. */
function planTreeAppendEdits(
  document: Dnd5eDocument,
  state: CharacterState,
  library: ElementLibrary,
  base: ParsedElement,
): RawEdit[] {
  if (base.identity.type !== "Armor") return [];
  // Armor with content of its own is registered in full by the item-registration sweep.
  if (hasOwnContent(base, library)) return [];
  const elementsNode = document.root.build.elements?.node;
  if (!elementsNode) return [];
  const existing = childElements(elementsNode, "element").find((node) => getAttr(node, "id") === base.identity.id);
  if (existing) return [];
  const [entry] = treeEntriesFor(library, base);
  if (!entry) return [];
  const children = entry.children
    .map((child) => `\t\t\t\t<element type="${escapeXml(child.type)}" name="${escapeXml(child.name)}" id="${escapeXml(child.id)}" />`)
    .join("\r\n");
  const open = `<element type="${escapeXml(entry.type)}" name="${escapeXml(entry.name)}" id="${escapeXml(entry.id)}"`;
  const nodeText = children === "" ? `${open} />` : `${open}>\r\n${children}\r\n\t\t\t</element>`;
  const at = elementsNode.closeStart ?? elementsNode.end;
  return [{ start: at, end: at, replacement: `\r\n\t\t\t${nodeText}` }];
}

/** Edits that remove an armor item's element node from the elements tree. */
function planTreeRemoveEdits(document: Dnd5eDocument, id: string): RawEdit[] {
  const elementsNode = document.root.build.elements?.node;
  if (!elementsNode) return [];
  const node = childElements(elementsNode, "element").find((n) => getAttr(n, "id") === id);
  if (!node) return [];
  return [removeNodeEdit(document.raw, node)];
}

/** The item document node of an inventory item. */
function itemNodeOf(document: Dnd5eDocument, identifier: string): Dnd5eNode {
  const node = equipmentNode(document);
  const item = childElements(node, "item").find((n) => getAttr(n, "identifier") === identifier);
  if (!item) throw engineError("not-found", `inventory item '${identifier}' not found`);
  return item;
}

const indentOf = (raw: string, node: Dnd5eNode): string => {
  let lineStart = node.start;
  while (lineStart > 0 && (raw[lineStart - 1] === "\t" || raw[lineStart - 1] === " ")) lineStart--;
  return raw.slice(lineStart, node.start);
};

/** The element name of a child node xml snippet ("<equipped ...>" -> equipped). */
const childName = (childXml: string): string => childXml.match(/^<([^\s>]+)/)?.[1] ?? "";

/**
 * Adds, removes, or replaces a child node of an item (equipped/attunement/
 * storage). `insertSkip` names siblings to insert past (land after) for
 * "add": a caller planning a same-batch removal of those siblings passes
 * them here so the new child's insertion point falls outside the sibling's
 * (whitespace-trimmed) removal range -- applyRawEdits applies raw offsets
 * computed against the same unedited document, so an insertion point inside
 * another edit's removed range corrupts the result.
 */
function planItemChildEdit(
  document: Dnd5eDocument,
  identifier: string,
  childXml: string,
  mode: "add" | "remove" | "replace",
  insertSkip: readonly string[] = [],
): RawEdit[] {
  const node = itemNodeOf(document, identifier);
  const raw = document.raw;
  const children = childElements(node);
  const existing = children.find((child) => child.name === childName(childXml));
  if (mode === "remove") {
    if (!existing) return [];
    return [removeNodeEdit(raw, existing)];
  }
  if (existing) {
    if (mode === "replace") {
      return [{ start: existing.start, end: existing.end, replacement: childXml }];
    }
    return [];
  }
  const skip = new Set(insertSkip);
  const target = children.find((child) => !skip.has(child.name));
  const insertAt = target ? target.start : (node.closeStart ?? node.openEnd);
  const pad = indentOf(raw, node) + "\t";
  return [{ start: insertAt, end: insertAt, replacement: `\r\n${pad}${childXml}` }];
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export interface AddItemPlan {
  edits: RawEdit[];
  identifier: string;
  baseId: string;
  adornerId: string | null;
  equippedLocation: string | null;
  amount: number;
  registers: boolean;
  /** True when the add grew an existing carried stack instead of appending. */
  merged: boolean;
}

/** The auto-equip decision for a newly added item (first free location). */
function autoEquipLocation(state: CharacterState, locations: string[]): string | null {
  if (locations.length === 0) return null;
  const first = locations[0]!;
  return isSlotFree(state, first) ? first : null;
}

/**
 * The record that can absorb another copy of the same item: an identical plain
 * stack (no adorners), stowed in the same place, not equipped or attuned, and
 * authored as stackable so an amount change keeps carried weight honest. A
 * record whose state an amount cannot share -- equipped, attuned, attunable
 * (each attunement is one record's bond), adorned -- is deliberately never a
 * merge target.
 */
function mergeTargetFor(
  state: CharacterState,
  library: ElementLibrary,
  itemId: string,
  storage: string | null,
  excludeIdentifier: string | null,
): InventoryItemState | undefined {
  return state.items.find((item) => {
    if (item.identifier === excludeIdentifier) return false;
    if (item.itemId !== itemId) return false;
    if (item.adorners.length > 0) return false;
    if (item.equipped || item.attuned) return false;
    if (isAttunableElement(effectiveElement(library, item))) return false;
    if ((item.storage ?? null) !== storage) return false;
    return setterValue(baseElementOf(library, item), "stackable")?.trim().toLowerCase() === "true";
  });
}

/**
 * Plans adding an item. Resolves the base (explicit baseElementId, or the
 * magic item's single-name weapon/armor setter), decides the auto-equip,
 * and returns the edits plus the new item's identity.
 */
export function planAddItemEdits(
  state: CharacterState,
  document: Dnd5eDocument,
  library: ElementLibrary,
  options: AddItemOptions,
): AddItemPlan {
  const element = elementById(library, displayItemId(library, state.rulesetMode, options.itemId));
  if (!element) throw engineError("not-found", `item '${options.itemId}' not found`);
  const cardPolicy = resolveItemCardPolicy(options.cardPolicy);
  const amount = options.amount ?? 1;
  let base = element;
  let adornerId: string | null = null;
  if (options.baseElementId) {
    const given = elementById(library, options.baseElementId);
    if (!given) throw engineError("not-found", `base item '${options.baseElementId}' not found`);
    base = given;
    adornerId = element.identity.id;
  } else {
    const setter = baseSlotSetter(element);
    if (setter && !/[|,]/.test(setter.value)) {
      // Two editions' "Quarterstaff" are two elements; with no base chosen, the
      // one the character's source restrictions allow is the one to lay it over.
      const candidates = (library.byType.get(setter.name === "weapon" ? "Weapon" : "Armor") ?? [])
        .filter((candidate) => isContentAllowedForCharacter(state, library, candidate));
      const match =
        candidates.find((candidate) => candidate.identity.id === setter.value) ??
        candidates.find((candidate) => candidate.identity.name.toLowerCase() === setter.value.toLowerCase());
      if (match) {
        base = match;
        adornerId = element.identity.id;
      }
    }
  }
  const identifier = randomUuid();
  const locations = equipLocationsFor(base);
  const equippedKey = autoEquipLocation(state, locations);
  const equippedLocation = equippedKey === null ? null : LOCATION_DISPLAY[equippedKey]!;
  const baseId = savedItemId(library, state.rulesetMode, base.identity.id);
  // A carried copy joins an identical carried stack; a copy that auto-equips
  // stays its own row because the equipped state -- and the attack row that
  // follows it -- belongs to that record alone.
  if (equippedLocation === null && adornerId === null) {
    const target = mergeTargetFor(state, library, baseId, null, null);
    if (target) {
      return {
        edits: planSetItemAmountEdits(document, target.identifier, target.amount + amount),
        identifier: target.identifier,
        baseId,
        adornerId: null,
        equippedLocation: null,
        amount: target.amount + amount,
        registers: false,
        merged: true,
      };
    }
  }
  const adorner = adornerId !== null ? elementById(library, adornerId) : undefined;
  const node = renderItemNode({
    identifier,
    name: base.identity.name,
    id: baseId,
    amount,
    equippedLocation,
    attuned: false,
    adorner: adorner ? { name: adorner.identity.name, id: adorner.identity.id } : null,
    detailsName: "",
    notes: "",
    // The requested element is the adorner of an adorned record, so a +1
    // Longsword classifies as the magic item it is.
    card: newRecordCard(element, cardPolicy),
  });
  const edits: RawEdit[] = [appendItemEdit(document, node)];
  const registers = equippedLocation !== null;
  if (registers) {
    edits.push(...planSumInsertEdits(document, sumEntriesFor(library, base, adornerId)));
    edits.push(...planTreeAppendEdits(document, state, library, base));
    edits.push(...planRegisteredCountEdit(document, state, countDeltaOf(adornerId === null ? [] : [adornerId])));
  }
  return { edits, identifier, baseId, adornerId, equippedLocation, amount, registers, merged: false };
}

/**
 * Plans dropping a control record from the equipment section, node only.
 *
 * Control items (the corpus's on/off switches) are never equipped or attuned
 * in the engine's own writes, so removing the record cannot strand a sum
 * entry the way removing worn gear would. The caller owns whatever
 * registration the element also carries in the elements tree.
 */
export function planRemoveControlRecordEdits(document: Dnd5eDocument, identifier: string): RawEdit[] {
  return [removeNodeEdit(document.raw, itemNodeOf(document, identifier))];
}

/**
 * Plans removing an item record whole, with the registrations it conveyed.
 * Lowering a stack's amount is `planSetItemAmountEdits`; the record's
 * automatic attack row is the caller's to remove (`planItemAttackRemovalEdits`).
 */
export function planRemoveItemEdits(
  state: CharacterState,
  document: Dnd5eDocument,
  library: ElementLibrary,
  identifier: string,
): RawEdit[] {
  const item = state.items.find((i) => i.identifier === identifier);
  if (!item) throw engineError("not-found", `inventory item '${identifier}' not found`);
  const node = itemNodeOf(document, identifier);
  const raw = document.raw;
  const edits: RawEdit[] = [removeNodeEdit(raw, node)];
  if (baseRegistrationPresent(library, item)) {
    const base = baseElementOf(library, item);
    if (base) {
      const removed = sumEntriesFor(library, base, item.adorners[0] ?? null);
      edits.push(...planSumReplaceEdits(document, sumWithoutOneInstanceEach(document, removed)));
      if (!baseSharedWithOtherRecord(library, state, item)) edits.push(...planTreeRemoveEdits(document, item.itemId));
      edits.push(...planRegisteredCountEdit(document, state, -countDeltaOf(item.adorners)));
    }
  }
  return edits;
}

/**
 * The raw range of an item's `amount` attribute including the whitespace
 * before it, for removing the attribute whole.
 */
function amountAttrRemovalRange(raw: string, node: Dnd5eNode): { start: number; end: number } | null {
  const open = raw.slice(node.start, node.openEnd);
  const match = /\s+amount="[^"]*"/.exec(open);
  if (!match) return null;
  return { start: node.start + match.index, end: node.start + match.index + match[0].length };
}

/**
 * Plans setting a stored record's amount. The document omits `amount` at 1
 * (see `renderItemNode`), so raising it inserts or replaces the attribute and
 * lowering it back to 1 removes the attribute again. Amount is presentation
 * only: registrations, attunement and equip state do not change with it.
 */
export function planSetItemAmountEdits(document: Dnd5eDocument, identifier: string, amount: number): RawEdit[] {
  if (!Number.isInteger(amount) || amount < 1) {
    throw engineError("invalid-argument", `invalid item amount '${amount}'`);
  }
  const node = itemNodeOf(document, identifier);
  const raw = document.raw;
  const range = attrValueRange(raw, node, "amount");
  if (amount > 1) {
    if (range) return [{ start: range.start, end: range.end, replacement: String(amount) }];
    const insertAt = node.selfClosing ? node.openEnd - 2 : node.openEnd - 1;
    return [{ start: insertAt, end: insertAt, replacement: ` amount="${amount}"` }];
  }
  const removal = amountAttrRemovalRange(raw, node);
  return removal ? [{ start: removal.start, end: removal.end, replacement: "" }] : [];
}

// ---------------------------------------------------------------------------
// Presentation: item cards and inventory notes
// ---------------------------------------------------------------------------

/** What a record prints: an item card, and its description in the inventory notes. */
export interface ItemPresentation {
  card?: boolean;
  sidebar?: boolean;
}

/** Which records keep an item card after a bulk change. */
export type ItemCardsPolicy = "all" | "significant" | "none";

const ITEM_CARDS_POLICIES: readonly ItemCardsPolicy[] = ["all", "significant", "none"];

interface AttributeSpan {
  /** The whitespace before the attribute, so removal takes the attribute whole. */
  start: number;
  valueStart: number;
  valueEnd: number;
  /** Just past the closing quote. */
  end: number;
}

const isTagSpace = (ch: string | undefined): boolean => ch === " " || ch === "\t" || ch === "\r" || ch === "\n";

/**
 * The attributes of a node's opening tag, scanned quote-aware so an attribute
 * name inside another attribute's value is never mistaken for one. `nameEnd`
 * is where an attribute would go on a tag that has none.
 */
function openTagAttributes(raw: string, node: Dnd5eNode): { nameEnd: number; attributes: Map<string, AttributeSpan> } {
  const close = node.openEnd - 1;
  let i = node.start + 1;
  while (i < close && !isTagSpace(raw[i]) && raw[i] !== "/") i++;
  const nameEnd = i;
  const attributes = new Map<string, AttributeSpan>();
  while (i < close) {
    const start = i;
    while (i < close && isTagSpace(raw[i])) i++;
    if (i >= close || raw[i] === "/") break;
    const nameStart = i;
    while (i < close && raw[i] !== "=" && !isTagSpace(raw[i])) i++;
    const name = raw.slice(nameStart, i);
    while (i < close && isTagSpace(raw[i])) i++;
    if (raw[i] !== "=") break;
    i++;
    while (i < close && isTagSpace(raw[i])) i++;
    const quote = raw[i];
    if (quote !== '"' && quote !== "'") break;
    const valueEnd = raw.indexOf(quote, i + 1);
    if (valueEnd < 0 || valueEnd >= close) break;
    if (!attributes.has(name)) attributes.set(name, { start, valueStart: i + 1, valueEnd, end: valueEnd + 1 });
    i = valueEnd + 1;
  }
  return { nameEnd, attributes };
}

/** Where a new attribute is appended: after the tag's last attribute. */
function attributeInsertAt(tag: { nameEnd: number; attributes: Map<string, AttributeSpan> }): number {
  let at = tag.nameEnd;
  for (const span of tag.attributes.values()) at = Math.max(at, span.end);
  return at;
}

/**
 * Sets a `name="true"` flag attribute on or off. The document only ever
 * carries the flag as `"true"`: switching on rewrites any other value (an
 * imported `card="false"`) or appends the attribute after the tag's last one,
 * and switching off removes it whole — `"false"` is never written. A flag the
 * reader already treats as off (absent, or any value but `"true"`) is left
 * byte-for-byte as it is when switching off.
 */
function planFlagAttributeEdits(raw: string, node: Dnd5eNode, name: string, on: boolean): RawEdit[] {
  const tag = openTagAttributes(raw, node);
  const span = tag.attributes.get(name);
  const value = span === undefined ? null : raw.slice(span.valueStart, span.valueEnd);
  if (on) {
    if (value === "true") return [];
    if (span !== undefined) return [{ start: span.valueStart, end: span.valueEnd, replacement: "true" }];
    const at = attributeInsertAt(tag);
    return [{ start: at, end: at, replacement: ` ${name}="true"` }];
  }
  if (span === undefined || value !== "true") return [];
  return [{ start: span.start, end: span.end, replacement: "" }];
}

/**
 * The card edit of one record. A record whose `<details>` element is missing
 * (a hand-edited or third-party file) gains the same empty details element a
 * new record is written with, as the record's last child; a self-closing
 * record is opened up to hold it. Switching off a record without details is
 * already the case and changes nothing.
 */
function planCardEdits(raw: string, itemNode: Dnd5eNode, card: boolean): RawEdit[] {
  const details = childElements(itemNode, "details")[0];
  if (details !== undefined) return planFlagAttributeEdits(raw, details, "card", card);
  if (!card) return [];
  const indent = indentOf(raw, itemNode);
  const pad = `${indent}\t`;
  const block = [`<details card="true">`, "\t<name>", "\t</name>", "\t<notes>", "\t</notes>", "</details>"]
    .map((line) => `${pad}${line}`)
    .join("\r\n");
  if (itemNode.selfClosing) {
    // `<item … />` -> `<item …>` + details + `</item>`. The edit starts where
    // a new attribute would be inserted; a sidebar insertion planned at the
    // same offset is ordered after this edit, so it lands inside the tag.
    const at = attributeInsertAt(openTagAttributes(raw, itemNode));
    return [{ start: at, end: itemNode.openEnd, replacement: `>\r\n${block}\r\n${indent}</item>` }];
  }
  const children = childElements(itemNode);
  const at = children.length > 0 ? children[children.length - 1]!.end : itemNode.openEnd;
  return [{ start: at, end: at, replacement: `\r\n${block}` }];
}

/**
 * Plans a record's presentation: `card` toggles `<details card="true">`,
 * `sidebar` toggles `<item sidebar="true">`; an omitted field is left alone.
 * Nothing else in the record changes — not its identifier, children or any
 * other attribute — so switching a flag back restores the original bytes.
 */
export function planSetItemPresentationEdits(
  document: Dnd5eDocument,
  state: CharacterState,
  identifier: string,
  presentation: ItemPresentation,
): RawEdit[] {
  for (const key of ["card", "sidebar"] as const) {
    const value = presentation[key];
    if (value !== undefined && typeof value !== "boolean") {
      throw engineError("invalid-argument", `item ${key} must be true or false`);
    }
  }
  if (!state.items.some((item) => item.identifier === identifier)) {
    throw engineError("not-found", `inventory item '${identifier}' not found`);
  }
  const node = itemNodeOf(document, identifier);
  const edits: RawEdit[] = [];
  if (presentation.card !== undefined) edits.push(...planCardEdits(document.raw, node, presentation.card));
  if (presentation.sidebar !== undefined) edits.push(...planFlagAttributeEdits(document.raw, node, "sidebar", presentation.sidebar));
  return edits;
}

/** A record's own name and notes (`<details><name>` and `<notes>`); an omitted field is left alone. */
export interface ItemDetails {
  name?: string;
  notes?: string;
}

// Control characters are never part of a name, and notes keep their line breaks only.
const NAME_FORBIDDEN = /[\u0000-\u001f\u007f]/;
const NOTES_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function validateDetails(details: ItemDetails): void {
  const { name, notes } = details;
  if (name !== undefined) {
    if (typeof name !== "string") throw engineError("invalid-argument", "item name must be text");
    if (name.trim().length > MAX_ITEM_NAME) {
      throw engineError("invalid-argument", `item name is at most ${MAX_ITEM_NAME} characters`);
    }
    if (NAME_FORBIDDEN.test(name)) throw engineError("invalid-argument", "item name must be a single line of plain text");
  }
  if (notes !== undefined) {
    if (typeof notes !== "string") throw engineError("invalid-argument", "item notes must be text");
    if (notes.trim().length > MAX_ITEM_NOTES) {
      throw engineError("invalid-argument", `item notes are at most ${MAX_ITEM_NOTES} characters`);
    }
    if (NOTES_FORBIDDEN.test(notes)) throw engineError("invalid-argument", "item notes must be plain text");
  }
}

/** One details child in the layout new records are written with. */
function detailsChild(tag: "name" | "notes", text: string, closeIndent: string): string {
  const body = text === "" ? "" : `${escapeXml(text)}\r\n`;
  return `<${tag}>\r\n${body}${closeIndent}</${tag}>`;
}

/**
 * Plans a record's own name and notes. Both live in the record's `<details>`
 * element, the fields every saved character already carries, so setting one
 * rewrites only that child's text and clearing both of a record that never had
 * them restores its original bytes. A value equal to the stored one writes
 * nothing. A record with no `<details>` (a hand-edited or third-party file)
 * gains one without a card attribute, so its card state stays off.
 */
export function planSetItemDetailsEdits(
  document: Dnd5eDocument,
  state: CharacterState,
  identifier: string,
  details: ItemDetails,
): RawEdit[] {
  validateDetails(details);
  const record = state.items.find((item) => item.identifier === identifier);
  if (record === undefined) throw engineError("not-found", `inventory item '${identifier}' not found`);
  const raw = document.raw;
  const itemNode = itemNodeOf(document, identifier);
  const name = details.name === undefined ? undefined : details.name.trim();
  const notes = details.notes === undefined ? undefined : details.notes.trim();
  const sameName = name === undefined || name === record.detailsName;
  const sameNotes = notes === undefined || notes === record.notes;
  if (sameName && sameNotes) return [];

  const detailsNode = childElements(itemNode, "details")[0];
  const nextName = name ?? record.detailsName;
  const nextNotes = notes ?? record.notes;

  if (detailsNode === undefined) {
    const indent = indentOf(raw, itemNode);
    const pad = `${indent}\t`;
    const childPad = `${pad}\t`;
    const block = [
      `${pad}<details>`,
      `${childPad}${detailsChild("name", nextName, childPad)}`,
      `${childPad}${detailsChild("notes", nextNotes, childPad)}`,
      `${pad}</details>`,
    ].join("\r\n");
    if (itemNode.selfClosing) {
      const at = attributeInsertAt(openTagAttributes(raw, itemNode));
      return [{ start: at, end: itemNode.openEnd, replacement: `>\r\n${block}\r\n${indent}</item>` }];
    }
    const children = childElements(itemNode);
    const at = children.length > 0 ? children[children.length - 1]!.end : itemNode.openEnd;
    return [{ start: at, end: at, replacement: `\r\n${block}` }];
  }

  const nameNode = childElements(detailsNode, "name")[0];
  const notesNode = childElements(detailsNode, "notes")[0];
  const childIndent = (node: Dnd5eNode | undefined): string =>
    node === undefined ? `${indentOf(raw, detailsNode)}\t` : indentOf(raw, node);

  if (detailsNode.selfClosing || nameNode === undefined || notesNode === undefined) {
    // A details element missing a child is rebuilt whole, keeping its own attributes.
    const open = raw.slice(detailsNode.start, detailsNode.openEnd).replace(/\s*\/>$/, ">");
    const detailsIndent = indentOf(raw, detailsNode);
    const pad = childIndent(nameNode ?? notesNode);
    const block = [
      open,
      `${pad}${detailsChild("name", nextName, pad)}`,
      `${pad}${detailsChild("notes", nextNotes, pad)}`,
      `${detailsIndent}</details>`,
    ].join("\r\n");
    return [{ start: detailsNode.start, end: detailsNode.end, replacement: block }];
  }

  const edits: RawEdit[] = [];
  if (!sameName) {
    edits.push({ start: nameNode.start, end: nameNode.end, replacement: detailsChild("name", nextName, childIndent(nameNode)) });
  }
  if (!sameNotes) {
    edits.push({ start: notesNode.start, end: notesNode.end, replacement: detailsChild("notes", nextNotes, childIndent(notesNode)) });
  }
  return edits;
}

/**
 * Plans the stored names of a custom item's records: the `<item name>` of a
 * record the item is the base of (worn items, gear) and the `<adorner name>` of
 * a record it is laid over. These are labels the file keeps beside the element
 * id, so an edited item's new name is written to the records that carry it.
 */
export function planItemNameSyncEdits(
  document: Dnd5eDocument,
  state: CharacterState,
  elementId: string,
  name: string,
): RawEdit[] {
  const edits: RawEdit[] = [];
  const raw = document.raw;
  const retag = (node: Dnd5eNode): void => {
    const range = attrValueRange(raw, node, "name");
    if (range !== null && raw.slice(range.start, range.end) !== escapeXml(name)) {
      edits.push({ start: range.start, end: range.end, replacement: escapeXml(name) });
    }
  };
  for (const record of state.items) {
    const itemNode = itemNodeOf(document, record.identifier);
    if (record.itemId === elementId) retag(itemNode);
    for (const group of childElements(itemNode, "items")) {
      for (const adorner of childElements(group, "adorner")) {
        if (getAttr(adorner, "id") === elementId) retag(adorner);
      }
    }
  }
  return edits;
}

/**
 * Plans one card choice for every carried record: `all` cards them all,
 * `none` removes every card, and `significant` keeps cards for magic items,
 * tools and useful gear only. Control records (optional class features and
 * other non-physical switches) and records whose content is not installed are
 * never touched: they print no card either way, and their bytes stay as the
 * file had them.
 */
export function planSetItemCardsEdits(
  document: Dnd5eDocument,
  state: CharacterState,
  library: ElementLibrary,
  policy: ItemCardsPolicy,
): RawEdit[] {
  if (!ITEM_CARDS_POLICIES.includes(policy)) {
    throw engineError("invalid-argument", `invalid item card policy '${String(policy)}'`);
  }
  const edits: RawEdit[] = [];
  for (const item of state.items) {
    const base = baseElementOf(library, item);
    if (base === undefined || !isPhysicalEquipment(base)) continue;
    const card = policy === "all" || (policy === "significant" && isSignificantItem(inventoryItemSignificance(library, item)));
    edits.push(...planCardEdits(document.raw, itemNodeOf(document, item.identifier), card));
  }
  return edits;
}

/** Plans equipping/unequipping an item at a location key ("none" unequips). */
export function planEquipItemEdits(
  state: CharacterState,
  document: Dnd5eDocument,
  library: ElementLibrary,
  identifier: string,
  location: string,
): RawEdit[] {
  const item = state.items.find((i) => i.identifier === identifier);
  if (!item) throw engineError("not-found", `inventory item '${identifier}' not found`);
  const base = baseElementOf(library, item);
  if (!base) throw engineError("not-found", `item '${item.itemId}' not found`);
  const edits: RawEdit[] = [];
  const removedEntries: Array<{ type: string; id: string }> = [];
  const appendedEntries: Array<{ type: string; id: string }> = [];
  let countDelta = 0;
  const unequip = (target: InventoryItemState): void => {
    edits.push(...planItemChildEdit(document, target.identifier, "<equipped>true</equipped>", "remove"));
    if (target.attuned || !baseRegistrationPresent(library, target)) return;
    const targetBase = baseElementOf(library, target);
    if (targetBase) {
      removedEntries.push(...sumEntriesFor(library, targetBase, target.adorners[0] ?? null));
      if ((location === "none" || item.itemId !== target.itemId) && !baseSharedWithOtherRecord(library, state, target)) {
        edits.push(...planTreeRemoveEdits(document, target.itemId));
      }
      countDelta -= countDeltaOf(target.adorners);
    }
  };
  if (location === "none") {
    if (item.equipped) unequip(item);
  } else if (location === WORN_LOCATION) {
    if (equipLocationsFor(base).length > 0 || !isWearableElement(base)) {
      throw engineError("invalid-argument", `item '${item.itemId}' cannot be worn`);
    }
    // Single location principle: wearing an item clears its storage assignment.
    if (item.storage) {
      edits.push(...planItemChildEdit(document, identifier, "<storage>", "remove"));
    }
    // A worn slotless item evicts nothing and registers no base; the
    // item-registration sweep picks up its own benefits.
    if (!item.equipped) {
      edits.push(...planItemChildEdit(document, identifier, "<equipped>true</equipped>", "add", ["storage"]));
    } else if (item.location) {
      // A saved file may record a slotless item in a hand; wearing it moves
      // it out of that slot.
      edits.push(...planItemChildEdit(document, identifier, "<equipped>true</equipped>", "replace"));
    }
  } else {
    const display = LOCATION_DISPLAY[location];
    if (!display) throw engineError("invalid-argument", `unknown equip location '${location}'`);
    if (!requestableEquipLocations(library, item, base).includes(location)) {
      throw engineError("invalid-argument", `item '${item.itemId}' cannot be equipped at '${location}'`);
    }
    // Single location principle: equipping an item clears its storage assignment.
    if (item.storage) {
      edits.push(...planItemChildEdit(document, identifier, "<storage>", "remove"));
    }
    for (const other of occupants(state, location)) {
      if (other !== item) unequip(other);
    }
    if (!(item.equipped && item.location === display)) {
      if (item.equipped) {
        edits.push(...planItemChildEdit(document, identifier, `<equipped location="${escapeXml(display)}">true</equipped>`, "replace"));
      } else {
        edits.push(...planItemChildEdit(document, identifier, `<equipped location="${escapeXml(display)}">true</equipped>`, "add", ["storage"]));
        // An attuned item already carries its base registration; equipping
        // it must not write a second copy.
        if (hasSlotBase(library, item) && !baseRegistrationPresent(library, item)) {
          appendedEntries.push(...sumEntriesFor(library, base, item.adorners[0] ?? null));
          edits.push(...planTreeAppendEdits(document, state, library, base));
          countDelta += countDeltaOf(item.adorners);
        }
      }
    }
  }
  if (removedEntries.length > 0 || appendedEntries.length > 0) {
    edits.push(
      ...planSumReplaceInsertEdits(document, sumWithoutOneInstanceEach(document, removedEntries), appendedEntries),
    );
  }
  if (countDelta !== 0) edits.push(...planRegisteredCountEdit(document, state, countDelta));
  return edits;
}

/**
 * Plans assigning/clearing an item's storage container (a vehicle/cargo slot
 * named in `state.storages`). `storage` null or "" carries the item on the
 * character again. `amount` moves part of a stack: the moved units split into
 * a plain record (or join an identical stack already there) while the source
 * keeps the remainder and its own state. Single location principle: stowing an
 * equipped item unequips it (equipping a stowed item likewise clears its
 * storage; see `planEquipItemEdits`). Attunement is a magical bond, not
 * physical possession, so it persists through stowage -- but a stowed item
 * conveys nothing, so its registration goes with it and comes back when the
 * item is taken out and put to use again. The destination must be one of
 * the character's containers (`state.storages`); null or "" carries it.
 */
export function planSetItemStorageEdits(
  state: CharacterState,
  document: Dnd5eDocument,
  library: ElementLibrary,
  identifier: string,
  storage: string | null,
  /** Units to move; omitted moves the whole record (the historical behavior). */
  amount?: number,
): RawEdit[] {
  const item = state.items.find((i) => i.identifier === identifier);
  if (!item) throw engineError("not-found", `inventory item '${identifier}' not found`);
  const next = storage ?? "";
  const current = item.storage ?? "";
  if (next === current) return [];
  // Only a container the character has can take an item; taking one out (an
  // empty name) is always allowed, even from a container no longer listed.
  if (next !== "" && !state.storages.includes(next)) {
    throw engineError("invalid-argument", `unknown storage container '${next}'`);
  }
  const moveAmount = amount ?? item.amount;
  if (!Number.isInteger(moveAmount) || moveAmount < 1 || moveAmount > item.amount) {
    throw engineError("invalid-argument", `invalid storage amount '${amount}'`);
  }
  if (moveAmount === item.amount) {
    // Moving the whole record onto an identical free stack consolidates the
    // two rows; an attuned source keeps its bond, and a source with an attack
    // row keeps the row that names it, so either moves on its own.
    if (!item.attuned && !state.attacks.some((row) => row.identifier === identifier)) {
      const target = mergeTargetFor(state, library, item.itemId, next === "" ? null : next, identifier);
      if (target) {
        return [
          ...planRemoveItemEdits(state, document, library, identifier),
          ...planSetItemAmountEdits(document, target.identifier, target.amount + item.amount),
        ];
      }
    }
    return planWholeStorageEdits(state, document, library, item, next, current);
  }
  return planSplitStorageEdits(state, document, library, item, next, moveAmount);
}

function registerCarriedBase(
  state: CharacterState,
  document: Dnd5eDocument,
  library: ElementLibrary,
  item: InventoryItemState,
): RawEdit[] {
  const base = baseElementOf(library, item);
  if (!base || !hasSlotBase(library, item)) return [];
  return [
    ...planSumInsertEdits(document, sumEntriesFor(library, base, item.adorners[0] ?? null)),
    ...planTreeAppendEdits(document, state, library, base),
    ...planRegisteredCountEdit(document, state, countDeltaOf(item.adorners)),
  ];
}

function planWholeStorageEdits(
  state: CharacterState,
  document: Dnd5eDocument,
  library: ElementLibrary,
  item: InventoryItemState,
  next: string,
  current: string,
): RawEdit[] {
  const identifier = item.identifier;
  const edits: RawEdit[] = [];
  if (next === "") {
    edits.push(...planItemChildEdit(document, identifier, "<storage>", "remove"));
    if (item.attuned) edits.push(...registerCarriedBase(state, document, library, item));
    return edits;
  }
  edits.push(
    ...planItemChildEdit(
      document,
      identifier,
      `<storage><location>${escapeXml(next)}</location></storage>`,
      current === "" ? "add" : "replace",
      ["equipped", "attunement"],
    ),
  );
  if (item.equipped) {
    edits.push(...planItemChildEdit(document, identifier, "<equipped>true</equipped>", "remove"));
  }
  // A stowed item is off the character's person and conveys nothing, so the
  // base registration goes whether or not the attunement bond survives.
  if (baseRegistrationPresent(library, item)) {
    const base = baseElementOf(library, item);
    if (base) {
      const removed = sumEntriesFor(library, base, item.adorners[0] ?? null);
      edits.push(...planSumReplaceEdits(document, sumWithoutOneInstanceEach(document, removed)));
      if (!baseSharedWithOtherRecord(library, state, item)) edits.push(...planTreeRemoveEdits(document, item.itemId));
      edits.push(...planRegisteredCountEdit(document, state, -countDeltaOf(item.adorners)));
    }
  }
  return edits;
}

/**
 * Moves part of a stack between carried and a container. The moved units join
 * an identical stack in the destination when there is one, else they become a
 * new plain record; the source keeps its remaining amount and any equip or
 * attunement state. Neither side changes registrations: amount does not
 * register, and a split record lands unequipped with the source still owning
 * whatever it conveyed.
 */
function planSplitStorageEdits(
  state: CharacterState,
  document: Dnd5eDocument,
  library: ElementLibrary,
  item: InventoryItemState,
  next: string,
  moveAmount: number,
): RawEdit[] {
  const destination = next === "" ? null : next;
  const target = mergeTargetFor(state, library, item.itemId, destination, item.identifier);
  const edits: RawEdit[] = [];
  if (target) {
    edits.push(...planSetItemAmountEdits(document, target.identifier, target.amount + moveAmount));
  } else {
    const base = baseElementOf(library, displayItem(library, state.rulesetMode, item));
    const adornerId = item.adorners[0] ?? null;
    const adorner = adornerId !== null ? elementById(library, adornerId) : undefined;
    const node = renderItemNode({
      identifier: randomUuid(),
      name: base?.identity.name ?? item.name,
      id: item.itemId,
      amount: moveAmount,
      equippedLocation: null,
      attuned: false,
      adorner: adorner ? { name: adorner.identity.name, id: adorner.identity.id } : null,
      detailsName: item.detailsName,
      notes: item.notes,
      storage: destination,
      card: item.card,
      sidebar: item.sidebar,
    });
    edits.push(appendItemEdit(document, node));
  }
  edits.push(...planSetItemAmountEdits(document, item.identifier, item.amount - moveAmount));
  return edits;
}

/** Plans attuning/un-attuning an item (bounded by the computed attunement:max). */
export function planAttuneItemEdits(
  state: CharacterState,
  document: Dnd5eDocument,
  library: ElementLibrary,
  identifier: string,
  attuned: boolean,
  maxAttunedItemCount = 3,
): RawEdit[] {
  const item = state.items.find((i) => i.identifier === identifier);
  if (!item) throw engineError("not-found", `inventory item '${identifier}' not found`);
  const base = baseElementOf(library, item);
  if (!base) throw engineError("not-found", `item '${item.itemId}' not found`);
  const edits: RawEdit[] = [];
  if (attuned && !item.attuned) {
    const attunable = isAttunableElement(effectiveElement(library, item));
    const current = state.items.filter(
      (i) => i.attuned && i.identifier !== identifier && isAttunableElement(effectiveElement(library, i)),
    ).length;
    if (attunable && current >= maxAttunedItemCount) {
      throw engineError("conflict", "Maximum number of attuned items reached.");
    }
    edits.push(...planItemChildEdit(document, identifier, "<attunement>true</attunement>", "add"));
    // A slotless item has no base registration of its own; the
    // item-registration sweep owns everything it contributes.
    if (!item.storage && !item.equipped) edits.push(...registerCarriedBase(state, document, library, item));
  } else if (!attuned && item.attuned) {
    edits.push(...planItemChildEdit(document, identifier, "<attunement>true</attunement>", "remove"));
    if (!item.storage && !item.equipped && hasSlotBase(library, item)) {
      const removed = sumEntriesFor(library, base, item.adorners[0] ?? null);
      edits.push(...planSumReplaceEdits(document, sumWithoutOneInstanceEach(document, removed)));
      if (!baseSharedWithOtherRecord(library, state, item)) edits.push(...planTreeRemoveEdits(document, item.itemId));
      edits.push(...planRegisteredCountEdit(document, state, -countDeltaOf(item.adorners)));
    }
  }
  return edits;
}

/** Plans replacing the character's coinage. */
export function planSetCoinsEdits(document: Dnd5eDocument, coins: Coinage): RawEdit[] {
  const currency = document.root.build.input?.currency?.();
  const node = currency?.node;
  if (!node) throw engineError("not-found", "currency section not found");
  const edits: RawEdit[] = [];
  const values: Record<string, number> = {
    copper: coins.copper,
    silver: coins.silver,
    electrum: coins.electrum,
    gold: coins.gold,
    platinum: coins.platinum,
  };
  for (const name of ["copper", "silver", "electrum", "gold", "platinum"]) {
    const child = childElements(node).find((n) => n.name === name);
    if (!child) continue;
    edits.push({ start: child.openEnd, end: child.closeStart ?? child.openEnd, replacement: String(values[name]!) });
  }
  return edits;
}

/**
 * Plans adding a coin delta to the current totals. `planSetCoinsEdits`
 * replaces the values wholesale; the extraction path needs the add form so a
 * pack's gold credits exactly once per extraction, in the same edit batch
 * that consumes the pack unit.
 */
export function planAddCoinsEdits(state: CharacterState, document: Dnd5eDocument, delta: Partial<Coinage>): RawEdit[] {
  const next: Coinage = { ...state.coins };
  for (const [coin, amount] of Object.entries(delta)) {
    if (amount === undefined) continue;
    if (!Number.isInteger(amount) || amount < 0) {
      throw engineError("invalid-argument", `invalid coin amount '${amount}'`);
    }
    next[coin as keyof Coinage] += amount;
  }
  return planSetCoinsEdits(document, next);
}

/** One record an extraction appended. */
export interface ExtractedItemRecord {
  identifier: string;
  /** The record's item id (an extracted record is never adorned). */
  baseId: string;
}

/** The extraction edits plus the records they append, in document order. */
export interface ExtractItemPlan {
  edits: RawEdit[];
  added: ExtractedItemRecord[];
}

/** Appends one extracted content record (a plain carried item). */
function appendExtractedItemEdits(
  document: Dnd5eDocument,
  library: ElementLibrary,
  id: string,
  amount: number,
  cardPolicy: ItemCardPolicy,
  added: ExtractedItemRecord[],
): RawEdit[] {
  const content = library.byId.get(id);
  if (!content) return [];
  const identifier = randomUuid();
  added.push({ identifier, baseId: content.identity.id });
  const node = renderItemNode({
    identifier,
    name: content.identity.name,
    id: content.identity.id,
    amount,
    equippedLocation: null,
    attuned: false,
    adorner: null,
    detailsName: "",
    notes: "",
    card: newRecordCard(content, cardPolicy),
  });
  return [appendItemEdit(document, node)];
}

/**
 * Plans extracting one unit of an item's contents (packs): decrements the
 * record (removing it with the last unit), adds the <extract> contents, the
 * <extras> fixed items, the gold, and the selected candidates for the pack's
 * choices. An unset choice is skipped and stays manual. Every appended record
 * is carried; `added` names them so the caller can wear the armor among them
 * (see `extractedArmorToWear`).
 */
export function planExtractItemEdits(
  state: CharacterState,
  document: Dnd5eDocument,
  library: ElementLibrary,
  identifier: string,
  /** Chosen candidate id per choice label. */
  selections?: Readonly<Record<string, string>>,
  options: ExtractItemOptions = {},
): ExtractItemPlan {
  const cardPolicy = resolveItemCardPolicy(options.cardPolicy);
  const item = state.items.find((i) => i.identifier === identifier);
  if (!item) throw engineError("not-found", `inventory item '${identifier}' not found`);
  const element = effectiveElement(library, item);
  const extract = element?.extract ?? [];
  const extras = element?.extras;
  if (extract.length === 0 && !hasPackExtras(element)) {
    throw engineError("conflict", `Inventory item '${item.name}' cannot be extracted.`);
  }
  const edits: RawEdit[] = [];
  const added: ExtractedItemRecord[] = [];
  const append = (id: string, amount: number): void => {
    edits.push(...appendExtractedItemEdits(document, library, id, amount, cardPolicy, added));
  };
  for (const entry of extract) append(entry.id, entry.amount);
  for (const entry of extras?.items ?? []) append(entry.id, entry.amount);
  for (const choice of extras?.choices ?? []) {
    const chosenId = selections?.[choice.label];
    if (chosenId === undefined) continue;
    const candidate = choice.candidates.find((entry) => entry.id === chosenId);
    if (candidate === undefined) {
      throw engineError("invalid-argument", `'${chosenId}' is not a candidate for ${choice.label}`);
    }
    append(candidate.id, candidate.amount);
  }
  if ((extras?.gold ?? 0) > 0) {
    edits.push(...planAddCoinsEdits(state, document, { gold: extras!.gold }));
  }
  // One unit per extraction: decrement the record, remove it at the last one.
  const node = itemNodeOf(document, identifier);
  if (item.amount > 1) {
    const range = attrValueRange(document.raw, node, "amount");
    if (range === null) throw engineError("conflict", `item '${item.name}' has no amount attribute to decrement`);
    edits.push({ start: range.start, end: range.end, replacement: String(item.amount - 1) });
  } else {
    edits.push(removeNodeEdit(document.raw, node));
  }
  return { edits, added };
}

/**
 * The extracted records a pack wears by default, in the order to try them:
 * body armor first, then shields, each with its location key. Only armor-type
 * records qualify; weapons and other gear stay carried.
 */
export function extractedArmorToWear(
  library: ElementLibrary,
  added: readonly ExtractedItemRecord[],
): Array<{ identifier: string; location: string }> {
  const wearable = added.flatMap((record) => {
    const base = elementById(library, record.baseId);
    if (base?.identity.type !== "Armor") return [];
    const location = equipLocationsFor(base)[0];
    return location === undefined ? [] : [{ identifier: record.identifier, location }];
  });
  const rank = (location: string): number => (location === "armor" ? 0 : 1);
  return wearable.sort((a, b) => rank(a.location) - rank(b.location));
}

/**
 * True when nothing occupies the location key in `state` (a two-handed weapon
 * fills both hands). An unpacked item only takes a free location; it never
 * evicts what the character already wears or holds.
 */
export function isEquipLocationFree(state: CharacterState, location: string): boolean {
  return isSlotFree(state, location);
}
