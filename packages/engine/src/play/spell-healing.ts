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
  /** A flat amount restored (`70` for a spell that restores 70 hit points). */
  flat: number;
  addsModifier: boolean;
  /** Dice added for each slot level above the spell's own, or empty. */
  perSlotLevel: string;
}

const textOf = (xml: string | undefined): string =>
  (xml ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// "regains a number of hit points equal to 1d8 + your spellcasting ability modifier"
// "regains hit points equal to 2d8 plus your spellcasting ability modifier"
const HEALING_DICE =
  /(?:regains?|restores?)\b[^.]{0,60}?hit points? equal to (\d+d\d+)(\s*(?:\+|plus)\s*your spellcasting (?:ability )?modifier)?/i;
// "regains 70 hit points" / "restore up to 700 hit points"
const HEALING_FLAT = /(?:regains?|restores?)\b(?: up to)? (\d+) hit points?\b/i;
// "the healing increases by 1d8 for each slot level above 1st"
const HEALING_UPCAST = /healing increases by (\d+d\d+) for each (?:spell )?slot level above/i;

export function parseSpellHealing(descriptionXml: string | undefined): SpellHealingParse | null {
  const text = textOf(descriptionXml);
  if (text === "") return null;
  const upcast = HEALING_UPCAST.exec(text)?.[1] ?? "";
  const dice = HEALING_DICE.exec(text);
  if (dice !== null) {
    return { dice: dice[1]!.toLowerCase(), flat: 0, addsModifier: dice[2] !== undefined, perSlotLevel: upcast.toLowerCase() };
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

// "takes 2d8 fire damage" / "deals 1d4 + 1 force damage" / "an extra 1d6 necrotic damage"
const PLAIN_DAMAGE = /(\d+d\d+)(?:\s*\+\s*(\d+))?\s+([a-z]+)\s+damage/i;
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
    type: match[3]!.toLowerCase(),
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
  /** Damage dice added for each slot level above the spell's own, or empty. */
  dice: string;
  /** Extra darts, rays or attacks for each slot level above the spell's own. */
  count: number;
}

const COUNT_WORDS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };
const countOf = (word: string): number => COUNT_WORDS[word.toLowerCase()] ?? (Number.parseInt(word, 10) || 0);

// "the damage increases by 1d6 for each slot level above 1st"
const UPCAST_DICE = /damage (?:\([^)]*\) )?(?:of [^.]{0,40}? )?increases by (\d+d\d+) for each (?:spell )?slot level above/i;
// "you create one additional ray for each slot level above 2nd" / "the spell creates one more dart for each ..."
const UPCAST_COUNT = /creates? (\w+) (?:additional|more) (?:\w+ )?(?:rays?|darts?|beams?|missiles?|bolts?) for each (?:spell )?slot level above/i;

/** What a higher slot adds to a damaging spell: more dice, or more darts or rays. */
export function parseSpellUpcast(descriptionXml: string | undefined): SpellUpcastParse {
  const text = textOf(descriptionXml);
  const count = UPCAST_COUNT.exec(text);
  return {
    dice: UPCAST_DICE.exec(text)?.[1]?.toLowerCase() ?? "",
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
