/**
 * Runs one play action as a single step: check what it costs, roll, apply the
 * result, pay the costs, and record it with one way back.
 *
 * The roll and its effect show at once. Costs the character document holds
 * (an item, a feature use) are written by the engine in one call; if that
 * write is refused, everything the action did is put back.
 */

import type { PlayActionSpec, PlayCost, PlaySheetDto, PlaySlotPool, RollSpec } from "@forge-cb/api";
import { critState, cryptoRng, d20Expression, diceExpression, repeatedDice, roll, type DiceRng, type RollMode } from "./dice.js";
import type { PlayStore, RollRecord } from "./playStore.js";
import {
  activate,
  applyRest,
  currentHp,
  deathSave,
  gainTempHp,
  heal,
  hitDiceLeft,
  setConcentration,
  setSpellPointsUsed,
  slotsLeft,
  spellPointsLeft,
  spendFreeCast,
  spendHitDie,
  spendSlot,
  type PlayState,
} from "./state.js";

/** The engine calls an action may need; the app's `api` satisfies it. */
export interface PlayEngine {
  applyCosts(characterId: string, request: { actionId: string; costs: PlayCost[] }): Promise<unknown>;
  rest(characterId: string, kind: "short" | "long"): Promise<unknown>;
  /** How deep the character's own undo history is, when the host can say. */
  undoDepth?(characterId: string): number;
  /** Steps the character document back one change. */
  undoLastChange?(characterId: string): Promise<unknown>;
}

export interface ActionChoice {
  /**
   * Which part to roll. `attack` rolls the d20 and pays the costs; `damage`
   * rolls the dice of an attack already made and costs nothing; `all` does
   * the whole action (the default for anything without a d20); `cast` pays
   * for a lasting spell and starts it without rolling anything.
   */
  part?: "attack" | "damage" | "all" | "cast";
  /**
   * Roll only: nothing is paid and nothing takes effect. For a lasting spell
   * that is already running (a conjured weapon's attack on a later turn).
   */
  free?: boolean;
  mode?: RollMode;
  /** Roll damage as a critical hit (every die doubled). */
  crit?: boolean;
  slot?: { pool: PlaySlotPool; level: number };
  /** Cast with spell points, at this level. */
  points?: { level: number; points: number };
  /** Cast with one of the spell's slotless casts, counted under this key. */
  freeCast?: string;
  /** The level a lasting spell was cast at; filled in from play state. */
  runningLevel?: number;
  /** Dice added to an attack's damage by spells that are running (a mark on the target). */
  extraDice?: string[];
  /** The ammunition stack an ammunition weapon draws from. */
  ammunition?: string;
  /** Dice typed by hand for an action the engine has no rule for. */
  manualDice?: string;
  /** What a hand-typed roll does. */
  manualEffect?: "heal" | "temp-hp" | "none";
  /** Leave the costs unpaid (a hand-rolled item the player chose to keep). */
  skipCosts?: boolean;
}

export interface ActionContext {
  characterId: string;
  sheet: PlaySheetDto;
  store: PlayStore;
  engine: PlayEngine;
  rng?: DiceRng;
  now?: () => number;
  newId?: () => string;
}

export interface ActionResult {
  actionId: string;
  records: RollRecord[];
  /** What happened, in words, for the confirmation message. */
  applied: string[];
}

const defaultId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const isEngineCost = (cost: PlayCost): boolean => cost.kind === "item" || cost.kind === "ammunition" || cost.kind === "tracker";

/** The roll mode a spec is made with when the player has not chosen one. */
export const defaultMode = (spec: RollSpec): RollMode => spec.advantage ?? "normal";

export function d20Penalty(sheet: PlaySheetDto, state: PlayState): number {
  return sheet.rules.exhaustionD20Penalty * state.exhaustion;
}

/** Give a manual edit its own Undo, so undoing an earlier roll cannot wipe out newer damage. */
export function adjustPlayState(store: PlayStore, label: string, change: (current: PlayState) => PlayState): void {
  const before = store.getSnapshot().state;
  const next = change(before);
  if (next === before) return;
  store.commit(next, [], { actionId: defaultId(), label, before, logIds: [], engineDepth: null });
}

function costsOf(action: PlayActionSpec, choice: ActionChoice): PlayCost[] {
  if (choice.part === "damage" || choice.skipCosts || choice.free) return [];
  const costs = [...action.costs];
  if (choice.slot !== undefined) costs.push({ kind: "slot", pool: choice.slot.pool, level: choice.slot.level });
  if (choice.points !== undefined) costs.push({ kind: "points", points: choice.points.points, level: choice.points.level });
  if (choice.freeCast !== undefined) costs.push({ kind: "free-cast", key: choice.freeCast });
  if (choice.ammunition !== undefined) costs.push({ kind: "ammunition", identifier: choice.ammunition, amount: 1 });
  return costs;
}

