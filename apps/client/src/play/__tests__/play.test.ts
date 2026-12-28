import { describe, expect, it } from "vitest";
import type { PlayActionSpec, PlaySheetDto, RollSpec } from "@forge-cb/api";
import { critState, d20Expression, diceExpression, parseRoll, roll, rollError, seededRng, type DiceRng } from "../dice";
import { adjustPlayState, performAction, previewDice, rollCustomDice, rollSpecNow, undoAction, type PlayEngine } from "../performAction";
import { createPlayStore, forgetPlayData, playLogKey, playStateKey, playStoreFor, type PlayStorage } from "../playStore";
import {
  applyRest,
  clampToSheet,
  concentrationDc,
  currentHp,
  damage,
  deathSave,
  defaultPlayState,
  gainTempHp,
  heal,
  parsePlayState,
  spendHitDie,
  spendSlot,
} from "../state";

/** Dice that come up as listed, in order. */
const fixedRng = (...values: number[]): DiceRng => {
  let index = 0;
  return () => values[index++ % values.length]!;
};

const spec = (extra: Partial<RollSpec> & Pick<RollSpec, "id" | "kind">): RollSpec => ({
  label: "Roll",
  toHit: null,
  dice: [],
  text: "",
  save: null,
  advantage: null,
  advantageSources: [],
  notes: [],
  count: 1,
  ...extra,
});

const action = (extra: Partial<PlayActionSpec> & Pick<PlayActionSpec, "id" | "kind">): PlayActionSpec => ({
  label: "Action",
  sourceId: null,
  elementId: null,
  sustained: false,
  detail: "",
  costs: [],
  rolls: [],
  effects: [],
  mapped: true,
  notes: [],
  options: {},
  ...extra,
});

const sheet = (extra: Partial<PlaySheetDto> = {}): PlaySheetDto => ({
  rules: { mode: "2014", exhaustionD20Penalty: 0, conditions: ["Poisoned", "Prone"] },
  hp: { max: 20 },
  hitDice: [{ die: "d10", max: 3 }],
  armorClass: 16,
  speed: 30,
  proficiency: 2,
  initiative: spec({ id: "initiative", kind: "initiative", toHit: { modifier: 2, contributions: [] } }),
  abilities: [],
  saves: [],
  skills: [],
  deathSave: spec({ id: "death-save", kind: "death-save", toHit: { modifier: 0, contributions: [] }, save: { ability: "", dc: 10 } }),
  casters: [],
  slots: [
    { pool: "spell", level: 1, max: 2, recharge: "long" },
    { pool: "spell", level: 2, max: 1, recharge: "long" },
    { pool: "pact", level: 1, max: 1, recharge: "short" },
  ],
  spellPoints: null,
  actions: [],
  ...extra,
});

const memoryStorage = (): PlayStorage & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (key) => data.get(key),
    put: async (key, value) => void data.set(key, structuredClone(value)),
    delete: async (key) => void data.delete(key),
  };
};

const fakeEngine = (fail = false): PlayEngine & { calls: unknown[]; depth: number; undone: number } => {
  const engine = {
    calls: [] as unknown[],
    depth: 0,
    undone: 0,
    applyCosts: async (_id: string, request: unknown) => {
      if (fail) throw new Error("Only 0 of Mending Tonic left.");
      engine.calls.push(request);
      engine.depth += 1;
    },
    rest: async (_id: string, kind: string) => {
      engine.calls.push({ rest: kind });
      engine.depth += 1;
    },
    undoDepth: () => engine.depth,
    undoLastChange: async () => {
      engine.depth -= 1;
      engine.undone += 1;
    },
  };
  return engine;
};

const tonic = action({
  id: "item:tonic",
  kind: "item",
  label: "Mending Tonic",
  costs: [{ kind: "item", identifier: "tonic-1", amount: 1 }],
  rolls: [spec({ id: "item:tonic:roll", kind: "heal", dice: [{ dice: "2d4", bonus: 2, type: "healing", contributions: [] }] })],
  effects: [{ kind: "heal", from: "item:tonic:roll" }],
});

