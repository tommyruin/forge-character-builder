/**
 * Play state: what changes at the table and is not part of the character
 * document (hit points, spell slots, hit dice, conditions, death saves).
 *
 * Every function here is pure: it takes a state and returns the next one. The
 * play sheet supplies the limits (maximum hit points, slot counts).
 */

import type { PlaySheetDto, PlaySlotPool } from "@forge-cb/api";

export interface PlayState {
  v: 1;
  /** Current hit points; null means full. */
  hp: number | null;
  tempHp: number;
  /** Slots spent, keyed `<pool>:<level>`. */
  slotsUsed: Record<string, number>;
  /** Hit dice spent, keyed by die (`d8`). */
  hitDiceUsed: Record<string, number>;
  conditions: string[];
  exhaustion: number;
  deathSaves: { successes: number; failures: number };
  /** What the character is concentrating on, or null. */
  concentration: string | null;
  inspiration: boolean;
  /** The ammunition stack each ammunition weapon draws from, by attack action id. */
  ammoFor: Record<string, string>;
  /** Lasting spells that have been cast and are still running, by action id, with the level they were cast at. */
  active: Array<{ id: string; label: string; level?: number }>;
  /** Slotless casts used, keyed `<recharge>:<action id>` so a rest knows which return. */
  freeCastsUsed: Record<string, number>;
  /** Spell points spent, for a caster that uses them in place of slots. */
  spellPointsUsed: number;
  /**
   * The level each spell was last cast at, by action id, so the damage rolled
   * after its attack roll gets the dice that level adds.
   */
  castLevels: Record<string, number>;
}

export const PLAY_STATE_VERSION = 1;

export const defaultPlayState = (): PlayState => ({
  v: 1,
  hp: null,
  tempHp: 0,
  slotsUsed: {},
  hitDiceUsed: {},
  conditions: [],
  exhaustion: 0,
  deathSaves: { successes: 0, failures: 0 },
  concentration: null,
  inspiration: false,
  ammoFor: {},
  active: [],
  freeCastsUsed: {},
  spellPointsUsed: 0,
  castLevels: {},
});

type Limits = Pick<PlaySheetDto, "hp" | "slots" | "hitDice" | "rules"> & Partial<Pick<PlaySheetDto, "spellPoints">>;

export const freeCastKey = (recharge: "short" | "long", actionId: string): string => `${recharge}:${actionId}`;

export const freeCastsLeft = (state: PlayState, key: string, max: number): number =>
  Math.max(0, max - (state.freeCastsUsed[key] ?? 0));

export const spendFreeCast = (state: PlayState, key: string): PlayState => ({
  ...state,
  freeCastsUsed: { ...state.freeCastsUsed, [key]: (state.freeCastsUsed[key] ?? 0) + 1 },
});

export const spellPointsLeft = (state: PlayState, sheet: Limits): number =>
  Math.max(0, (sheet.spellPoints?.max ?? 0) - state.spellPointsUsed);

export const setSpellPointsUsed = (state: PlayState, sheet: Limits, used: number): PlayState => ({
  ...state,
  spellPointsUsed: Math.min(sheet.spellPoints?.max ?? 0, wholeNumber(used)),
});

export const slotKey = (pool: PlaySlotPool, level: number): string => `${pool}:${level}`;

export const currentHp = (state: PlayState, sheet: Limits): number =>
  state.hp === null ? sheet.hp.max : Math.min(Math.max(0, state.hp), sheet.hp.max);

const wholeNumber = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0);

/** Damage comes off temporary hit points first; dropping to 0 ends concentration. */
export function damage(state: PlayState, sheet: Limits, amount: number): PlayState {
  const hit = wholeNumber(amount);
  if (hit === 0) return state;
  const absorbed = Math.min(state.tempHp, hit);
  const hp = Math.max(0, currentHp(state, sheet) - (hit - absorbed));
  const next = { ...state, tempHp: state.tempHp - absorbed, hp };
  return hp === 0 ? endConcentration(next) : next;
}

/** Healing stops at the maximum; any healing from 0 clears the death saves. */
export function heal(state: PlayState, sheet: Limits, amount: number): PlayState {
  const gain = wholeNumber(amount);
  if (gain === 0) return state;
  const before = currentHp(state, sheet);
  const hp = Math.min(sheet.hp.max, before + gain);
  return {
    ...state,
    hp: hp >= sheet.hp.max ? null : hp,
    deathSaves: before === 0 ? { successes: 0, failures: 0 } : state.deathSaves,
  };
}

/** Temporary hit points do not stack: the larger amount is kept. */
export function gainTempHp(state: PlayState, amount: number): PlayState {
  const gain = wholeNumber(amount);
  return gain <= state.tempHp ? state : { ...state, tempHp: gain };
}

export const setTempHp = (state: PlayState, amount: number): PlayState => ({ ...state, tempHp: wholeNumber(amount) });

