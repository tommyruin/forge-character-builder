/**
 * Dice for the Play tab.
 *
 * The engine says what to roll (`RollSpec`); this module only evaluates it.
 * Results use the same term shapes as the Table's roll log, so a roll made on
 * a character sheet can be shown there unchanged.
 */

import type { PlayDiceTerm } from "@forge-cb/api";

export type DiceRng = (faces: number) => number;
export type KeepMode = "kh" | "kl" | "dh" | "dl";
export type RollMode = "normal" | "advantage" | "disadvantage";

export interface DieResult {
  value: number;
  /** False when dropped by kh/kl/dh/dl. */
  kept: boolean;
  /** Natural maximum (a 20 on a d20). */
  max: boolean;
  /** Natural 1. */
  min: boolean;
}

export interface DiceTermResult {
  kind: "dice";
  sign: 1 | -1;
  count: number;
  faces: number;
  keep: { mode: KeepMode; n: number } | null;
  dice: DieResult[];
  /** Signed sum of the kept dice. */
  value: number;
  /** Canonical notation, e.g. `2d20kh1`. */
  notation: string;
}

export interface ConstTermResult {
  kind: "const";
  sign: 1 | -1;
  /** Signed value. */
  value: number;
}

export type RollTerm = DiceTermResult | ConstTermResult;

export interface RollResult {
  /** Canonical expression, e.g. `2d20kh1+5`. */
  expr: string;
  total: number;
  terms: RollTerm[];
}

const MAX_DICE = 200;
const MAX_FACES = 1000;
const TWO_32 = 0x1_0000_0000;

const pool = new Uint32Array(64);
let poolIndex = pool.length;
const nextUint32 = (): number => {
  if (poolIndex >= pool.length) {
    crypto.getRandomValues(pool);
    poolIndex = 0;
  }
  return pool[poolIndex++]!;
};

/** Unbiased dice from the platform's secure generator (rejection sampling). */
export const cryptoRng: DiceRng = (faces) => {
  const limit = TWO_32 - (TWO_32 % faces);
  let value = nextUint32();
  while (value >= limit) value = nextUint32();
  return (value % faces) + 1;
};

/** Deterministic dice for tests (mulberry32). */
export function seededRng(seed: number): DiceRng {
  let state = seed >>> 0;
  return (faces) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / TWO_32) * faces) + 1;
  };
}

type ParsedTerm =
  | { kind: "dice"; sign: 1 | -1; count: number; faces: number; keep: { mode: KeepMode; n: number } | null }
  | { kind: "const"; sign: 1 | -1; value: number };

const TERM = /^(?:(\d*)d(\d+)(?:(kh|kl|dh|dl)(\d+))?|(\d+))$/;

/** Parses `2d20kh1+1d6-2`; throws on anything else. */
export function parseRoll(input: string): ParsedTerm[] {
  const text = input.replace(/\s+/g, "").toLowerCase();
  if (text === "") throw new Error("Enter dice to roll, such as 2d6+3.");
  const terms: ParsedTerm[] = [];
  let total = 0;
  let maxMagnitude = 0;
  for (const match of text.matchAll(/([+-]?)([^+-]+)/g)) {
    const sign = match[1] === "-" ? -1 : 1;
    const term = TERM.exec(match[2]!);
    if (term === null) throw new Error(`"${match[2]}" is not dice. Use a form such as 2d6+3.`);
    if (term[5] !== undefined) {
      const value = Number.parseInt(term[5], 10);
      maxMagnitude += value;
      terms.push({ kind: "const", sign, value });
      continue;
    }
    const count = term[1] === "" || term[1] === undefined ? 1 : Number.parseInt(term[1], 10);
    const faces = Number.parseInt(term[2]!, 10);
    total += count;
    maxMagnitude += count * faces;
    if (count < 1 || faces < 2 || faces > MAX_FACES || total > MAX_DICE) {
      throw new Error(`"${match[2]}" is out of range.`);
    }
    const keep = term[3] === undefined ? null : { mode: term[3] as KeepMode, n: Number.parseInt(term[4]!, 10) };
    if (keep !== null && (keep.n < 1 || keep.n > count)) throw new Error(`"${match[2]}" keeps more dice than it rolls.`);
    terms.push({ kind: "dice", sign, count, faces, keep });
  }
  if (!Number.isSafeInteger(maxMagnitude)) throw new Error("That number is too large. Try a smaller modifier.");
  const joined = text.replace(/^[+]/, "");
  if (terms.length === 0 || /[+-]$/.test(joined) || /[+-]{2}/.test(joined)) {
    throw new Error("Enter dice to roll, such as 2d6+3.");
  }
  return terms;
}