describe("dice", () => {
  it("rolls the same dice from the same seed", () => {
    expect(roll("4d6+2", seededRng(7))).toEqual(roll("4d6+2", seededRng(7)));
    const result = roll("3d8-1", seededRng(3));
    for (const term of result.terms) {
      if (term.kind === "dice") for (const die of term.dice) expect(die.value).toBeGreaterThanOrEqual(1), expect(die.value).toBeLessThanOrEqual(8);
    }
  });

  it("keeps the higher die with advantage and the lower with disadvantage", () => {
    expect(roll(d20Expression(5, "advantage"), fixedRng(4, 17))).toMatchObject({ expr: "2d20kh1+5", total: 22 });
    expect(roll(d20Expression(5, "disadvantage"), fixedRng(4, 17)).total).toBe(9);
    expect(roll(d20Expression(-1, "normal"), fixedRng(10))).toMatchObject({ expr: "1d20-1", total: 9 });
  });

  it("reads a natural 20 and a natural 1 from the kept die", () => {
    expect(critState(roll("2d20kh1", fixedRng(20, 1)).terms)).toBe("crit");
    expect(critState(roll("2d20kl1", fixedRng(20, 1)).terms)).toBe("fumble");
    expect(critState(roll("1d20+3", fixedRng(12)).terms)).toBeNull();
  });

  it("doubles the dice, not the bonus, on a critical hit, and adds slot dice", () => {
    const terms = [
      { dice: "1d8", bonus: 3, type: "slashing", contributions: [] },
      { dice: "1d6", bonus: 0, type: "cold", contributions: [] },
    ];
    expect(diceExpression(terms)).toBe("1d8+1d6+3");
    expect(diceExpression(terms, { crit: true })).toBe("2d8+2d6+3");
    expect(diceExpression([terms[0]!], { extra: ["2d8"] })).toBe("1d8+2d8+3");
    expect(diceExpression([terms[0]!], { crit: true, extra: ["", "1d6"] })).toBe("2d8+2d6+3");
    expect(diceExpression([{ dice: "", bonus: 10, type: "", contributions: [] }])).toBe("10");
  });

  it("refuses what is not dice, with a message that says what to type", () => {
    expect(rollError("2d6+3")).toBeNull();
    expect(rollError("")).toMatch(/such as 2d6\+3/);
    expect(rollError("two dice")).toMatch(/is not dice/);
    expect(rollError("2d6+")).not.toBeNull();
    expect(() => parseRoll("3d6kh4")).toThrow();
    expect(rollError("1d6+9007199254740991")).toMatch(/too large/);
  });
});

describe("play state", () => {
  const limits = sheet();

  it("takes damage from temporary hit points first and stops at 0", () => {
    let state = gainTempHp(defaultPlayState(), 5);
    state = damage(state, limits, 8);
    expect(state.tempHp).toBe(0);
    expect(currentHp(state, limits)).toBe(17);
    state = damage({ ...state, concentration: "Bless" }, limits, 99);
    expect(currentHp(state, limits)).toBe(0);
    expect(state.concentration).toBeNull();
  });

  it("caps healing at the maximum and clears death saves when healed from 0", () => {
    let state = damage(defaultPlayState(), limits, 20);
    state = { ...state, deathSaves: { successes: 1, failures: 2 } };
    state = heal(state, limits, 5);
    expect(currentHp(state, limits)).toBe(5);
    expect(state.deathSaves).toEqual({ successes: 0, failures: 0 });
    expect(heal(state, limits, 500).hp).toBeNull();
  });

  it("keeps the larger temporary hit points", () => {
    expect(gainTempHp(gainTempHp(defaultPlayState(), 8), 5).tempHp).toBe(8);
  });

  it("counts death saves: a 1 is two failures, a 20 is 1 hit point", () => {
    const down = damage(defaultPlayState(), limits, 20);
    expect(deathSave(down, limits, 12, null).deathSaves).toEqual({ successes: 1, failures: 0 });
    expect(deathSave(down, limits, 1, "fumble").deathSaves).toEqual({ successes: 0, failures: 2 });
    expect(currentHp(deathSave(down, limits, 20, "crit"), limits)).toBe(1);
  });

  it("returns pact slots on a short rest and everything on a long rest", () => {
    let state = spendSlot(spendSlot(spendSlot(defaultPlayState(), limits, "spell", 1), limits, "spell", 2), limits, "pact", 1);
    state = spendHitDie(spendHitDie(spendHitDie(damage(state, limits, 9), limits, "d10"), limits, "d10"), limits, "d10");
    const short = applyRest(state, limits, "short");
    expect(short.slotsUsed).toEqual({ "spell:1": 1, "spell:2": 1 });
    expect(currentHp(short, limits)).toBe(11);
    const long = applyRest({ ...state, exhaustion: 2 }, limits, "long");
    expect(long.slotsUsed).toEqual({});
    expect(long.hp).toBeNull();
    expect(long.exhaustion).toBe(1);
    // 2014 rules: half of three hit dice, at least one, comes back.
    expect(long.hitDiceUsed).toEqual({ d10: 2 });
    expect(applyRest(state, sheet({ rules: { ...limits.rules, mode: "2024" } }), "long").hitDiceUsed).toEqual({});
  });

  it("fits a stored state to a changed sheet and ignores an unknown one", () => {
    const state = { ...defaultPlayState(), hp: 30, slotsUsed: { "spell:1": 5, "spell:9": 1 }, conditions: ["Prone", "Gone"] };
    const fitted = clampToSheet(state, limits);
    expect(fitted.hp).toBeNull();
    expect(fitted.slotsUsed).toEqual({ "spell:1": 2 });
    expect(fitted.conditions).toEqual(["Prone"]);
    expect(parsePlayState({ v: 99, hp: 3 })).toEqual(defaultPlayState());
    expect(parsePlayState({ ...defaultPlayState(), hp: 4 }).hp).toBe(4);
  });
});

