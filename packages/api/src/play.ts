/**
 * The Play contract: what a character can roll and use at the table.
 *
 * `getPlaySheet` is a pure read. It declares every roll and every usable thing
 * (an attack, a spell, an item, a feature, a hit die, a rest) as data: what it
 * costs, which dice it rolls with which modifiers, and what the result does.
 * The client evaluates the dice and holds the fast-changing state (hit points,
 * spell slots, conditions); it never works a rule out for itself.
 *
 * `applyPlayCosts` applies the costs the character document holds (item
 * amounts, tracker uses) in one write. Slot and hit-die costs are client-held
 * and are ignored by it.
 */

export interface PlayContribution {
  label: string;
  value: number;
}

export type PlayRollKind =
  | "attack"
  | "damage"
  | "heal"
  | "save"
  | "check"
  | "skill"
  | "initiative"
  | "spell-attack"
  | "hit-die"
  | "death-save";

/** One group of dice with its flat bonus, e.g. `2d4` + 2 healing. */
export interface PlayDiceTerm {
  /** A dice expression such as `2d4` or `1d8`; empty when only the bonus applies. */
  dice: string;
  bonus: number;
  /** A damage type, `healing`, or empty. */
  type: string;
  contributions: PlayContribution[];
}

export interface PlayToHit {
  modifier: number;
  contributions: PlayContribution[];
}

export interface PlaySave {
  /** The ability the target saves with, or empty when the text does not say. */
  ability: string;
  dc: number;
  /** A successful save still takes half the damage. */
  halfOnSuccess?: boolean;
}

export interface RollSpec {
  /** Stable within one play sheet; unique across it. */
  id: string;
  label: string;
  kind: PlayRollKind;
  /** The d20 part of the roll; null when there is none (a damage or healing roll). */
  toHit: PlayToHit | null;
  /** The dice rolled after, or instead of, the d20. */
  dice: PlayDiceTerm[];
  /** Display text for a roll the engine could not read as dice. */
  text: string;
  save: PlaySave | null;
  advantage: "advantage" | "disadvantage" | null;
  advantageSources: string[];
  notes: string[];
  /** How many times the roll is made (beams, rays). */
  count: number;
}

export type PlayCost =
  | { kind: "item"; identifier: string; amount: number }
  | { kind: "ammunition"; identifier: string; amount: number }
  | { kind: "tracker"; trackerId: string; amount: number }
  | { kind: "slot"; pool: PlaySlotPool; level: number }
  /** Spell points, for a caster that uses them in place of slots. */
  | { kind: "points"; points: number; level: number }
  /** One of a spell's casts that need no slot ("1/Long Rest"), counted under `key`. */
  | { kind: "free-cast"; key: string }
  | { kind: "hit-die"; die: string; amount: number };

export type PlayEffect =
  /** Adds the named roll's total to hit points (capped) or temporary hit points. */
  | { kind: "heal"; from: string }
  | { kind: "temp-hp"; from: string }
  | { kind: "concentration"; label: string }
  | { kind: "rest"; rest: "short" | "long" };

export type PlayActionKind = "attack" | "spell" | "item" | "feature" | "hit-die" | "rest";

export interface PlayAmmunitionOption {
  identifier: string;
  name: string;
  amount: number;
}

export interface PlayActionOptions {
  /** The slots this spell can be cast with, lowest level first. */
  slots?: Array<{ pool: PlaySlotPool; level: number }>;
  /** For a spell-point caster: what each level it can be cast at costs. */
  points?: Array<{ level: number; points: number }>;
  /** Casts that need no slot, and when they come back. */
  freeCasts?: { max: number; recharge: "short" | "long" };
  /**
   * A feature lets the character cast this spell at will, without a slot
   * (an invocation's Mage Armor): casting it that way spends nothing, so it
   * has no count to track.
   */
  atWill?: boolean;
  /** Extra attacks, darts or rays for each slot level above the spell's own. */
  perSlotCount?: number;
  /**
   * Dice this spell adds to the caster's attack damage while it is running
   * (a mark or curse on the target).
   */
  rider?: { dice: string; type: string };
  /** The spell can be cast as a ritual, without a slot. */
  ritual?: boolean;
  /** The spell's own level: the slot level its printed dice are for. */
  spellLevel?: number;
  /** Dice added for each complete step above the spell's own level. */
  perSlotLevel?: string;
  /** Slot levels per step, omitted for a single level. */
  slotLevelStep?: number;
  /** The stacks an ammunition weapon can draw from. */
  ammunition?: PlayAmmunitionOption[];
}

export interface PlayActionSpec {
  id: string;
  label: string;
  kind: PlayActionKind;
  /** The attack row id, spell id, item identifier or tracker id behind it. */
  sourceId: string | null;
  /** The content element that describes it (a spell, an item, a feature), for the details pane. */
  elementId: string | null;
  /**
   * True for a spell that lasts: it is cast once (paying its cost and starting
   * its effect) and its rolls are then made freely for as long as it lasts, as
   * with a conjured weapon that attacks every turn. An instantaneous spell pays
   * its cost with the roll.
   */
  sustained: boolean;
  /** A second line for the row: range, quantity, caster. */
  detail: string;
  costs: PlayCost[];
  rolls: RollSpec[];
  effects: PlayEffect[];
  /**
   * False when the engine knows no rule for the action's result: the client
   * offers a manual roll and still applies the costs.
   */
  mapped: boolean;
  notes: string[];
  options: PlayActionOptions;
}

export interface PlaySkillSpec extends RollSpec {
  ability: string;
  proficient: boolean;
  expertise: boolean;
}

export interface PlayCasterDto {
  id: string;
  name: string;
  ability: string;
  attackModifier: number;
  saveDc: number;
}

/** Pact slots are their own pool: they never combine with other casters' slots. */
export type PlaySlotPool = "spell" | "pact";

export interface PlaySlotDto {
  pool: PlaySlotPool;
  level: number;
  max: number;
  /** Pact slots return on a short rest; the rest on a long rest. */
  recharge: "short" | "long";
}

export interface PlayHitDieDto {
  /** `d8`, `d10` ... */
  die: string;
  max: number;
}

export interface PlayRulesDto {
  mode: string;
  /** Subtracted from every d20 roll per exhaustion level (2024 rules); 0 otherwise. */
  exhaustionD20Penalty: number;
  conditions: string[];
}

export interface PlaySheetDto {
  rules: PlayRulesDto;
  hp: { max: number };
  hitDice: PlayHitDieDto[];
  armorClass: number;
  speed: number;
  proficiency: number;
  initiative: RollSpec;
  abilities: RollSpec[];
  saves: RollSpec[];
  skills: PlaySkillSpec[];
  deathSave: RollSpec;
  casters: PlayCasterDto[];
  slots: PlaySlotDto[];
  /** The pool of a caster that spends spell points in place of slots, else null. */
  spellPoints: { max: number } | null;
  actions: PlayActionSpec[];
}

export interface ApplyPlayCostsRequest {
  /** The action the costs belong to; echoed for the caller's undo bookkeeping. */
  actionId: string;
  costs: PlayCost[];
}

export interface ApplyPlayCostsResult {
  actionId: string;
  /** How many document-held costs were applied (slot and hit-die costs are not). */
  applied: number;
}