/** Why an action cannot be paid for from play state, or null when it can. */
function shortfall(costs: readonly PlayCost[], state: PlayState, sheet: PlaySheetDto): string | null {
  for (const cost of costs) {
    if (cost.kind === "slot" && slotsLeft(state, sheet, cost.pool, cost.level) < 1) {
      return `No level ${cost.level} slots left. Pick another slot or take a rest.`;
    }
    if (cost.kind === "points" && spellPointsLeft(state, sheet) < cost.points) {
      return `Not enough spell points: this costs ${cost.points}. Pick a lower level or take a long rest.`;
    }
    if (cost.kind === "hit-die" && hitDiceLeft(state, sheet, cost.die) < cost.amount) {
      return `No ${cost.die} hit dice left. A long rest brings them back.`;
    }
  }
  return null;
}

/**
 * How many levels above the spell's own it is being cast at. A lasting spell
 * keeps the level it was cast at for the rolls made while it runs.
 */
function levelsAbove(action: PlayActionSpec, choice: ActionChoice): number {
  const base = action.options.spellLevel;
  const level = choice.slot?.level ?? choice.points?.level ?? choice.runningLevel;
  return base === undefined || level === undefined ? 0 : Math.max(0, level - base);
}

/** The dice a spell gains from being cast above its own level. */
function upcastDice(action: PlayActionSpec, choice: ActionChoice): string {
  const per = action.options.perSlotLevel;
  return per === undefined ? "" : repeatedDice(per, Math.floor(levelsAbove(action, choice) / (action.options.slotLevelStep ?? 1)));
}

/** Only follow-up rolls inherit a previous cast's level. A fresh slotless cast starts at base. */
function rollChoice(action: PlayActionSpec, given: ActionChoice, state: PlayState): ActionChoice {
  const runningLevel = given.free || given.part === "damage"
    ? state.active.find((entry) => entry.id === action.id)?.level ?? state.castLevels[action.id]
    : undefined;
  return { ...given, runningLevel };
}

/** The same scaled dice for the button label and for the roll itself. */
function actionExpression(action: PlayActionSpec, spec: RollSpec, choice: ActionChoice): string {
  return diceExpression(spec.dice, { crit: choice.crit === true, extra: [upcastDice(action, choice), ...(choice.extraDice ?? [])] });
}

export function previewDice(action: PlayActionSpec, spec: RollSpec, given: ActionChoice, state: PlayState): string {
  return actionExpression(action, spec, rollChoice(action, given, state));
}