describe("performing an action", () => {
  const context = (store = createPlayStore("c1", memoryStorage()), engine = fakeEngine(), rng: DiceRng = fixedRng(3, 4)) => {
    let id = 0;
    return { characterId: "c1", sheet: sheet(), store, engine, rng, now: () => 1000, newId: () => `id${id++}` };
  };

  it("uses a potion: rolls, heals up to the maximum, spends one, logs once", async () => {
    const ctx = context();
    ctx.store.update((state) => damage(state, ctx.sheet, 6));
    const result = await performAction(tonic, {}, ctx);
    // 2d4 (3 + 4) + 2 = 9, but only 6 hit points were missing.
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({ expr: "2d4+2", total: 9, label: "Mending Tonic" });
    expect(result.applied).toEqual(["Healed 6", "Used 1 Mending Tonic"]);
    expect(ctx.store.getSnapshot().state.hp).toBeNull();
    expect(ctx.engine.calls).toEqual([{ actionId: result.actionId, costs: tonic.costs }]);
    expect(ctx.store.getSnapshot().log).toHaveLength(1);
  });

  it("takes the whole action back in one undo", async () => {
    const ctx = context();
    ctx.store.update((state) => damage(state, ctx.sheet, 6));
    const result = await performAction(tonic, {}, ctx);
    expect(await undoAction(result.actionId, ctx)).toBe(true);
    const snapshot = ctx.store.getSnapshot();
    expect(currentHp(snapshot.state, ctx.sheet)).toBe(14);
    expect(snapshot.log[0]!.play.undone).toBe(true);
    expect(ctx.engine.undone).toBe(1);
    expect(snapshot.undo).toBeNull();
  });

  it("undoes manual damage without reverting an earlier item, even after a custom roll", async () => {
    const ctx = context();
    ctx.store.update((state) => damage(state, ctx.sheet, 10));
    const tonicUse = await performAction(tonic, {}, ctx);
    adjustPlayState(ctx.store, "damage", (state) => damage(state, ctx.sheet, 5));
    const undo = ctx.store.getSnapshot().undo!;
    expect(undo.label).toBe("damage");
    expect(ctx.store.revert(tonicUse.actionId)).toBeNull();
    expect(currentHp(ctx.store.getSnapshot().state, ctx.sheet)).toBe(14);
    const roll = rollCustomDice("2d6 + 3", ctx.store, fixedRng(3, 4));
    expect(roll).toMatchObject({
      total: 10, expr: "2d6+3", label: "Dice", play: { rollKind: "custom", actionId: null, characterId: "c1" },
    });
    expect(await undoAction(undo.actionId, ctx)).toBe(true);
    expect(currentHp(ctx.store.getSnapshot().state, ctx.sheet)).toBe(19);
    expect(ctx.store.getSnapshot().log).toEqual([...tonicUse.records, roll]);
    expect(ctx.engine.undone).toBe(0);
  });

  it("gives death saves an Undo without discarding the damage that brought HP to zero", async () => {
    const ctx = context(undefined, undefined, fixedRng(20));
    adjustPlayState(ctx.store, "damage", (state) => damage(state, ctx.sheet, 20));
    const save = rollSpecNow(ctx.sheet.deathSave, undefined, ctx);
    expect(ctx.store.getSnapshot().state.hp).toBe(1);
    expect(await undoAction(save.play.actionId!, ctx)).toBe(true);
    expect(ctx.store.getSnapshot().state.hp).toBe(0);
    expect(ctx.store.getSnapshot().log[0]!.play.undone).toBe(true);
  });

  it("drops an outdated Undo after a sheet change clamps HP", () => {
    const ctx = context();
    adjustPlayState(ctx.store, "damage", (state) => damage(state, ctx.sheet, 3));
    ctx.store.update((state) => clampToSheet(state, sheet({ hp: { max: 12 } })));
    expect(ctx.store.getSnapshot().undo).toBeNull();
  });

  it("leaves the document alone when something else changed it since", async () => {
    const ctx = context();
    const result = await performAction(tonic, {}, ctx);
    ctx.engine.depth += 1;
    expect(await undoAction(result.actionId, ctx)).toBe(false);
    expect(ctx.engine.undone).toBe(0);
  });

  it("puts everything back when the engine refuses the cost", async () => {
    const ctx = context(undefined, fakeEngine(true));
    ctx.store.update((state) => damage(state, ctx.sheet, 6));
    await expect(performAction(tonic, {}, ctx)).rejects.toThrow(/Only 0 of Mending Tonic left/);
    const snapshot = ctx.store.getSnapshot();
    expect(currentHp(snapshot.state, ctx.sheet)).toBe(14);
    expect(snapshot.log.every((entry) => entry.play.undone)).toBe(true);
  });

  it("casts with a higher slot: spends that slot and adds its dice", async () => {
    const ctx = context(undefined, undefined, fixedRng(2));
    const spell = action({
      id: "spell:bolt",
      kind: "spell",
      label: "Ember Bolt",
      rolls: [spec({ id: "spell:bolt:roll", kind: "damage", save: { ability: "Dexterity", dc: 13 }, dice: [{ dice: "2d6", bonus: 0, type: "fire", contributions: [] }] })],
      effects: [{ kind: "concentration", label: "Ember Bolt" }],
      options: { slots: [{ pool: "spell", level: 1 }, { pool: "spell", level: 2 }], spellLevel: 1, perSlotLevel: "1d6" },
    });
    expect(previewDice(spell, spell.rolls[0]!, { slot: { pool: "spell", level: 2 } }, ctx.store.getSnapshot().state)).toBe("2d6+1d6");
    const result = await performAction(spell, { slot: { pool: "spell", level: 2 } }, ctx);
    expect(result.records[0]).toMatchObject({ expr: "2d6+1d6", total: 6 });
    expect(result.records[0]!.play).toMatchObject({ detail: "fire damage", dc: 13 });
    const state = ctx.store.getSnapshot().state;
    expect(state.slotsUsed).toEqual({ "spell:2": 1 });
    expect(state.concentration).toBe("Ember Bolt");
    expect(ctx.engine.calls).toEqual([]);
    await expect(performAction(spell, { slot: { pool: "spell", level: 2 } }, ctx)).rejects.toThrow(/No level 2 slots left/);
    const slotless = await performAction(spell, { freeCast: "long:spell:bolt" }, ctx);
    expect(slotless.records[0]!.expr).toBe("2d6");
  });

  it.each([
    [4, "2d6", 4],
    [5, "2d6+1d6", 6],
    [6, "2d6+1d6", 6],
    [7, "2d6+2d6", 8],
  ] as const)("previews, rolls and logs complete two-level steps at level %i", async (level, expr, total) => {
    for (const kind of ["damage", "heal"] as const) {
      const ctx = context(undefined, undefined, fixedRng(2));
      const slot = { pool: "spell" as const, level };
      ctx.sheet.slots = [{ ...slot, max: 1, recharge: "long" }];
      const roll = spec({ id: "pulse", kind, dice: [{ dice: "2d6", bonus: 0, type: kind, contributions: [] }] });
      const spell = action({
        id: "spell:pulse", kind: "spell", rolls: [roll],
        options: { spellLevel: 3, slots: [slot], perSlotLevel: "1d6", slotLevelStep: 2 },
      });
      expect(previewDice(spell, roll, { slot }, ctx.store.getSnapshot().state)).toBe(expr);
      expect((await performAction(spell, { slot }, ctx)).records[0]).toMatchObject({ expr, total });
      expect(ctx.store.getSnapshot().log[0]).toMatchObject({ expr, total });
    }
  });

  it("rolls to hit and damage as separate steps, charging ammunition once", async () => {
    const ctx = context(undefined, undefined, fixedRng(20, 5));
    const bow = action({
      id: "attack:bow",
      kind: "attack",
      label: "Shortbow",
      rolls: [spec({ id: "attack:bow:roll", kind: "attack", toHit: { modifier: 5, contributions: [] }, dice: [{ dice: "1d6", bonus: 3, type: "piercing", contributions: [] }] })],
    });
    const hit = await performAction(bow, { part: "attack", ammunition: "arrows-1" }, ctx);
    expect(hit.records).toHaveLength(1);
    expect(hit.records[0]!.play).toMatchObject({ detail: "to hit", crit: "crit" });
    expect(ctx.engine.calls).toEqual([{ actionId: hit.actionId, costs: [{ kind: "ammunition", identifier: "arrows-1", amount: 1 }] }]);
    const dealt = await performAction(bow, { part: "damage", crit: true }, ctx);
    expect(dealt.records[0]).toMatchObject({ expr: "2d6+3" });
    expect(ctx.engine.calls).toHaveLength(1);
  });

  it("casts a lasting spell once, then rolls it freely", async () => {
    const ctx = context(undefined, undefined, fixedRng(15, 4));
    const weapon = action({
      id: "spell:blade",
      kind: "spell",
      label: "Ghost Blade",
      sustained: true,
      rolls: [spec({ id: "spell:blade:roll", kind: "spell-attack", toHit: { modifier: 5, contributions: [] }, dice: [{ dice: "1d8", bonus: 3, type: "force", contributions: [] }] })],
      options: { slots: [{ pool: "spell", level: 2 }], spellLevel: 2 },
    });
    // Casting pays the slot and starts the spell, and rolls nothing.
    const cast = await performAction(weapon, { part: "cast", slot: { pool: "spell", level: 2 } }, ctx);
    expect(cast.records).toEqual([]);
    expect(cast.applied).toEqual(["Spent a level 2 slot", "Cast Ghost Blade"]);
    expect(ctx.store.getSnapshot().state).toMatchObject({ slotsUsed: { "spell:2": 1 }, active: [{ id: "spell:blade", label: "Ghost Blade", level: 2 }] });
    // Every attack after that is free, turn after turn, even with no slots left.
    for (let turn = 0; turn < 3; turn++) {
      const attack = await performAction(weapon, { part: "attack", free: true }, ctx);
      expect(attack.records[0]!.play.detail).toBe("to hit");
      await performAction(weapon, { part: "damage" }, ctx);
    }
    expect(ctx.store.getSnapshot().state.slotsUsed).toEqual({ "spell:2": 1 });
  });

  it("rolls every dart, and one more for each slot level above the spell's own", async () => {
    const ctx = context(undefined, undefined, fixedRng(2));
    const darts = action({
      id: "spell:darts",
      kind: "spell",
      label: "Force Darts",
      rolls: [spec({ id: "spell:darts:damage", kind: "damage", count: 3, dice: [{ dice: "1d4", bonus: 1, type: "force", contributions: [] }] })],
      options: { slots: [{ pool: "spell", level: 1 }, { pool: "spell", level: 2 }], spellLevel: 1, perSlotCount: 1 },
    });
    const first = await performAction(darts, { slot: { pool: "spell", level: 1 } }, ctx);
    expect(first.records.map((entry) => entry.total)).toEqual([3, 3, 3]);
    expect(first.records[2]!.play.applied).toContain("3 rolls, 9 in all");
    const higher = await performAction(darts, { slot: { pool: "spell", level: 2 } }, ctx);
    expect(higher.records).toHaveLength(4);
  });

  it("adds a ray per higher slot level, more dice per level, and says what a save halves to", async () => {
    const ctx = context(undefined, undefined, fixedRng(4));
    const rays = action({
      id: "spell:rays",
      kind: "spell",
      label: "Ember Rays",
      rolls: [spec({ id: "spell:rays:roll", kind: "spell-attack", count: 2, toHit: { modifier: 5, contributions: [] }, dice: [{ dice: "2d6", bonus: 0, type: "fire", contributions: [] }] })],
      options: { slots: [{ pool: "spell", level: 1 }, { pool: "spell", level: 2 }], spellLevel: 1, perSlotCount: 1 },
    });
    expect((await performAction(rays, { part: "attack", slot: { pool: "spell", level: 2 } }, ctx)).records).toHaveLength(3);
    const blast = action({
      id: "spell:blast",
      kind: "spell",
      label: "Ember Burst",
      rolls: [spec({ id: "spell:blast:roll", kind: "damage", save: { ability: "Dexterity", dc: 13, halfOnSuccess: true }, dice: [{ dice: "3d6", bonus: 0, type: "fire", contributions: [] }] })],
      options: { slots: [{ pool: "spell", level: 1 }, { pool: "spell", level: 2 }], spellLevel: 1, perSlotLevel: "1d6" },
    });
    const burst = await performAction(blast, { slot: { pool: "spell", level: 2 } }, context(undefined, undefined, fixedRng(4)));
    expect(burst.records[0]).toMatchObject({ expr: "3d6+1d6", total: 16 });
    expect(burst.records[0]!.play.applied).toContain("8 on a successful save");
  });

  it("uses a slotless cast or spell points in place of a slot", async () => {
    const ctx = { ...context(), sheet: sheet({ spellPoints: { max: 10 } }) };
    const gift = action({ id: "spell:gift", kind: "spell", label: "Gift", options: { slots: [], spellLevel: 1, freeCasts: { max: 1, recharge: "long" }, points: [{ level: 1, points: 2 }, { level: 3, points: 5 }] } });
    await performAction(gift, { part: "all", freeCast: "long:spell:gift" }, ctx);
    expect(ctx.store.getSnapshot().state).toMatchObject({ freeCastsUsed: { "long:spell:gift": 1 }, slotsUsed: {} });
    await performAction(gift, { part: "all", points: { level: 3, points: 5 } }, ctx);
    await performAction(gift, { part: "all", points: { level: 3, points: 5 } }, ctx);
    expect(ctx.store.getSnapshot().state.spellPointsUsed).toBe(10);
    await expect(performAction(gift, { part: "all", points: { level: 1, points: 2 } }, ctx)).rejects.toThrow(/Not enough spell points/);
    const rested = applyRest(ctx.store.getSnapshot().state, ctx.sheet, "long");
    expect(rested).toMatchObject({ freeCastsUsed: {}, spellPointsUsed: 0 });
  });

  it("casts an at-will spell with nothing spent: no slot, no slotless cast, no engine cost", async () => {
    const ctx = context();
    const ward = action({
      id: "spell:ward",
      kind: "spell",
      label: "Shade Ward",
      sustained: true,
      options: { slots: [{ pool: "spell", level: 1 }], spellLevel: 1, atWill: true },
    });
    // The at-will way of casting carries an empty choice, as a ritual does.
    const result = await performAction(ward, { part: "cast" }, ctx);
    const state = ctx.store.getSnapshot().state;
    expect(state.slotsUsed).toEqual({});
    expect(state.freeCastsUsed).toEqual({});
    expect(state.castLevels["spell:ward"]).toBeUndefined();
    expect(state.active.map((entry) => entry.id)).toEqual(["spell:ward"]);
    expect(ctx.engine.calls).toEqual([]);
    expect(result.applied).toEqual(["Cast Shade Ward"]);
  });

  it("adds a running mark's dice to weapon damage, doubled on a critical hit", async () => {
    const ctx = context(undefined, undefined, fixedRng(3));
    const sword = action({
      id: "attack:sword",
      kind: "attack",
      label: "Sword",
      rolls: [spec({ id: "attack:sword:roll", kind: "attack", toHit: { modifier: 5, contributions: [] }, dice: [{ dice: "1d8", bonus: 3, type: "slashing", contributions: [] }] })],
    });
    expect((await performAction(sword, { part: "damage", extraDice: ["1d6"] }, ctx)).records[0]).toMatchObject({ expr: "1d8+1d6+3" });
    expect((await performAction(sword, { part: "damage", crit: true, extraDice: ["1d6"] }, ctx)).records[0]).toMatchObject({ expr: "2d8+2d6+3" });
  });

  it("rolls a bolt's damage at the level its attack was cast at", async () => {
    const ctx = context(undefined, undefined, fixedRng(3));
    const bolt = action({
      id: "spell:bolt2",
      kind: "spell",
      label: "Sun Bolt",
      rolls: [spec({ id: "spell:bolt2:roll", kind: "spell-attack", toHit: { modifier: 6, contributions: [] }, dice: [{ dice: "4d6", bonus: 0, type: "radiant", contributions: [] }] })],
      options: { slots: [{ pool: "spell", level: 1 }, { pool: "spell", level: 2 }], spellLevel: 1, perSlotLevel: "1d6" },
    });
    await performAction(bolt, { part: "attack", slot: { pool: "spell", level: 2 } }, ctx);
    expect((await performAction(bolt, { part: "damage" }, ctx)).records[0]).toMatchObject({ expr: "4d6+1d6" });
    await performAction(bolt, { part: "attack", slot: { pool: "spell", level: 1 } }, ctx);
    expect((await performAction(bolt, { part: "damage" }, ctx)).records[0]).toMatchObject({ expr: "4d6" });
  });

  it("keeps a lasting spell's higher slot for the rolls made while it runs", async () => {
    const ctx = context(undefined, undefined, fixedRng(2));
    const guardians = action({
      id: "spell:wardens",
      kind: "spell",
      label: "Wardens",
      sustained: true,
      rolls: [spec({ id: "spell:wardens:roll", kind: "damage", save: { ability: "Wisdom", dc: 14 }, dice: [{ dice: "3d8", bonus: 0, type: "radiant", contributions: [] }] })],
      options: { slots: [{ pool: "spell", level: 1 }, { pool: "spell", level: 2 }], spellLevel: 1, perSlotLevel: "1d8" },
    });
    await performAction(guardians, { part: "cast", slot: { pool: "spell", level: 2 } }, ctx);
    const turn = await performAction(guardians, { part: "all", free: true }, ctx);
    expect(turn.records[0]).toMatchObject({ expr: "3d8+1d8" });
    expect(ctx.store.getSnapshot().state.slotsUsed).toEqual({ "spell:2": 1 });
  });

  it("rolls what a lasting spell gives its caster when it is cast", async () => {
    const ctx = context(undefined, undefined, fixedRng(3));
    const ward = action({
      id: "spell:ward",
      kind: "spell",
      label: "Frost Ward",
      sustained: true,
      rolls: [spec({ id: "spell:ward:temp", kind: "heal", dice: [{ dice: "1d4", bonus: 4, type: "temporary hit points", contributions: [] }] })],
      effects: [{ kind: "temp-hp", from: "spell:ward:temp" }],
      options: { slots: [{ pool: "spell", level: 1 }], spellLevel: 1 },
    });
    const cast = await performAction(ward, { part: "cast", slot: { pool: "spell", level: 1 } }, ctx);
    expect(cast.records[0]).toMatchObject({ expr: "1d4+4", total: 7 });
    expect(ctx.store.getSnapshot().state.tempHp).toBe(7);
  });

  it("keeps a recast concentration spell active at its new level", async () => {
    const ctx = context();
    const aura = action({
      id: "spell:aura", kind: "spell", label: "Glow", sustained: true,
      effects: [{ kind: "concentration", label: "Glow" }], options: { spellLevel: 1 },
    });
    for (const level of [1, 2]) await performAction(aura, { part: "cast", slot: { pool: "spell", level } }, ctx);
    expect(ctx.store.getSnapshot().state).toMatchObject({
      concentration: "Glow", active: [{ id: "spell:aura", label: "Glow", level: 2 }],
    });
  });

  it("ends the spell being concentrated on when another takes its place or hit points reach 0", async () => {
    const ctx = context();
    const aura = (id: string, label: string) =>
      action({ id, kind: "spell", label, sustained: true, effects: [{ kind: "concentration", label }], options: { slots: [{ pool: "spell", level: 1 }], spellLevel: 1 } });
    await performAction(aura("spell:a", "First Aura"), { part: "all", slot: { pool: "spell", level: 1 } }, ctx);
    await performAction(aura("spell:b", "Second Aura"), { part: "all", slot: { pool: "spell", level: 1 } }, ctx);
    expect(ctx.store.getSnapshot().state).toMatchObject({ concentration: "Second Aura", active: [{ id: "spell:b", label: "Second Aura" }] });
    ctx.store.update((state) => damage(state, ctx.sheet, 999));
    expect(ctx.store.getSnapshot().state).toMatchObject({ concentration: null, active: [] });
    expect(concentrationDc(7)).toBe(10);
    expect(concentrationDc(31)).toBe(15);
  });

  it("spends a hit die and heals; a long rest restores and tells the engine", async () => {
    const ctx = context(undefined, undefined, fixedRng(6));
    ctx.store.update((state) => damage(state, ctx.sheet, 15));
    const hitDie = action({
      id: "hit-die:d10",
      kind: "hit-die",
      costs: [{ kind: "hit-die", die: "d10", amount: 1 }],
      rolls: [spec({ id: "hd", kind: "hit-die", dice: [{ dice: "1d10", bonus: 1, type: "healing", contributions: [] }] })],
      effects: [{ kind: "heal", from: "hd" }],
    });
    await performAction(hitDie, {}, ctx);
    expect(currentHp(ctx.store.getSnapshot().state, ctx.sheet)).toBe(12);
    expect(ctx.store.getSnapshot().state.hitDiceUsed).toEqual({ d10: 1 });
    await performAction(action({ id: "rest:long", kind: "rest", effects: [{ kind: "rest", rest: "long" }] }), {}, ctx);
    expect(ctx.store.getSnapshot().state.hp).toBeNull();
    expect(ctx.engine.calls).toEqual([{ rest: "long" }]);
  });

  it("subtracts the 2024 exhaustion penalty from a d20 roll", () => {
    const ctx = { ...context(undefined, undefined, fixedRng(10)), sheet: sheet({ rules: { mode: "2024", exhaustionD20Penalty: 2, conditions: [] } }) };
    ctx.store.update((state) => ({ ...state, exhaustion: 2 }));
    const entry = rollSpecNow(spec({ id: "check:strength", kind: "check", toHit: { modifier: 3, contributions: [] } }), undefined, ctx);
    expect(entry).toMatchObject({ expr: "1d20-1", total: 9 });
  });
});

