/**
 * Reading a usage line ("2/Long Rest", "7 charges/Dawn", "4d8/Short Rest", "Recharges after a
 * Short or Long Rest") back into a count and a recharge. Only lines in a known shape are read; a
 * line the engine does not understand ("Channel Divinity", "1/Turn") is left as text and never
 * tracked.
 */

import type { TrackerRecharge, TrackerUnit } from "@forge-cb/api";

export interface ParsedUsage {
  count: number;
  recharge: TrackerRecharge;
  unit: TrackerUnit;
}

const RECHARGE_WORDS: Readonly<Record<string, TrackerRecharge>> = {
  "short rest": "shortRest",
  "long rest": "longRest",
  dawn: "dawn",
  day: "day",
};

/**
 * The count and recharge a usage line states, or null when it is not in a shape the engine knows.
 * A line of several parts ("5 Focus Points — 1/Long Rest") is read from the part that is in one.
 */
export function parseUsageText(text: string | undefined | null): ParsedUsage | null {
  for (const part of (text ?? "").split("—")) {
    const parsed = parseUsagePart(sameShape(part));
    if (parsed !== null) return parsed;
  }
  return null;
}

/** The other ways to write a count and a rest, put as "1/Short Rest". */
function sameShape(text: string): string {
  return text.replace(/\s+/g, " ").trim()
    .replace(/\.$/, "")
    // Either rest gives it back, so the shorter one does.
    .replace(/\b(?:short or long|long or short) rest$/i, "Short Rest")
    // A rest with no count beside it gives back a single use.
    .replace(/^(?:recharges after an? )?((?:short|long) rest)$/i, "1/$1");
}

function parseUsagePart(value: string): ParsedUsage | null {

  const never = /^(\d+) \(no recharge\)$/i.exec(value);
  if (never) return { count: Number(never[1]), recharge: "never", unit: "uses" };
  const dice = /^(\d+) \(recharges on a dice roll\)$/i.exec(value);
  if (dice) return { count: Number(dice[1]), recharge: "diceRoll", unit: "uses" };

  // "4d8/Short Rest": a pool of dice, tracked as one use per die. The die's size stays in
  // the printed usage line; no tracker unit names dice, so the count stands as uses.
  const pool = /^(\d+)d\d+\s*\/\s*(short rest|long rest|dawn|day)$/i.exec(value);
  if (pool) {
    const count = Number(pool[1]);
    if (!Number.isSafeInteger(count) || count < 1) return null;
    return { count, recharge: RECHARGE_WORDS[pool[2]!.toLowerCase()]!, unit: "uses" };
  }

  // "2/Long Rest", "1 use/Short Rest", "15 HP/Long Rest": a count, an optional unit word, a recharge.
  const match = /^(\d+)(?: (uses?|charges?|minutes?|points?|hp|hit points?))?\s*\/\s*(short rest|long rest|dawn|day)$/i.exec(value);
  if (match === null) return null;
  const count = Number(match[1]);
  if (!Number.isSafeInteger(count) || count < 1) return null;
  const word = (match[2] ?? "uses").toLowerCase();
  const unit: TrackerUnit = word.startsWith("charge")
    ? "charges"
    : word.startsWith("minute")
      ? "minutes"
      : word.startsWith("point") || word === "hp" || word.startsWith("hit")
        ? "points"
        : "uses";
  return { count, recharge: RECHARGE_WORDS[match[3]!.toLowerCase()]!, unit };
}