export async function performAction(action: PlayActionSpec, given: ActionChoice, context: ActionContext): Promise<ActionResult> {
  const { characterId, sheet, store, engine } = context;
  const rng = context.rng ?? cryptoRng;
  const now = context.now ?? Date.now;
  const newId = context.newId ?? defaultId;
  const before = store.getSnapshot().state;
  const choice = rollChoice(action, given, before);
  const actionId = newId();
  const hasD20 = action.rolls.some((spec) => spec.toHit !== null);
  const part = choice.part ?? (hasD20 ? "attack" : "all");
  const costs = costsOf(action, { ...choice, part });
  const short = shortfall(costs, before, sheet);
  if (short !== null) throw new Error(short);

  const records: RollRecord[] = [];
  const totals = new Map<string, number>();
  const record = (spec: Pick<RollSpec, "kind">, expr: string, detail: string, mode: RollMode, dc?: number): RollRecord => {
    const result = roll(expr, rng);
    const entry: RollRecord = {
      id: newId(),
      at: now(),
      expr: result.expr,
      label: action.label,
      total: result.total,
      terms: result.terms,
      visibility: "public",
      rollerId: characterId,
      tokenId: null,
      kind: spec.kind === "initiative" ? "initiative" : "roll",
      event: null,
      encounterId: null,
      play: {
        characterId,
        actionId,
        rollKind: spec.kind,
        mode,
        crit: critState(result.terms),
        detail,
        ...(dc === undefined ? {} : { dc }),
        applied: [],
      },
    };
    records.push(entry);
    return entry;
  };

  const penalty = d20Penalty(sheet, before);
  // Casting a lasting spell rolls only what takes effect on the caster there
  // and then (temporary hit points it grants); its other rolls come later.
  const onCast = new Set(
    action.effects.flatMap((effect) => (effect.kind === "heal" || effect.kind === "temp-hp" ? [effect.from] : [])),
  );
  for (const spec of part === "cast" ? action.rolls.filter((entry) => onCast.has(entry.id)) : action.rolls) {
    if (spec.toHit !== null && part !== "damage") {
      const mode = choice.mode ?? defaultMode(spec);
      // One attack roll per ray or beam, with those a higher slot adds.
      const attacks = Math.max(1, spec.count) + (action.options.perSlotCount ?? 0) * levelsAbove(action, choice);
      for (let index = 0; index < attacks; index++) {
        record(spec, d20Expression(spec.toHit.modifier - penalty, mode), "to hit", mode);
      }
    }
    const rollsDice = spec.dice.length > 0 && (part === "damage" || part === "all" || spec.toHit === null);
    if (rollsDice) {
      const expr = actionExpression(action, spec, choice);
      const types = [...new Set(spec.dice.map((term) => term.type).filter((type) => type !== ""))].join(" and ");
      const detail = spec.kind === "heal" || spec.kind === "hit-die"
        ? (types.includes("temporary") ? "temporary hit points" : "healing")
        : types === "" ? "damage" : `${types} damage`;
      // Damage that needs no attack roll is rolled once per dart, with those a higher slot adds.
      const times = spec.toHit === null
        ? Math.max(1, spec.count) + (action.options.perSlotCount ?? 0) * levelsAbove(action, choice)
        : 1;
      let sum = 0;
      for (let index = 0; index < times; index++) {
        const entry = record(spec, expr, detail, "normal", spec.save?.dc);
        sum += Math.max(0, entry.total);
        if (spec.save?.halfOnSuccess) entry.play.applied.push(`${Math.floor(entry.total / 2)} on a successful save`);
      }
      totals.set(spec.id, sum);
      if (times > 1) records[records.length - 1]!.play.applied.push(`${times} rolls, ${sum} in all`);
    }
  }
  let manualTotal: number | null = null;
  if (choice.manualDice !== undefined && choice.manualDice.trim() !== "") {
    const entry = record({ kind: "damage" }, choice.manualDice, "rolled by hand", "normal");
    manualTotal = Math.max(0, entry.total);
  }

  // Effects on the character's own play state.
  let next = before;
  const applied: string[] = [];
  for (const cost of costs) {
    if (cost.kind === "slot") {
      next = spendSlot(next, sheet, cost.pool, cost.level);
      applied.push(`Spent a level ${cost.level} slot`);
    } else if (cost.kind === "points") {
      next = setSpellPointsUsed(next, sheet, next.spellPointsUsed + cost.points);
      applied.push(`Spent ${cost.points} spell points`);
    } else if (cost.kind === "free-cast") {
      next = spendFreeCast(next, cost.key);
      applied.push("Used a cast that needs no slot");
    } else if (cost.kind === "hit-die") {
      next = spendHitDie(next, sheet, cost.die, cost.amount);
      applied.push(`Spent a ${cost.die} hit die`);
    }
  }
  const healBy = (amount: number): void => {
    const from = currentHp(next, sheet);
    next = heal(next, sheet, amount);
    applied.push(`Healed ${currentHp(next, sheet) - from}`);
  };
  // Paying for a spell records the level it was cast at (none for a ritual or a slotless cast).
  if (action.kind === "spell" && part !== "damage" && choice.free !== true && choice.skipCosts !== true) {
    const castLevels = { ...next.castLevels };
    const level = choice.slot?.level ?? choice.points?.level;
    if (level === undefined) delete castLevels[action.id];
    else castLevels[action.id] = level;
    next = { ...next, castLevels };
  }
  let rest: "short" | "long" | null = null;
  const takesEffect = part !== "damage" && choice.free !== true;
  if (takesEffect) {
    if (action.sustained && part === "cast") applied.push(`Cast ${action.label}`);
    for (const effect of action.effects) {
      if (effect.kind === "heal") healBy(totals.get(effect.from) ?? 0);
      else if (effect.kind === "temp-hp") {
        next = gainTempHp(next, totals.get(effect.from) ?? 0);
        applied.push(`Temporary hit points: ${next.tempHp}`);
      } else if (effect.kind === "concentration") {
        next = setConcentration(next, effect.label);
        applied.push(`Concentrating on ${effect.label}`);
      } else if (effect.kind === "rest") {
        rest = effect.rest;
        next = applyRest(next, sheet, effect.rest);
        applied.push(effect.rest === "long" ? "Took a long rest" : "Took a short rest");
      }
    }
    // Recasting ends the old concentration first, even when both spells have the same name.
    if (action.sustained) next = activate(next, action.id, action.label, choice.slot?.level ?? choice.points?.level);
    if (manualTotal !== null && choice.manualEffect === "heal") healBy(manualTotal);
    if (manualTotal !== null && choice.manualEffect === "temp-hp") {
      next = gainTempHp(next, manualTotal);
      applied.push(`Temporary hit points: ${next.tempHp}`);
    }
  }
  const engineCosts = costs.filter(isEngineCost);
  for (const cost of engineCosts) {
    if (cost.kind === "tracker") applied.push(`Used 1 ${action.label}`);
    else if (cost.kind === "ammunition") applied.push("Used 1 ammunition");
    else applied.push(`Used 1 ${action.label}`);
  }
  if (records.length > 0) {
    const last = records[records.length - 1]!;
    last.play.applied = [...last.play.applied, ...applied];
  }

  // Show it now; the document-held costs follow.
  const needsEngine = engineCosts.length > 0 || rest !== null;
  store.commit(next, records, {
    actionId,
    label: action.label,
    before,
    logIds: records.map((entry) => entry.id),
    engineDepth: null,
  });
  if (needsEngine) {
    try {
      if (engineCosts.length > 0) await engine.applyCosts(characterId, { actionId, costs: engineCosts });
      if (rest !== null) await engine.rest(characterId, rest);
      store.setUndoDepth(actionId, engine.undoDepth?.(characterId) ?? null);
    } catch (error) {
      store.revert(actionId);
      throw error;
    }
  }
  return { actionId, records, applied };
}