describe("play store", () => {
  it("starts a reused id with fresh HP, rolls and Undo even if the old sheet flushes on unmount", async () => {
    const storage = memoryStorage();
    const characterId = "reused";
    const store = playStoreFor(characterId, storage);
    await store.hydrate();
    store.update((state) => ({ ...state, hp: 1, conditions: ["Prone"] }));
    await performAction(tonic, {}, { characterId, sheet: sheet(), store, engine: fakeEngine(), rng: fixedRng(1) });
    expect(store.getSnapshot().undo).not.toBeNull();
    expect(store.getSnapshot().log).toHaveLength(1);

    await forgetPlayData(characterId, storage);
    await store.flush();
    expect(storage.data.size).toBe(0);
    const next = playStoreFor(characterId, storage);
    await next.hydrate();
    expect(next.getSnapshot()).toEqual({ ready: true, state: defaultPlayState(), log: [], undo: null });
    next.update((state) => ({ ...state, tempHp: 9 }));
    await next.flush();
    store.update((state) => ({ ...state, tempHp: 1 }));
    await store.flush();
    expect(storage.data.get(playStateKey(characterId))).toMatchObject({ tempHp: 9 });
    await forgetPlayData(characterId, storage);
  });

  it("deletes play data only after a write in flight has finished", async () => {
    const storage = memoryStorage();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const store = playStoreFor("saving", {
      ...storage,
      async put(key, value) {
        await gate;
        return storage.put(key, value);
      },
    });
    store.update((state) => ({ ...state, hp: 3 }));
    const saving = store.flush();
    const deleting = forgetPlayData("saving", storage);
    await Promise.resolve();
    release();
    await Promise.all([saving, deleting]);
    expect(storage.data.size).toBe(0);
  });

  it("writes state and log under their own keys and reads them back", async () => {
    const storage = memoryStorage();
    const store = createPlayStore("c9", storage);
    await store.hydrate();
    store.update((state) => ({ ...state, tempHp: 4 }));
    await store.flush();
    expect(storage.data.get(playStateKey("c9"))).toMatchObject({ v: 1, tempHp: 4 });
    expect(storage.data.has(playLogKey("c9"))).toBe(false);
    const again = createPlayStore("c9", storage);
    await again.hydrate();
    expect(again.getSnapshot()).toMatchObject({ ready: true, state: { tempHp: 4 } });
  });

  it("tells roll subscribers about each new roll", async () => {
    const store = createPlayStore("c1", memoryStorage());
    const seen: string[] = [];
    store.subscribeRolls((record) => seen.push(record.expr));
    await performAction(tonic, {}, { characterId: "c1", sheet: sheet(), store, engine: fakeEngine(), rng: fixedRng(1) });
    expect(seen).toEqual(["2d4+2"]);
  });
});
