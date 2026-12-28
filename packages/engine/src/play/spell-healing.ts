/**
 * What a healing spell restores, read from its description.
 *
 * A spell made in the builder states its healing in a setter (`spell healing`);
 * a book spell states it in prose. This reads the common wordings: the dice (or
 * flat amount) restored, whether the spellcasting modifier is added, and the
 * dice each higher slot level adds. Anything it cannot read is left for the
 * player to roll by hand; it never guesses.
 */

export interface SpellHealingParse {
  /** `1d8`, `2d8`, or empty when the spell restores a flat amount. */
  dice: string;
  /** A flat amount restored, alone (`70`) or on top of the dice (`4d8 + 15`). */
  flat: number;
  addsModifier: boolean;
  /** Dice added per step above the spell's own level, or empty. */
  perSlotLevel: string;
  slotLevelStep?: number;
}

const textOf = (xml: string | undefined): string =>
  (xml ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * What casting with a higher slot adds. The printings word one rule many ways
 * ("for each slot level above 1st", "for each slot above 3rd", "for every slot
 * level above 2", "for every two slot levels above the 2nd"), so everything
 * that needs it reads it here.
 */
export interface SlotScaling {
  /** Dice each step adds, "1d6". */
  dice: string;
  /** How many damage types each gain those dice; usually one. */
  types: number;
  /** Slot levels in a step: one, or two for "every two slot levels". */
  every: number;
  /** The slot level the printed dice are for. */
  above: number;
}

const DICE = String.raw`(?<dice>\d+d\d+)`;
const SLOT_STEP = String.raw`,? for (?:each|every)(?<two> two)? (?:spell )?slots?(?: levels?)? above (?:the )?(?<above>\d+)`;
const DAMAGE_STEP = new RegExp(
  "(?:" + [
    // "the fire damage and the radiant damage increase by", "the fire and radiant damage increase by"
    String.raw`(?<both>\b\w+(?: damage)? and (?:the )?\w+ damage increase by)`,
    String.raw`\bdamage\b(?:(?!\d+d\d+)[^.]){0,60}? increases?(?: for (?:all|each) of its effects)? by`,
    String.raw`\bincrease the (?:\w+ )?damage by`,
  ].join("|") + ") " + DICE +
    // "the damage of the fist increases by 2d8 and the damage of the grasp increases by 2d6 for each":
    // the first dice belong to what the spell does first.
    String.raw`(?:,? and [^.]{0,100}?)?` + SLOT_STEP,
  "i",
);
// "deals an additional 2d4 acid damage for each", "takes 2d4 extra damage of the type rolled for each"
const DAMAGE_STEP_DICE_FIRST = new RegExp(DICE + String.raw` (?:\w+ )?damage(?: of the type rolled)?` + SLOT_STEP, "i");
const HEALING_STEP = new RegExp(String.raw`\bhealing increases by ` + DICE + SLOT_STEP, "i");

function slotScaling(text: string, step: RegExp): SlotScaling | null {
  const found = step.exec(text)?.groups;
  if (found === undefined) return null;
  return {
    dice: found.dice!.toLowerCase(),
    types: found.both === undefined ? 1 : 2,
    every: found.two === undefined ? 1 : 2,
    above: Number.parseInt(found.above!, 10),
  };
}

/** What a higher slot adds to the spell's damage, from its plain text. */
export const damageSlotScaling = (text: string): SlotScaling | null =>
  slotScaling(text, DAMAGE_STEP) ?? slotScaling(text, DAMAGE_STEP_DICE_FIRST);

/** Total dice across damage types, with the step only when it spans several levels. */
function dicePerStep(scaling: SlotScaling | null): { perSlotLevel: string; slotLevelStep?: number } {
  if (scaling === null) return { perSlotLevel: "" };
  const [count, size] = scaling.dice.split("d");
  return {
    perSlotLevel: `${Number.parseInt(count!, 10) * scaling.types}d${size}`,
    ...(scaling.every > 1 ? { slotLevelStep: scaling.every } : {}),
  };
}

// "regains a number of hit points equal to 1d8 + your spellcasting ability modifier"
// "regains hit points equal to 2d8 plus your spellcasting ability modifier"
const HEALING_DICE =
  /(?:regains?|restores?)\b[^.]{0,60}?hit points? equal to (\d+d\d+)(\s*(?:\+|plus)\s*your spellcasting (?:ability )?modifier)?/i;
// "regains 4d8 + 15 hit points" / "restore 2d6 hit points", but not "1d8 hit points per point spent"
const HEALING_DICE_FIRST = /(?:regains?|restores?) (\d+d\d+)(?:\s*(?:\+|plus)\s*(\d+))? hit points?\b(?! per\b)/i;
// "regains 70 hit points" / "restore up to 700 hit points"
const HEALING_FLAT = /(?:regains?|restores?)\b(?: up to)? (\d+) hit points?\b/i;

export function parseSpellHealing(descriptionXml: string | undefined): SpellHealingParse | null {
  const text = textOf(descriptionXml);
  if (text === "") return null;
  const scaling = dicePerStep(slotScaling(text, HEALING_STEP));
  const dice = HEALING_DICE.exec(text);
  if (dice !== null) return { dice: dice[1]!.toLowerCase(), flat: 0, addsModifier: dice[2] !== undefined, ...scaling };
  const first = HEALING_DICE_FIRST.exec(text);
  if (first !== null) {
    return { dice: first[1]!.toLowerCase(), flat: Number.parseInt(first[2] ?? "0", 10), addsModifier: false, ...scaling };
  }
  // A small flat amount is a rider ("regains 1 hit point at the start of each
  // turn"), not what the spell heals, so only a substantial one is taken.
  const flat = HEALING_FLAT.exec(text);
  const amount = flat === null ? 0 : Number.parseInt(flat[1]!, 10);
  if (amount >= 10) return { dice: "", flat: amount, addsModifier: false, perSlotLevel: "" };
  return null;
}

export interface SpellDiceParse {
  dice: string;
  bonus: number;
  /** The damage type, or empty. */
  type: string;
}

// "takes 2d8 fire damage" / "deals 1d4 + 1 force damage" / "an extra 1d4 damage" / "1d4 extra damage",
// but not "1d4 less damage" or a creature's own attack in a table ("+8 to hit, 1d4 + 4 damage")
const PLAIN_DAMAGE =
  /(?<!\bto hit, )\b(\d+d\d+)(?:\s*\+\s*(\d+))?\s+(?:extra\s+)?(?:(?!(?:extra|less|damage)\b)([a-z]+)\s+)?damage\b/i;
// "you gain 1d4 + 4 temporary hit points" / "gains 5 temporary hit points"
const TEMP_HP = /gains?\s+(?:(\d+d\d+)(?:\s*\+\s*(\d+))?|(\d+))\s+temporary hit points?/i;

/**
 * The damage a spell states outright, for one with neither an attack roll nor
 * a saving throw (darts that always hit, damage dealt each turn, dice added to
 * other attacks). The first damage the text gives.
 */
export function parseSpellPlainDamage(descriptionXml: string | undefined): SpellDiceParse | null {
  const match = PLAIN_DAMAGE.exec(textOf(descriptionXml));
  if (match === null) return null;
  return {
    dice: match[1]!.toLowerCase(),
    bonus: match[2] === undefined ? 0 : Number.parseInt(match[2], 10),
    type: match[3]?.toLowerCase() ?? "",
  };
}

/** The temporary hit points a spell gives, as dice or a flat amount. */
export function parseSpellTempHp(descriptionXml: string | undefined): SpellDiceParse | null {
  const match = TEMP_HP.exec(textOf(descriptionXml));
  if (match === null) return null;
  if (match[3] !== undefined) return { dice: "", bonus: Number.parseInt(match[3], 10), type: "temporary hit points" };
  return {
    dice: match[1]!.toLowerCase(),
    bonus: match[2] === undefined ? 0 : Number.parseInt(match[2], 10),
    type: "temporary hit points",
  };
}

export interface SpellUpcastParse {
  /** Damage dice added per step above the spell's own level, or empty. */
  dice: string;
  slotLevelStep?: number;
  /** Extra darts, rays or attacks for each slot level above the spell's own. */
  count: number;
}

const COUNT_WORDS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };
const countOf = (word: string): number => COUNT_WORDS[word.toLowerCase()] ?? (Number.parseInt(word, 10) || 0);

// "you create one additional ray for each slot level above 2nd" / "the spell creates one more dart for each ..."
const UPCAST_COUNT = /creates? (\w+) (?:additional|more) (?:\w+ )?(?:rays?|darts?|beams?|missiles?|bolts?) for each (?:spell )?slot level above/i;

/** What a higher slot adds to a damaging spell: more dice, or more darts or rays. */
export function parseSpellUpcast(descriptionXml: string | undefined): SpellUpcastParse {
  const text = textOf(descriptionXml);
  const count = UPCAST_COUNT.exec(text);
  const { perSlotLevel, ...step } = dicePerStep(damageSlotScaling(text));
  return {
    dice: perSlotLevel,
    ...step,
    count: count === null ? 0 : countOf(count[1]!),
  };
}

// "You create three glowing darts of magical force."
const DART_COUNT = /creates? (\w+) (?:\w+ ){0,2}(?:darts?|missiles?)\b/i;

/** How many times a spell's stated damage is rolled (its darts), at its own level. */
export function parseSpellDartCount(descriptionXml: string | undefined): number {
  const match = DART_COUNT.exec(textOf(descriptionXml));
  return match === null ? 1 : Math.max(1, countOf(match[1]!));
}

// "deal an extra 1d6 necrotic damage to the target whenever you hit it with an attack"
const RIDER = /extra (\d+d\d+)(?: ([a-z]+))? damage[^.]{0,80}?\b(?:whenever|when|each time) you hit\b/i;

/** Dice a spell adds to the caster's own attack damage while it lasts. */
// "your weapon attacks deal an extra 1d4 radiant damage on a hit"
const RIDER_ATTACKS = /attacks? deals? an extra (\d+d\d+)(?: ([a-z]+))? damage/i;

export function parseSpellRider(descriptionXml: string | undefined): { dice: string; type: string } | null {
  const text = textOf(descriptionXml);
  const match = RIDER.exec(text) ?? RIDER_ATTACKS.exec(text);
  return match === null ? null : { dice: match[1]!.toLowerCase(), type: (match[2] ?? "").toLowerCase() };
}

/** Reads a free-cast allowance such as "1/Long Rest" or "2 shared/Short Rest". */
export function parseFreeCasts(usage: string | null | undefined): { max: number; recharge: "short" | "long" } | null {
  const match = /^\s*(\d+)\b[^/]*\/\s*(long|short) rest/i.exec(usage ?? "");
  if (match === null) return null;
  const max = Number.parseInt(match[1]!, 10);
  return max > 0 ? { max, recharge: match[2]!.toLowerCase() === "short" ? "short" : "long" } : null;
}
