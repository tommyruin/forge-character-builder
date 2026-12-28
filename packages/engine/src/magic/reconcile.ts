import { isContentAllowedForCharacter } from "../content/access.js";
import type { ElementLibrary } from "../content/library.js";
import type { CharacterState } from "../character/state.js";
import type { Dnd5eDocument } from "../dnd5e/document.js";
import { casterOwnSpellLevel, escapeXml, type RawEdit } from "../selection/selection.js";
import { isSpellcastingExtension, type ParsedElement } from "../content/parser.js";
import { companionBaseProficiency, multiclassSlotProgression } from "../statistics/calculator.js";
import { spellInfo, canonicalSourceRank, alwaysPreparedSets, casterSpellLevelCap, fullCasterList } from "./spelllist.js";
import { applySpellRiders, damageWithBonus, signed, ATTACK_ROLL_RIDER_IDS } from "./spell-riders.js";
import { damageSlotScaling } from "../play/spell-healing.js";
import { ordinal, structuredSpellMechanics, type StructuredSpellRows } from "./structured-spell.js";
import { spellDisplayName } from "./spell-aliases.js";
import { featureSpellCasters } from "./feature-casters.js";
import { casterModifier } from "./caster-modifiers.js";
import {
  classCasterRows,
  dmGrantHolders,
  grantedCasterIdentifier,
  partitionAdditionalGrants,
  GRANTED_CASTER_NAME,
} from "./dto.js";
import { additionalSpellPool, isDmGrantSource, isGeneratedSpellProxyId } from "./granted-spells.js";
import type { MagicAdditionalSpell, MagicCasterBlock, MagicSpellEntry, MagicState } from "./state.js";

/**
 * Magic reconciliation + companion/attack-option projections.
 *
 * `reconcileMagic` re-derives the magic region state from the character's
 * spell rules after registration-changing operations and plans a region edit
 * when the serialized block no longer matches (delevel, selection changes).
 */

export interface CompanionAbilityDto {
  name: string;
  score: number;
  modifier: number;
}

export interface CompanionFeatureDto {
  id: string;
  name: string;
  type: string;
  /** The feature's rules text, flattened from its content description. */
  description: string;
}

export interface CompanionDto {
  elementId: string | null;
  name: string;
  build: string;
  size: string;
  creatureType: string;
  alignment: string;
  challenge: string;
  proficiency: number;
  armorClass: number;
  armorClassText: string;
  maxHp: number;
  hitPointsText: string;
  initiative: number;
  speed: number;
  speedFly: number;
  speedClimb: number;
  speedSwim: number;
  speedBurrow: number;
  speedText: string;
  attackBonus: number;
  damageBonus: number;
  senses: string;
  languages: string;
  skills: string;
  savingThrows: string;
  damageVulnerabilities: string;
  damageResistances: string;
  damageImmunities: string;
  conditionVulnerabilities: string;
  conditionResistances: string;
  conditionImmunities: string;
  abilities: CompanionAbilityDto[];
  traits: CompanionFeatureDto[];
  actions: CompanionFeatureDto[];
  reactions: CompanionFeatureDto[];
  source: string;
  /** The creature's own name ("Owl"), independent of a user-given name. */
  kind: string;
  /** The feature that granted the companion ("Find Familiar"), when known. */
  owner: string;
  /** Base64 portrait bytes, empty when the companion has none. */
  portrait: string;
}

const ABILITIES = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"] as const;

function abilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

function leadingNumber(text: string): number {
  const match = /^\s*(\d+)/.exec(text);
  return match ? Number.parseInt(match[1]!, 10) : 0;
}

function setterText(element: { setters: { name: string; value: string }[] }, name: string): string {
  return element.setters.find((setter) => setter.name === name)?.value ?? "";
}

/**
 * The companion's passive Perception from its statistics: 10 + its Wisdom
 * modifier + its Perception proficiency + its Perception misc pool + any
 * passive bonus. Undefined when no rule gives the companion a Perception
 * figure, so its stat block's own number stands.
 */
function companionPassivePerception(statistics: Readonly<Record<string, number>>): number | undefined {
  const wisdom = statistics["companion:wisdom:modifier"];
  const parts = ["companion:perception:proficiency", "companion:perception:misc", "companion:perception:passive"]
    .map((key) => statistics[key]);
  if (wisdom === undefined || parts.every((value) => value === undefined)) return undefined;
  return parts.reduce<number>((total, value) => total + (value ?? 0), 10 + wisdom);
}

/** "Passive Perception 12" with a plain number, not a formula such as "10 plus PB×2". */
const PASSIVE_PERCEPTION = /(passive perception\s+)(\d+)(?=\s*(?:[;,.)]|$))/i;

/**
 * The stat block's senses with its passive Perception following the
 * companion's statistics, which carry what its owner adds (a Primal
 * Companion's Primal Bond). The text stands as written when the statistics
 * give no figure, when it states a formula, or when the figure is below the
 * printed one: then the statistics miss something the block counts, such as
 * a familiar's expertise no rule models.
 */
function companionSenses(text: string, statistics: Readonly<Record<string, number>>): string {
  const passive = companionPassivePerception(statistics);
  if (passive === undefined) return text;
  return text.replace(PASSIVE_PERCEPTION, (whole, label: string, printed: string) =>
    passive > Number.parseInt(printed, 10) ? `${label}${passive}` : whole);
}

