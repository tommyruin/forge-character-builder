import type { ElementLibrary } from "../content/library.js";
import type { ParsedElement } from "../content/parser.js";
import type { CharacterState, RegisteredElement } from "../character/state.js";

/**
 * Feature spell casters: the spells a feat or trait gives outside any
 * spellcasting feature.
 *
 * Magic Initiate, Fey-Touched, Ritual Caster, the High Elf cantrip, the
 * Tiefling's Infernal Legacy and the spell-granting eldritch invocations all
 * hang their spell rules off an ordinary feature element with no
 * `<spellcasting>` block anywhere above them, so they never reach a caster
 * block and never reached the spell pages. Both shapes count:
 *
 * - `<select type="Spell">` wrappers the player resolved, and
 * - `<grant type="Spell">` targets with **no** `spellcasting` attribute —
 *   Fey-Touched's Misty Step, Armor of Shadows' Mage Armor, the Tiefling's
 *   Thaumaturgy. A grant that names a spellcasting target belongs to that
 *   caster instead (`alwaysPreparedSets` in spelllist.ts owns those).
 *
 * Everything under one feature shares a banner, so a feat's chosen and granted
 * spells project as a single caster.
 */

/** The abilities a feat sub-feature can nominate for its spells. */
const SPELLCASTING_ABILITIES: readonly string[] = ["Intelligence", "Wisdom", "Charisma"];

/** The allowance derived from prose, when the corpus declares none. */
const DERIVED_USAGE = "1/Long Rest";

/**
 * The allowance for a feature spell cast without a slot and without limit
 * (Armor of Shadows, Fiendish Vigor). It states no count, so nothing that reads
 * a usage as "N/Rest" (the Play tab's free casts, the resource trackers) takes
 * it for a limited allowance.
 */
export const AT_WILL_USAGE = "At will, no slot";

export interface FeatureSpellCaster {
  /** Stable per-character key (`feature:<element id>`). */
  key: string;
  /** The granting element's id. */
  elementId: string;
  /**
   * Display name: the ability sub-feature's sheet `alt`, else the owner's own
   * sheet `alt`, else the element name (see casterName).
   */
  name: string;
  /** Full ability name ("Wisdom"). */
  ability: string;
  /**
   * The free-cast allowance the feature attaches to its levelled spells
   * ("1/Long Rest"), or null when the feature grants no slotless casting.
   */
  usage: string | null;
  /**
   * Whether the feature's text also lets its levelled spells be cast with the
   * character's own spell slots (2024 Magic Initiate: "You can also cast the
   * spell using any spell slots you have"). When it does, a class caster
   * preparing the same spell gains nothing; the 2014 feat says no such thing,
   * so a 2014 Druid who prepares its Magic Initiate spell gains slot casting.
   */
  castsWithSlots: boolean;
  /** Cantrip ids, in registration order. */
  cantripIds: string[];
  /** Levelled spell ids, in registration order. */
  spellIds: string[];
}

/** The element a node stands for: its own id, or the id a wrapper registered. */
function nodeElementId(node: RegisteredElement): string {
  if (node.id !== undefined && node.id !== "") return node.id;
  return node.registered ?? "";
}

/** The spell element's level, from its `level` setter. */
function spellLevel(spell: ParsedElement): number {
  return Number.parseInt(spell.setters.find((setter) => setter.name === "level")?.value ?? "0", 10) || 0;
}

/** The first `usage` any of the element's `<sheet>` entries declares. */
export function declaredUsage(element: ParsedElement | undefined): string | null {
  const usage = element?.sheets.find((sheet) => sheet.usage !== undefined && sheet.usage !== "")?.usage;
  return usage === undefined || usage === "" ? null : usage;
}