export const setHp = (state: PlayState, sheet: Limits, amount: number): PlayState => {
  const hp = Math.min(sheet.hp.max, wholeNumber(amount));
  const next = { ...state, hp: hp >= sheet.hp.max ? null : hp };
  return hp === 0 ? endConcentration(next) : next;
};

export function slotsLeft(state: PlayState, sheet: Limits, pool: PlaySlotPool, level: number): number {
  const slot = sheet.slots.find((entry) => entry.pool === pool && entry.level === level);
  return Math.max(0, (slot?.max ?? 0) - (state.slotsUsed[slotKey(pool, level)] ?? 0));
}

/** Sets how many slots of a level are spent (clamped to what the sheet gives). */
export function setSlotsUsed(state: PlayState, sheet: Limits, pool: PlaySlotPool, level: number, used: number): PlayState {
  const max = sheet.slots.find((entry) => entry.pool === pool && entry.level === level)?.max ?? 0;
  const next = { ...state.slotsUsed };
  const value = Math.min(max, wholeNumber(used));
  if (value === 0) delete next[slotKey(pool, level)];
  else next[slotKey(pool, level)] = value;
  return { ...state, slotsUsed: next };
}

export const spendSlot = (state: PlayState, sheet: Limits, pool: PlaySlotPool, level: number): PlayState =>
  setSlotsUsed(state, sheet, pool, level, (state.slotsUsed[slotKey(pool, level)] ?? 0) + 1);

export function hitDiceLeft(state: PlayState, sheet: Limits, die: string): number {
  const max = sheet.hitDice.find((entry) => entry.die === die)?.max ?? 0;
  return Math.max(0, max - (state.hitDiceUsed[die] ?? 0));
}

export function spendHitDie(state: PlayState, sheet: Limits, die: string, amount = 1): PlayState {
  const max = sheet.hitDice.find((entry) => entry.die === die)?.max ?? 0;
  const used = Math.min(max, (state.hitDiceUsed[die] ?? 0) + wholeNumber(amount));
  return { ...state, hitDiceUsed: { ...state.hitDiceUsed, [die]: used } };
}

export function toggleCondition(state: PlayState, name: string): PlayState {
  const has = state.conditions.includes(name);
  return { ...state, conditions: has ? state.conditions.filter((entry) => entry !== name) : [...state.conditions, name] };
}

export const setExhaustion = (state: PlayState, level: number): PlayState => ({
  ...state,
  exhaustion: Math.min(6, wholeNumber(level)),
});

/** Records a death save; a natural 1 counts as two failures and a natural 20 restores 1 hit point. */
export function deathSave(state: PlayState, sheet: Limits, total: number, natural: "crit" | "fumble" | null): PlayState {
  if (natural === "crit") return heal({ ...state, hp: 0 }, sheet, 1);
  const success = total >= 10;
  const failures = Math.min(3, state.deathSaves.failures + (success ? 0 : natural === "fumble" ? 2 : 1));
  const successes = Math.min(3, state.deathSaves.successes + (success ? 1 : 0));
  return { ...state, deathSaves: { successes, failures } };
}

export const setDeathSaves = (state: PlayState, successes: number, failures: number): PlayState => ({
  ...state,
  deathSaves: { successes: Math.min(3, wholeNumber(successes)), failures: Math.min(3, wholeNumber(failures)) },
});

export const setInspiration = (state: PlayState, on: boolean): PlayState => ({ ...state, inspiration: on });

/** Marks a lasting spell as cast and running. */
export function activate(state: PlayState, id: string, label: string, level?: number): PlayState {
  const entry = level === undefined ? { id, label } : { id, label, level };
  return { ...state, active: [...state.active.filter((candidate) => candidate.id !== id), entry] };
}

/** Ends a lasting spell; ending the one being concentrated on ends the concentration too. */
export function deactivate(state: PlayState, id: string): PlayState {
  const entry = state.active.find((candidate) => candidate.id === id);
  if (entry === undefined) return state;
  return {
    ...state,
    active: state.active.filter((candidate) => candidate.id !== id),
    concentration: state.concentration === entry.label ? null : state.concentration,
  };
}

/** Ends concentration, and with it the spell that needed it. */
export function endConcentration(state: PlayState): PlayState {
  if (state.concentration === null) return state;
  return {
    ...state,
    concentration: null,
    active: state.active.filter((entry) => entry.label !== state.concentration),
  };
}

/** Starts concentrating on a spell; whatever was being concentrated on before ends. */
export const setConcentration = (state: PlayState, label: string | null): PlayState =>
  label === null ? endConcentration(state) : { ...endConcentration(state), concentration: label };

/** The saving throw DC to keep concentrating after taking damage: 10, or half the damage if higher. */
export const concentrationDc = (amount: number): number => Math.max(10, Math.floor(wholeNumber(amount) / 2));

/**
 * A rest. A short rest returns the slots that recharge on one (Pact Magic). A
 * long rest restores hit points and every slot, clears temporary hit points
 * and death saves, lowers exhaustion by one, and returns hit dice: all of them
 * under the 2024 rules, half the total (at least one) otherwise.
 */