/** Flattens a content description to the plain rules text a sheet can lay out. */
function descriptionText(xml: string | undefined): string {
  if (xml === undefined) return "";
  return xml
    .replace(/<\/(?:p|div|li)>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function featureDtos(library: ElementLibrary, ids: string[]): CompanionFeatureDto[] {
  const features: CompanionFeatureDto[] = [];
  for (const id of ids) {
    const element = library.byId.get(id);
    if (element === undefined) continue;
    features.push({
      id,
      name: element.identity.name,
      type: element.identity.type,
      description: descriptionText(element.descriptionXml),
    });
  }
  return features;
}

/** The name of the rule that registered the companion, e.g. "Find Familiar". */
function companionOwner(state: CharacterState, elementId: string): string {
  let owner = "";
  const walk = (nodes: CharacterState["elements"]): void => {
    for (const node of nodes) {
      if (owner === "" && node.type === "Companion" && (node.registered ?? "") === elementId) {
        owner = node.name;
      }
      walk(node.children);
    }
  };
  walk(state.elements);
  return owner;
}

/** The companion projection (pinned Steel Defender shape). */
export function buildCompanionDto(
  state: CharacterState,
  library: ElementLibrary,
  statistics: Readonly<Record<string, number>>,
): CompanionDto | null {
  const element = state.sum.elements.find((candidate) => candidate.type === "Companion");
  if (element === undefined) return null;
  const definition = library.byId.get(element.id);
  if (definition === undefined) return null;

  const size = setterText(definition, "size");
  const creatureType = setterText(definition, "type");
  const alignment = setterText(definition, "alignment");
  const armorClassText = setterText(definition, "ac");
  const hitPointsText = setterText(definition, "hp");
  const speedText = setterText(definition, "speed");
  const abilityScore = (name: string): number => {
    const setter = definition.setters.find((candidate) => candidate.name === name.toLowerCase());
    const score = Number.parseInt(setter?.value ?? "", 10);
    return Number.isFinite(score) ? score : (state.companion.attributes[name.toLowerCase() as keyof typeof state.companion.attributes] ?? 0);
  };
  const abilities: CompanionAbilityDto[] = ABILITIES.map((name) => ({
    name,
    score: abilityScore(name),
    modifier: abilityModifier(abilityScore(name)),
  }));
  const splitIds = (text: string): string[] => text.split(",").map((id) => id.trim()).filter((id) => id !== "");

  const statAc = statistics["companion:ac"] ?? 0;
  const statSpeed = statistics["companion:speed"] ?? 0;
  // A creature that only swims has "swim 40 ft." and no statistic to match.
  const speedBy = (mode: string): number =>
    statistics[`companion:speed:${mode}`] || Number(new RegExp(`\\b${mode} (\\d+)`, "i").exec(speedText)?.[1] ?? 0);

  return {
    elementId: element.id,
    name: state.companion.name !== "" ? state.companion.name : definition.identity.name,
    build: `${size} ${creatureType.toLowerCase()}, ${alignment}`.replace(/,\s*$/, ""),
    size,
    creatureType,
    alignment,
    challenge: setterText(definition, "challenge"),
    // The statistic starts from the stat block's own bonus and carries the
    // content's rules; the block's bonus stands in when a caller has none.
    proficiency: statistics["companion:proficiency"] ?? companionBaseProficiency(definition),
    armorClass: statAc > 0 ? statAc : leadingNumber(armorClassText),
    armorClassText,
    maxHp: statistics["companion:hp:max"] ?? 0,
    hitPointsText,
    initiative: (statistics["companion:dexterity:modifier"] ?? 0) +
      (statistics["companion:initiative"] ?? 0) +
      (statistics["companion:initiative:misc"] ?? 0),
    speed: statSpeed > 0 ? statSpeed : leadingNumber(speedText),
    speedFly: speedBy("fly"),
    speedClimb: speedBy("climb"),
    speedSwim: speedBy("swim"),
    speedBurrow: speedBy("burrow"),
    speedText,
    attackBonus: statistics["companion:attack"] ?? 0,
    damageBonus: statistics["companion:damage"] ?? 0,
    senses: companionSenses(setterText(definition, "senses"), statistics),
    languages: setterText(definition, "languages"),
    skills: setterText(definition, "skills"),
    savingThrows: setterText(definition, "saves"),
    damageVulnerabilities: setterText(definition, "vulnerabilities"),
    damageResistances: setterText(definition, "resistances"),
    damageImmunities: setterText(definition, "immunities"),
    conditionVulnerabilities: setterText(definition, "conditionVulnerabilities"),
    conditionResistances: setterText(definition, "conditionResistances"),
    conditionImmunities: setterText(definition, "conditionImmunities"),
    abilities,
    traits: featureDtos(library, splitIds(setterText(definition, "traits"))),
    actions: featureDtos(library, splitIds(setterText(definition, "actions"))),
    reactions: featureDtos(library, splitIds(setterText(definition, "reactions"))),
    source: definition.identity.source,
    kind: definition.identity.name,
    owner: companionOwner(state, element.id),
    portrait: state.portrait.companion,
  };
}

export interface MagicAttackCasterOptionDto {
  identifier: string;
  name: string;
  ability: string;
  attackModifier: number;
  computation: {
    attackBonusContributions: { label: string; value: number }[];
    appliedModifiers: { id: string; name: string; field: string; effect: string }[];
    sourceNotes: string[];
    attackCount: number;
    isPerHit: boolean;
  };
}

export interface MagicAttackSpellOptionDto {
  casterIdentifier: string;
  casterName: string;
  spellId: string;
  spellName: string;
  level: number;
  range: string;
  bonus: string;
  damage: string;
  description: string;
  warning: string | null;
  beamCount: number;
  computation: MagicAttackCasterOptionDto["computation"];
}

export interface MagicAttackOptionsDto {
  casters: MagicAttackCasterOptionDto[];
  spells: MagicAttackSpellOptionDto[];
}

const ABILITY_ABBR: Readonly<Record<string, string>> = {
  Strength: "STR",
  Dexterity: "DEX",
  Constitution: "CON",
  Intelligence: "INT",
  Wisdom: "WIS",
  Charisma: "CHA",
};

/** Ray-count words for the source-note phrasing (e.g. spells reading "three rays"). */
const RAY_COUNT_WORDS: Record<number, string> = {
  1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten",
};

/** The inverse of RAY_COUNT_WORDS, for reading counts back out of spell text. */
const COUNT_WORD_VALUES: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

function textOf(descriptionXml: string | undefined): string {
  if (descriptionXml === undefined) return "";
  return descriptionXml
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The highest damage die a cantrip upgrade has unlocked at `level`.
 *
 * Every tier lives in one sentence, and the printings word it differently: 2014 reads
 * "when you reach 5th level (2d10), 11th level (3d10)", 2024 reads "when you reach
 * levels 5 (2d10), 11 (3d10)". Anchor on the upgrade clause once, then read tiers out of
 * that clause alone so an unrelated "3rd level (2d6)" elsewhere cannot pose as a tier.
 * Toll the Dead "increases by one die" and lists both dice per tier ("2d8 or 2d12"),
 * so a tier keeps the die size of the damage it scales.
 */
function scaledDamageDice(text: string, dice: string, level: number): string {
  const anchor = /increases by (?:\d+d\d+|one die) when you reach/.exec(text);
  if (anchor === null) return dice;
  const rest = text.slice(anchor.index + anchor[0].length);
  const stop = rest.indexOf(".");
  const clause = stop === -1 ? rest : rest.slice(0, stop);
  const tiers = /(\d+)(?:st|nd|rd|th)?(?: level)?\s*\((\d+d\d+(?: or \d+d\d+)*)\)/g;
  const die = dice.slice(dice.indexOf("d"));
  let scaled = dice;
  let bestLevel = -1;
  for (const match of clause.matchAll(tiers)) {
    const at = Number.parseInt(match[1]!, 10);
    if (at <= level && at > bestLevel) {
      const options = match[2]!.split(" or ");
      bestLevel = at;
      scaled = options.find((option) => option.slice(option.indexOf("d")) === die) ?? options[0]!;
    }
  }
  return scaled;
}

/**
 * The beam count a character-level cantrip upgrade has unlocked (Eldritch Blast).
 * Covers both printings: "two beams at 5th level" and "two beams at level 5".
 */
function scaledBeamCount(text: string, level: number): number {
  const tiers =
    /(one|two|three|four|five|six|seven|eight|nine|ten) beams? at (?:level )?(\d+)(?:st|nd|rd|th)?(?: level)?/g;
  let count = 1;
  let bestLevel = -1;
  for (const match of text.matchAll(tiers)) {
    const at = Number.parseInt(match[2]!, 10);
    if (at <= level && at > bestLevel) {
      bestLevel = at;
      count = COUNT_WORD_VALUES[match[1]!] ?? 1;
    }
  }
  return count;
}

/**
 * The sentence "Make a ranged spell attack" in every printing's casing and count,
 * and the 2024 "Make a ranged attack roll against the target" (Sorcerous Burst).
 */
const SPELL_ATTACK_GATE = /\bmake (?:a|one|up to \w+) (?:ranged|melee) (?:spell attacks?|attack rolls?)\b/i;

/** The ability a saving-throw spell names: "must succeed on a Wisdom saving throw". */
const SPELL_SAVE = /\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw\b/i;

/** "taking 8d6 Fire damage on a failed save or half as much damage on a successful one". */
const HALF_ON_SUCCESS = /\bhalf (?:as )?much damage\b|\bhalf (?:the )?damage on a success/i;

/** The same in a sentence of its own: "On a successful save, it takes half as much damage and isn't blinded". */
const HALF_ON_SUCCESS_AFTER =
  /\b(?:on a success(?:ful (?:save|saving throw))?|succeeds on (?:its|the|this) sav(?:e|ing throw))\b[^.]*\bhalf\b[^.]*\bdamage\b/i;

/** A sentence that says what failing the save does. */
const FAILED_SAVE =
  /\bon (?:a )?fail(?:ed (?:save|saving throw)|ure)\b|\bif (?:it|the target|a creature) fails (?:the|this) sav(?:e|ing throw)\b|\bunless the saving throw is successful\b/i;

/** The word count of a spell's projectiles, tolerant of adjectives between count and noun. */
const PROJECTILE_COUNT =
  /\byou (?:create|hurl) (one|two|three|four|five|six|seven|eight|nine|ten)(?: [\w-]+,?){0,6}? (rays?|beams?|darts?)\b/i;

/**
 * Upcast projectiles: "one additional ray for each spell slot level above 2".
 * A clause may sit between the noun and "for each" ("one more dart, and the
 * royalty component increases by 1 gp, for each slot level above 1st").
 */
const PROJECTILE_UPCAST =
  /\bone (?:additional|more) (ray|beam|dart|missile)[^.]{0,80}?\bfor (?:each|every) (?:spell )?slot level above (\d+)(?:st|nd|rd|th)?/i;

/** Any dice-plus-type damage clause, for spotting secondary damage sentences. */
const DAMAGE_CLAUSE = /\b\d+d\d+(?: ?\+ ?\d+d\d+)?(?: (?:[\w-]+ )?[\w-]+)? damage\b/gi;

/**
 * A dice rider on the damage with no "NdN ... damage" clause of its own: "you
 * can roll another d8, and add it to the damage", and the cap that follows it,
 * "the number of these d8s you can add to the spell's damage". Adding a modifier
 * ("add your spellcasting ability modifier to the damage") is not a rider.
 */
const DICE_RIDER = /\broll another d\d+\b|\badd (?:(?:it|them|\d+d\d+) )?to the (?:spell's )?damage\b/gi;

interface PrimaryDamage {
  dice: string;
  type: string;
  /** Damage of another type the same hit deals, " + 4d6 radiant"; empty for one type. */
  further: string;
  /** The matched span, so the same clause is not re-reported as secondary damage. */
  start: number;
  end: number;
  addsSpellcastingModifier: boolean;
}

/**
 * A damage type as the printings write it: one or two words ("fire",
 * "nonmagical bludgeoning"), a pair to pick from ("radiant or necrotic"), or a
 * longer list to pick from ("acid, cold, fire, lightning, or thunder").
 */
const DAMAGE_TYPE = String.raw`(?:[\w-]+, ){2,}or [\w-]+|[\w-]+ or [\w-]+|(?:[\w-]+ )?[\w-]+`;
const damageTypeName = (type: string): string => (type.includes(",") ? "(chosen type)" : type);

/**
 * The second half of a hit that deals two types at once: "takes 4d6 fire damage
 * and 4d6 radiant damage". Damage that comes later ("and 2d4 acid damage at the
 * end of its next turn") is not part of the hit.
 */
const FURTHER_DAMAGE = new RegExp(
  String.raw`^,? (?:and|plus|as well as) (\d+d\d+) (${DAMAGE_TYPE}) damage\b(?! at the (?:start|end) of)`,
  "i",
);
const TAKES_DAMAGE = new RegExp(String.raw`\btakes (\d+d\d+(?: ?\+ ?\d+d\d+)?)(?: (${DAMAGE_TYPE}))? damage\b`, "i");
const FAILED_SAVE_DAMAGE = new RegExp(
  String.raw`\b(?:takes|taking|(?<!\byou )take) (\d+d\d+(?: ?\+ ?\d+d\d+)?(?: ?\+ ?\d+\b)?)(?: points of)?(?: (${DAMAGE_TYPE}))? damage\b`,
  "i",
);

/**
 * The per-hit damage clause. The printings phrase the subject many ways ("the
 * target takes", "it takes", "a missile deals", "takes Fire damage equal to"),
 * so the shapes are matched independently and the earliest wins. Saving-throw
 * spells also say "or take 1d6 Psychic damage", "taking 8d6 Fire damage" and
 * "takes 10d6 + 40 Force damage"; `saving` admits those forms without touching
 * the attack-roll reading. "You take" is refused there: that is damage the
 * caster takes (Contact Other Plane), not the target.
 */
function primaryDamage(text: string, saving = false): PrimaryDamage | null {
  const candidates: PrimaryDamage[] = [];
  const equalTo = /\btakes ((?:[\w-]+ )?[\w-]+) damage equal to (\d+d\d+)( (?:\+|plus) your spellcasting ability modifier)?/i.exec(text);
  if (equalTo !== null) {
    candidates.push({
      dice: equalTo[2]!,
      type: equalTo[1]!,
      further: "",
      start: equalTo.index,
      end: equalTo.index + equalTo[0].length,
      addsSpellcastingModifier: equalTo[3] !== undefined,
    });
  }
  const takes = (saving ? FAILED_SAVE_DAMAGE : TAKES_DAMAGE).exec(text);
  if (takes !== null) {
    const end = takes.index + takes[0].length;
    const after = text.slice(end);
    const chosen = /^ of (?:(?:the|a) type you cho(?:o)?se|the chosen type|the spirit[’']s type)/i.test(after);
    const further = FURTHER_DAMAGE.exec(after);
    candidates.push({
      dice: takes[1]!.replace(/\s+/g, ""),
      type: takes[2] === undefined ? (chosen ? "(chosen type)" : "") : damageTypeName(takes[2]),
      further: further === null ? "" : ` + ${further[1]!} ${damageTypeName(further[2]!)}`,
      start: takes.index,
      end: end + (further?.[0].length ?? 0),
      addsSpellcastingModifier: false,
    });
  }
  const deals = /\bdeals (\d+d\d+) ((?:[\w-]+ )?[\w-]+) damage\b/i.exec(text);
  if (deals !== null) {
    candidates.push({
      dice: deals[1]!,
      type: deals[2]!,
      further: "",
      start: deals.index,
      end: deals.index + deals[0].length,
      addsSpellcastingModifier: false,
    });
  }
  candidates.sort((left, right) => left.start - right.start);
  return candidates[0] ?? null;
}

/** The damage as a row shows it, "4d6 fire + 4d6 radiant", with a cantrip's dice for the level. */
function damageTextOf(text: string, damage: PrimaryDamage, level: number): string {
  const dice = /^\d+d\d+$/.test(damage.dice) ? scaledDamageDice(text, damage.dice, level) : damage.dice;
  return `${damage.type === "" ? dice : `${dice} ${damage.type}`}${damage.further}`;
}

/** The sentence containing `index`, trimmed to its full stop. */
function sentenceAt(text: string, index: number): string {
  const before = text.lastIndexOf(". ", index);
  const start = before === -1 ? 0 : before + 2;
  const after = text.indexOf(".", index);
  const end = after === -1 ? text.length : after + 1;
  return text.slice(start, end).trim();
}

/**
 * Damage clauses outside the primary hit, and dice riders outside the primary
 * hit's sentence, each sentence quoted once as a note in text order.
 */
function secondaryDamageNotes(text: string, primary: PrimaryDamage | null): string[] {
  const indexes: number[] = [];
  for (const match of text.matchAll(DAMAGE_CLAUSE)) {
    const index = match.index ?? 0;
    if (primary !== null && index >= primary.start && index < primary.end) continue;
    indexes.push(index);
  }
  const primarySentence = primary === null ? null : sentenceAt(text, primary.start);
  for (const match of text.matchAll(DICE_RIDER)) {
    const index = match.index ?? 0;
    if (sentenceAt(text, index) !== primarySentence) indexes.push(index);
  }
  const notes: string[] = [];
  const seen = new Set<string>();
  for (const index of indexes.sort((left, right) => left - right)) {
    const sentence = sentenceAt(text, index);
    if (seen.has(sentence)) continue;
    seen.add(sentence);
    notes.push(`Also in the description: ${sentence}`);
  }
  return notes;
}

export interface SpellAttackParse {
  /** Per-hit damage, e.g. "1d10 fire"; "" when the description has no damage roll. */
  damage: string;
  beamCount: number;
  beamUnit: "beams" | "rays" | "darts" | "attacks";
  /** True when the text adds the caster's spellcasting ability modifier to the damage. */
  addsSpellcastingModifier: boolean;
  /** Decisions the player has to make (upcasting, a missing damage roll). */
  warning: string | null;
  /** Secondary damage sentences, quoted so they stay visible without being applied. */
  notes: string[];
}

/** Parses attack-roll spell data from the spell description (pinned). */
export function parseSpellAttack(descriptionXml: string | undefined, level: number): SpellAttackParse | null {
  const text = textOf(descriptionXml);
  if (!SPELL_ATTACK_GATE.test(text)) return null;
  const primary = primaryDamage(text);
  const damage = primary === null ? "" : damageTextOf(text, primary, level);
  // Slot-driven rays (Scorching Ray) and level-driven beams (Eldritch Blast) are
  // separate rules: take whichever is higher so neither can lower the other.
  const projectiles = PROJECTILE_COUNT.exec(text);
  const rayCount = projectiles ? COUNT_WORD_VALUES[projectiles[1]!.toLowerCase()] ?? 1 : 1;
  const rayUnit = projectiles ? `${projectiles[2]!.toLowerCase().replace(/s$/, "")}s` as "rays" | "beams" | "darts" : "attacks";
  const beams = scaledBeamCount(text, level);
  const beamCount = Math.max(rayCount, beams, 1);
  const beamUnit = beams > rayCount ? "beams" : rayCount > 1 ? rayUnit : "attacks";
  const warnings: string[] = [];
  const upcastProjectiles = PROJECTILE_UPCAST.exec(text);
  if (rayCount > 1 && upcastProjectiles !== null) {
    warnings.push(
      `Higher-level slots create one additional ${upcastProjectiles[1]!.toLowerCase()} per slot level above ${ordinal(Number.parseInt(upcastProjectiles[2]!, 10))}.`,
    );
  }
  const upcastDamage = upcastDamageWarning(text);
  if (upcastDamage !== null) warnings.push(upcastDamage);
  if (damage === "") warnings.push("No damage roll was found in the description; check the spell text.");
  return {
    damage,
    beamCount,
    beamUnit,
    addsSpellcastingModifier: primary?.addsSpellcastingModifier ?? false,
    warning: warnings.length === 0 ? null : warnings.join(" "),
    notes: secondaryDamageNotes(text, primary),
  };
}

/** The upcast damage warning both parsers share, or null when the text has none. */
function upcastDamageWarning(text: string): string | null {
  const scaling = damageSlotScaling(text);
  if (scaling === null) return null;
  const each = scaling.types > 1 ? " to each damage type" : "";
  const step = scaling.every > 1 ? "for every two slot levels" : "per slot level";
  return `Higher-level slots add ${scaling.dice}${each} ${step} above ${ordinal(scaling.above)}.`;
}

export interface SpellSaveParse {
  /** The ability the target saves with, e.g. "Intelligence". */
  ability: string;
  /** Damage on a failed save, e.g. "1d6 Psychic". */
  damage: string;
  /** True when a successful save still takes half the damage. */
  halfOnSuccess: boolean;
  /** True when the text adds the caster's spellcasting ability modifier to the damage. */
  addsSpellcastingModifier: boolean;
  /** Decisions the player has to make (upcasting). */
  warning: string | null;
  /** Secondary damage sentences, quoted so they stay visible without being applied. */
  notes: string[];
}

/**
 * The damage failing one saving throw deals. `from` is where the save has been
 * named and `until` where the text names another one, or ends. The save's own
 * sentence may state it ("or take 1d6 psychic damage", "taking 8d6 Fire
 * damage"); a later one must name the failed save itself, because a sentence
 * about the area or about who is affected may come first.
 */
function failedSaveDamage(text: string, from: number, until: number): { damage: PrimaryDamage; halfOnSuccess: boolean } | null {
  let start = from;
  while (start < until) {
    const stop = text.indexOf(".", start);
    let end = stop === -1 || stop >= until ? until : stop + 1;
    const sentence = text.slice(start, end);
    // The save must explicitly lead to damage, rather than ending an ongoing
    // effect or forcing the target to drop an already-damaging hot object.
    const linked = FAILED_SAVE.test(sentence) ||
      (start === from && /\bor\b[^.]*\btakes?\b|\btaking\b|\bfails (?:the|this) save\b/i.test(sentence));
    // Catapult explicitly connects a failed save to an impact, then defines
    // that impact's damage in the next sentence.
    if (linked && /on a failed save, the object strikes the target/i.test(sentence) &&
        /^\s*when the object strikes something,/i.test(text.slice(end))) {
      const impact = text.indexOf(".", end);
      end = impact === -1 ? until : impact + 1;
    }
    const local = linked ? primaryDamage(text.slice(start, end), true) : null;
    if (local !== null) {
      return {
        damage: { ...local, start: local.start + start, end: local.end + start },
        halfOnSuccess: HALF_ON_SUCCESS.test(text.slice(start, end)) || HALF_ON_SUCCESS_AFTER.test(text.slice(end, until)),
      };
    }
    start = end;
  }
  return null;
}

/**
 * Parses a damaging saving-throw spell (Mind Sliver, Sacred Flame, Fireball)
 * from its description. Only an explicit save/damage clause is projected;
 * multi-effect and deferred-damage spells need a custom row, and weapon-rider
 * cantrips are recognised by id (WEAPON_RIDER_CANTRIPS).
 * The supports tags can only rule a spell out:
 * the 2014 printing tags saves but never damage, so only a spell tagged as
 * healing and not as damaging is refused on its tags.
 */
export function parseSpellSave(
  descriptionXml: string | undefined,
  level: number,
  supports: readonly string[] = [],
): SpellSaveParse | null {
  if (supports.includes("Healing Spell") && !supports.includes("Damaging Spell")) return null;
  const text = textOf(descriptionXml);
  const saves = [...text.matchAll(new RegExp(SPELL_SAVE.source, "gi"))];
  // Do not combine the save for one ray/layer/option with another's damage.
  if (new Set(saves.map((save) => save[1]!.toLowerCase())).size !== 1) return null;
  if (/\b(?:as|when|the next time) you hit\b|\bwhen (?:it|the target) wakes\b|\broll (?:a |1)d8\b/i.test(text)) return null;
  const named = saves[0]![1]!.toLowerCase();
  for (const [index, save] of saves.entries()) {
    // The first save may only frighten, and the same target's repeat of it each
    // turn be the one that hurts. Any other later save is for something else
    // (a building that falls in an earthquake).
    if (index > 0 && !/\bat the (?:start|end) of each of\b/i.test(sentenceAt(text, save.index))) continue;
    const read = failedSaveDamage(text, save.index + save[0].length, saves[index + 1]?.index ?? text.length);
    if (read === null) continue;
    return {
      ability: ABILITIES.find((ability) => ability.toLowerCase() === named) ?? save[1]!,
      damage: damageTextOf(text, read.damage, level),
      halfOnSuccess: read.halfOnSuccess,
      addsSpellcastingModifier: read.damage.addsSpellcastingModifier,
      warning: upcastDamageWarning(text),
      notes: secondaryDamageNotes(text, read.damage),
    };
  }
  return null;
}

/**
 * The attack or the save a spell makes: stated in its setters when it has them,
 * read from its text otherwise. An attack roll wins over a save the same spell
 * also forces (Ice Knife).
 */
export function spellRollRows(
  element: Pick<ParsedElement, "setters" | "descriptionXml" | "supports">,
  characterLevel: number,
  spellLevel: number,
): StructuredSpellRows {
  const structured = structuredSpellMechanics(element, characterLevel, spellLevel);
  if (structured !== null) return structured;
  const attack = parseSpellAttack(element.descriptionXml, characterLevel);
  return { attack, save: attack === null ? parseSpellSave(element.descriptionXml, characterLevel, element.supports) : null };
}

/**
 * Cantrips that turn a weapon into the attack instead of making one of their
 * own (Shillelagh): neither an attack-roll nor a save clause exists to parse,
 * so they are recognised by id. While the spell lasts the weapon attacks and
 * deals damage with the caster's spellcasting ability; `die` is the damage
 * die at a character level (cantrip upgrades follow the character level, as
 * the parsed cantrips do).
 */
interface WeaponRiderCantrip {
  die: (characterLevel: number) => string;
  damageType: string;
  note: string;
}

const WEAPON_RIDER_CANTRIPS: Readonly<Record<string, WeaponRiderCantrip>> = {
  ID_PHB_SPELL_SHILLELAGH: {
    die: () => "1d8",
    damageType: "bludgeoning",
    note: "A club or quarterstaff attack while the spell lasts; a magic weapon's own bonus is not included.",
  },
  ID_WOTC_PHB24_SPELL_SHILLELAGH: {
    die: (level) => (level >= 17 ? "2d6" : level >= 11 ? "1d12" : level >= 5 ? "1d10" : "1d8"),
    damageType: "Bludgeoning",
    note: "A club or quarterstaff attack while the spell lasts; the damage can be Force instead, and a magic weapon's own bonus is not included.",
  },
};

/**
 * The magic attack-option rows: casters and their attacking spells.
 * Attack-roll and damaging saving-throw spells are parsed from the spell
 * descriptions; a save spell's bonus reads "DC 13 INT" in the same column.
 */
export function buildMagicAttackOptions(
  state: CharacterState,
  library: ElementLibrary,
  statistics: Readonly<Record<string, number>>,
  casterIds: ReadonlyMap<string, string>,
): MagicAttackOptionsDto {
  const magic = state.magic;
  const casters: MagicAttackCasterOptionDto[] = [];
  const spells: MagicAttackSpellOptionDto[] = [];
  // Feature spells (Magic Initiate's Fire Bolt) exist without a `<magic>`
  // region, so they are collected before the early return.
  const featureCasters = featureSpellCasters(state, library);
  if (magic === null && featureCasters.length === 0) return { casters, spells };

  const proficiency = statistics["proficiency"] ?? 0;
  const abilityModifier = (ability: string): number => {
    const key = `${ability.toLowerCase()}:modifier`;
    return statistics[key] ?? 0;
  };
  const registered = new Set(state.sum.elements.map((entry) => entry.id));
  const nameOf = (id: string): string | undefined => library.byId.get(id)?.identity.name;
  // DM grants follow the sheet's partition: a class list that already carries
  // one keeps it, the rest gather in the "Additional Spells" sources below.
  // Each one sits on the class caster the spellcasting projection shows it on
  // (`dmGrantHolders` over the same projected lists), so the two cannot drift.
  const classRows = classCasterRows(state, library, statistics);
  const classListIds = new Set(classRows.flatMap((row) => [...row.spellIds]));
  const grantHolders = dmGrantHolders(state, classRows);
  const grantPartition = partitionAdditionalGrants(additionalSpellPool(state, library), classListIds, statistics);
  const onListGrantIds = new Set(grantPartition.onList.map((spell) => spell.id));

  // Caster blocks and feature casters project the same attack rows; only the
  // attack modifier and save DC differ (a feature caster has no per-caster statistics).
  const sources: {
    identifier: string;
    name: string;
    ability: string;
    attackModifier: number;
    saveDc: number;
    spellIds: string[];
  }[] = [];
  // A class caster also casts what its features grant (Draconic Spells'
  // Chromatic Orb), which never enters `<spells>`. A DM grant rides on the
  // caster that holds it and a non-DM `<additional>` entry on the first block,
  // as the Magic tab lists them. A levelled grant waits for a
  // slot of its level: 2014 prepared="true" lists register before they apply.
  const granted = magic === null ? new Map<string, Set<string>>() : alwaysPreparedSets(state, library);
  for (const [index, block] of (magic?.casters ?? []).entries()) {
    const abbr = ABILITY_ABBR[block.ability] ?? block.ability;
    // Its own highest spell level: a combined multiclass table can hold slots
    // above what this class casts.
    const maxSlotLevel = casterSpellLevelCap(state, library, block);
    const grants = [...(granted.get(block.name) ?? [])].filter(
      (id) => (spellInfo(library, id)?.level ?? 0) <= maxSlotLevel,
    );
    const additional = magic!.additional
      .filter((spell) => (isDmGrantSource(spell.source) ? grantHolders.get(spell.id) === block.name : index === 0))
      .map((spell) => spell.id)
      .filter((id) => onListGrantIds.has(id));
    sources.push({
      identifier: casterIds.get(block.name) ?? block.name,
      name: block.name,
      ability: block.ability,
      attackModifier: casterModifier(statistics, block.name, abbr, "attack", proficiency + abilityModifier(block.ability)),
      saveDc: casterModifier(statistics, block.name, abbr, "dc", 8 + proficiency + abilityModifier(block.ability)),
      spellIds: [...new Set([...block.cantrips, ...block.spells].map((spell) => spell.id).concat(grants, additional))],
    });
  }
  for (const feature of featureCasters) {
    // Generated "Additional ... Spell" item proxies are DM grants, projected
    // through the additional sources below, not as feature sources.
    if (isGeneratedSpellProxyId(feature.elementId)) continue;
    sources.push({
      identifier: casterIds.get(feature.key) ?? feature.key,
      name: feature.name,
      ability: feature.ability,
      attackModifier: proficiency + abilityModifier(feature.ability),
      saveDc: 8 + proficiency + abilityModifier(feature.ability),
      spellIds: [...new Set([...feature.cantripIds, ...feature.spellIds])],
    });
  }
  // Additional spells no class list carries stand as their own sources, so a
  // granted attack cantrip is still offered as an attack option (the
  // spellcasting DTO projects the matching block).
  for (const group of grantPartition.groups) {
    const identifier = grantedCasterIdentifier(grantPartition.groups.length, group.profile);
    sources.push({
      identifier: casterIds.get(identifier) ?? identifier,
      name: GRANTED_CASTER_NAME,
      ability: group.profile.ability,
      attackModifier: group.profile.attackModifier,
      saveDc: group.profile.saveDc,
      spellIds: group.spells.map((spell) => spell.id),
    });
  }
  // Spell Sniper's range applies to attack rolls only, so save rows are built
  // as if it were not registered.
  const saveRegistered = new Set([...registered].filter((id) => !ATTACK_ROLL_RIDER_IDS.has(id)));

  for (const block of sources) {
    const attackModifier = block.attackModifier;
    const contributions = (total: number, saving: boolean) => {
      const base = proficiency + abilityModifier(block.ability) + (saving ? 8 : 0);
      return [
        ...(saving ? [{ label: "Base", value: 8 }] : []),
        { label: block.ability, value: abilityModifier(block.ability) },
        { label: "Proficiency", value: proficiency },
        ...(total === base ? [] : [{ label: "Spellcasting bonuses", value: total - base }]),
      ];
    };
    casters.push({
      identifier: block.identifier,
      name: block.name,
      ability: block.ability,
      attackModifier,
      computation: {
        attackBonusContributions: contributions(attackModifier, false),
        appliedModifiers: [],
        sourceNotes: [],
        attackCount: 1,
        isPerHit: true,
      },
    });
    for (const id of block.spellIds) {
      const element = library.byId.get(id);
      if (element === undefined || element.identity.type !== "Spell") continue;
      const info = spellInfo(library, id);
      if (info === null) continue;
      const rider = WEAPON_RIDER_CANTRIPS[id];
      if (rider !== undefined) {
        // A weapon attack made with the spellcasting ability: proficiency plus
        // that modifier, not the caster's spell attack bonuses.
        const modifier = abilityModifier(block.ability);
        spells.push({
          casterIdentifier: block.identifier,
          casterName: block.name,
          spellId: id,
          spellName: spellDisplayName(info.name, state.spellAliases?.[id]),
          level: info.level,
          range: "5 ft",
          bonus: `${signed(proficiency + modifier)} vs AC`,
          damage: damageWithBonus(`${rider.die(state.level)} ${rider.damageType}`, modifier),
          description: textOf(element.descriptionXml),
          warning: null,
          beamCount: 1,
          computation: {
            attackBonusContributions: [
              { label: block.ability, value: modifier },
              { label: "Proficiency", value: proficiency },
            ],
            appliedModifiers: [],
            sourceNotes: [`${block.ability} modifier added to the attack and damage.`, rider.note],
            attackCount: 1,
            isPerHit: true,
          },
        });
        continue;
      }
      const { attack, save } = spellRollRows(element, state.level, info.level);
      const parsed = attack ?? save;
      if (parsed === null) continue;
      const beamCount = attack?.beamCount ?? 1;
      const damage = parsed.addsSpellcastingModifier
        ? damageWithBonus(parsed.damage, abilityModifier(block.ability))
        : parsed.damage;
      const sourceNotes: string[] = [];
      if (attack !== null && attack.beamCount > 1) {
        const word = RAY_COUNT_WORDS[attack.beamCount] ?? String(attack.beamCount);
        sourceNotes.push(`${attack.beamCount} ${attack.beamUnit}; damage is shown per hit.`);
        if (attack.warning !== null && attack.warning.includes("one additional")) {
          const unit = attack.beamUnit.replace(/s$/, "");
          sourceNotes.push(`Base casting creates ${word} ${attack.beamUnit}; higher-level slots add one ${unit} per slot level.`);
        }
      }
      if (save !== null && save.halfOnSuccess) {
        sourceNotes.push("Half damage on a successful save.");
      }
      if (parsed.addsSpellcastingModifier) {
        sourceNotes.push(`${block.ability} modifier added to the damage, as the description says.`);
      }
      const riders = applySpellRiders({
        spellId: id,
        level: info.level,
        school: info.school,
        casterName: block.name,
        range: setterText(element, "range"),
        damage,
        beamCount,
        registered: save === null ? registered : saveRegistered,
        statistics,
        nameOf,
      });
      sourceNotes.push(...riders.sourceNotes, ...parsed.notes);
      spells.push({
        casterIdentifier: block.identifier,
        casterName: block.name,
        spellId: id,
        spellName: spellDisplayName(info.name, state.spellAliases?.[id]),
        level: info.level,
        range: riders.range,
        bonus: save === null
          ? `${signed(attackModifier)} vs AC`
          : `DC ${block.saveDc} ${ABILITY_ABBR[save.ability] ?? save.ability}`,
        damage: riders.damage,
        description: textOf(element.descriptionXml),
        warning: parsed.warning,
        beamCount,
        computation: {
          attackBonusContributions: contributions(save === null ? attackModifier : block.saveDc, save !== null),
          appliedModifiers: riders.appliedModifiers,
          sourceNotes,
          attackCount: beamCount,
          // A save's damage lands once per target, not once per hit.
          isPerHit: save === null,
        },
      });
    }
  }
  spells.sort((left, right) => {
    const byLevel = left.level - right.level;
    if (byLevel !== 0) return byLevel;
    return canonicalSourceRank(
      library.byId.get(left.spellId)?.identity.source ?? "",
    ) - canonicalSourceRank(library.byId.get(right.spellId)?.identity.source ?? "");
  });
  return { casters, spells };
}

export interface ReconcileResult {
  edits: RawEdit[];
  changed: boolean;
}

/**
 * Collects the character's spell-rule selections per caster: the Spell
 * wrappers registered under each spellcasting feature (cantrips vs others).
 */
export function spellRuleSelections(
  state: CharacterState,
  library: ElementLibrary,
): Map<string, { cantrips: string[]; spells: string[] }> {
  const perCaster = new Map<string, { cantrips: string[]; spells: string[] }>();
  const walk = (nodes: { id: string; name?: string; registered?: string | null; requiredLevel?: number; type?: string; children: { id: string }[] }[], feature: string | null): void => {
    for (const node of nodes) {
      const element = library.byId.get(node.id);
      const nextFeature = element?.spellcasting !== undefined ? element.spellcasting.name : feature;
      const isCantripRule = node.type === "Spell" && (node.name ?? "").startsWith("Cantrip");
      const isSpellRule = node.type === "Spell" && node.requiredLevel !== undefined;
      if (nextFeature !== null && isSpellRule && node.registered !== undefined && node.registered !== null && node.registered !== "") {
        const entry = perCaster.get(nextFeature) ?? { cantrips: [], spells: [] };
        const selected = isCantripRule ? entry.cantrips : entry.spells;
        if (!selected.includes(node.registered)) selected.push(node.registered);
        perCaster.set(nextFeature, entry);
      }
      walk(node.children as never, nextFeature);
    }
  };
  walk(state.elements as never, null);
  return perCaster;
}

/**
 * Re-derives the caster blocks from the character's spell rules. The engine
 * keeps imported raw magic authoritative; this planner only fires when the
 * document has no magic region yet (a fresh build) or the derived caster set
 * (names, ability, attack/dc, slots, or spell ids) no longer matches.
 * Caster blocks are created for every registered non-extension spellcasting
 * feature (empty until the character's spell rules carry selections); blocks
 * whose feature is no longer registered are pruned along with their spells.
 */
export function reconcileMagic(
  document: Dnd5eDocument,
  state: CharacterState,
  library: ElementLibrary,
  statistics: Readonly<Record<string, number>>,
): ReconcileResult {
  const magicNode = document.root.build.magic;
  const existing = state.magic;
  const existingCasters = existing?.casters ?? [];

  const selections = spellRuleSelections(state, library);
  const features = spellcastingFeatures(state, library);
  // No live casters and none serialized: nothing to reconcile. When the
  // document still carries caster blocks for features that are no longer
  // registered (a class change removed the caster), fall through so the
  // stale blocks — including their prepared spells — are pruned.
  if (features.length === 0 && existingCasters.length === 0) return { edits: [], changed: false };

  const combined = multiclassSlotProgression(state, library).size >= 2;
  const combinedLevel = combined ? Math.min(20, Math.max(0, statistics["multiclass:spellcasting:level"] ?? 0)) : 0;
  const blocks = buildCasterBlocks(state, library, statistics, selections, features, existing, combined);
  const allowedSpell = (spell: MagicSpellEntry): boolean => {
    const element = library.byId.get(spell.id);
    return element === undefined || isContentAllowedForCharacter(state, library, element);
  };
  for (const block of blocks) {
    block.cantrips = block.cantrips.filter(allowedSpell);
    block.spells = block.spells.filter(allowedSpell);
  }

  const same = (left: MagicCasterBlock, right: MagicCasterBlock): boolean => {
    if (left.name !== right.name || left.ability !== right.ability) return false;
    if (left.attack !== right.attack || left.dc !== right.dc) return false;
    for (let level = 1; level <= 9; level++) {
      if ((left.slots[`s${level}`] ?? "0") !== (right.slots[`s${level}`] ?? "0")) return false;
    }
    const leftIds = [...left.cantrips, ...left.spells].map((spell) => spell.id).join(",");
    const rightIds = [...right.cantrips, ...right.spells].map((spell) => spell.id).join(",");
    return leftIds === rightIds;
  };
  if (
    magicNode !== null &&
    !magicNode.selfClosing &&
    existing !== null &&
    existing.multiclass === combined &&
    (existing.level ?? "0") === (combined ? String(combinedLevel) : existing.level ?? "0") &&
    blocks.length === existingCasters.length &&
    blocks.every((block, index) => same(block, existingCasters[index]!))
  ) {
    return { edits: [], changed: false };
  }

  // The `<additional>` block (DM-granted spells) is part of the magic region
  // and survives a caster rewrite verbatim.
  const lines = blocks.map(casterBlockLines);
  if (existing !== null && existing.additional.length > 0) {
    lines.push(renderAdditionalBlock(existing.additional));
  }
  const magicOpen = combined ? `<magic multiclass="true" level="${combinedLevel}">` : `<magic>`;
  const rendered = lines.length === 0 ? `\t\t<magic />` : `\t\t${magicOpen}\n${lines.join("\n")}\n\t\t</magic>`;
  const end = document.raw.indexOf("</build>");
  const edits: RawEdit[] = magicNode === null
    ? [{ start: end, end, replacement: `${rendered}\n\t</build>` }]
    : [{ start: magicNode.start, end: magicNode.end, replacement: rendered }];
  return { edits, changed: true };
}

function buildCasterBlocks(
  state: CharacterState,
  library: ElementLibrary,
  statistics: Readonly<Record<string, number>>,
  selections: Map<string, { cantrips: string[]; spells: string[] }>,
  features: { id: string; spellcasting: { name: string; ability?: string } }[],
  existing: MagicState | null,
  combined: boolean,
): MagicCasterBlock[] {
  const blocks: MagicCasterBlock[] = [];
  const byName = new Map<string, { cantrips: string[]; spells: string[] }>();
  for (const [casterName, picked] of selections) byName.set(casterName, picked);
  for (const feature of features) {
    const picked = byName.get(feature.spellcasting.name) ?? { cantrips: [], spells: [] };
    const casterName = feature.spellcasting.name;
    const ability = feature.spellcasting.ability ?? "Intelligence";
    const abbr = ABILITY_ABBR[ability] ?? ability.toUpperCase();
    const attack = statistics[`spellcasting:attack:${abbr.toLowerCase()}`] ?? 0;
    const dc = statistics[`spellcasting:dc:${abbr.toLowerCase()}`] ?? 0;
    // Combined multiclass casters (two or more slot-progression classes)
    // share the combined slot table; Pact Magic always keeps its own slots.
    const useCombined = combined && !feature.id.toUpperCase().includes("PACT_MAGIC");
    const slots: Record<string, string> = {};
    for (let level = 1; level <= 9; level++) {
      const key = useCombined
        ? `multiclass:spellcasting:slot:${level}`
        : `${casterName.toLowerCase()}:spellcasting:slots:${level}`;
      slots[`s${level}`] = String(statistics[key] ?? 0);
    }
    const prior = existing?.casters.find((caster) => caster.name === casterName);
    const priorByLevel = new Map<string, MagicSpellEntry>();
    if (prior !== undefined) {
      for (const spell of [...prior.cantrips, ...prior.spells]) priorByLevel.set(spell.id, spell);
    }
    const entry = (id: string, known: boolean): MagicSpellEntry => {
      const info = spellInfo(library, id);
      const previous = priorByLevel.get(id);
      return {
        name: info === null ? id : escapeXml(info.name).replaceAll('"', "&quot;"),
        level: info !== null ? String(info.level) : previous?.level ?? "0",
        id,
        prepared: previous?.prepared ?? false,
        alwaysPrepared: previous?.alwaysPrepared ?? known,
        known: previous?.known ?? known,
      };
    };
    const block: MagicCasterBlock = {
      name: casterName,
      ability,
      attack: String(attack),
      dc: String(dc),
      source: feature.id,
      slots,
      cantrips: picked.cantrips.map((id) => entry(id, false)),
      spells: picked.spells.map((id) => entry(id, true)),
    };
    // A full-list caster (Cleric, Druid) prepares straight from its class
    // list, so its <spells> holds entries no spell pick made: the prepared
    // spells setPrepared wrote. Rebuilding from the picks alone would wipe
    // them on any unrelated change, so the prior entries still on the class
    // list (within the new level cap) carry over in their prior order; a
    // pick-made entry (known="true") that is no longer picked drops, and new
    // picks follow.
    if (prior !== undefined && library.byId.get(feature.id)?.spellcasting?.listKnown === true) {
      const highest = casterSpellLevelCap(undefined, library, block);
      const own = useCombined ? casterOwnSpellLevel(state, library, casterName) : 0;
      const cap = own > 0 ? Math.min(highest, own) : highest;
      const onList = new Set(fullCasterList(library, casterName, cap, state).map((info) => info.id));
      const pickedSpells = new Set(picked.spells);
      const ids = prior.spells
        .filter((spell) => pickedSpells.has(spell.id) || (!spell.known && onList.has(spell.id)))
        .map((spell) => spell.id);
      const carried = new Set(ids);
      for (const id of picked.spells) if (!carried.has(id)) ids.push(id);
      block.spells = ids.map((id) => entry(id, pickedSpells.has(id)));
    }
    blocks.push(block);
  }
  return blocks;
}

/**
 * The registered spellcasting features (library elements with a spellcasting
 * block). Spell-list extensions (subclass expanded lists, dragonmark traits)
 * never define a caster of their own, and a spellcasting name owns exactly
 * one caster: the first registered feature wins, giving one section per name.
 */
function spellcastingFeatures(
  state: CharacterState,
  library: ElementLibrary,
): { id: string; spellcasting: { name: string; ability?: string } }[] {
  const features: { id: string; spellcasting: { name: string; ability?: string } }[] = [];
  const seenNames = new Set<string>();
  const walk = (nodes: { id: string; children: { id: string }[] }[]): void => {
    for (const node of nodes) {
      const element = library.byId.get(node.id);
      const block = element?.spellcasting;
      if (block !== undefined && !isSpellcastingExtension(block) && !seenNames.has(block.name)) {
        seenNames.add(block.name);
        features.push({ id: node.id, spellcasting: block });
      }
      walk(node.children as never);
    }
  };
  walk(state.elements as never);
  return features;
}

/** Appends an additional-spell entry line inside the `<additional>` block. */
export function additionalSpellLine(spell: MagicAdditionalSpell): string {
  return `\t\t\t\t<spell name="${spell.name}" level="${spell.level}" id="${spell.id}" source="${spell.source}" />`;
}

export function renderAdditionalBlock(additional: MagicAdditionalSpell[]): string {
  if (additional.length === 0) return "\t\t\t<additional />";
  return `\t\t\t<additional>\n${additional.map(additionalSpellLine).join("\n")}\n\t\t\t</additional>`;
}

export function casterBlockLines(block: MagicCasterBlock): string {
  const attrs = [`name="${block.name}"`, `ability="${block.ability}"`, `attack="${block.attack}"`, `dc="${block.dc}"`, `source="${block.source}"`];
  const slots = Object.entries(block.slots)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}="${value}"`)
    .join(" ");
  const spellLine = (spell: MagicSpellEntry): string => {
    const parts = [`name="${spell.name}"`, `level="${spell.level}"`, `id="${spell.id}"`];
    if (spell.prepared) parts.push(`prepared="true"`);
    if (spell.alwaysPrepared) parts.push(`always-prepared="true"`);
    if (spell.known) parts.push(`known="true"`);
    return parts.join(" ");
  };
  const cantrips = block.cantrips.length === 0
    ? "\t\t\t\t<cantrips />"
    : `\t\t\t\t<cantrips>\n${block.cantrips.map((spell) => `${INDENT}<spell ${spellLine(spell)} />`).join("\n")}\n\t\t\t\t</cantrips>`;
  const spells = block.spells.length === 0
    ? "\t\t\t\t<spells />"
    : `\t\t\t\t<spells>\n${block.spells.map((spell) => `${INDENT}<spell ${spellLine(spell)} />`).join("\n")}\n\t\t\t\t</spells>`;
  return `\t\t\t<spellcasting ${attrs.join(" ")}>\n\t\t\t\t<slots ${slots} />\n${cantrips}\n${spells}\n\t\t\t</spellcasting>`;
}

const INDENT = "\t\t\t\t\t";