/** An element's prose as plain lower-case text. */
function plainText(element: ParsedElement | undefined): string {
  return (element?.descriptionXml ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").toLowerCase();
}

/**
 * Whether the feature's own text promises a free cast that recharges on a long
 * rest. Magic Initiate ("cast it once without a spell slot ... when you finish
 * a Long Rest") and Fey-Touched ("without expending a spell slot ... until you
 * finish a Long Rest") both say so; Armor of Shadows casts Mage Armor without a
 * slot but never mentions a rest, so it is at-will (promisesAtWillCast).
 */
export function promisesFreeCastPerLongRest(element: ParsedElement | undefined): boolean {
  const text = plainText(element);
  // The 2014 Magic Initiate options word it without slots: "Once you cast it,
  // you must finish a long rest before you can cast it again."
  if (/once you cast it, you must finish a long rest before you can cast it again/.test(text)) return true;
  if (!/without (expending )?a spell slot/.test(text)) return false;
  return text.includes("long rest");
}

/** Wording that limits a slotless cast: a rest, a count, or a cost in points. */
const CAST_LIMIT = /\b(?:rest|once|twice|times|per day|dawn|regain|uses?|(?:focus|ki|sorcery) points?)\b/;

/**
 * Whether the feature's own text lets its spell be cast without a slot as often
 * as the character likes. The 2014 invocations say so outright ("cast mage
 * armor on yourself at will, without expending a spell slot"); the 2024 ones
 * just say "without expending a spell slot" and name no limit. A slotless cast
 * that names any rest, count or point cost is not at-will.
 */
export function promisesAtWillCast(element: ParsedElement | undefined): boolean {
  const text = plainText(element);
  if (!/without (expending )?a spell slot/.test(text)) return false;
  return /\bat will\b/.test(text) || !CAST_LIMIT.test(text);
}

/**
 * The free-cast allowance for a feature's levelled spells. The corpus's own
 * `<sheet usage="...">` wins wherever it declares one (Ritual Caster's ability
 * sub-features carry `usage="1/Long Rest"`); otherwise the feature's prose is
 * read for the same promise, since most feat chains state it only in text.
 */
function featureUsage(
  ancestor: ParsedElement,
  abilityElement: ParsedElement | undefined,
): string | null {
  const declared = declaredUsage(abilityElement) ?? declaredUsage(ancestor);
  if (declared !== null) return declared;
  if (promisesFreeCastPerLongRest(ancestor)) return DERIVED_USAGE;
  return promisesAtWillCast(ancestor) ? AT_WILL_USAGE : null;
}

/**
 * The ability nominated by a sibling of the spell rules: Magic Initiate's 27
 * PHB24 sub-features carry no setters at all, and are told apart only by their
 * identity name ("Intelligence" / "Wisdom" / "Charisma").
 */
function abilitySibling(
  library: ElementLibrary,
  siblings: readonly RegisteredElement[],
): ParsedElement | null {
  for (const sibling of siblings) {
    const element = library.byId.get(nodeElementId(sibling));
    if (element === undefined) continue;
    if (SPELLCASTING_ABILITIES.includes(element.identity.name)) return element;
  }
  return null;
}

/** Every ability a feature may declare in its `spellcasting ability` setter. */
const DECLARABLE_ABILITIES: readonly string[] = [
  "Strength",
  "Dexterity",
  "Constitution",
  "Intelligence",
  "Wisdom",
  "Charisma",
];

/**
 * The ability a feature declares in its `spellcasting ability` setter: the
 * structured form of what book content says in prose. Custom features use it,
 * so their casting ability never depends on how a sentence is worded.
 */
function declaredAbility(element: ParsedElement): string | null {
  const value = element.setters.find((setter) => setter.name === "spellcasting ability")?.value.trim().toLowerCase();
  return DECLARABLE_ABILITIES.find((ability) => ability.toLowerCase() === value) ?? null;
}

/**
 * The ability a feature states in its own text, when the sentence that names
 * its spellcasting ability names exactly one: the 2014 Magic Initiate options
 * ("Spellcasting ability: Intelligence."), racial casting ("Charisma is your
 * spellcasting ability for these spells.", the High Elf's "... for it") and
 * feats ("... using Wisdom as your spellcasting ability"). A sentence offering
 * a choice ("Intelligence, Wisdom, or Charisma is ...") names none; the
 * choice is a sub-feature (abilitySibling).
 */
function statedAbility(element: ParsedElement): string | null {
  const texts = [...element.sheets.flatMap((sheet) => sheet.descriptions.map((entry) => entry.text)), element.descriptionXml ?? ""];
  for (const raw of texts) {
    const sentences = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").split(/(?<=[.!?])\s+/);
    for (const sentence of sentences) {
      if (!/spellcasting ability/i.test(sentence)) continue;
      const named = SPELLCASTING_ABILITIES.filter((ability) => new RegExp(`\\b${ability}\\b`, "i").test(sentence));
      if (named.length === 1) return named[0]!;
    }
  }
  return null;
}

/** A statement that the feature's spells may also be cast with the character's own slots. */
const SLOT_CASTING = /\bcan also cast [^.]{0,60}?\busing (?:any )?spell slots you have\b/;

/** Whether any of the elements' prose or sheet text says their spells also take the character's slots. */
function statesSlotCasting(elements: ReadonlyArray<ParsedElement | undefined>): boolean {
  return elements.some((element) => {
    if (element === undefined) return false;
    const texts = [element.descriptionXml ?? "", ...element.sheets.flatMap((sheet) => sheet.descriptions.map((entry) => entry.text))];
    return texts.some((text) => SLOT_CASTING.test(text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").toLowerCase()));
  });
}

/** The first `<sheet alt>` the element declares, if any. */
function sheetAlt(element: ParsedElement | undefined): string | null {
  const alt = element?.sheets.find((sheet) => sheet.alt !== undefined && sheet.alt.trim() !== "")?.alt;
  return alt === undefined ? null : alt.trim();
}

/**
 * The banner a feature caster prints under, when no sheet `alt` names it. An
 * option named for its ability ("Charisma", the 2024 species' spellcasting
 * ability choices) says nothing on a banner, whatever its type, so the element
 * it was chosen under names the caster instead. A feat's chosen sub-feature is
 * named for its option alone ("Wizard"), which on a sheet reads as the class;
 * it is qualified by its feat ("Magic Initiate (Wizard)"), the way the 2024
 * sub-features name themselves.
 */
function casterName(ownerElement: ParsedElement, parentElement: ParsedElement | undefined): string {
  const name = ownerElement.identity.name;
  if (SPELLCASTING_ABILITIES.includes(name) && parentElement !== undefined) return parentElement.identity.name;
  if (ownerElement.identity.type !== "Feat Feature" || parentElement?.identity.type !== "Feat") return name;
  return name.includes(parentElement.identity.name) ? name : `${parentElement.identity.name} (${name})`;
}

/** The first class caster's ability, used when the feature nominates none. */
function fallbackAbility(state: CharacterState): string {
  const ability = state.magic?.casters[0]?.ability ?? "";
  return SPELLCASTING_ABILITIES.includes(ability) ? ability : "Intelligence";
}

/**
 * Whether the granting element hands this spell out with no caster attached.
 * A grant naming a `spellcasting` target is that caster's always-prepared
 * spell, not a feature caster's.
 */
function isCasterLessGrant(owner: ParsedElement, spellId: string): boolean {
  let found = false;
  for (const rule of owner.rules) {
    if (rule.kind !== "grant" || rule.type !== "Spell" || rule.id !== spellId) continue;
    if (rule.spellcasting !== undefined) return false;
    found = true;
  }
  return found;
}

/**
 * The character's feature spell casters, in registration order.
 *
 * A spell counts when it has no spellcasting feature anywhere above it and
 * sits under a feature element that resolves in the library; spells are
 * grouped by that nearest ancestor element.
 */
export function featureSpellCasters(
  state: CharacterState,
  library: ElementLibrary,
): FeatureSpellCaster[] {
  const byElement = new Map<string, FeatureSpellCaster>();
  const order: string[] = [];

  const casterFor = (
    owner: RegisteredElement,
    ownerElement: ParsedElement,
    parentElement: ParsedElement | undefined,
  ): FeatureSpellCaster => {
    const ownerId = ownerElement.identity.id;
    let caster = byElement.get(ownerId);
    if (caster === undefined) {
      const nominated = abilitySibling(library, owner.children);
      caster = {
        key: `feature:${ownerId}`,
        elementId: ownerId,
        // A nominated ability sub-feature's alt names the feat ("Magic
        // Initiate (Cleric)"); otherwise the owner's own alt does — the 2024
        // species' ability choices are elements named "Charisma" that carry
        // `<sheet alt="Fiendish Legacy (Infernal)">`.
        name: sheetAlt(nominated ?? undefined) ?? sheetAlt(ownerElement) ?? casterName(ownerElement, parentElement),
        ability: nominated?.identity.name
          ?? (SPELLCASTING_ABILITIES.includes(ownerElement.identity.name) ? ownerElement.identity.name : null)
          ?? declaredAbility(ownerElement)
          ?? statedAbility(ownerElement)
          ?? fallbackAbility(state),
        usage: featureUsage(ownerElement, nominated ?? undefined),
        // An ability choice (the 2024 species' "Charisma") states it on its
        // sheet text, the trait it was chosen under in its prose.
        castsWithSlots: statesSlotCasting([
          ownerElement,
          nominated ?? undefined,
          SPELLCASTING_ABILITIES.includes(ownerElement.identity.name) ? parentElement : undefined,
        ]),
        cantripIds: [],
        spellIds: [],
      };
      byElement.set(ownerId, caster);
      order.push(ownerId);
    }
    return caster;
  };

  const collect = (caster: FeatureSpellCaster, spell: ParsedElement): void => {
    const bucket = spellLevel(spell) === 0 ? caster.cantripIds : caster.spellIds;
    if (!bucket.includes(spell.identity.id)) bucket.push(spell.identity.id);
  };

  const walk = (
    nodes: readonly RegisteredElement[],
    underSpellcasting: boolean,
    owner: RegisteredElement | null,
    ownerParent: RegisteredElement | null,
  ): void => {
    for (const node of nodes) {
      const elementId = nodeElementId(node);
      const element = elementId === "" ? undefined : library.byId.get(elementId);
      const nextUnderSpellcasting = underSpellcasting || element?.spellcasting !== undefined;
      const ownerElement = owner === null ? undefined : library.byId.get(nodeElementId(owner));
      const parentElement = ownerParent === null ? undefined : library.byId.get(nodeElementId(ownerParent));
      if (!nextUnderSpellcasting && node.type === "Spell" && owner !== null && ownerElement !== undefined) {
        // A wrapper carries its selection in `registered` and has an empty id;
        // a granted spell is an element node with the spell's own id.
        const isWrapper = node.requiredLevel !== undefined && (node.id === undefined || node.id === "");
        const selected = node.registered ?? "";
        if (isWrapper && selected !== "") {
          const spell = library.byId.get(selected);
          if (spell !== undefined) collect(casterFor(owner, ownerElement, parentElement), spell);
        } else if (!isWrapper && element !== undefined && isCasterLessGrant(ownerElement, elementId)) {
          collect(casterFor(owner, ownerElement, parentElement), element);
        }
      }
      // Spell nodes never own a group, so the nearest feature above a spell is
      // the one that granted it.
      const ownsGroup = element !== undefined && node.type !== "Spell";
      walk(node.children, nextUnderSpellcasting, ownsGroup ? node : owner, ownsGroup ? owner : ownerParent);
    }
  };
  walk(state.elements, false, null, null);

  return order.map((id) => byElement.get(id)!);
}