/** A plain roll from the sheet: a check, a save, a skill, initiative. */
export function rollSpecNow(spec: RollSpec, mode: RollMode | undefined, context: ActionContext): RollRecord {
  const { store, sheet } = context;
  const rng = context.rng ?? cryptoRng;
  const state = store.getSnapshot().state;
  const chosen = mode ?? defaultMode(spec);
  const result = roll(d20Expression((spec.toHit?.modifier ?? 0) - d20Penalty(sheet, state), chosen), rng);
  const natural = critState(result.terms);
  const applied: string[] = [];
  let next = state;
  if (spec.kind === "death-save") {
    next = deathSave(state, sheet, result.total, natural);
    applied.push(natural === "crit" ? "Back on 1 hit point" : result.total >= 10 ? "Success" : natural === "fumble" ? "Two failures" : "Failure");
  }
  return logRoll(context, result, spec.label, {
    rollKind: spec.kind,
    mode: chosen,
    crit: natural,
    detail: spec.kind === "save" || spec.kind === "death-save" ? "save" : spec.kind === "initiative" ? "initiative" : "check",
    ...(spec.save === null ? {} : { dc: spec.save.dc }),
    applied,
  }, next);
}

/** Roll exactly what the player entered. No sheet modifiers, costs or changes to Undo. */
export function rollCustomDice(input: string, store: PlayStore, rng: DiceRng = cryptoRng): RollRecord {
  const result = roll(input, rng);
  return logRoll({ store, characterId: store.characterId }, result, "Dice", {
    rollKind: "custom",
    mode: "normal",
    crit: critState(result.terms),
    detail: result.expr,
    applied: [],
  }, store.getSnapshot().state);
}

function logRoll(
  context: Pick<ActionContext, "store" | "characterId" | "now" | "newId">,
  result: ReturnType<typeof roll>,
  label: string,
  play: Omit<RollRecord["play"], "characterId" | "actionId">,
  next: PlayState,
): RollRecord {
  const { store, characterId, newId = defaultId, now = Date.now } = context;
  const before = store.getSnapshot().state;
  const actionId = next === before ? null : newId();
  const entry: RollRecord = {
    id: newId(),
    at: now(),
    ...result,
    label,
    visibility: "public",
    rollerId: characterId,
    tokenId: null,
    kind: play.rollKind === "initiative" ? "initiative" : "roll",
    event: null,
    encounterId: null,
    play: { characterId, actionId, ...play },
  };
  store.commit(next, [entry], actionId === null ? null : { actionId, label, before, logIds: [entry.id], engineDepth: null });
  return entry;
}

/**
 * Takes the latest action back: play state, its rolls, and (when it changed
 * the character document and nothing has changed it since) that change too.
 * Returns false when the document change could not be undone from here.
 */
export async function undoAction(actionId: string, context: Pick<ActionContext, "characterId" | "store" | "engine">): Promise<boolean> {
  const entry = context.store.revert(actionId);
  if (entry === null || entry.engineDepth === null) return true;
  const { engine, characterId } = context;
  if (engine.undoLastChange === undefined || engine.undoDepth?.(characterId) !== entry.engineDepth) return false;
  await engine.undoLastChange(characterId);
  return true;
}
