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