export function applyRest(state: PlayState, sheet: Limits, kind: "short" | "long"): PlayState {
  const slotsUsed = { ...state.slotsUsed };
  for (const slot of sheet.slots) {
    if (kind === "long" || slot.recharge === "short") delete slotsUsed[slotKey(slot.pool, slot.level)];
  }
  // A short rest returns only the slotless casts that come back on one.
  const freeCastsUsed = kind === "long"
    ? {}
    : Object.fromEntries(Object.entries(state.freeCastsUsed).filter(([key]) => !key.startsWith("short:")));
  if (kind === "short") return { ...state, slotsUsed, freeCastsUsed };
  const hitDiceUsed: Record<string, number> = {};
  if (sheet.rules.mode !== "2024") {
    const total = sheet.hitDice.reduce((sum, entry) => sum + entry.max, 0);
    let regain = Math.max(1, Math.floor(total / 2));
    // Larger dice come back first.
    const dice = [...sheet.hitDice].sort((left, right) => Number(right.die.slice(1)) - Number(left.die.slice(1)));
    for (const entry of dice) {
      const used = state.hitDiceUsed[entry.die] ?? 0;
      const back = Math.min(used, regain);
      regain -= back;
      if (used - back > 0) hitDiceUsed[entry.die] = used - back;
    }
  }
  return {
    ...state,
    hp: null,
    tempHp: 0,
    slotsUsed,
    hitDiceUsed,
    deathSaves: { successes: 0, failures: 0 },
    exhaustion: Math.max(0, state.exhaustion - 1),
    concentration: null,
    // Nothing cast before a night's rest is still running after it.
    active: [],
    freeCastsUsed,
    spellPointsUsed: 0,
    castLevels: {},
  };
}

/** Brings a stored state back inside the sheet's limits (after a level or slot change in Build). */
export function clampToSheet(state: PlayState, sheet: Limits): PlayState {
  const slotsUsed: Record<string, number> = {};
  for (const slot of sheet.slots) {
    const used = Math.min(slot.max, state.slotsUsed[slotKey(slot.pool, slot.level)] ?? 0);
    if (used > 0) slotsUsed[slotKey(slot.pool, slot.level)] = used;
  }
  const hitDiceUsed: Record<string, number> = {};
  for (const entry of sheet.hitDice) {
    const used = Math.min(entry.max, state.hitDiceUsed[entry.die] ?? 0);
    if (used > 0) hitDiceUsed[entry.die] = used;
  }
  const hp = state.hp === null ? null : Math.min(state.hp, sheet.hp.max);
  return {
    ...state,
    hp: hp !== null && hp >= sheet.hp.max ? null : hp,
    slotsUsed,
    hitDiceUsed,
    conditions: state.conditions.filter((name) => sheet.rules.conditions.includes(name)),
    spellPointsUsed: Math.min(state.spellPointsUsed, sheet.spellPoints?.max ?? 0),
  };
}

export const serialisePlayState = (state: PlayState): PlayState => ({ ...state, v: 1 });

/** Reads a stored state; anything unrecognised starts fresh. */
export function parsePlayState(value: unknown): PlayState {
  const base = defaultPlayState();
  if (value === null || typeof value !== "object" || (value as { v?: unknown }).v !== PLAY_STATE_VERSION) return base;
  const stored = value as Partial<PlayState>;
  const counts = (input: unknown): Record<string, number> =>
    input !== null && typeof input === "object"
      ? Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([, used]) => typeof used === "number" && used > 0)) as Record<string, number>
      : {};
  return {
    v: 1,
    hp: typeof stored.hp === "number" ? wholeNumber(stored.hp) : null,
    tempHp: wholeNumber(stored.tempHp ?? 0),
    slotsUsed: counts(stored.slotsUsed),
    hitDiceUsed: counts(stored.hitDiceUsed),
    conditions: Array.isArray(stored.conditions) ? stored.conditions.filter((name): name is string => typeof name === "string") : [],
    exhaustion: Math.min(6, wholeNumber(stored.exhaustion ?? 0)),
    deathSaves: {
      successes: Math.min(3, wholeNumber(stored.deathSaves?.successes ?? 0)),
      failures: Math.min(3, wholeNumber(stored.deathSaves?.failures ?? 0)),
    },
    concentration: typeof stored.concentration === "string" ? stored.concentration : null,
    inspiration: stored.inspiration === true,
    ammoFor: stored.ammoFor !== null && typeof stored.ammoFor === "object"
      ? Object.fromEntries(Object.entries(stored.ammoFor).filter(([, stack]) => typeof stack === "string"))
      : {},
    active: Array.isArray(stored.active)
      ? stored.active.filter((entry) => typeof entry?.id === "string" && typeof entry?.label === "string")
      : [],
    freeCastsUsed: counts(stored.freeCastsUsed),
    spellPointsUsed: wholeNumber(stored.spellPointsUsed ?? 0),
    castLevels: counts(stored.castLevels),
  };
}