/** The message to show for dice that cannot be rolled, or null when they can. */
export function rollError(input: string): string | null {
  try {
    parseRoll(input);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Those dice cannot be rolled.";
  }
}

const notationOf = (term: Extract<ParsedTerm, { kind: "dice" }>): string =>
  `${term.count}d${term.faces}${term.keep === null ? "" : `${term.keep.mode}${term.keep.n}`}`;

function rollDiceTerm(term: Extract<ParsedTerm, { kind: "dice" }>, rng: DiceRng): DiceTermResult {
  const dice: DieResult[] = Array.from({ length: term.count }, () => {
    const value = rng(term.faces);
    return { value, kept: true, max: value === term.faces, min: value === 1 };
  });
  if (term.keep !== null) {
    const order = dice.map((die, index) => ({ die, index })).sort((left, right) => left.die.value - right.die.value || left.index - right.index);
    const { mode, n } = term.keep;
    const dropped =
      mode === "kh" ? order.slice(0, term.count - n)
      : mode === "kl" ? order.slice(n)
      : mode === "dl" ? order.slice(0, n)
      : order.slice(term.count - n);
    for (const entry of dropped) entry.die.kept = false;
  }
  const sum = dice.reduce((acc, die) => acc + (die.kept ? die.value : 0), 0);
  return { kind: "dice", sign: term.sign, count: term.count, faces: term.faces, keep: term.keep, dice, value: term.sign * sum, notation: notationOf(term) };
}

export function roll(input: string, rng: DiceRng = cryptoRng): RollResult {
  const terms: RollTerm[] = parseRoll(input).map((term) =>
    term.kind === "dice" ? rollDiceTerm(term, rng) : { kind: "const", sign: term.sign, value: term.sign * term.value },
  );
  const expr = terms
    .map((term, index) => {
      const body = term.kind === "dice" ? term.notation : `${Math.abs(term.value)}`;
      return `${term.sign < 0 ? "-" : index === 0 ? "" : "+"}${body}`;
    })
    .join("");
  return { expr, total: terms.reduce((sum, term) => sum + term.value, 0), terms };
}

/** A natural 20 or a natural 1 on the kept d20 of a roll. */
export function critState(terms: readonly RollTerm[]): "crit" | "fumble" | null {
  for (const term of terms) {
    if (term.kind !== "dice" || term.faces !== 20) continue;
    const kept = term.dice.filter((die) => die.kept);
    if (kept.length !== 1) return null;
    return kept[0]!.max ? "crit" : kept[0]!.min ? "fumble" : null;
  }
  return null;
}

const signed = (value: number): string => (value === 0 ? "" : value > 0 ? `+${value}` : `${value}`);

/** The d20 expression for a modifier under a roll mode: `2d20kh1+5`. */
export function d20Expression(modifier: number, mode: RollMode): string {
  const die = mode === "advantage" ? "2d20kh1" : mode === "disadvantage" ? "2d20kl1" : "1d20";
  return `${die}${signed(modifier)}`;
}

const DICE = /^(\d*)d(\d+)$/i;

const multiplied = (dice: string, factor: number): string => {
  const match = DICE.exec(dice.trim());
  if (match === null) return dice;
  const count = match[1] === "" ? 1 : Number.parseInt(match[1]!, 10);
  return `${count * factor}d${match[2]}`;
};

/**
 * The expression for a spec's dice terms. A critical hit doubles every die;
 * `extra` adds dice after the first term (a spell cast with a higher slot, a
 * mark's dice on a weapon hit).
 */
export function diceExpression(terms: readonly PlayDiceTerm[], options: { crit?: boolean; extra?: readonly string[] } = {}): string {
  const parts: string[] = [];
  let bonus = 0;
  const extra = (options.extra ?? []).filter((dice) => dice !== "");
  terms.forEach((term, index) => {
    if (term.dice !== "") parts.push(options.crit ? multiplied(term.dice, 2) : term.dice);
    if (index === 0) for (const dice of extra) parts.push(options.crit ? multiplied(dice, 2) : dice);
    bonus += term.bonus;
  });
  if (parts.length === 0) return `${bonus}`;
  return `${parts.join("+")}${signed(bonus)}`;
}

/** `dice` repeated `times` times: 1d6 three times is 3d6. */
export function repeatedDice(dice: string, times: number): string {
  return times <= 0 ? "" : multiplied(dice, times);
}
